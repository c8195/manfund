'use client';

import Uppy from '@uppy/core';
import XHRUpload from '@uppy/xhr-upload';
import { FileCheck2, Lock, UploadCloud } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Field, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface PortfolioItem {
  id: string;
  title: string;
  rightsDeclared: boolean;
  scanStatus: string;
  previewAllowed: boolean;
  reelUrl?: string;
  referenceStatus?: string;
}

interface MePortfolio {
  uploadBytes: number;
  uploadQuotaBytes: number;
  portfolio: PortfolioItem[];
}

const MAX_PNG_BYTES = 40960;

export default function PortfolioPage() {
  const { account, loading } = useAuth();
  const [reelUrl,setReelUrl]=useState('');
  const [title, setTitle] = useState('Night Shoot Still 2026');
  const [rightsDeclared, setRightsDeclared] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [uploadBytes, setUploadBytes] = useState(0);
  const [quotaBytes, setQuotaBytes] = useState(10485760);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadPortfolio = useCallback(async () => {
    const res = await apiFetch<MePortfolio>('profile/me');
    if (res.ok) {
      setItems(res.data.portfolio ?? []);
      setUploadBytes(res.data.uploadBytes ?? 0);
      setQuotaBytes(res.data.uploadQuotaBytes ?? 10485760);
    }
  }, []);

  useEffect(() => {
    if (account && account.status === 'CONTACTS_VERIFIED' && account.ageEligible) {
      void loadPortfolio();
    }
  }, [account, loadPortfolio]);

  function handlePickFile(file: File | null) {
    if (!file) return;
    if (file.type !== 'image/png' || file.size === 0 || file.size > MAX_PNG_BYTES) {
      setNotice({ tone: 'danger', text: 'Only PNG files up to 40 KiB are allowed in this synthetic sandbox.' });
      return;
    }
    setSelectedFile(file);
    setNotice(null);
  }

  async function submitReel() {
    setBusy(true);
    try {
      const result=await apiFetch('profile/portfolio/reel',{method:'POST',body:{title,url:reelUrl,rightsDeclared}});
      if(result.ok){await loadPortfolio();setNotice({tone:'success',text:'Reel submitted for review. It remains private until approved.'});}
      else setNotice({tone:'danger',text:formatApiError(result.error,result.status)});
    } finally {setBusy(false);}
  }

  async function handleUpload() {
    if (!title.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a title for this portfolio item.' });
      return;
    }
    if (!rightsDeclared) {
      setNotice({ tone: 'danger', text: 'Confirm you own the rights before uploading.' });
      return;
    }

    setBusy(true);
    setNotice(null);

    if (!selectedFile) {
      // Metadata-only submission
      const res = await apiFetch('profile/portfolio', {
        method: 'POST',
        body: { title: title.trim(), rightsDeclared: true },
      });
      setBusy(false);
      if (!res.ok) {
        setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
        return;
      }
      setRightsDeclared(false);
      await loadPortfolio();
      setNotice({ tone: 'success', text: 'Metadata item submitted. Status remains PENDING_SCAN until independent review clears it.' });
      return;
    }

    // Real Uppy + XHRUpload flow targeting /api/upload (HttpOnly cookie + CSRF)
    setUploadProgress(5);
    const uppy = new Uppy({
      autoProceed: false,
      restrictions: {
        maxNumberOfFiles: 1,
        maxFileSize: MAX_PNG_BYTES,
        allowedFileTypes: ['image/png'],
      },
    });
    uppy.use(XHRUpload, {
      endpoint: '/api/upload',
      fieldName: 'file',
      formData: true,
      headers: { 'x-mf-csrf': '1' },
      withCredentials: true,
    });

    uppy.on('upload-progress', (_file, progress) => {
      if (progress.bytesTotal) {
        setUploadProgress(Math.round((progress.bytesUploaded / progress.bytesTotal) * 100));
      }
    });

    try {
      uppy.addFile({
        name: selectedFile.name,
        type: selectedFile.type,
        data: selectedFile,
        meta: { title: title.trim(), rightsDeclared: 'true' },
      });
      uppy.setMeta({ title: title.trim(), rightsDeclared: 'true' });
      const result = await uppy.upload();
      if (result && result.failed && result.failed.length > 0) {
        setNotice({ tone: 'danger', text: 'Upload rejected by quarantine validation. Confirm PNG format, <= 40 KiB, and saved profile.' });
      } else {
        setSelectedFile(null);
        setRightsDeclared(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
        await loadPortfolio();
        setNotice({ tone: 'success', text: 'PNG saved into private quarantine (PENDING_SCAN). Raw bytes remain locked until malware scanning runs.' });
      }
    } catch {
      setNotice({ tone: 'danger', text: 'Upload failed. Check your connection and try again.' });
    } finally {
      uppy.destroy();
      setUploadProgress(null);
      setBusy(false);
    }
  }

  if (loading) return <div className="mf-card">Loading portfolio…</div>;
  if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Verify your account first</h1>
        <p className="mf-lead">Portfolio uploads require a verified adult account.</p>
        <Link href="/signup" className="mf-btn mf-btn-primary">Continue signup</Link>
      </div>
    );
  }

  const quotaPct = Math.min(100, Math.round((uploadBytes / quotaBytes) * 100));

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B04 · Safe Media Quarantine (Uppy + Sharp Worker)</p>
          <h1 className="mf-h1">Portfolio</h1>
          <p className="mf-lead">Every upload enters private quarantine (`PENDING_SCAN`). A rights declaration never bypasses malware scanning or approval.</p>
        </div>
        <Badge tone="warning"><Lock size={12} /> Quarantine enforced</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">Add portfolio item</h2>
          <Field htmlFor="pf-title" label="Item title">
            <input id="pf-title" className="mf-input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>

          <div
            className="mf-dropzone"
            data-active={dragActive}
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handlePickFile(e.dataTransfer.files?.[0] ?? null);
            }}
          >
            <UploadCloud size={28} color="#0f6b53" />
            <div style={{ fontWeight: 600, marginTop: '0.35rem' }}>
              {selectedFile ? selectedFile.name : 'Drop a synthetic PNG here or choose a file'}
            </div>
            <div className="mf-hint" style={{ marginBottom: '0.65rem' }}>
              Optional · PNG only · Max 40 KiB · Powered by Uppy XHRUpload
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png"
              aria-label="Choose PNG file"
              onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
            />
          </div>

          {uploadProgress !== null && (
            <div className="mf-stack-sm">
              <div className="mf-row-between"><span className="mf-hint">Uploading to quarantine…</span><span className="mf-hint">{uploadProgress}%</span></div>
              <div className="mf-progress-track"><div className="mf-progress-fill" style={{ width: `${uploadProgress}%` }} /></div>
            </div>
          )}

          <div className="mf-card-subtle">
            <ToggleSwitch
              id="pf-rights"
              checked={rightsDeclared}
              onCheckedChange={setRightsDeclared}
              label="I own the rights to this portfolio example"
              hint="Required before submission. Does not replace malware scanning."
            />
          </div>

          <label>Showreel URL<input className="mf-input" aria-label="Showreel URL" value={reelUrl} onChange={e=>setReelUrl(e.target.value)} placeholder="https://vimeo.com/…" /></label>
          <p className="mf-hint">YouTube and Vimeo references require a rights declaration and independent review. No video is uploaded.</p>
          <button type="button" className="mf-btn mf-btn-secondary" disabled={busy||!rightsDeclared||!reelUrl||!title.trim()} onClick={submitReel}>Submit reel for review</button>
          <Link href="/admin/profile">Authorized profile administration</Link>
          <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !rightsDeclared || !title.trim()} onClick={handleUpload}>
            {busy ? 'Uploading…' : selectedFile ? 'Upload to private quarantine' : 'Submit metadata item'}
          </button>
        </div>

        <div className="mf-stack">
          <div className="mf-card mf-stack-sm">
            <div className="mf-row-between">
              <h2 className="mf-h3">Storage quota</h2>
              <span className="mf-mono mf-muted">{(uploadBytes / 1024).toFixed(1)} KiB / {(quotaBytes / (1024 * 1024)).toFixed(0)} MiB</span>
            </div>
            <div className="mf-progress-track">
              <div className="mf-progress-fill" style={{ width: `${Math.max(quotaPct, uploadBytes > 0 ? 2 : 0)}%` }} />
            </div>
            <span className="mf-hint">Atomic PostgreSQL quota reservation prevents concurrent overflow (`MF-132`).</span>
          </div>

          <div className="mf-card mf-stack">
            <div className="mf-row-between">
              <h2 className="mf-h2">Your items ({items.length})</h2>
              <Badge tone="neutral">Private until CLEAN</Badge>
            </div>
            {items.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0 }}>No portfolio items submitted yet. Upload a synthetic PNG or metadata entry to verify quarantine state.</p>
            ) : (
              items.map((item) => (
                <div key={item.id} className="mf-card-subtle mf-row-between">
                  <div className="mf-row">
                    <FileCheck2 size={18} color={item.scanStatus === 'CLEAN' ? '#0f6b53' : '#a6540d'} />
                    <div>
                      <strong>{item.title}</strong>
                      <div className="mf-hint">Preview allowed: {item.previewAllowed ? 'Yes' : 'No (locked)'}</div>
                    </div>
                  </div>
                  <Badge tone={item.scanStatus === 'CLEAN' ? 'success' : item.scanStatus === 'FLAGGED' ? 'danger' : 'warning'}>
                    {item.reelUrl ? item.referenceStatus : item.scanStatus}
                  </Badge>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
