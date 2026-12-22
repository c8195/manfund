BEGIN;

DO $guard$
BEGIN
  IF current_database() <> 'manfund_synthetic'
     OR NOT EXISTS (SELECT FROM mf_meta.schema_version WHERE version = 39) THEN
    RAISE EXCEPTION 'Synthetic schema v39 required for Phase L4 community';
  END IF;
END
$guard$;

CREATE SCHEMA IF NOT EXISTS mf_community;
REVOKE ALL ON SCHEMA mf_community FROM PUBLIC;

-- MF-041 / MF-042: Follows & connection requests
CREATE TABLE IF NOT EXISTS mf_community.follow_edge (
  follower_id uuid NOT NULL REFERENCES mf_identity.account(id),
  target_id uuid NOT NULL REFERENCES mf_identity.account(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (follower_id, target_id),
  CHECK (follower_id <> target_id)
);

CREATE TABLE IF NOT EXISTS mf_community.connection_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES mf_identity.account(id),
  target_id uuid NOT NULL REFERENCES mf_identity.account(id),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (requester_id, target_id),
  CHECK (requester_id <> target_id)
);

-- MF-043 / MF-044 / MF-048 / MF-049 / MF-054 / MF-058: Feed posts, topic tags, saves & film reviews
CREATE TABLE IF NOT EXISTS mf_community.feed_post (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES mf_identity.account(id),
  post_kind text NOT NULL DEFAULT 'UPDATE' CHECK (post_kind IN ('UPDATE', 'QUESTION', 'REVIEW', 'NEWS_SUBMISSION')),
  title text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 3 AND 4000),
  visibility text NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'PRIVATE', 'DRAFT')),
  tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  attachment_url text CHECK (attachment_url IS NULL OR attachment_url ~ '^https://[^@\s]+$'),
  source_attribution text,
  moderation_state text NOT NULL DEFAULT 'VISIBLE' CHECK (moderation_state IN ('VISIBLE', 'HIDDEN', 'PENDING_EDITORIAL')),
  reaction_count integer NOT NULL DEFAULT 0 CHECK (reaction_count >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-045 / MF-046 / MF-047: Comments, Q&A answers, accepted answer & edit history
CREATE TABLE IF NOT EXISTS mf_community.post_comment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES mf_identity.account(id),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 2 AND 2000),
  is_accepted_answer boolean NOT NULL DEFAULT false,
  edit_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.saved_item (
  account_id uuid NOT NULL REFERENCES mf_identity.account(id),
  post_id uuid NOT NULL REFERENCES mf_community.feed_post(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id, post_id)
);

-- MF-050 / MF-051: Consent-gated DM requests & private messages
CREATE TABLE IF NOT EXISTS mf_community.dm_thread (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  initiator_id uuid NOT NULL REFERENCES mf_identity.account(id),
  recipient_id uuid NOT NULL REFERENCES mf_identity.account(id),
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'ACCEPTED', 'DECLINED')),
  allow_attachments boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (initiator_id <> recipient_id)
);

CREATE TABLE IF NOT EXISTS mf_community.dm_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES mf_community.dm_thread(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES mf_identity.account(id),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- MF-053: Non-financial fan creative polls / Greenlight votes
CREATE TABLE IF NOT EXISTS mf_community.creative_poll (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES mf_identity.account(id),
  question text NOT NULL CHECK (char_length(btrim(question)) BETWEEN 5 AND 240),
  options text[] NOT NULL CHECK (array_length(options, 1) BETWEEN 2 AND 6),
  is_financial_offering boolean NOT NULL DEFAULT false CHECK (is_financial_offering = false),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS mf_community.poll_vote (
  poll_id uuid NOT NULL REFERENCES mf_community.creative_poll(id) ON DELETE CASCADE,
  voter_id uuid NOT NULL REFERENCES mf_identity.account(id),
  option_index integer NOT NULL CHECK (option_index >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (poll_id, voter_id)
);

-- MF-059: Newsletter opt-in digest preferences
CREATE TABLE IF NOT EXISTS mf_community.newsletter_pref (
  account_id uuid PRIMARY KEY REFERENCES mf_identity.account(id),
  opted_in boolean NOT NULL DEFAULT false,
  frequency text NOT NULL DEFAULT 'WEEKLY' CHECK (frequency IN ('WEEKLY', 'MONTHLY')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_feed_pub ON mf_community.feed_post(visibility, moderation_state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comment_post ON mf_community.post_comment(post_id, created_at);

DO $rls$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'follow_edge','connection_request','feed_post','post_comment','saved_item',
    'dm_thread','dm_message','creative_poll','poll_vote','newsletter_pref'
  ] LOOP
    EXECUTE format('REVOKE ALL ON TABLE mf_community.%I FROM PUBLIC', tbl);
    EXECUTE format('ALTER TABLE mf_community.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE mf_community.%I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $rls$;

DROP POLICY IF EXISTS follow_rw ON mf_community.follow_edge;
CREATE POLICY follow_rw ON mf_community.follow_edge FOR ALL
  USING (follower_id = nullif(current_setting('manfund.account_id', true), '')::uuid OR target_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (follower_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS conn_rw ON mf_community.connection_request;
CREATE POLICY conn_rw ON mf_community.connection_request FOR ALL
  USING (requester_id = nullif(current_setting('manfund.account_id', true), '')::uuid OR target_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (requester_id = nullif(current_setting('manfund.account_id', true), '')::uuid OR target_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS feed_read ON mf_community.feed_post;
DROP POLICY IF EXISTS feed_write ON mf_community.feed_post;
CREATE POLICY feed_read ON mf_community.feed_post FOR SELECT
  USING ((visibility = 'PUBLIC' AND moderation_state = 'VISIBLE') OR author_id = nullif(current_setting('manfund.account_id', true), '')::uuid);
CREATE POLICY feed_write ON mf_community.feed_post FOR ALL
  USING (author_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (author_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS comment_rw ON mf_community.post_comment;
CREATE POLICY comment_rw ON mf_community.post_comment FOR ALL
  USING (EXISTS (SELECT 1 FROM mf_community.feed_post p WHERE p.id = post_comment.post_id AND ((p.visibility = 'PUBLIC' AND p.moderation_state = 'VISIBLE') OR p.author_id = nullif(current_setting('manfund.account_id', true), '')::uuid))
    OR author_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (author_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    OR EXISTS (SELECT 1 FROM mf_community.feed_post p WHERE p.id = post_comment.post_id AND p.author_id = nullif(current_setting('manfund.account_id', true), '')::uuid));

DROP POLICY IF EXISTS saved_own ON mf_community.saved_item;
CREATE POLICY saved_own ON mf_community.saved_item FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS dm_thread_rw ON mf_community.dm_thread;
CREATE POLICY dm_thread_rw ON mf_community.dm_thread FOR ALL
  USING (initiator_id = nullif(current_setting('manfund.account_id', true), '')::uuid OR recipient_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (initiator_id = nullif(current_setting('manfund.account_id', true), '')::uuid OR recipient_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS dm_msg_rw ON mf_community.dm_message;
CREATE POLICY dm_msg_rw ON mf_community.dm_message FOR ALL
  USING (EXISTS (SELECT 1 FROM mf_community.dm_thread t WHERE t.id = dm_message.thread_id AND (t.initiator_id = nullif(current_setting('manfund.account_id', true), '')::uuid OR t.recipient_id = nullif(current_setting('manfund.account_id', true), '')::uuid)))
  WITH CHECK (sender_id = nullif(current_setting('manfund.account_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM mf_community.dm_thread t WHERE t.id = dm_message.thread_id AND t.status = 'ACCEPTED' AND (t.initiator_id = sender_id OR t.recipient_id = sender_id)));

DROP POLICY IF EXISTS poll_read ON mf_community.creative_poll;
DROP POLICY IF EXISTS poll_write ON mf_community.creative_poll;
CREATE POLICY poll_read ON mf_community.creative_poll FOR SELECT USING (true);
CREATE POLICY poll_write ON mf_community.creative_poll FOR ALL
  USING (creator_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (creator_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS vote_rw ON mf_community.poll_vote;
CREATE POLICY vote_rw ON mf_community.poll_vote FOR ALL
  USING (voter_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (voter_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

DROP POLICY IF EXISTS newsletter_own ON mf_community.newsletter_pref;
CREATE POLICY newsletter_own ON mf_community.newsletter_pref FOR ALL
  USING (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('manfund.account_id', true), '')::uuid);

-- MF-060: Deterministic non-manipulative recent/relevance feed view
CREATE OR REPLACE VIEW mf_community.public_feed WITH (security_barrier = true) AS
SELECT id, post_kind, title, body, tags, source_attribution, reaction_count, created_at
FROM mf_community.feed_post
WHERE visibility = 'PUBLIC' AND moderation_state = 'VISIBLE'
ORDER BY created_at DESC;
REVOKE ALL ON mf_community.public_feed FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mf_auth') THEN
    GRANT USAGE ON SCHEMA mf_community TO mf_auth;
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      mf_community.follow_edge, mf_community.connection_request, mf_community.feed_post,
      mf_community.post_comment, mf_community.saved_item, mf_community.dm_thread,
      mf_community.dm_message, mf_community.creative_poll, mf_community.poll_vote, mf_community.newsletter_pref
    TO mf_auth;
    GRANT SELECT ON mf_community.public_feed TO mf_auth;
  END IF;
END $grants$;

INSERT INTO mf_meta.schema_version(version) VALUES (40) ON CONFLICT (version) DO NOTHING;
COMMIT;
