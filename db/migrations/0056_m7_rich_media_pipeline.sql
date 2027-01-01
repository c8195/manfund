BEGIN;

DO $guard$
BEGIN
    IF current_database() <> 'manfund_synthetic'
       OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 55) THEN
        RAISE EXCEPTION 'Synthetic schema v55 required for Milestone M7 rich media pipeline';
    END IF;
END
$guard$;

-- ============================================================================
-- 1. Schema Extensions & New Tables (Forced RLS + REVOKE ALL FROM PUBLIC)
-- ============================================================================

-- 1.1 Extend mf_uploads.upload_session (resumable chunked uploads + ADR-020 format check)
ALTER TABLE mf_uploads.upload_session
    ADD COLUMN IF NOT EXISTS media_kind text NOT NULL DEFAULT 'image',
    ADD COLUMN IF NOT EXISTS expected_sha256 text,
    ADD COLUMN IF NOT EXISTS chunk_size integer NOT NULL DEFAULT 262144,
    ADD COLUMN IF NOT EXISTS total_chunks integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS alt_text text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS focal_x real NOT NULL DEFAULT 0.0,
    ADD COLUMN IF NOT EXISTS focal_y real NOT NULL DEFAULT 0.0,
    ADD COLUMN IF NOT EXISTS target_scope text NOT NULL DEFAULT 'media_library',
    ADD COLUMN IF NOT EXISTS media_id uuid REFERENCES mf_uploads.media_object(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS last_error text,
    ADD COLUMN IF NOT EXISTS assembled_at timestamptz,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $us_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_media_kind_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_media_kind_check
            CHECK (media_kind IN ('image', 'document', 'video_preview'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_expected_sha256_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_expected_sha256_check
            CHECK (expected_sha256 IS NULL OR expected_sha256 ~ '^[0-9a-f]{64}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_chunk_size_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_chunk_size_check
            CHECK (chunk_size BETWEEN 1024 AND 4194304);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_total_chunks_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_total_chunks_check
            CHECK (total_chunks BETWEEN 1 AND 2048);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_alt_text_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_alt_text_check
            CHECK (char_length(alt_text) <= 2000);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_focal_x_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_focal_x_check
            CHECK (focal_x BETWEEN -1.0 AND 1.0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_focal_y_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_focal_y_check
            CHECK (focal_y BETWEEN -1.0 AND 1.0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_target_scope_check'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_target_scope_check
            CHECK (target_scope IN ('media_library', 'feed', 'article', 'portfolio'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.upload_session'::regclass
          AND conname = 'upload_session_adr020_no_heic_avif'
    ) THEN
        ALTER TABLE mf_uploads.upload_session
            ADD CONSTRAINT upload_session_adr020_no_heic_avif
            CHECK (lower(mime_type) NOT IN (
                'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence',
                'image/avif', 'image/avif-sequence'
            ));
    END IF;
END $us_chk$;

DROP POLICY IF EXISTS upload_sess_owner ON mf_uploads.upload_session;
CREATE POLICY upload_sess_owner ON mf_uploads.upload_session FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS upload_sess_processor ON mf_uploads.upload_session;
CREATE POLICY upload_sess_processor ON mf_uploads.upload_session FOR SELECT
    USING (current_user = 'mf_processor');

-- 1.2 New table mf_uploads.upload_chunk
CREATE TABLE IF NOT EXISTS mf_uploads.upload_chunk (
    session_id uuid NOT NULL REFERENCES mf_uploads.upload_session(id) ON DELETE CASCADE,
    owner_id uuid NOT NULL REFERENCES mf_identity.account(id),
    chunk_index integer NOT NULL CHECK (chunk_index >= 0 AND chunk_index < 2048),
    byte_offset bigint NOT NULL CHECK (byte_offset >= 0),
    byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 4194304),
    chunk_sha256 text NOT NULL CHECK (chunk_sha256 ~ '^[0-9a-f]{64}$'),
    chunk_bytes bytea NOT NULL CHECK (octet_length(chunk_bytes) = byte_size),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (session_id, chunk_index),
    UNIQUE (session_id, byte_offset)
);

REVOKE ALL ON TABLE mf_uploads.upload_chunk FROM PUBLIC;
ALTER TABLE mf_uploads.upload_chunk ENABLE ROW LEVEL SECURITY;
ALTER TABLE mf_uploads.upload_chunk FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS upload_chunk_owner ON mf_uploads.upload_chunk;
CREATE POLICY upload_chunk_owner ON mf_uploads.upload_chunk FOR ALL
    USING (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid)
    WITH CHECK (owner_id = NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid);

-- 1.3 Extend mf_uploads.media_object (preserve 0008/0009/0014 B04 invariants; mf_auth has NO SELECT)
ALTER TABLE mf_uploads.media_object
    DROP CONSTRAINT IF EXISTS media_object_scan_status_check;
ALTER TABLE mf_uploads.media_object
    ADD CONSTRAINT media_object_scan_status_check
    CHECK (scan_status IN (
        'PENDING_SCAN',
        'CLEARED',
        'REJECTED_TYPE_MISMATCH',
        'QUARANTINED_MALWARE',
        'INTEGRITY_MISMATCH',
        'REJECTED_UNSUPPORTED_FORMAT',
        'REJECTED_DECODE',
        'REJECTED_VIDEO_BOUNDS'
    ));

ALTER TABLE mf_uploads.media_object
    ADD COLUMN IF NOT EXISTS upload_session_id uuid UNIQUE REFERENCES mf_uploads.upload_session(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS media_kind text NOT NULL DEFAULT 'image',
    ADD COLUMN IF NOT EXISTS mime_type text NOT NULL DEFAULT 'image/png',
    ADD COLUMN IF NOT EXISTS quarantine_bytes bytea;

DO $mo_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_object'::regclass
          AND conname = 'media_object_media_kind_check'
    ) THEN
        ALTER TABLE mf_uploads.media_object
            ADD CONSTRAINT media_object_media_kind_check
            CHECK (media_kind IN ('image', 'document', 'video_preview'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_object'::regclass
          AND conname = 'media_object_quarantine_bytes_check'
    ) THEN
        ALTER TABLE mf_uploads.media_object
            ADD CONSTRAINT media_object_quarantine_bytes_check
            CHECK (quarantine_bytes IS NULL OR octet_length(quarantine_bytes) BETWEEN 1 AND 10485760);
    END IF;
END $mo_chk$;

-- 1.4 Extend mf_uploads.media_metadata + System-Column Forgery Guard
ALTER TABLE mf_uploads.media_metadata
    ADD COLUMN IF NOT EXISTS media_kind text NOT NULL DEFAULT 'image',
    ADD COLUMN IF NOT EXISTS mime_type text NOT NULL DEFAULT 'image/png',
    ADD COLUMN IF NOT EXISTS filename text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS byte_size bigint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS dominant_color text,
    ADD COLUMN IF NOT EXISTS width integer,
    ADD COLUMN IF NOT EXISTS height integer,
    ADD COLUMN IF NOT EXISTS aspect_ratio real,
    ADD COLUMN IF NOT EXISTS duration_ms integer,
    ADD COLUMN IF NOT EXISTS video_codec text,
    ADD COLUMN IF NOT EXISTS audio_codec text,
    ADD COLUMN IF NOT EXISTS frame_rate real,
    ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'PENDING_SCAN',
    ADD COLUMN IF NOT EXISTS processing_status text NOT NULL DEFAULT 'QUEUED',
    ADD COLUMN IF NOT EXISTS processing_error text,
    ADD COLUMN IF NOT EXISTS extraction_status text NOT NULL DEFAULT 'NONE',
    ADD COLUMN IF NOT EXISTS page_count integer,
    ADD COLUMN IF NOT EXISTS processed_at timestamptz,
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT clock_timestamp();

DO $mm_chk$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_media_kind_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_media_kind_check
            CHECK (media_kind IN ('image', 'document', 'video_preview'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_byte_size_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_byte_size_check
            CHECK (byte_size >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_dominant_color_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_dominant_color_check
            CHECK (dominant_color IS NULL OR dominant_color ~ '^#[0-9a-f]{6}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_width_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_width_check
            CHECK (width IS NULL OR width > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_height_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_height_check
            CHECK (height IS NULL OR height > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_aspect_ratio_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_aspect_ratio_check
            CHECK (aspect_ratio IS NULL OR aspect_ratio > 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_duration_ms_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_duration_ms_check
            CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 30000));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_frame_rate_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_frame_rate_check
            CHECK (frame_rate IS NULL OR (frame_rate >= 0 AND frame_rate <= 60.0));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_processing_status_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_processing_status_check
            CHECK (processing_status IN ('QUEUED', 'PROCESSING', 'COMPLETE', 'FAILED', 'BLOCKED_MALWARE'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_extraction_status_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_extraction_status_check
            CHECK (extraction_status IN ('NONE', 'EXTRACTED', 'EMPTY', 'FAILED'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'mf_uploads.media_metadata'::regclass
          AND conname = 'media_metadata_page_count_check'
    ) THEN
        ALTER TABLE mf_uploads.media_metadata
            ADD CONSTRAINT media_metadata_page_count_check
            CHECK (page_count IS NULL OR page_count >= 0);
    END IF;
END $mm_chk$;

CREATE INDEX IF NOT EXISTS idx_media_metadata_owner_created
    ON mf_uploads.media_metadata (owner_id, created_at DESC);

DROP POLICY IF EXISTS media_meta_processor ON mf_uploads.media_metadata;
CREATE POLICY media_meta_processor ON mf_uploads.media_metadata FOR ALL
    USING (current_user = 'mf_processor')
    WITH CHECK (current_user = 'mf_processor');

CREATE OR REPLACE FUNCTION mf_uploads.guard_media_metadata_write()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $fn$
BEGIN
    IF current_user = 'mf_auth' THEN
        IF TG_OP = 'INSERT' THEN
            IF NEW.scan_status IS DISTINCT FROM 'PENDING_SCAN'
               OR NEW.processing_status IS DISTINCT FROM 'QUEUED'
               OR NEW.extraction_status IS DISTINCT FROM 'NONE'
               OR NEW.extracted_text IS DISTINCT FROM ''
               OR NEW.blurhash IS NOT NULL
               OR NEW.dominant_color IS NOT NULL
               OR NEW.width IS NOT NULL
               OR NEW.height IS NOT NULL
               OR NEW.aspect_ratio IS NOT NULL
               OR NEW.duration_ms IS NOT NULL
               OR NEW.video_codec IS NOT NULL
               OR NEW.audio_codec IS NOT NULL
               OR NEW.frame_rate IS NOT NULL
               OR NEW.page_count IS NOT NULL
               OR NEW.processing_error IS NOT NULL
               OR NEW.processed_at IS NOT NULL
               OR NEW.byte_size IS DISTINCT FROM 0
               OR NEW.mime_type IS DISTINCT FROM 'image/png'
               OR NEW.media_kind IS DISTINCT FROM 'image'
               OR NEW.filename IS DISTINCT FROM ''
               OR NEW.is_public_mass_video IS DISTINCT FROM false THEN
                RAISE EXCEPTION 'SYSTEM_COLUMN_FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        ELSIF TG_OP = 'UPDATE' THEN
            IF NEW.media_id IS DISTINCT FROM OLD.media_id
               OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
               OR NEW.scan_status IS DISTINCT FROM OLD.scan_status
               OR NEW.processing_status IS DISTINCT FROM OLD.processing_status
               OR NEW.extraction_status IS DISTINCT FROM OLD.extraction_status
               OR NEW.extracted_text IS DISTINCT FROM OLD.extracted_text
               OR NEW.blurhash IS DISTINCT FROM OLD.blurhash
               OR NEW.dominant_color IS DISTINCT FROM OLD.dominant_color
               OR NEW.width IS DISTINCT FROM OLD.width
               OR NEW.height IS DISTINCT FROM OLD.height
               OR NEW.aspect_ratio IS DISTINCT FROM OLD.aspect_ratio
               OR NEW.duration_ms IS DISTINCT FROM OLD.duration_ms
               OR NEW.video_codec IS DISTINCT FROM OLD.video_codec
               OR NEW.audio_codec IS DISTINCT FROM OLD.audio_codec
               OR NEW.frame_rate IS DISTINCT FROM OLD.frame_rate
               OR NEW.page_count IS DISTINCT FROM OLD.page_count
               OR NEW.processing_error IS DISTINCT FROM OLD.processing_error
               OR NEW.processed_at IS DISTINCT FROM OLD.processed_at
               OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
               OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
               OR NEW.media_kind IS DISTINCT FROM OLD.media_kind
               OR NEW.filename IS DISTINCT FROM OLD.filename
               OR NEW.is_public_mass_video IS DISTINCT FROM OLD.is_public_mass_video THEN
                RAISE EXCEPTION 'SYSTEM_COLUMN_FORBIDDEN' USING ERRCODE = '42501';
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.guard_media_metadata_write() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_guard_media_metadata_write ON mf_uploads.media_metadata;
CREATE TRIGGER trg_guard_media_metadata_write
    BEFORE INSERT OR UPDATE ON mf_uploads.media_metadata
    FOR EACH ROW EXECUTE FUNCTION mf_uploads.guard_media_metadata_write();

-- 1.5 Extend mf_community.article with cover_media_id
ALTER TABLE mf_community.article
    ADD COLUMN IF NOT EXISTS cover_media_id uuid REFERENCES mf_uploads.media_object(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_article_cover_media
    ON mf_community.article (cover_media_id)
    WHERE cover_media_id IS NOT NULL;

-- ============================================================================
-- 2. Internal Helpers & SECURITY DEFINER RPCs
-- ============================================================================

-- Internal active & verified account helper (NO PUBLIC/role grant)
CREATE OR REPLACE FUNCTION mf_uploads.require_media_actor()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_acct record;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    SELECT a.lifecycle_status, a.age_eligible, a.email_verified_at, a.phone_verified_at
    INTO v_acct
    FROM mf_identity.account a
    WHERE a.id = v_actor;

    IF NOT FOUND OR v_acct.lifecycle_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
    END IF;

    IF NOT coalesce(v_acct.age_eligible, false)
       OR v_acct.email_verified_at IS NULL
       OR v_acct.phone_verified_at IS NULL THEN
        RAISE EXCEPTION 'REGISTRATION_INCOMPLETE' USING ERRCODE = '42501';
    END IF;

    RETURN v_actor;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.require_media_actor() FROM PUBLIC;

-- Internal JSON serializer for mf_uploads.media_metadata (NO PUBLIC/role grant)
CREATE OR REPLACE FUNCTION mf_uploads.serialize_media_metadata(p_mm mf_uploads.media_metadata)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
    SELECT pg_catalog.jsonb_build_object(
        'mediaId', p_mm.media_id,
        'ownerId', p_mm.owner_id,
        'mediaKind', p_mm.media_kind,
        'mimeType', p_mm.mime_type,
        'filename', p_mm.filename,
        'byteSize', p_mm.byte_size,
        'altText', p_mm.alt_text,
        'blurhash', p_mm.blurhash,
        'dominantColor', p_mm.dominant_color,
        'focalX', p_mm.focal_x,
        'focalY', p_mm.focal_y,
        'width', p_mm.width,
        'height', p_mm.height,
        'aspectRatio', p_mm.aspect_ratio,
        'durationMs', p_mm.duration_ms,
        'videoCodec', p_mm.video_codec,
        'audioCodec', p_mm.audio_codec,
        'frameRate', p_mm.frame_rate,
        'scanStatus', p_mm.scan_status,
        'processingStatus', p_mm.processing_status,
        'processingError', p_mm.processing_error,
        'extractionStatus', p_mm.extraction_status,
        'extractedText', CASE WHEN p_mm.scan_status = 'CLEARED' THEN p_mm.extracted_text ELSE '' END,
        'extractedTextPreview', CASE
            WHEN p_mm.scan_status = 'CLEARED' THEN pg_catalog.left(coalesce(p_mm.extracted_text, ''), 500)
            ELSE ''
        END,
        'pageCount', p_mm.page_count,
        'isPublicMassVideo', p_mm.is_public_mass_video,
        'previewUrl', CASE
            WHEN p_mm.scan_status = 'CLEARED' THEN '/api/proxy/media/preview?mediaId=' || p_mm.media_id::text
            ELSE NULL
        END,
        'processedAt', p_mm.processed_at,
        'createdAt', p_mm.created_at,
        'updatedAt', p_mm.updated_at
    );
$fn$;
REVOKE ALL ON FUNCTION mf_uploads.serialize_media_metadata(mf_uploads.media_metadata) FROM PUBLIC;

-- 2.1 mf_auth RPC: init_upload_session
CREATE OR REPLACE FUNCTION mf_uploads.init_upload_session(
    p_filename text,
    p_mime_type text,
    p_total_bytes bigint,
    p_expected_sha256 text,
    p_chunk_size integer,
    p_media_kind text,
    p_alt_text text,
    p_focal_x real,
    p_focal_y real,
    p_target_scope text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_filename text := pg_catalog.btrim(coalesce(p_filename, ''));
    v_mime text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_mime_type, '')));
    v_media_kind text := coalesce(nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_media_kind, ''))), ''), 'image');
    v_target_scope text := coalesce(nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_target_scope, ''))), ''), 'media_library');
    v_expected_sha text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_expected_sha256, ''))), '');
    v_chunk_size integer := coalesce(p_chunk_size, 262144);
    v_total_chunks integer;
    v_alt_text text := coalesce(p_alt_text, '');
    v_focal_x real := coalesce(p_focal_x, 0.0);
    v_focal_y real := coalesce(p_focal_y, 0.0);
    v_max_bytes bigint;
    v_used_bytes bigint;
    v_sess mf_uploads.upload_session;
BEGIN
    IF pg_catalog.char_length(v_filename) NOT BETWEEN 1 AND 255 THEN
        RAISE EXCEPTION 'INVALID_FILENAME' USING ERRCODE = '22023';
    END IF;
    IF v_mime = '' OR pg_catalog.char_length(v_mime) > 128 THEN
        RAISE EXCEPTION 'INVALID_MIME_TYPE' USING ERRCODE = '22023';
    END IF;
    IF v_mime IN (
        'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence',
        'image/avif', 'image/avif-sequence'
    ) OR pg_catalog.lower(v_filename) ~ '\.(heic|heif|hif|avif|avifs)$' THEN
        RAISE EXCEPTION 'UNSUPPORTED_MEDIA_FORMAT_DISABLED' USING ERRCODE = '22023';
    END IF;

    IF v_media_kind NOT IN ('image', 'document', 'video_preview') THEN
        RAISE EXCEPTION 'INVALID_MEDIA_KIND' USING ERRCODE = '22023';
    END IF;
    IF v_target_scope NOT IN ('media_library', 'feed', 'article', 'portfolio') THEN
        RAISE EXCEPTION 'INVALID_TARGET_SCOPE' USING ERRCODE = '22023';
    END IF;
    IF v_expected_sha IS NOT NULL AND v_expected_sha !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'INVALID_SHA256' USING ERRCODE = '22023';
    END IF;
    IF v_chunk_size NOT BETWEEN 1024 AND 4194304 THEN
        RAISE EXCEPTION 'INVALID_CHUNK_SIZE' USING ERRCODE = '22023';
    END IF;

    v_max_bytes := CASE WHEN v_media_kind = 'video_preview' THEN 8388608 ELSE 10485760 END;
    IF p_total_bytes IS NULL OR p_total_bytes <= 0 OR p_total_bytes > v_max_bytes THEN
        RAISE EXCEPTION 'INVALID_FILE_SIZE' USING ERRCODE = '22023';
    END IF;

    v_total_chunks := pg_catalog.ceil(p_total_bytes::numeric / v_chunk_size::numeric)::integer;
    IF v_total_chunks < 1 OR v_total_chunks > 2048 THEN
        RAISE EXCEPTION 'INVALID_CHUNK_SIZE' USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.char_length(v_alt_text) > 2000 THEN
        RAISE EXCEPTION 'INVALID_ALT_TEXT' USING ERRCODE = '22023';
    END IF;
    IF v_focal_x < -1.0 OR v_focal_x > 1.0 OR v_focal_y < -1.0 OR v_focal_y > 1.0 THEN
        RAISE EXCEPTION 'INVALID_FOCAL_POINT' USING ERRCODE = '22023';
    END IF;

    SELECT a.upload_bytes INTO v_used_bytes
    FROM mf_identity.account a
    WHERE a.id = v_actor;

    IF coalesce(v_used_bytes, 0) + p_total_bytes > 10485760 THEN
        RAISE EXCEPTION 'QUOTA_EXCEEDED' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO mf_uploads.upload_session (
        owner_id, filename, mime_type, media_kind, total_bytes,
        expected_sha256, chunk_size, total_chunks, alt_text,
        focal_x, focal_y, target_scope, status, expires_at
    ) VALUES (
        v_actor, v_filename, v_mime, v_media_kind, p_total_bytes,
        v_expected_sha, v_chunk_size, v_total_chunks, v_alt_text,
        v_focal_x, v_focal_y, v_target_scope, 'OPEN', pg_catalog.clock_timestamp() + interval '1 hour'
    )
    RETURNING * INTO v_sess;

    RETURN pg_catalog.jsonb_build_object(
        'sessionId', v_sess.id,
        'ownerId', v_sess.owner_id,
        'filename', v_sess.filename,
        'mimeType', v_sess.mime_type,
        'mediaKind', v_sess.media_kind,
        'totalBytes', v_sess.total_bytes,
        'receivedBytes', v_sess.received_bytes,
        'chunkSize', v_sess.chunk_size,
        'totalChunks', v_sess.total_chunks,
        'expectedSha256', v_sess.expected_sha256,
        'altText', v_sess.alt_text,
        'focalX', v_sess.focal_x,
        'focalY', v_sess.focal_y,
        'targetScope', v_sess.target_scope,
        'status', v_sess.status,
        'expiresAt', v_sess.expires_at,
        'createdAt', v_sess.created_at
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.init_upload_session(text, text, bigint, text, integer, text, text, real, real, text) FROM PUBLIC;

-- 2.2 mf_auth RPC: put_upload_chunk
CREATE OR REPLACE FUNCTION mf_uploads.put_upload_chunk(
    p_session_id uuid,
    p_chunk_index integer,
    p_chunk_sha256 text,
    p_chunk_bytes bytea
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_sess mf_uploads.upload_session;
    v_expected_size integer;
    v_chunk_sha text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_chunk_sha256, '')));
    v_actual_sha text;
    v_existing_sha text;
    v_received_bytes bigint;
    v_deduplicated boolean := false;
BEGIN
    IF p_session_id IS NULL THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_sess
    FROM mf_uploads.upload_session s
    WHERE s.id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_sess.owner_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_sess.status <> 'OPEN' THEN
        RAISE EXCEPTION 'SESSION_NOT_OPEN' USING ERRCODE = '22023';
    END IF;
    IF v_sess.expires_at <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'SESSION_EXPIRED' USING ERRCODE = '22023';
    END IF;

    IF p_chunk_index IS NULL OR p_chunk_index < 0 OR p_chunk_index >= v_sess.total_chunks THEN
        RAISE EXCEPTION 'INVALID_CHUNK_INDEX' USING ERRCODE = '22023';
    END IF;

    v_expected_size := CASE
        WHEN p_chunk_index = v_sess.total_chunks - 1
            THEN (v_sess.total_bytes - (p_chunk_index::bigint * v_sess.chunk_size::bigint))::integer
        ELSE v_sess.chunk_size
    END;

    IF p_chunk_bytes IS NULL OR pg_catalog.octet_length(p_chunk_bytes) <> v_expected_size THEN
        RAISE EXCEPTION 'INVALID_CHUNK_SIZE' USING ERRCODE = '22023';
    END IF;
    IF v_chunk_sha !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'CHUNK_SHA256_MISMATCH' USING ERRCODE = '22023';
    END IF;

    v_actual_sha := pg_catalog.encode(pg_catalog.sha256(p_chunk_bytes), 'hex');
    IF v_actual_sha <> v_chunk_sha THEN
        RAISE EXCEPTION 'CHUNK_SHA256_MISMATCH' USING ERRCODE = '22023';
    END IF;

    SELECT uc.chunk_sha256 INTO v_existing_sha
    FROM mf_uploads.upload_chunk uc
    WHERE uc.session_id = p_session_id
      AND uc.chunk_index = p_chunk_index;

    IF FOUND THEN
        IF v_existing_sha = v_chunk_sha THEN
            v_deduplicated := true;
        ELSE
            RAISE EXCEPTION 'CHUNK_CONFLICT' USING ERRCODE = '23505';
        END IF;
    ELSE
        INSERT INTO mf_uploads.upload_chunk (
            session_id, owner_id, chunk_index, byte_offset, byte_size, chunk_sha256, chunk_bytes
        ) VALUES (
            p_session_id,
            v_actor,
            p_chunk_index,
            p_chunk_index::bigint * v_sess.chunk_size::bigint,
            v_expected_size,
            v_chunk_sha,
            p_chunk_bytes
        );
    END IF;

    SELECT coalesce(sum(uc.byte_size), 0)::bigint INTO v_received_bytes
    FROM mf_uploads.upload_chunk uc
    WHERE uc.session_id = p_session_id;

    UPDATE mf_uploads.upload_session
    SET received_bytes = v_received_bytes,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_session_id;

    RETURN pg_catalog.jsonb_build_object(
        'sessionId', p_session_id,
        'chunkIndex', p_chunk_index,
        'byteSize', v_expected_size,
        'chunkSha256', v_chunk_sha,
        'receivedBytes', v_received_bytes,
        'totalBytes', v_sess.total_bytes,
        'totalChunks', v_sess.total_chunks,
        'status', v_sess.status,
        'deduplicated', v_deduplicated
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.put_upload_chunk(uuid, integer, text, bytea) FROM PUBLIC;

-- 2.3 mf_auth RPC: get_upload_session_status
CREATE OR REPLACE FUNCTION mf_uploads.get_upload_session_status(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_sess mf_uploads.upload_session;
    v_uploaded jsonb;
    v_missing jsonb;
    v_mm mf_uploads.media_metadata;
    v_meta jsonb := NULL;
BEGIN
    IF p_session_id IS NULL THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_sess
    FROM mf_uploads.upload_session s
    WHERE s.id = p_session_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_sess.owner_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
            'chunkIndex', uc.chunk_index,
            'byteSize', uc.byte_size,
            'chunkSha256', uc.chunk_sha256
        ) ORDER BY uc.chunk_index ASC
    ), '[]'::jsonb)
    INTO v_uploaded
    FROM mf_uploads.upload_chunk uc
    WHERE uc.session_id = p_session_id;

    IF v_sess.status = 'OPEN' THEN
        SELECT coalesce(pg_catalog.jsonb_agg(gs ORDER BY gs), '[]'::jsonb)
        INTO v_missing
        FROM pg_catalog.generate_series(0, v_sess.total_chunks - 1) AS gs
        WHERE NOT EXISTS (
            SELECT 1 FROM mf_uploads.upload_chunk uc
            WHERE uc.session_id = p_session_id AND uc.chunk_index = gs
        );
    ELSE
        v_missing := '[]'::jsonb;
    END IF;

    IF v_sess.media_id IS NOT NULL THEN
        SELECT * INTO v_mm
        FROM mf_uploads.media_metadata mm
        WHERE mm.media_id = v_sess.media_id;
        IF FOUND THEN
            v_meta := mf_uploads.serialize_media_metadata(v_mm);
        END IF;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'sessionId', v_sess.id,
        'ownerId', v_sess.owner_id,
        'filename', v_sess.filename,
        'mimeType', v_sess.mime_type,
        'mediaKind', v_sess.media_kind,
        'totalBytes', v_sess.total_bytes,
        'receivedBytes', v_sess.received_bytes,
        'chunkSize', v_sess.chunk_size,
        'totalChunks', v_sess.total_chunks,
        'expectedSha256', v_sess.expected_sha256,
        'altText', v_sess.alt_text,
        'focalX', v_sess.focal_x,
        'focalY', v_sess.focal_y,
        'targetScope', v_sess.target_scope,
        'status', v_sess.status,
        'mediaId', v_sess.media_id,
        'lastError', v_sess.last_error,
        'expiresAt', v_sess.expires_at,
        'assembledAt', v_sess.assembled_at,
        'createdAt', v_sess.created_at,
        'updatedAt', v_sess.updated_at,
        'uploadedChunks', v_uploaded,
        'missingChunkIndices', v_missing,
        'metadata', v_meta
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.get_upload_session_status(uuid) FROM PUBLIC;

-- 2.4 mf_auth RPC: assemble_upload_session
CREATE OR REPLACE FUNCTION mf_uploads.assemble_upload_session(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_sess mf_uploads.upload_session;
    v_chunk_count integer;
    v_chunk_sum bigint;
    v_assembled bytea;
    v_actual_sha text;
    v_media_id uuid;
BEGIN
    IF p_session_id IS NULL THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_sess
    FROM mf_uploads.upload_session s
    WHERE s.id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_sess.owner_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_sess.status <> 'OPEN' THEN
        RAISE EXCEPTION 'SESSION_NOT_OPEN' USING ERRCODE = '22023';
    END IF;
    IF v_sess.expires_at <= pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'SESSION_EXPIRED' USING ERRCODE = '22023';
    END IF;

    SELECT count(*)::integer, coalesce(sum(uc.byte_size), 0)::bigint
    INTO v_chunk_count, v_chunk_sum
    FROM mf_uploads.upload_chunk uc
    WHERE uc.session_id = p_session_id;

    IF v_chunk_count <> v_sess.total_chunks OR v_chunk_sum <> v_sess.total_bytes THEN
        RAISE EXCEPTION 'INCOMPLETE_CHUNKS' USING ERRCODE = '22023';
    END IF;

    SELECT pg_catalog.string_agg(uc.chunk_bytes, ''::bytea ORDER BY uc.chunk_index ASC)
    INTO v_assembled
    FROM mf_uploads.upload_chunk uc
    WHERE uc.session_id = p_session_id;

    IF v_assembled IS NULL OR pg_catalog.octet_length(v_assembled) <> v_sess.total_bytes THEN
        RAISE EXCEPTION 'INCOMPLETE_CHUNKS' USING ERRCODE = '22023';
    END IF;

    v_actual_sha := pg_catalog.encode(pg_catalog.sha256(v_assembled), 'hex');
    IF v_sess.expected_sha256 IS NOT NULL AND v_actual_sha <> v_sess.expected_sha256 THEN
        RAISE EXCEPTION 'FILE_SHA256_MISMATCH' USING ERRCODE = '22023';
    END IF;

    UPDATE mf_identity.account
    SET upload_bytes = upload_bytes + v_sess.total_bytes
    WHERE id = v_actor
      AND upload_bytes + v_sess.total_bytes <= 10485760;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'QUOTA_EXCEEDED' USING ERRCODE = 'P0001';
    END IF;

    v_media_id := pg_catalog.gen_random_uuid();

    INSERT INTO mf_uploads.media_object (
        id, owner_id, bucket, object_key, original_sha256,
        scan_status, metadata_stripped, byte_size,
        upload_session_id, media_kind, mime_type, quarantine_bytes
    ) VALUES (
        v_media_id, v_actor, 'QUARANTINE',
        'm7/' || v_actor::text || '/' || v_media_id::text,
        v_actual_sha,
        'PENDING_SCAN', false, v_sess.total_bytes,
        p_session_id, v_sess.media_kind, v_sess.mime_type, v_assembled
    );

    INSERT INTO mf_uploads.media_metadata (
        media_id, owner_id, alt_text, focal_x, focal_y,
        is_public_mass_video, media_kind, mime_type, filename,
        byte_size, scan_status, processing_status, extraction_status
    ) VALUES (
        v_media_id, v_actor, v_sess.alt_text, v_sess.focal_x, v_sess.focal_y,
        false, v_sess.media_kind, v_sess.mime_type, v_sess.filename,
        v_sess.total_bytes, 'PENDING_SCAN', 'QUEUED', 'NONE'
    );

    DELETE FROM mf_uploads.upload_chunk WHERE session_id = p_session_id;

    UPDATE mf_uploads.upload_session
    SET status = 'COMPLETED',
        media_id = v_media_id,
        assembled_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_session_id;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'sessionId', p_session_id,
        'mediaId', v_media_id,
        'scanStatus', 'PENDING_SCAN',
        'processingStatus', 'QUEUED',
        'sha256', v_actual_sha
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.assemble_upload_session(uuid) FROM PUBLIC;

-- 2.5 mf_auth RPC: abort_upload_session
CREATE OR REPLACE FUNCTION mf_uploads.abort_upload_session(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_sess mf_uploads.upload_session;
BEGIN
    IF p_session_id IS NULL THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_sess
    FROM mf_uploads.upload_session s
    WHERE s.id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SESSION_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_sess.owner_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_sess.status = 'COMPLETED' THEN
        RAISE EXCEPTION 'SESSION_NOT_OPEN' USING ERRCODE = '22023';
    END IF;

    DELETE FROM mf_uploads.upload_chunk WHERE session_id = p_session_id;

    UPDATE mf_uploads.upload_session
    SET status = 'ABORTED',
        received_bytes = 0,
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_session_id;

    RETURN pg_catalog.jsonb_build_object(
        'ok', true,
        'sessionId', p_session_id,
        'status', 'ABORTED'
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.abort_upload_session(uuid) FROM PUBLIC;

-- 2.6 mf_auth RPC: list_my_media
CREATE OR REPLACE FUNCTION mf_uploads.list_my_media(
    p_limit integer DEFAULT 30,
    p_cursor timestamptz DEFAULT NULL,
    p_kind text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_limit integer := greatest(1, least(coalesce(p_limit, 30), 100));
    v_kind text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_kind, ''))), '');
    v_items jsonb := '[]'::jsonb;
    v_next_cursor timestamptz := NULL;
    v_count integer := 0;
    v_row mf_uploads.media_metadata;
BEGIN
    IF v_kind IS NOT NULL AND v_kind NOT IN ('image', 'document', 'video_preview') THEN
        RAISE EXCEPTION 'INVALID_MEDIA_KIND' USING ERRCODE = '22023';
    END IF;

    FOR v_row IN
        SELECT mm.*
        FROM mf_uploads.media_metadata mm
        WHERE mm.owner_id = v_actor
          AND (p_cursor IS NULL OR mm.created_at < p_cursor)
          AND (v_kind IS NULL OR mm.media_kind = v_kind)
        ORDER BY mm.created_at DESC, mm.media_id DESC
        LIMIT v_limit + 1
    LOOP
        v_count := v_count + 1;
        IF v_count <= v_limit THEN
            v_items := v_items || pg_catalog.jsonb_build_array(mf_uploads.serialize_media_metadata(v_row));
            v_next_cursor := v_row.created_at;
        END IF;
    END LOOP;

    IF v_count <= v_limit THEN
        v_next_cursor := NULL;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'items', v_items,
        'nextCursor', v_next_cursor
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.list_my_media(integer, timestamptz, text) FROM PUBLIC;

-- 2.7 mf_auth RPC: get_media_detail (owner or cleared public attachment)
CREATE OR REPLACE FUNCTION mf_uploads.get_media_detail(p_media_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_mm mf_uploads.media_metadata;
    v_scan_status text;
    v_visible boolean := false;
BEGIN
    IF p_media_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT mm.*
    INTO v_mm
    FROM mf_uploads.media_metadata mm
    JOIN mf_uploads.media_object mo ON mo.id = mm.media_id
    WHERE mm.media_id = p_media_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF v_viewer IS NOT NULL AND v_mm.owner_id = v_viewer THEN
        v_visible := true;
    ELSE
        SELECT mo.scan_status INTO v_scan_status
        FROM mf_uploads.media_object mo
        WHERE mo.id = p_media_id;

        IF v_scan_status = 'CLEARED' THEN
            v_visible := EXISTS (
                SELECT 1
                FROM mf_community.feed_post_attachment fpa
                WHERE fpa.media_id = p_media_id
                  AND mf_community.is_feed_post_visible(fpa.post_id, v_viewer)
            ) OR EXISTS (
                SELECT 1
                FROM mf_community.article a
                WHERE a.cover_media_id = p_media_id
                  AND (
                      (
                          a.status IN ('PUBLISHED', 'UNLISTED')
                          AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, v_viewer))
                      )
                      OR (
                          v_viewer IS NOT NULL
                          AND (a.author_id = v_viewer OR mf_community.is_accepted_coauthor(a.id, v_viewer))
                      )
                  )
            );
        END IF;
    END IF;

    IF NOT v_visible THEN
        RETURN NULL;
    END IF;

    RETURN mf_uploads.serialize_media_metadata(v_mm);
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.get_media_detail(uuid) FROM PUBLIC;

-- 2.8 mf_auth RPC: get_cleared_media_preview
CREATE OR REPLACE FUNCTION mf_uploads.get_cleared_media_preview(p_media_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_mo mf_uploads.media_object;
    v_visible boolean := false;
BEGIN
    IF p_media_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = p_media_id
      AND mo.scan_status = 'CLEARED'
      AND mo.metadata_stripped = true
      AND mo.derivative_bytes IS NOT NULL;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF v_viewer IS NOT NULL AND v_mo.owner_id = v_viewer THEN
        v_visible := true;
    ELSE
        v_visible := EXISTS (
            SELECT 1
            FROM mf_community.feed_post_attachment fpa
            WHERE fpa.media_id = p_media_id
              AND mf_community.is_feed_post_visible(fpa.post_id, v_viewer)
        ) OR EXISTS (
            SELECT 1
            FROM mf_community.article a
            WHERE a.cover_media_id = p_media_id
              AND (
                  (
                      a.status IN ('PUBLISHED', 'UNLISTED')
                      AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(a.author_id, v_viewer))
                  )
                  OR (
                      v_viewer IS NOT NULL
                      AND (a.author_id = v_viewer OR mf_community.is_accepted_coauthor(a.id, v_viewer))
                  )
              )
        );
    END IF;

    IF NOT v_visible THEN
        RETURN NULL;
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'mediaId', v_mo.id,
        'mimeType', 'image/png',
        'derivativeBase64', pg_catalog.replace(pg_catalog.encode(v_mo.derivative_bytes, 'base64'), E'\n', '')
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.get_cleared_media_preview(uuid) FROM PUBLIC;

-- 2.9 mf_auth RPC: update_media_metadata
CREATE OR REPLACE FUNCTION mf_uploads.update_media_metadata(
    p_media_id uuid,
    p_alt_text text,
    p_focal_x real,
    p_focal_y real
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_mm mf_uploads.media_metadata;
    v_updated mf_uploads.media_metadata;
BEGIN
    IF p_media_id IS NULL THEN
        RAISE EXCEPTION 'MEDIA_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF p_alt_text IS NOT NULL AND pg_catalog.char_length(p_alt_text) > 2000 THEN
        RAISE EXCEPTION 'INVALID_ALT_TEXT' USING ERRCODE = '22023';
    END IF;
    IF p_focal_x IS NOT NULL AND (p_focal_x < -1.0 OR p_focal_x > 1.0) THEN
        RAISE EXCEPTION 'INVALID_FOCAL_POINT' USING ERRCODE = '22023';
    END IF;
    IF p_focal_y IS NOT NULL AND (p_focal_y < -1.0 OR p_focal_y > 1.0) THEN
        RAISE EXCEPTION 'INVALID_FOCAL_POINT' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_mm
    FROM mf_uploads.media_metadata mm
    WHERE mm.media_id = p_media_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'MEDIA_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_mm.owner_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    UPDATE mf_uploads.media_metadata
    SET alt_text = coalesce(p_alt_text, alt_text),
        focal_x = coalesce(p_focal_x, focal_x),
        focal_y = coalesce(p_focal_y, focal_y),
        updated_at = pg_catalog.clock_timestamp()
    WHERE media_id = p_media_id
    RETURNING * INTO v_updated;

    RETURN mf_uploads.serialize_media_metadata(v_updated);
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.update_media_metadata(uuid, text, real, real) FROM PUBLIC;

-- 2.10 mf_auth RPC: delete_my_media
CREATE OR REPLACE FUNCTION mf_uploads.delete_my_media(p_media_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := mf_uploads.require_media_actor();
    v_mo mf_uploads.media_object;
BEGIN
    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = p_media_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;
    IF v_mo.owner_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    DELETE FROM mf_community.feed_post_attachment
    WHERE media_id = p_media_id
      AND portfolio_item_id IS NULL;

    DELETE FROM mf_uploads.media_object
    WHERE id = p_media_id;

    UPDATE mf_identity.account
    SET upload_bytes = greatest(0, upload_bytes - v_mo.byte_size)
    WHERE id = v_actor;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.delete_my_media(uuid) FROM PUBLIC;

-- 2.11 mf_auth RPC: assert_media_attachable
CREATE OR REPLACE FUNCTION mf_uploads.assert_media_attachable(p_media_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_actor uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_mo mf_uploads.media_object;
    v_mm mf_uploads.media_metadata;
BEGIN
    IF v_actor IS NULL OR p_media_id IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = p_media_id;

    IF NOT FOUND OR v_mo.owner_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF v_mo.scan_status IN (
        'QUARANTINED_MALWARE',
        'REJECTED_TYPE_MISMATCH',
        'INTEGRITY_MISMATCH',
        'REJECTED_UNSUPPORTED_FORMAT',
        'REJECTED_DECODE',
        'REJECTED_VIDEO_BOUNDS'
    ) THEN
        RAISE EXCEPTION 'MEDIA_QUARANTINED' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_mm
    FROM mf_uploads.media_metadata mm
    WHERE mm.media_id = p_media_id;

    RETURN pg_catalog.jsonb_build_object(
        'mediaId', v_mo.id,
        'ownerId', v_mo.owner_id,
        'scanStatus', v_mo.scan_status,
        'processingStatus', coalesce(v_mm.processing_status, CASE WHEN v_mo.scan_status = 'CLEARED' THEN 'COMPLETE' ELSE 'QUEUED' END),
        'mediaKind', coalesce(v_mm.media_kind, v_mo.media_kind, 'image'),
        'mimeType', coalesce(v_mm.mime_type, v_mo.mime_type, 'image/png'),
        'blurhash', v_mm.blurhash,
        'dominantColor', v_mm.dominant_color,
        'width', v_mm.width,
        'height', v_mm.height,
        'focalX', coalesce(v_mm.focal_x, 0.0),
        'focalY', coalesce(v_mm.focal_y, 0.0),
        'altText', coalesce(v_mm.alt_text, '')
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.assert_media_attachable(uuid) FROM PUBLIC;

-- 2.12 mf_auth RPC: mf_community.get_attachment_media_metadata
CREATE OR REPLACE FUNCTION mf_community.get_attachment_media_metadata(p_attachment_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_fpa mf_community.feed_post_attachment;
    v_mo mf_uploads.media_object;
    v_mm mf_uploads.media_metadata;
BEGIN
    IF p_attachment_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_fpa
    FROM mf_community.feed_post_attachment fpa
    WHERE fpa.id = p_attachment_id;

    IF NOT FOUND OR v_fpa.media_id IS NULL THEN
        RETURN NULL;
    END IF;

    IF NOT mf_community.is_feed_post_visible(v_fpa.post_id, v_viewer) THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = v_fpa.media_id
      AND mo.owner_id = v_fpa.author_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_mm
    FROM mf_uploads.media_metadata mm
    WHERE mm.media_id = v_mo.id;

    IF v_mo.scan_status = 'CLEARED' THEN
        RETURN pg_catalog.jsonb_build_object(
            'blurhash', v_mm.blurhash,
            'dominantColor', v_mm.dominant_color,
            'width', v_mm.width,
            'height', v_mm.height,
            'aspectRatio', v_mm.aspect_ratio,
            'focalX', coalesce(v_mm.focal_x, 0.0),
            'focalY', coalesce(v_mm.focal_y, 0.0),
            'mediaKind', coalesce(v_mm.media_kind, v_mo.media_kind, 'image'),
            'mimeType', coalesce(v_mm.mime_type, v_mo.mime_type, 'image/png'),
            'scanStatus', v_mo.scan_status,
            'processingStatus', coalesce(v_mm.processing_status, 'COMPLETE'),
            'extractionStatus', coalesce(v_mm.extraction_status, 'NONE'),
            'extractedTextPreview', pg_catalog.left(coalesce(v_mm.extracted_text, ''), 300)
        );
    END IF;

    RETURN pg_catalog.jsonb_build_object(
        'blurhash', NULL,
        'dominantColor', NULL,
        'width', NULL,
        'height', NULL,
        'aspectRatio', NULL,
        'focalX', 0.0,
        'focalY', 0.0,
        'mediaKind', coalesce(v_mm.media_kind, v_mo.media_kind, 'image'),
        'mimeType', coalesce(v_mm.mime_type, v_mo.mime_type, 'image/png'),
        'scanStatus', v_mo.scan_status,
        'processingStatus', coalesce(v_mm.processing_status, CASE WHEN v_mo.scan_status = 'PENDING_SCAN' THEN 'QUEUED' ELSE 'FAILED' END),
        'extractionStatus', 'NONE',
        'extractedTextPreview', ''
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_community.get_attachment_media_metadata(uuid) FROM PUBLIC;

-- 2.13 mf_auth RPC: mf_community.get_article_cover_media
CREATE OR REPLACE FUNCTION mf_community.get_article_cover_media(p_article_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_viewer uuid := NULLIF(pg_catalog.current_setting('manfund.account_id', true), '')::uuid;
    v_art mf_community.article;
    v_mo mf_uploads.media_object;
    v_mm mf_uploads.media_metadata;
BEGIN
    IF p_article_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_art
    FROM mf_community.article a
    WHERE a.id = p_article_id;

    IF NOT FOUND OR v_art.cover_media_id IS NULL THEN
        RETURN NULL;
    END IF;

    IF NOT (
        (
            v_art.status IN ('PUBLISHED', 'UNLISTED')
            AND (v_viewer IS NULL OR NOT mf_community.is_author_blocked_for_viewer(v_art.author_id, v_viewer))
        )
        OR (
            v_viewer IS NOT NULL
            AND (v_art.author_id = v_viewer OR mf_community.is_accepted_coauthor(v_art.id, v_viewer))
        )
    ) THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = v_art.cover_media_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF v_mo.scan_status = 'CLEARED' THEN
        SELECT * INTO v_mm
        FROM mf_uploads.media_metadata mm
        WHERE mm.media_id = v_mo.id;

        RETURN pg_catalog.jsonb_build_object(
            'mediaId', v_mo.id,
            'scanStatus', 'CLEARED',
            'blurhash', v_mm.blurhash,
            'dominantColor', v_mm.dominant_color,
            'width', v_mm.width,
            'height', v_mm.height,
            'aspectRatio', v_mm.aspect_ratio,
            'focalX', coalesce(v_mm.focal_x, 0.0),
            'focalY', coalesce(v_mm.focal_y, 0.0),
            'altText', coalesce(v_mm.alt_text, ''),
            'previewUrl', '/api/proxy/media/preview?mediaId=' || v_mo.id::text
        );
    ELSIF v_mo.scan_status = 'PENDING_SCAN' THEN
        RETURN pg_catalog.jsonb_build_object(
            'mediaId', v_mo.id,
            'scanStatus', 'PENDING_SCAN',
            'previewUrl', NULL
        );
    END IF;

    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_community.get_article_cover_media(uuid) FROM PUBLIC;

-- ============================================================================
-- 3. mf_processor-Only Worker RPCs
-- ============================================================================

-- 3.1 claim_next_rich_media
CREATE OR REPLACE FUNCTION mf_uploads.claim_next_rich_media()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_mo mf_uploads.media_object;
    v_mm mf_uploads.media_metadata;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT mo.* INTO v_mo
    FROM mf_uploads.media_object mo
    JOIN mf_uploads.media_metadata mm ON mm.media_id = mo.id
    WHERE mo.scan_status = 'PENDING_SCAN'
      AND mo.upload_session_id IS NOT NULL
      AND mo.quarantine_bytes IS NOT NULL
      AND mm.processing_status = 'QUEUED'
    ORDER BY mo.created_at ASC, mo.id ASC
    FOR UPDATE OF mo, mm SKIP LOCKED
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE mf_uploads.media_metadata
    SET processing_status = 'PROCESSING',
        updated_at = pg_catalog.clock_timestamp()
    WHERE media_id = v_mo.id
    RETURNING * INTO v_mm;

    RETURN pg_catalog.jsonb_build_object(
        'mediaId', v_mo.id,
        'ownerId', v_mo.owner_id,
        'filename', v_mm.filename,
        'mimeType', coalesce(v_mm.mime_type, v_mo.mime_type),
        'mediaKind', coalesce(v_mm.media_kind, v_mo.media_kind),
        'originalSha256', v_mo.original_sha256,
        'byteSize', v_mo.byte_size,
        'quarantineBytesBase64', pg_catalog.replace(pg_catalog.encode(v_mo.quarantine_bytes, 'base64'), E'\n', '')
    );
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.claim_next_rich_media() FROM PUBLIC;

-- 3.2 complete_rich_media
CREATE OR REPLACE FUNCTION mf_uploads.complete_rich_media(
    p_media_id uuid,
    p_scan_status text,
    p_processing_status text,
    p_derivative_bytes bytea,
    p_derivative_sha256 text,
    p_blurhash text,
    p_dominant_color text,
    p_width integer,
    p_height integer,
    p_aspect_ratio real,
    p_duration_ms integer,
    p_video_codec text,
    p_audio_codec text,
    p_frame_rate real,
    p_extracted_text text,
    p_extraction_status text,
    p_page_count integer,
    p_processing_error text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_mo mf_uploads.media_object;
    v_cleared boolean := (p_scan_status = 'CLEARED');
    v_has_deriv boolean := (p_scan_status = 'CLEARED' AND p_derivative_bytes IS NOT NULL);
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_media_id IS NULL THEN
        RETURN false;
    END IF;

    IF p_scan_status NOT IN (
        'CLEARED',
        'REJECTED_TYPE_MISMATCH',
        'QUARANTINED_MALWARE',
        'INTEGRITY_MISMATCH',
        'REJECTED_UNSUPPORTED_FORMAT',
        'REJECTED_DECODE',
        'REJECTED_VIDEO_BOUNDS'
    ) THEN
        RAISE EXCEPTION 'INVALID_SCAN_STATUS' USING ERRCODE = '22023';
    END IF;

    IF p_processing_status NOT IN ('COMPLETE', 'FAILED', 'BLOCKED_MALWARE') THEN
        RAISE EXCEPTION 'INVALID_PROCESSING_STATUS' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_mo
    FROM mf_uploads.media_object mo
    WHERE mo.id = p_media_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    UPDATE mf_uploads.media_object
    SET scan_status = p_scan_status,
        bucket = CASE WHEN v_cleared THEN 'CLEARED' ELSE 'QUARANTINE' END,
        derivative_bytes = CASE WHEN v_has_deriv THEN p_derivative_bytes ELSE NULL END,
        derivative_sha256 = CASE WHEN v_has_deriv THEN p_derivative_sha256 ELSE NULL END,
        metadata_stripped = v_has_deriv,
        quarantine_bytes = CASE
            WHEN p_scan_status IN (
                'CLEARED',
                'REJECTED_TYPE_MISMATCH',
                'REJECTED_UNSUPPORTED_FORMAT',
                'REJECTED_DECODE',
                'REJECTED_VIDEO_BOUNDS'
            ) THEN NULL
            ELSE quarantine_bytes
        END
    WHERE id = p_media_id;

    UPDATE mf_uploads.media_metadata
    SET scan_status = p_scan_status,
        processing_status = p_processing_status,
        processing_error = p_processing_error,
        blurhash = CASE WHEN v_cleared THEN p_blurhash ELSE NULL END,
        dominant_color = CASE WHEN v_cleared THEN p_dominant_color ELSE NULL END,
        width = CASE WHEN v_cleared THEN p_width ELSE NULL END,
        height = CASE WHEN v_cleared THEN p_height ELSE NULL END,
        aspect_ratio = CASE WHEN v_cleared THEN p_aspect_ratio ELSE NULL END,
        duration_ms = CASE WHEN v_cleared THEN p_duration_ms ELSE NULL END,
        video_codec = CASE WHEN v_cleared THEN p_video_codec ELSE NULL END,
        audio_codec = CASE WHEN v_cleared THEN p_audio_codec ELSE NULL END,
        frame_rate = CASE WHEN v_cleared THEN p_frame_rate ELSE NULL END,
        extracted_text = CASE WHEN v_cleared THEN coalesce(p_extracted_text, '') ELSE '' END,
        extraction_status = CASE
            WHEN v_cleared THEN coalesce(p_extraction_status, 'NONE')
            WHEN p_extraction_status = 'FAILED' THEN 'FAILED'
            ELSE 'NONE'
        END,
        page_count = CASE WHEN v_cleared THEN p_page_count ELSE NULL END,
        processed_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    WHERE media_id = p_media_id;

    RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.complete_rich_media(uuid, text, text, bytea, text, text, text, integer, integer, real, integer, text, text, real, text, text, integer, text) FROM PUBLIC;

-- 3.3 requeue_stale_rich_media
CREATE OR REPLACE FUNCTION mf_uploads.requeue_stale_rich_media()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_count integer := 0;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    WITH stale AS (
        SELECT mm.media_id
        FROM mf_uploads.media_metadata mm
        JOIN mf_uploads.media_object mo ON mo.id = mm.media_id
        WHERE mm.processing_status = 'PROCESSING'
          AND mm.updated_at <= pg_catalog.clock_timestamp() - interval '5 minutes'
          AND mo.scan_status = 'PENDING_SCAN'
          AND mo.quarantine_bytes IS NOT NULL
        FOR UPDATE OF mm SKIP LOCKED
    )
    UPDATE mf_uploads.media_metadata mm
    SET processing_status = 'QUEUED',
        updated_at = pg_catalog.clock_timestamp()
    FROM stale
    WHERE mm.media_id = stale.media_id;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END $fn$;
REVOKE ALL ON FUNCTION mf_uploads.requeue_stale_rich_media() FROM PUBLIC;

-- ============================================================================
-- 4. Realtime Hydration & NOTIFY Triggers (Preserving All M2-M6 Branches + M7)
-- ============================================================================

CREATE OR REPLACE FUNCTION mf_platform.hydrate_realtime_event(p_table text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_res jsonb;
BEGIN
    IF current_database() <> 'manfund_synthetic' OR session_user <> 'mf_processor' THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_table IS NULL OR p_id IS NULL THEN
        RETURN NULL;
    END IF;

    IF p_table = 'mf_community.channel_post' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', cp.id,
            'seq', cp.seq,
            'channelId', cp.channel_id,
            'authorId', cp.author_id,
            'rootPostId', cp.root_post_id,
            'replyToPostId', cp.reply_to_post_id,
            'body', CASE
                WHEN cp.burned_at IS NOT NULL THEN '[BURNED]'
                WHEN (cp.burn_on_read OR cp.is_ephemeral) THEN '[BURN_ON_READ]'
                ELSE cp.body
            END,
            'burnedAt', cp.burned_at,
            'burnOnRead', cp.burn_on_read,
            'burnTtlSeconds', cp.burn_ttl_seconds,
            'revealedAt', cp.revealed_at,
            'burnExpiresAt', cp.burn_expires_at,
            'isPinned', cp.is_pinned,
            'priority', cp.priority,
            'revision', cp.revision,
            'createdAt', cp.created_at
        ) INTO v_res
        FROM mf_community.channel_post cp
        WHERE cp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.feed_post' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', fp.id,
                'authorId', fp.author_id,
                'postKind', fp.post_kind,
                'title', fp.title,
                'tags', pg_catalog.to_jsonb(fp.tags),
                'visibility', fp.visibility,
                'moderationState', fp.moderation_state,
                'replyToPostId', fp.reply_to_post_id,
                'rootPostId', fp.root_post_id,
                'threadPosition', fp.thread_position,
                'contentWarning', fp.content_warning,
                'language', fp.language,
                'hashtags', pg_catalog.to_jsonb(fp.hashtags),
                'mentionAccountIds', pg_catalog.to_jsonb(fp.mention_account_ids),
                'likeCount', fp.like_count,
                'repostCount', fp.repost_count,
                'quoteCount', fp.quote_count,
                'replyCount', fp.reply_count,
                'revision', fp.revision,
                'editedAt', fp.edited_at,
                'deletedAt', fp.deleted_at,
                'pollId', fp.poll_id,
                'createdAt', fp.created_at
            )
            || CASE
                WHEN fp.moderation_state <> 'VISIBLE' OR fp.deleted_at IS NOT NULL THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('body', fp.body)
               END
            || CASE
                WHEN fp.deleted_at IS NOT NULL OR fp.moderation_state <> 'VISIBLE'
                    THEN pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
                WHEN fp.visibility = 'PUBLIC'
                    THEN '{}'::jsonb
                WHEN fp.visibility = 'FOLLOWERS'
                    THEN pg_catalog.jsonb_build_object(
                        'recipientIds',
                        coalesce((
                            SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                            FROM (
                                SELECT fp.author_id AS acct_id
                                UNION
                                SELECT fe.follower_id AS acct_id
                                FROM mf_community.follow_edge fe
                                WHERE fe.target_id = fp.author_id
                            ) u
                        ), pg_catalog.jsonb_build_array(fp.author_id))
                    )
                WHEN fp.visibility = 'DIRECT'
                    THEN pg_catalog.jsonb_build_object(
                        'recipientIds',
                        coalesce((
                            SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                            FROM (
                                SELECT fp.author_id AS acct_id
                                UNION
                                SELECT m_id AS acct_id
                                FROM pg_catalog.unnest(fp.mention_account_ids) AS m_id
                            ) u
                        ), pg_catalog.jsonb_build_array(fp.author_id))
                    )
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
               END
        ) INTO v_res
        FROM mf_community.feed_post fp
        WHERE fp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.quote_post' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', qp.id,
                'quotingPostId', qp.quoting_post_id,
                'quotedPostId', qp.quoted_post_id,
                'consentStatus', qp.consent_status,
                'detachedAt', qp.detached_at
            )
            || CASE
                WHEN qing.visibility = 'PUBLIC' AND qing.moderation_state = 'VISIBLE' AND qing.deleted_at IS NULL
                    THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object(
                    'recipientIds',
                    coalesce((
                        SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                        FROM (
                            SELECT qp.author_id AS acct_id
                            UNION
                            SELECT qed.author_id AS acct_id
                        ) u
                        WHERE u.acct_id IS NOT NULL
                    ), pg_catalog.jsonb_build_array(qp.author_id))
                )
               END
        ) INTO v_res
        FROM mf_community.quote_post qp
        JOIN mf_community.feed_post qing ON qing.id = qp.quoting_post_id
        JOIN mf_community.feed_post qed ON qed.id = qp.quoted_post_id
        WHERE qp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.threadgate_policy' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'postId', tp.post_id,
                'ownerId', tp.owner_id,
                'replyScope', tp.reply_scope,
                'allowQuotes', tp.allow_quotes,
                'quoteApprovalMode', tp.quote_approval_mode,
                'hiddenReplyIds', pg_catalog.to_jsonb(tp.hidden_reply_ids)
            )
            || CASE
                WHEN fp.visibility = 'PUBLIC' AND fp.moderation_state = 'VISIBLE' AND fp.deleted_at IS NULL
                    THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(tp.owner_id))
               END
        ) INTO v_res
        FROM mf_community.threadgate_policy tp
        JOIN mf_community.feed_post fp ON fp.id = tp.post_id
        WHERE tp.post_id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.creative_poll' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'pollId', cp.id,
                'postId', cp.post_id,
                'closedAt', cp.closed_at,
                'closesAt', cp.closes_at
            )
            || CASE
                WHEN fp.id IS NOT NULL
                     AND (fp.visibility <> 'PUBLIC' OR fp.moderation_state <> 'VISIBLE' OR fp.deleted_at IS NOT NULL)
                    THEN pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
                ELSE '{}'::jsonb
               END
        ) INTO v_res
        FROM mf_community.creative_poll cp
        LEFT JOIN mf_community.feed_post fp ON fp.id = cp.post_id
        WHERE cp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.feed_like' OR p_table = 'mf_community.feed_repost' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'postId', fp.id,
                'likeCount', fp.like_count,
                'repostCount', fp.repost_count
            )
            || CASE
                WHEN fp.visibility = 'PUBLIC' AND fp.moderation_state = 'VISIBLE' AND fp.deleted_at IS NULL
                    THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(fp.author_id))
               END
        ) INTO v_res
        FROM mf_community.feed_post fp
        WHERE fp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.post_comment' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', c.id,
            'postId', c.post_id,
            'authorId', c.author_id,
            'body', c.body,
            'isAcceptedAnswer', c.is_accepted_answer,
            'recipientIds', CASE
                WHEN p.visibility = 'PUBLIC' AND p.moderation_state = 'VISIBLE' THEN NULL
                WHEN p.author_id = c.author_id THEN pg_catalog.jsonb_build_array(c.author_id)
                ELSE pg_catalog.jsonb_build_array(p.author_id, c.author_id)
            END,
            'createdAt', c.created_at
        ) INTO v_res
        FROM mf_community.post_comment c
        JOIN mf_community.feed_post p ON p.id = c.post_id
        WHERE c.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.dm_message' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', dm.id,
            'threadId', dm.thread_id,
            'senderId', dm.sender_id,
            'body', dm.body,
            'recipientIds', pg_catalog.jsonb_build_array(t.initiator_id, t.recipient_id),
            'createdAt', dm.created_at
        ) INTO v_res
        FROM mf_community.dm_message dm
        JOIN mf_community.dm_thread t ON t.id = dm.thread_id
        WHERE dm.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_hiring.inquiry_message' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', im.id,
            'applicationId', im.application_id,
            'senderId', im.sender_id,
            'ownerId', im.owner_id,
            'applicantId', im.applicant_id,
            'body', im.body,
            'recipientIds', coalesce((
                SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                FROM (
                    SELECT im.owner_id AS acct_id
                    UNION
                    SELECT im.applicant_id AS acct_id
                    UNION
                    SELECT d.delegate_id AS acct_id
                    FROM mf_hiring.application a
                    JOIN mf_hiring.project_delegate d ON d.project_id = a.project_id
                    WHERE a.id = im.application_id
                      AND d.scope = 'INBOX_RESPONDER'
                      AND d.revoked_at IS NULL
                      AND d.starts_at <= pg_catalog.clock_timestamp()
                      AND d.expires_at > pg_catalog.clock_timestamp()
                ) u
            ), '[]'::jsonb),
            'createdAt', im.created_at
        ) INTO v_res
        FROM mf_hiring.inquiry_message im
        WHERE im.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_hiring.notification_inbox' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', ni.id,
            'recipientId', ni.recipient_id,
            'eventType', ni.event_type,
            'title', ni.title,
            'summary', ni.summary,
            'resourceRef', ni.resource_ref,
            'readAt', ni.read_at,
            'recipientIds', pg_catalog.jsonb_build_array(ni.recipient_id),
            'createdAt', ni.created_at
        ) INTO v_res
        FROM mf_hiring.notification_inbox ni
        WHERE ni.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.workspace_channel' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', wc.id,
            'slug', wc.slug,
            'displayName', wc.display_name,
            'channelType', wc.channel_type,
            'creatorId', wc.creator_id,
            'purpose', wc.purpose,
            'discoverable', wc.discoverable,
            'archivedAt', wc.archived_at,
            'createdAt', wc.created_at,
            'updatedAt', wc.updated_at
        ) INTO v_res
        FROM mf_community.workspace_channel wc
        WHERE wc.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.account_presence' THEN
        SELECT pg_catalog.jsonb_build_object(
            'accountId', ap.account_id,
            'status', ap.status,
            'customText', ap.custom_text,
            'updatedAt', ap.updated_at
        ) INTO v_res
        FROM mf_community.account_presence ap
        WHERE ap.account_id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.post_reaction' THEN
        SELECT pg_catalog.jsonb_build_object(
            'postId', cp.id,
            'channelId', cp.channel_id
        ) INTO v_res
        FROM mf_community.channel_post cp
        WHERE cp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.channel_bookmark' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', cb.id,
            'channelId', cb.channel_id,
            'displayName', cb.display_name,
            'url', cb.url,
            'emoji', cb.emoji,
            'sortOrder', cb.sort_order,
            'bookmarkType', cb.bookmark_type,
            'createdBy', cb.created_by,
            'createdAt', cb.created_at,
            'updatedAt', cb.updated_at
        ) INTO v_res
        FROM mf_community.channel_bookmark cb
        WHERE cb.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.channel_join_request' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', jr.id,
            'channelId', jr.channel_id,
            'requesterId', jr.requester_id,
            'status', jr.status,
            'decidedBy', jr.decided_by,
            'createdAt', jr.created_at,
            'recipientIds', coalesce((
                SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                FROM (
                    SELECT jr.requester_id AS acct_id
                    UNION
                    SELECT cm.account_id AS acct_id
                    FROM mf_community.channel_member cm
                    WHERE cm.channel_id = jr.channel_id AND cm.role IN ('owner', 'admin')
                    UNION
                    SELECT wc.creator_id AS acct_id
                    FROM mf_community.workspace_channel wc
                    WHERE wc.id = jr.channel_id
                ) u
            ), pg_catalog.jsonb_build_array(jr.requester_id))
        ) INTO v_res
        FROM mf_community.channel_join_request jr
        WHERE jr.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.post_acknowledgement' THEN
        SELECT pg_catalog.jsonb_build_object(
            'postId', cp.id,
            'channelId', cp.channel_id
        ) INTO v_res
        FROM mf_community.channel_post cp
        WHERE cp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.server_draft' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', sd.id,
            'ownerId', sd.owner_id,
            'scope', sd.scope,
            'targetId', sd.target_id,
            'rootPostId', sd.root_post_id,
            'payload', sd.payload,
            'version', sd.version,
            'connectionId', sd.connection_id,
            'updatedAt', sd.updated_at,
            'recipientIds', pg_catalog.jsonb_build_array(sd.owner_id)
        ) INTO v_res
        FROM mf_community.server_draft sd
        WHERE sd.id = p_id;
        RETURN v_res;

    -- M5 Publishing Tables
    ELSIF p_table = 'mf_community.article' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', a.id,
                'authorId', a.author_id,
                'seriesId', a.series_id,
                'organizationId', a.organization_id,
                'subcommunityId', a.subcommunity_id,
                'slug', a.slug,
                'title', a.title,
                'summary', a.summary,
                'tags', pg_catalog.to_jsonb(a.tags),
                'canonicalUrl', a.canonical_url,
                'coverImageUrl', a.cover_image_url,
                'coverMediaId', a.cover_media_id,
                'aiDisclosureLevel', a.ai_disclosure_level,
                'status', a.status,
                'readingTimeMinutes', a.reading_time_minutes,
                'wordCount', a.word_count,
                'seriesPosition', a.series_position,
                'revision', a.revision,
                'publishedAt', a.published_at,
                'createdAt', a.created_at,
                'updatedAt', a.updated_at,
                'editedAt', a.edited_at
            )
            || CASE
                WHEN a.status = 'PUBLISHED' THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object(
                    'recipientIds',
                    coalesce((
                        SELECT pg_catalog.jsonb_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
                        FROM (
                            SELECT a.author_id AS acct_id
                            UNION
                            SELECT ac.coauthor_id AS acct_id
                            FROM mf_community.article_coauthor ac
                            WHERE ac.article_id = a.id
                              AND ac.status = 'ACCEPTED'
                        ) u
                    ), pg_catalog.jsonb_build_array(a.author_id))
                )
               END
        ) INTO v_res
        FROM mf_community.article a
        WHERE a.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.article_coauthor' THEN
        SELECT pg_catalog.jsonb_build_object(
            'articleId', a.id,
            'authorId', a.author_id,
            'coauthors', coalesce((
                SELECT pg_catalog.jsonb_agg(
                    pg_catalog.jsonb_build_object(
                        'coauthorId', ac.coauthor_id,
                        'status', ac.status
                    )
                    ORDER BY ac.created_at ASC, ac.coauthor_id ASC
                )
                FROM mf_community.article_coauthor ac
                WHERE ac.article_id = a.id
            ), '[]'::jsonb)
        ) INTO v_res
        FROM mf_community.article a
        WHERE a.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.article_context_note' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', cn.id,
                'articleId', cn.article_id,
                'authorId', cn.author_id,
                'noteText', cn.note_text,
                'noteKind', cn.note_kind,
                'status', cn.status,
                'moderatedBy', cn.moderated_by,
                'moderatedAt', cn.moderated_at,
                'createdAt', cn.created_at,
                'updatedAt', cn.updated_at
            )
            || CASE
                WHEN cn.status = 'PUBLISHED' AND a.status = 'PUBLISHED' THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object(
                    'recipientIds',
                    CASE
                        WHEN a.author_id <> cn.author_id
                            THEN pg_catalog.jsonb_build_array(a.author_id, cn.author_id)
                        ELSE pg_catalog.jsonb_build_array(cn.author_id)
                    END
                )
               END
        ) INTO v_res
        FROM mf_community.article_context_note cn
        JOIN mf_community.article a ON a.id = cn.article_id
        WHERE cn.id = p_id;
        RETURN v_res;

    -- M6 Discovery Tables
    ELSIF p_table = 'mf_community.starter_pack' THEN
        SELECT pg_catalog.jsonb_build_object(
            'id', sp.id,
            'creatorId', sp.creator_id,
            'slug', sp.slug,
            'title', sp.title,
            'description', sp.description,
            'memberAccountIds', pg_catalog.to_jsonb(sp.member_account_ids),
            'feedIds', pg_catalog.to_jsonb(sp.feed_ids),
            'bulkFollowCount', sp.bulk_follow_count,
            'createdAt', sp.created_at,
            'updatedAt', sp.updated_at
        ) INTO v_res
        FROM mf_community.starter_pack sp
        WHERE sp.id = p_id;
        RETURN v_res;

    ELSIF p_table = 'mf_community.curated_collection' THEN
        SELECT (
            pg_catalog.jsonb_build_object(
                'id', cc.id,
                'ownerId', cc.owner_id,
                'slug', cc.slug,
                'title', cc.title,
                'description', cc.description,
                'visibility', cc.visibility,
                'itemKind', cc.item_kind,
                'itemIds', pg_catalog.to_jsonb(cc.item_ids),
                'createdAt', cc.created_at,
                'updatedAt', cc.updated_at
            )
            || CASE
                WHEN cc.visibility = 'public' THEN '{}'::jsonb
                ELSE pg_catalog.jsonb_build_object('recipientIds', pg_catalog.jsonb_build_array(cc.owner_id))
               END
        ) INTO v_res
        FROM mf_community.curated_collection cc
        WHERE cc.id = p_id;
        RETURN v_res;

    -- M7 Rich Media Metadata (strictly owner-scoped)
    ELSIF p_table = 'mf_uploads.media_metadata' THEN
        SELECT pg_catalog.jsonb_build_object(
            'mediaId', mm.media_id,
            'ownerId', mm.owner_id,
            'scanStatus', mm.scan_status,
            'processingStatus', mm.processing_status,
            'processingError', mm.processing_error,
            'mediaKind', mm.media_kind,
            'mimeType', mm.mime_type,
            'blurhash', mm.blurhash,
            'dominantColor', mm.dominant_color,
            'width', mm.width,
            'height', mm.height,
            'aspectRatio', mm.aspect_ratio,
            'focalX', mm.focal_x,
            'focalY', mm.focal_y,
            'altText', mm.alt_text,
            'extractionStatus', mm.extraction_status,
            'extractedTextPreview', CASE
                WHEN mm.scan_status = 'CLEARED' THEN pg_catalog.left(coalesce(mm.extracted_text, ''), 300)
                ELSE ''
            END,
            'pageCount', mm.page_count,
            'recipientIds', pg_catalog.jsonb_build_array(mm.owner_id)
        ) INTO v_res
        FROM mf_uploads.media_metadata mm
        WHERE mm.media_id = p_id;
        RETURN v_res;
    END IF;

    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.hydrate_realtime_event(text, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION mf_platform.emit_realtime_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE
    v_rec jsonb;
    v_old jsonb;
    v_fq_table text := TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
    v_category text;
    v_event text;
    v_id uuid;
    v_channel_id uuid;
    v_thread_id uuid;
    v_root_post_id uuid;
    v_author_id uuid;
    v_connection_id text;
    v_recipient_ids uuid[];
    v_silent_refresh_ids uuid[];
    v_filter_context text;
    v_mandatory boolean := false;
    v_needs_hydration boolean := false;
    v_preview_text text;
    v_payload jsonb := '{}'::jsonb;
    v_envelope jsonb;
    v_text text;
    v_parent_author uuid;
    v_parent_vis text;
    v_parent_mod text;
    v_parent_del timestamptz;
    v_quoting_post_id uuid;
    v_quoted_post_id uuid;
    v_quoting_author uuid;
    v_quoting_vis text;
    v_quoting_mod text;
    v_quoting_del timestamptz;
    v_quoted_author uuid;
    v_poll_post_id uuid;
    v_article_author uuid;
    v_article_status text;
BEGIN
    v_rec := CASE WHEN TG_OP = 'DELETE' THEN pg_catalog.to_jsonb(OLD) ELSE pg_catalog.to_jsonb(NEW) END;
    v_old := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN pg_catalog.to_jsonb(OLD) ELSE NULL END;

    -- Category 1: post
    IF v_fq_table = 'mf_community.channel_post' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := (v_rec->>'channel_id')::uuid;
        v_root_post_id := nullif(v_rec->>'root_post_id', '')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_filter_context := 'feed';
        IF TG_OP = 'INSERT' THEN
            v_event := 'post.created';
        ELSIF TG_OP = 'DELETE' THEN
            v_event := 'post.deleted';
        ELSIF (v_old->>'burned_at') IS NULL AND (v_rec->>'burned_at') IS NOT NULL THEN
            v_event := 'post.burned';
        ELSE
            v_event := 'post.updated';
        END IF;
        IF TG_OP <> 'DELETE' THEN
            IF (v_rec->>'burned_at') IS NOT NULL THEN
                v_preview_text := '[BURNED]';
                v_needs_hydration := false;
            ELSIF coalesce((v_rec->>'burn_on_read')::boolean, false)
               OR coalesce((v_rec->>'is_ephemeral')::boolean, false) THEN
                v_preview_text := '[BURN_ON_READ]';
                v_needs_hydration := false;
            ELSE
                v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
                v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;
            END IF;
        END IF;

    ELSIF v_fq_table = 'mf_community.post_reaction' THEN
        v_category := 'post';
        v_event := CASE WHEN TG_OP = 'DELETE' THEN 'reaction.removed' ELSE 'reaction.added' END;
        v_id := (v_rec->>'post_id')::uuid;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_filter_context := 'feed';
        SELECT cp.channel_id, cp.root_post_id
        INTO v_channel_id, v_root_post_id
        FROM mf_community.channel_post cp
        WHERE cp.id = v_id;
        IF v_channel_id IS NULL THEN
            RETURN NULL;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'channelId', v_channel_id,
            'accountId', v_author_id,
            'emojiName', v_rec->>'emoji_name'
        );

    ELSIF v_fq_table = 'mf_community.post_acknowledgement' THEN
        v_category := 'post';
        v_event := 'post.acknowledged';
        v_id := (v_rec->>'post_id')::uuid;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_filter_context := 'feed';
        SELECT cp.channel_id, cp.root_post_id
        INTO v_channel_id, v_root_post_id
        FROM mf_community.channel_post cp
        WHERE cp.id = v_id;
        IF v_channel_id IS NULL THEN
            RETURN NULL;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'channelId', v_channel_id,
            'accountId', v_author_id,
            'acknowledged', (TG_OP <> 'DELETE')
        );

    ELSIF v_fq_table = 'mf_community.feed_post' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_root_post_id := nullif(v_rec->>'root_post_id', '')::uuid;
        v_filter_context := 'feed';
        IF TG_OP = 'INSERT' THEN
            v_event := 'post.created';
        ELSIF TG_OP = 'DELETE' THEN
            v_event := 'post.deleted';
        ELSIF (v_old->>'deleted_at') IS NULL AND (v_rec->>'deleted_at') IS NOT NULL THEN
            v_event := 'post.deleted';
        ELSE
            v_event := 'post.updated';
        END IF;

        IF nullif(v_rec->>'deleted_at', '') IS NOT NULL
           OR coalesce(v_rec->>'moderation_state', 'VISIBLE') <> 'VISIBLE' THEN
            v_recipient_ids := ARRAY[v_author_id];
        ELSIF coalesce(v_rec->>'visibility', 'PUBLIC') = 'PUBLIC' THEN
            v_recipient_ids := NULL;
        ELSIF v_rec->>'visibility' = 'FOLLOWERS' THEN
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT fe.follower_id AS acct_id
                FROM mf_community.follow_edge fe
                WHERE fe.target_id = v_author_id
            ) u;
        ELSIF v_rec->>'visibility' = 'DIRECT' THEN
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT m_txt::uuid AS acct_id
                FROM pg_catalog.jsonb_array_elements_text(coalesce(v_rec->'mention_account_ids', '[]'::jsonb)) AS m_txt
            ) u;
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;

        IF TG_OP <> 'DELETE' AND v_event <> 'post.deleted' THEN
            IF coalesce(v_rec->>'moderation_state', 'VISIBLE') = 'VISIBLE' THEN
                v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
                v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160 OR coalesce(v_rec->>'title', '') <> '';
            ELSE
                v_preview_text := NULL;
                v_needs_hydration := false;
            END IF;
        ELSE
            v_preview_text := NULL;
            v_needs_hydration := false;
        END IF;

    ELSIF v_fq_table = 'mf_community.quote_post' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_quoting_post_id := (v_rec->>'quoting_post_id')::uuid;
        v_quoted_post_id := (v_rec->>'quoted_post_id')::uuid;
        v_filter_context := 'feed';
        IF TG_OP <> 'DELETE' AND v_rec->>'consent_status' = 'DETACHED_BY_AUTHOR' THEN
            v_event := 'quote.detached';
            v_author_id := NULL;
        ELSIF TG_OP = 'INSERT' THEN
            v_event := 'quote.created';
            v_author_id := (v_rec->>'author_id')::uuid;
        ELSE
            v_event := 'quote.updated';
            v_author_id := (v_rec->>'author_id')::uuid;
        END IF;

        SELECT fp.author_id, fp.visibility, fp.moderation_state, fp.deleted_at
        INTO v_quoting_author, v_quoting_vis, v_quoting_mod, v_quoting_del
        FROM mf_community.feed_post fp
        WHERE fp.id = v_quoting_post_id;

        SELECT fp.author_id
        INTO v_quoted_author
        FROM mf_community.feed_post fp
        WHERE fp.id = v_quoted_post_id;

        IF v_quoting_vis = 'PUBLIC' AND v_quoting_mod = 'VISIBLE' AND v_quoting_del IS NULL THEN
            v_recipient_ids := NULL;
        ELSE
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT coalesce(v_quoting_author, (v_rec->>'author_id')::uuid) AS acct_id
                UNION
                SELECT v_quoted_author AS acct_id
            ) u
            WHERE u.acct_id IS NOT NULL;
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'quotingPostId', v_quoting_post_id,
            'quotedPostId', v_quoted_post_id,
            'consentStatus', v_rec->>'consent_status',
            'detachedAt', nullif(v_rec->>'detached_at', '')
        );

    ELSIF v_fq_table = 'mf_community.threadgate_policy' THEN
        v_category := 'post';
        v_event := 'threadgate.updated';
        v_id := (v_rec->>'post_id')::uuid;
        v_root_post_id := v_id;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_filter_context := 'feed';
        SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
        INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
        FROM mf_community.feed_post p
        WHERE p.id = v_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' AND v_parent_del IS NULL THEN
            v_recipient_ids := NULL;
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'ownerId', v_author_id,
            'replyScope', v_rec->>'reply_scope',
            'allowQuotes', (v_rec->>'allow_quotes')::boolean,
            'quoteApprovalMode', v_rec->>'quote_approval_mode',
            'hiddenReplyIds', coalesce(v_rec->'hidden_reply_ids', '[]'::jsonb)
        );

    ELSIF v_fq_table = 'mf_community.creative_poll' THEN
        v_category := 'post';
        v_event := 'poll.updated';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'creator_id')::uuid;
        v_poll_post_id := nullif(v_rec->>'post_id', '')::uuid;
        v_filter_context := 'feed';
        v_needs_hydration := false;
        IF v_poll_post_id IS NOT NULL THEN
            SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
            INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
            FROM mf_community.feed_post p
            WHERE p.id = v_poll_post_id;
            IF FOUND AND (v_parent_vis <> 'PUBLIC' OR v_parent_mod <> 'VISIBLE' OR v_parent_del IS NOT NULL) THEN
                v_recipient_ids := ARRAY[v_parent_author];
            END IF;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'pollId', v_id,
            'postId', v_poll_post_id
        );

    ELSIF v_fq_table IN ('mf_community.poll_vote', 'mf_community.poll_skip') THEN
        v_category := 'post';
        v_event := 'poll.updated';
        v_id := (v_rec->>'poll_id')::uuid;
        v_author_id := NULL;
        v_filter_context := 'feed';
        v_needs_hydration := false;
        SELECT cp.post_id
        INTO v_poll_post_id
        FROM mf_community.creative_poll cp
        WHERE cp.id = v_id;
        IF v_poll_post_id IS NOT NULL THEN
            SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
            INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
            FROM mf_community.feed_post p
            WHERE p.id = v_poll_post_id;
            IF FOUND AND (v_parent_vis <> 'PUBLIC' OR v_parent_mod <> 'VISIBLE' OR v_parent_del IS NOT NULL) THEN
                v_recipient_ids := ARRAY[v_parent_author];
            END IF;
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'pollId', v_id,
            'postId', v_poll_post_id
        );

    ELSIF v_fq_table IN ('mf_community.feed_like', 'mf_community.feed_repost') THEN
        v_category := 'post';
        v_event := CASE WHEN v_fq_table = 'mf_community.feed_like' THEN 'post.liked' ELSE 'post.reposted' END;
        v_id := (v_rec->>'post_id')::uuid;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_filter_context := 'feed';
        SELECT p.author_id, p.visibility, p.moderation_state, p.deleted_at
        INTO v_parent_author, v_parent_vis, v_parent_mod, v_parent_del
        FROM mf_community.feed_post p
        WHERE p.id = v_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' AND v_parent_del IS NULL THEN
            v_recipient_ids := NULL;
        ELSIF v_parent_author IS NOT NULL AND v_parent_author <> v_author_id THEN
            v_recipient_ids := ARRAY[v_parent_author, v_author_id];
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'postId', v_id,
            'accountId', v_author_id,
            'active', (TG_OP <> 'DELETE')
        );

    ELSIF v_fq_table = 'mf_community.post_comment' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_root_post_id := (v_rec->>'post_id')::uuid;
        v_filter_context := 'feed';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'post.commented' WHEN 'UPDATE' THEN 'post.comment_updated' ELSE 'post.comment_deleted' END;
        SELECT p.author_id, p.visibility, p.moderation_state
        INTO v_parent_author, v_parent_vis, v_parent_mod
        FROM mf_community.feed_post p
        WHERE p.id = v_root_post_id;
        IF v_parent_vis = 'PUBLIC' AND v_parent_mod = 'VISIBLE' THEN
            v_recipient_ids := NULL;
        ELSIF v_parent_author IS NOT NULL AND v_parent_author <> v_author_id THEN
            v_recipient_ids := ARRAY[v_parent_author, v_author_id];
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
            v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;
        END IF;

    -- M5 Publishing Events (strictly scoped recipientIds)
    ELSIF v_fq_table = 'mf_community.article' THEN
        v_category := 'post';
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_filter_context := 'feed';
        IF TG_OP = 'DELETE' THEN
            v_event := 'article.deleted';
        ELSIF v_rec->>'status' = 'PUBLISHED' AND (TG_OP = 'INSERT' OR coalesce(v_old->>'status', '') <> 'PUBLISHED') THEN
            v_event := 'article.published';
        ELSE
            v_event := 'article.updated';
        END IF;

        IF v_rec->>'status' = 'PUBLISHED' THEN
            v_recipient_ids := NULL;
        ELSE
            SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
            INTO v_recipient_ids
            FROM (
                SELECT v_author_id AS acct_id
                UNION
                SELECT ac.coauthor_id AS acct_id
                FROM mf_community.article_coauthor ac
                WHERE ac.article_id = v_id
                  AND ac.status = 'ACCEPTED'
            ) u;
            IF v_recipient_ids IS NULL THEN
                v_recipient_ids := ARRAY[v_author_id];
            END IF;
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'authorId', v_author_id,
            'slug', v_rec->>'slug',
            'title', v_rec->>'title',
            'status', v_rec->>'status',
            'seriesId', nullif(v_rec->>'series_id', '')::uuid,
            'organizationId', nullif(v_rec->>'organization_id', '')::uuid,
            'subcommunityId', nullif(v_rec->>'subcommunity_id', '')::uuid,
            'tags', coalesce(v_rec->'tags', '[]'::jsonb)
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', '') || ' ' || coalesce(v_rec->>'summary', ''), 160);
            v_needs_hydration := true;
        END IF;

    ELSIF v_fq_table = 'mf_community.article_coauthor' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'coauthor.invited' WHEN 'UPDATE' THEN 'coauthor.updated' ELSE 'coauthor.removed' END;
        v_id := (v_rec->>'article_id')::uuid;
        v_filter_context := 'feed';
        SELECT a.author_id
        INTO v_article_author
        FROM mf_community.article a
        WHERE a.id = v_id;

        IF TG_OP = 'INSERT' THEN
            v_author_id := coalesce(v_article_author, (v_rec->>'coauthor_id')::uuid);
        ELSE
            v_author_id := (v_rec->>'coauthor_id')::uuid;
        END IF;

        IF v_article_author IS NOT NULL AND v_article_author <> (v_rec->>'coauthor_id')::uuid THEN
            v_recipient_ids := ARRAY[v_article_author, (v_rec->>'coauthor_id')::uuid];
        ELSE
            v_recipient_ids := ARRAY[(v_rec->>'coauthor_id')::uuid];
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'articleId', v_id,
            'coauthorId', (v_rec->>'coauthor_id')::uuid,
            'status', v_rec->>'status'
        );

    ELSIF v_fq_table = 'mf_community.article_context_note' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'context_note.submitted' WHEN 'UPDATE' THEN 'context_note.updated' ELSE 'context_note.deleted' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'author_id')::uuid;
        v_filter_context := 'feed';
        SELECT a.author_id, a.status
        INTO v_article_author, v_article_status
        FROM mf_community.article a
        WHERE a.id = (v_rec->>'article_id')::uuid;

        IF TG_OP <> 'DELETE' AND v_rec->>'status' = 'PUBLISHED' AND v_article_status = 'PUBLISHED' THEN
            v_recipient_ids := NULL;
        ELSIF v_article_author IS NOT NULL AND v_article_author <> v_author_id THEN
            v_recipient_ids := ARRAY[v_article_author, v_author_id];
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;

        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'articleId', (v_rec->>'article_id')::uuid,
            'authorId', v_author_id,
            'noteKind', coalesce(v_rec->>'note_kind', 'CONTEXT'),
            'status', v_rec->>'status'
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'note_text', ''), 160);
            v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'note_text', '')) > 160;
        END IF;

    -- M6 Discovery Events (starter_pack public, curated_collection scoped by visibility)
    ELSIF v_fq_table = 'mf_community.starter_pack' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'starter_pack.created' WHEN 'UPDATE' THEN 'starter_pack.updated' ELSE 'starter_pack.deleted' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'creator_id')::uuid;
        v_filter_context := 'feed';
        v_recipient_ids := NULL;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'creatorId', v_author_id,
            'slug', v_rec->>'slug',
            'title', v_rec->>'title',
            'bulkFollowCount', coalesce((v_rec->>'bulk_follow_count')::integer, 0)
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', ''), 160);
            v_needs_hydration := true;
        END IF;

    ELSIF v_fq_table = 'mf_community.curated_collection' THEN
        v_category := 'post';
        v_event := CASE TG_OP WHEN 'INSERT' THEN 'collection.created' WHEN 'UPDATE' THEN 'collection.updated' ELSE 'collection.deleted' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_filter_context := 'feed';
        IF coalesce(v_rec->>'visibility', 'private') = 'public' THEN
            v_recipient_ids := NULL;
        ELSE
            v_recipient_ids := ARRAY[v_author_id];
        END IF;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'ownerId', v_author_id,
            'slug', v_rec->>'slug',
            'title', v_rec->>'title',
            'visibility', v_rec->>'visibility',
            'itemKind', coalesce(v_rec->>'item_kind', 'mixed')
        );
        IF TG_OP <> 'DELETE' THEN
            v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', ''), 160);
            v_needs_hydration := true;
        END IF;

    -- M7 Rich Media Metadata Events (media_id PK, strictly owner-scoped)
    ELSIF v_fq_table = 'mf_uploads.media_metadata' THEN
        v_category := 'media';
        v_id := (v_rec->>'media_id')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_recipient_ids := ARRAY[v_author_id];
        v_event := CASE
            WHEN TG_OP = 'INSERT' THEN 'media.queued'
            WHEN v_rec->>'processing_status' IN ('COMPLETE', 'FAILED', 'BLOCKED_MALWARE') THEN 'media.processed'
            ELSE 'media.updated'
        END;
        v_payload := pg_catalog.jsonb_build_object(
            'mediaId', v_id,
            'ownerId', v_author_id,
            'scanStatus', v_rec->>'scan_status',
            'processingStatus', v_rec->>'processing_status',
            'processingError', nullif(v_rec->>'processing_error', ''),
            'mediaKind', v_rec->>'media_kind',
            'mimeType', v_rec->>'mime_type',
            'blurhash', nullif(v_rec->>'blurhash', ''),
            'dominantColor', nullif(v_rec->>'dominant_color', ''),
            'width', nullif(v_rec->>'width', '')::integer,
            'height', nullif(v_rec->>'height', '')::integer,
            'focalX', nullif(v_rec->>'focal_x', '')::real,
            'focalY', nullif(v_rec->>'focal_y', '')::real,
            'extractionStatus', v_rec->>'extraction_status',
            'pageCount', nullif(v_rec->>'page_count', '')::integer
        );
        v_needs_hydration := (TG_OP <> 'DELETE');

    -- Category 2: DM
    ELSIF v_fq_table = 'mf_community.dm_message' THEN
        v_category := 'DM';
        v_event := 'dm.message';
        v_id := (v_rec->>'id')::uuid;
        v_thread_id := (v_rec->>'thread_id')::uuid;
        v_author_id := (v_rec->>'sender_id')::uuid;
        SELECT ARRAY[t.initiator_id, t.recipient_id]
        INTO v_recipient_ids
        FROM mf_community.dm_thread t
        WHERE t.id = v_thread_id;
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;

    ELSIF v_fq_table = 'mf_community.dm_thread' THEN
        v_category := 'DM';
        v_event := 'dm.thread_updated';
        v_id := (v_rec->>'id')::uuid;
        v_thread_id := v_id;
        v_recipient_ids := ARRAY[(v_rec->>'initiator_id')::uuid, (v_rec->>'recipient_id')::uuid];
        v_payload := pg_catalog.jsonb_build_object('threadId', v_id, 'status', v_rec->>'status');

    ELSIF v_fq_table = 'mf_hiring.inquiry_message' THEN
        v_category := 'DM';
        v_event := 'dm.inquiry';
        v_id := (v_rec->>'id')::uuid;
        v_thread_id := (v_rec->>'application_id')::uuid;
        v_author_id := (v_rec->>'sender_id')::uuid;
        SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
        INTO v_recipient_ids
        FROM (
            SELECT (v_rec->>'owner_id')::uuid AS acct_id
            UNION
            SELECT (v_rec->>'applicant_id')::uuid AS acct_id
            UNION
            SELECT d.delegate_id AS acct_id
            FROM mf_hiring.application a
            JOIN mf_hiring.project_delegate d ON d.project_id = a.project_id
            WHERE a.id = (v_rec->>'application_id')::uuid
              AND d.scope = 'INBOX_RESPONDER'
              AND d.revoked_at IS NULL
              AND d.starts_at <= pg_catalog.clock_timestamp()
              AND d.expires_at > pg_catalog.clock_timestamp()
        ) u;
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'body', ''), 160);
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'body', '')) > 160;

    -- Category 3: channel
    ELSIF v_fq_table = 'mf_community.workspace_channel' THEN
        v_category := 'channel';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'channel.created' ELSE 'channel.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_author_id := (v_rec->>'creator_id')::uuid;
        IF v_rec->>'channel_type' = 'public' THEN
            v_channel_id := NULL;
            v_recipient_ids := NULL;
        ELSE
            v_channel_id := v_id;
            IF TG_OP = 'INSERT' THEN
                v_recipient_ids := ARRAY[v_author_id];
            END IF;
        END IF;
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'display_name', ''), 160);
        v_payload := pg_catalog.jsonb_build_object(
            'channelId', v_id,
            'slug', v_rec->>'slug',
            'displayName', v_rec->>'display_name',
            'channelType', v_rec->>'channel_type'
        );
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'purpose', '')) > 0;

    ELSIF v_fq_table = 'mf_community.channel_member' THEN
        v_category := 'channel';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'channel.member_added' ELSE 'channel.member_removed' END;
        v_id := (v_rec->>'channel_id')::uuid;
        v_channel_id := v_id;
        v_author_id := (v_rec->>'account_id')::uuid;
        v_recipient_ids := ARRAY[v_author_id];
        v_payload := pg_catalog.jsonb_build_object('channelId', v_id, 'accountId', v_author_id);

    ELSIF v_fq_table = 'mf_community.channel_bookmark' THEN
        v_category := 'channel';
        v_event := 'bookmark.updated';
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := (v_rec->>'channel_id')::uuid;
        v_author_id := (v_rec->>'created_by')::uuid;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'channelId', v_channel_id,
            'displayName', v_rec->>'display_name',
            'url', v_rec->>'url',
            'emoji', coalesce(v_rec->>'emoji', ''),
            'sortOrder', coalesce((v_rec->>'sort_order')::integer, 0),
            'op', TG_OP
        );

    ELSIF v_fq_table = 'mf_community.channel_join_request' THEN
        v_category := 'channel';
        v_event := 'join_request.updated';
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := NULL;
        v_author_id := (v_rec->>'requester_id')::uuid;
        SELECT pg_catalog.array_agg(DISTINCT u.acct_id ORDER BY u.acct_id)
        INTO v_recipient_ids
        FROM (
            SELECT (v_rec->>'requester_id')::uuid AS acct_id
            UNION
            SELECT cm.account_id AS acct_id
            FROM mf_community.channel_member cm
            WHERE cm.channel_id = (v_rec->>'channel_id')::uuid
              AND cm.role IN ('owner', 'admin')
            UNION
            SELECT wc.creator_id AS acct_id
            FROM mf_community.workspace_channel wc
            WHERE wc.id = (v_rec->>'channel_id')::uuid
        ) u;
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'channelId', (v_rec->>'channel_id')::uuid,
            'requesterId', v_author_id,
            'status', v_rec->>'status',
            'decidedBy', nullif(v_rec->>'decided_by', '')::uuid,
            'op', TG_OP
        );

    ELSIF v_fq_table = 'mf_community.server_draft' THEN
        v_category := 'channel';
        v_event := CASE WHEN TG_OP = 'DELETE' THEN 'draft.deleted' ELSE 'draft.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_channel_id := NULL;
        v_root_post_id := nullif(v_rec->>'root_post_id', '')::uuid;
        v_author_id := (v_rec->>'owner_id')::uuid;
        v_recipient_ids := ARRAY[v_author_id];
        v_connection_id := pg_catalog.left(
            CASE
                WHEN TG_OP = 'DELETE' THEN NULLIF(pg_catalog.current_setting('manfund.connection_id', true), '')
                ELSE coalesce(
                    nullif(v_rec->>'connection_id', ''),
                    NULLIF(pg_catalog.current_setting('manfund.connection_id', true), '')
                )
            END,
            128
        );
        v_payload := pg_catalog.jsonb_build_object(
            'id', v_id,
            'scope', v_rec->>'scope',
            'targetId', nullif(v_rec->>'target_id', '')::uuid,
            'rootPostId', v_root_post_id,
            'version', (v_rec->>'version')::integer,
            'connectionId', v_connection_id
        );

    -- Category 4: notification
    ELSIF v_fq_table = 'mf_hiring.notification_inbox' THEN
        v_category := 'notification';
        v_event := CASE WHEN TG_OP = 'INSERT' THEN 'notification.created' ELSE 'notification.updated' END;
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'recipient_id')::uuid];
        v_mandatory := coalesce(v_rec->>'event_type', '') IN ('VAULT_SECURITY', 'SECURITY_ALERT');
        v_filter_context := 'notifications';
        v_preview_text := pg_catalog.left(coalesce(v_rec->>'title', '') || ' ' || coalesce(v_rec->>'summary', ''), 160);
        v_needs_hydration := pg_catalog.char_length(coalesce(v_rec->>'summary', '')) > 160;

    -- Category 5: presence
    ELSIF v_fq_table = 'mf_community.account_presence' THEN
        v_category := 'presence';
        v_event := 'presence.updated';
        v_id := (v_rec->>'account_id')::uuid;
        v_author_id := v_id;
        v_payload := pg_catalog.jsonb_build_object(
            'accountId', v_author_id,
            'status', v_rec->>'status',
            'customText', coalesce(v_rec->>'custom_text', ''),
            'updatedAt', v_rec->>'updated_at'
        );

    -- Category 6: filters_changed
    ELSIF v_fq_table = 'mf_governance.custom_filter' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'account_id')::uuid];

    ELSIF v_fq_table = 'mf_profile.safety_block' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'blocker_id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'blocker_id')::uuid];
        v_silent_refresh_ids := ARRAY[(v_rec->>'blocked_id')::uuid];

    ELSIF v_fq_table = 'mf_governance.thread_mute' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'root_post_id')::uuid;
        v_root_post_id := v_id;
        v_recipient_ids := ARRAY[(v_rec->>'account_id')::uuid];

    ELSIF v_fq_table = 'mf_governance.mod_list' THEN
        v_category := 'filters_changed';
        v_event := 'filters_changed';
        v_id := (v_rec->>'id')::uuid;
        v_recipient_ids := ARRAY[(v_rec->>'owner_id')::uuid];
    ELSE
        RETURN NULL;
    END IF;

    v_envelope := pg_catalog.jsonb_build_object(
        'v', 1,
        'category', v_category,
        'event', v_event,
        'table', v_fq_table,
        'op', TG_OP,
        'id', v_id,
        'channelId', v_channel_id,
        'threadId', v_thread_id,
        'rootPostId', v_root_post_id,
        'authorId', v_author_id,
        'connectionId', v_connection_id,
        'recipientIds', CASE WHEN v_recipient_ids IS NULL THEN NULL ELSE pg_catalog.to_jsonb(v_recipient_ids) END,
        'silentRefreshIds', CASE WHEN v_silent_refresh_ids IS NULL THEN NULL ELSE pg_catalog.to_jsonb(v_silent_refresh_ids) END,
        'filterContext', v_filter_context,
        'mandatory', v_mandatory,
        'needsHydration', v_needs_hydration,
        'payload', v_payload,
        'previewText', v_preview_text,
        'emittedAt', pg_catalog.clock_timestamp()
    );

    v_text := v_envelope::text;
    IF pg_catalog.octet_length(v_text) > 7800 THEN
        v_needs_hydration := (TG_OP <> 'DELETE');
        v_envelope := (v_envelope - 'previewText' - 'payload') || pg_catalog.jsonb_build_object(
            'needsHydration', v_needs_hydration,
            'previewText', NULL,
            'payload', '{}'::jsonb
        );
        v_text := v_envelope::text;
    END IF;
    IF pg_catalog.octet_length(v_text) > 7800 THEN
        v_envelope := v_envelope || pg_catalog.jsonb_build_object(
            'recipientIds', CASE WHEN v_recipient_ids IS NULL THEN NULL ELSE '[]'::jsonb END,
            'silentRefreshIds', NULL,
            'needsHydration', CASE WHEN v_recipient_ids IS NOT NULL THEN true ELSE (TG_OP <> 'DELETE') END
        );
        v_text := v_envelope::text;
    END IF;

    PERFORM pg_catalog.pg_notify('mf_realtime', v_text);
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION mf_platform.emit_realtime_notify() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_rt_media_metadata ON mf_uploads.media_metadata;
CREATE TRIGGER trg_rt_media_metadata
    AFTER INSERT OR UPDATE ON mf_uploads.media_metadata
    FOR EACH ROW EXECUTE FUNCTION mf_platform.emit_realtime_notify();

-- ============================================================================
-- 5. Explicit Least-Privilege SQL GRANTs inside Migration
-- ============================================================================
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_auth') THEN
        GRANT USAGE ON SCHEMA mf_uploads, mf_community TO mf_auth;
        GRANT SELECT ON mf_uploads.upload_session, mf_uploads.upload_chunk TO mf_auth;
        GRANT SELECT, INSERT, UPDATE, DELETE ON mf_uploads.media_metadata TO mf_auth;
        REVOKE SELECT ON mf_uploads.media_object FROM mf_auth;
        GRANT EXECUTE ON FUNCTION
            mf_uploads.init_upload_session(text, text, bigint, text, integer, text, text, real, real, text),
            mf_uploads.put_upload_chunk(uuid, integer, text, bytea),
            mf_uploads.get_upload_session_status(uuid),
            mf_uploads.assemble_upload_session(uuid),
            mf_uploads.abort_upload_session(uuid),
            mf_uploads.list_my_media(integer, timestamptz, text),
            mf_uploads.get_media_detail(uuid),
            mf_uploads.get_cleared_media_preview(uuid),
            mf_uploads.update_media_metadata(uuid, text, real, real),
            mf_uploads.delete_my_media(uuid),
            mf_uploads.assert_media_attachable(uuid),
            mf_community.get_attachment_media_metadata(uuid),
            mf_community.get_article_cover_media(uuid)
        TO mf_auth;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
        GRANT USAGE ON SCHEMA mf_uploads, mf_platform TO mf_processor;
        GRANT SELECT ON mf_uploads.upload_session TO mf_processor;
        GRANT SELECT, UPDATE ON mf_uploads.media_metadata TO mf_processor;
        GRANT EXECUTE ON FUNCTION
            mf_uploads.claim_next_rich_media(),
            mf_uploads.complete_rich_media(uuid, text, text, bytea, text, text, text, integer, integer, real, integer, text, text, real, text, text, integer, text),
            mf_uploads.requeue_stale_rich_media(),
            mf_platform.hydrate_realtime_event(text, uuid)
        TO mf_processor;
    END IF;
END $grants$;

INSERT INTO mf_meta.schema_version (version) VALUES (56)
ON CONFLICT (version) DO NOTHING;

COMMIT;
