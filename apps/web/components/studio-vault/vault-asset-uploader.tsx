'use client';

import { Eye, FileUp, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Field } from '../ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';

interface AssetRow {
  blobId: string;
  filenameSafe: string;
  contentType: string;
  byteLength: number;
  originalSha256: string;
  exifStripped: boolean;
  scanStatus: string;
  nsfwStatus: string;
  nsfwTopClass: string;
  nsfwScore: number;
  bucketKind: string;
  createdAt: string;
}

interface IncidentRow {
  id: string;
  blobId: string;
  uploaderHandle: string;
  detectedClass: string;
  score: number;
  detectorKind: string;
  reasons: string[];
  status: string;
  autoSuspended: boolean;
  reviewNote: string;
  createdAt: string;
}

interface PreviewResult {
  blobId: string;
  viewerAlias: string;
  viewerHandle: string;
  contentType: string;
  originalSha256: string;
  derivativeSha256: string;
  dataUrl: string;
}

export function VaultAssetUploader({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!preview || preview.contentType !== 'application/pdf') {
      setPdfBlobUrl(null);
      return;
    }
    const b64 = preview.dataUrl.replace(/^data:application\/pdf;base64,/i, '');
    try {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      setPdfBlobUrl(url);
      return () => URL.revokeObjectURL(url);
    } catch {
      setPdfBlobUrl(null);
      return undefined;
    }
  }, [preview]);

  const load = useCallback(async () => {
    const aRes = await apiGet<'engagements/vault/assets', { assets: AssetRow[] }>('engagements/vault/assets', { projectId });
    if (aRes.ok) {
      setAssets(aRes.data.assets ?? []);
    } else {
      setNotice({ tone: 'danger', text: `Could not load Vault assets: ${formatApiError(aRes.error, aRes.status)}` });
    }
    if (isOwner) {
      const iRes = await apiGet<'engagements/vault/nsfw-incidents', { incidents: IncidentRow[] }>('engagements/vault/nsfw-incidents', { projectId });
      if (iRes.ok) {
        setIncidents(iRes.data.incidents ?? []);
      } else if (aRes.ok) {
        setNotice({ tone: 'warning', text: `Could not load NSFW review queue: ${formatApiError(iRes.error, iRes.status)}` });
      }
    }
  }, [projectId, isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setNotice({ tone: 'danger', text: 'File exceeds the 4 MiB Studio Vault upload limit.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setBusy(false);
      setNotice({ tone: 'danger', text: 'Could not read the selected file locally.' });
    };
    reader.onload = async () => {
      const b64 = String(reader.result || '');
      const res = await apiPost<'engagements/vault/assets/upload', Record<string, unknown>>('engagements/vault/assets/upload', {
        projectId,
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        contentBase64: b64,
        caption,
      });
      setBusy(false);
      if (!res.ok) {
        setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
        return;
      }
      setFile(null);
      setCaption('');
      setNotice(res.data.quarantined
        ? { tone: 'warning', text: `Uploaded file quarantined automatically (NSFW: ${String(res.data.nsfwTopClass)} / Scan: ${String(res.data.scanStatus)}). Human review notified.` }
        : { tone: 'success', text: `Encrypted asset stored (SHA-256 ${String(res.data.originalSha256).slice(0, 12)}…, EXIF stripped=${String(res.data.exifStripped)}).` });
      await load();
    };
    reader.readAsDataURL(file);
  }

  async function openPreview(blobId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'engagements/vault/assets/preview', PreviewResult>('engagements/vault/assets/preview', { blobId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setPreview(res.data);
  }

  async function decideIncident(
    incidentId: string,
    decision: 'RELEASED' | 'CONFIRMED_EXPLICIT' | 'SUSPENSION_RECOMMENDED',
    liftFreeze = false,
  ) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/vault/nsfw-incidents/decide', {
      incidentId,
      decision,
      liftFreeze,
      note: `Owner review decision: ${decision}${liftFreeze ? ' (upload freeze lifted)' : ''}`,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Incident updated to ${decision}${liftFreeze ? ' and uploader freeze lifted' : ''}. Zero automated permanent bans.` });
    await load();
  }

  return (
    <div className="mf-stack">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <form onSubmit={handleUpload} className="mf-card-subtle mf-stack-sm">
        <h3 className="mf-h3" style={{ margin: 0 }}><FileUp size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} /> Encrypted Asset Upload (PNG / JPEG / WebP / PDF / MP4)</h3>
        <p className="mf-hint" style={{ margin: 0 }}>
          Every upload passes magic-byte validation, SHA-256 hashing, EXIF/metadata stripping, malware screening, self-hosted NSFW screening (quarantine + owner alert; mandatory human review), and AES-256-GCM encryption.
        </p>
        <div className="mf-grid-2">
          <Field htmlFor={`vault-asset-file-${projectId}`} label="Select file (max 4 MiB)">
            <input
              id={`vault-asset-file-${projectId}`}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf,video/mp4"
              className="mf-input"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
          <Field htmlFor={`vault-asset-cap-${projectId}`} label="Description / caption">
            <input
              id={`vault-asset-cap-${projectId}`}
              className="mf-input"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="e.g. Scene 12 lighting ref"
            />
          </Field>
        </div>
        <div>
          <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !file}>
            Upload &amp; Encrypt
          </button>
        </div>
      </form>

      {preview && (
        <div className="mf-card-subtle mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
            <div style={{ fontSize: '0.86rem' }}>
              <strong>Watermarked Preview</strong> · <code>{preview.viewerAlias}</code> {preview.viewerHandle && <code>{preview.viewerHandle}</code>}
            </div>
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setPreview(null)}>Close</button>
          </div>
          {preview.contentType.startsWith('image/') && (
            <img src={preview.dataUrl} alt={`Watermarked preview ${preview.viewerAlias}`} style={{ maxWidth: '100%', borderRadius: 8, border: '1px solid var(--mf-border)' }} />
          )}
          {preview.contentType === 'application/pdf' && (
            pdfBlobUrl ? (
              <iframe
                title={`Watermarked PDF ${preview.viewerAlias}`}
                src={pdfBlobUrl}
                style={{ width: '100%', height: 420, borderRadius: 8, border: '1px solid var(--mf-border)' }}
              />
            ) : (
              <div className="mf-card-subtle mf-muted" style={{ padding: '1.5rem', textAlign: 'center' }}>
                Preparing watermarked PDF preview…
              </div>
            )
          )}
          {preview.contentType === 'video/mp4' && (
            <video controls controlsList="nodownload" src={preview.dataUrl} style={{ width: '100%', maxHeight: 380, borderRadius: 8 }} />
          )}
          <div className="mf-hint" style={{ fontSize: '0.78rem' }}>
            Original SHA-256: <code>{preview.originalSha256.slice(0, 16)}…</code> · Derivative SHA-256: <code>{preview.derivativeSha256.slice(0, 16)}…</code>
          </div>
        </div>
      )}

      <div className="mf-stack-sm">
        <h3 className="mf-h3" style={{ margin: 0 }}>Encrypted Vault Assets ({assets.length})</h3>
        {assets.length === 0 ? (
          <p className="mf-hint" style={{ margin: 0 }}>No encrypted assets uploaded yet.</p>
        ) : (
          assets.map((a) => (
            <div key={a.blobId} className="mf-row-between" style={{ padding: '0.5rem 0.7rem', background: 'var(--mf-surface)', borderRadius: 8, border: '1px solid var(--mf-border)', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ fontSize: '0.86rem' }}>
                <strong>{a.filenameSafe}</strong> <span className="mf-hint">({a.contentType}, {Math.round(a.byteLength / 1024)} KB)</span>
                <div className="mf-row" style={{ gap: '0.35rem', marginTop: 4, flexWrap: 'wrap' }}>
                  <Badge tone={a.scanStatus === 'CLEAN' ? 'success' : 'danger'}>Scan: {a.scanStatus}</Badge>
                  <Badge tone={a.nsfwStatus === 'CLEAR' || a.nsfwStatus === 'RELEASED' ? 'success' : 'warning'}>NSFW: {a.nsfwStatus}</Badge>
                  {a.exifStripped && <Badge tone="info">EXIF stripped</Badge>}
                </div>
              </div>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void openPreview(a.blobId)}>
                <Eye size={13} /> Watermarked Preview
              </button>
            </div>
          ))
        )}
      </div>

      {isOwner && (
        <div className="mf-card-subtle mf-stack-sm">
          <h3 className="mf-h3" style={{ margin: 0 }}>
            <ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            NSFW Quarantine Review Queue ({incidents.length})
          </h3>
          {incidents.length === 0 ? (
            <p className="mf-hint" style={{ margin: 0 }}><ShieldCheck size={13} style={{ verticalAlign: '-2px' }} /> No quarantined explicit-content incidents.</p>
          ) : (
            incidents.map((inc) => (
              <div key={inc.id} className="mf-stack-sm" style={{ padding: '0.6rem', background: 'var(--mf-surface)', borderRadius: 8, border: '1px solid var(--mf-border)' }}>
                <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.86rem' }}>
                    <strong>{inc.uploaderHandle}</strong> · Class: <code>{inc.detectedClass}</code> (score {Number(inc.score).toFixed(2)})
                  </span>
                  <Badge tone={inc.status === 'RELEASED' ? 'success' : 'danger'}>{inc.status}</Badge>
                </div>
                {inc.status === 'QUARANTINED_PENDING_REVIEW' && (
                  <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void decideIncident(inc.id, 'RELEASED')}>Release &amp; Lift Freeze</button>
                    <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void decideIncident(inc.id, 'CONFIRMED_EXPLICIT', false)}>Confirm Explicit (Keep Frozen)</button>
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void decideIncident(inc.id, 'CONFIRMED_EXPLICIT', true)}>Confirm Explicit &amp; Lift Freeze</button>
                    <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void decideIncident(inc.id, 'SUSPENSION_RECOMMENDED')}>Recommend Suspension (Human)</button>
                  </div>
                )}
                {inc.status === 'CONFIRMED_EXPLICIT' && (
                  <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void decideIncident(inc.id, 'CONFIRMED_EXPLICIT', true)}>Lift Uploader Freeze</button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
