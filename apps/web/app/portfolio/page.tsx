'use client';

import Uppy from '@uppy/core';
import XHRUpload from '@uppy/xhr-upload';
import { FileCheck2, Lock, UploadCloud } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, EmptyState, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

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

const PF_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    quarantineBadge: string;
    addItem: string;
    itemTitle: string;
    choosePng: string;
    rightsLabel: string;
    rightsHint: string;
    reelUrl: string;
    submitReel: string;
    reviewsLink: string;
    uploadBtn: string;
    submitMetaBtn: string;
    quotaTitle: string;
    yourItems: string;
    noItemsTitle: string;
    noItemsBody: string;
  }
> = {
  en: {
    eyebrow: 'B04 · Safe Media Quarantine (Uppy + Sharp Worker)',
    title: 'Portfolio',
    subtitle: 'Every upload enters private quarantine (`PENDING_SCAN`). A rights declaration never bypasses malware scanning or approval.',
    quarantineBadge: 'Quarantine enforced',
    addItem: 'Add portfolio item',
    itemTitle: 'Item title',
    choosePng: 'Choose PNG file',
    rightsLabel: 'I own the rights to this portfolio example',
    rightsHint: 'Required before submission. Does not replace malware scanning.',
    reelUrl: 'Showreel URL',
    submitReel: 'Submit reel for review',
    reviewsLink: 'Craft and reel reviews',
    uploadBtn: 'Upload to private quarantine',
    submitMetaBtn: 'Submit metadata item',
    quotaTitle: 'Storage quota',
    yourItems: 'Your items',
    noItemsTitle: 'No portfolio items submitted yet',
    noItemsBody: 'Upload a synthetic PNG or metadata entry to verify quarantine state.',
  },
  hi: {
    eyebrow: 'B04 · सुरक्षित मीडिया क्वारंटाइन (Uppy + Sharp Worker)',
    title: 'पोर्टफोलियो',
    subtitle: 'हर अपलोड निजी क्वारंटाइन (`PENDING_SCAN`) में जाता है। अधिकार घोषणा कभी भी मैलवेयर स्कैनिंग को बायपास नहीं करती।',
    quarantineBadge: 'क्वारंटाइन लागू',
    addItem: 'पोर्टफोलियो आइटम जोड़ें',
    itemTitle: 'आइटम शीर्षक',
    choosePng: 'PNG फ़ाइल चुनें',
    rightsLabel: 'इस पोर्टफोलियो उदाहरण के अधिकार मेरे पास हैं',
    rightsHint: 'सबमिशन से पहले आवश्यक। मैलवेयर स्कैनिंग की जगह नहीं लेता।',
    reelUrl: 'शोरील URL',
    submitReel: 'समीक्षा के लिए रील सबमिट करें',
    reviewsLink: 'कौशल और रील समीक्षाएँ',
    uploadBtn: 'निजी क्वारंटाइन में अपलोड करें',
    submitMetaBtn: 'मेटाडेटा आइटम सबमिट करें',
    quotaTitle: 'स्टोरेज कोटा',
    yourItems: 'आपके आइटम',
    noItemsTitle: 'अभी तक कोई पोर्टफोलियो आइटम सबमिट नहीं हुआ',
    noItemsBody: 'क्वारंटाइन स्थिति जांचने के लिए एक सिंथेटिक PNG या मेटाडेटा प्रविष्टि अपलोड करें।',
  },
  te: {
    eyebrow: 'B04 · సురక్షిత మీడియా క్వారంటైన్ (Uppy + Sharp Worker)',
    title: 'పోర్ట్‌ఫోలియో',
    subtitle: 'ప్రతి అప్‌లోడ్ ప్రైవేట్ క్వారంటైన్ (`PENDING_SCAN`) లోకి వెళ్తుంది. హక్కుల ప్రకటన మాల్వేర్ స్కానింగ్‌ను దాటవేయదు.',
    quarantineBadge: 'క్వారంటైన్ అమలులో ఉంది',
    addItem: 'పోర్ట్‌ఫోలియో అంశం జోడించండి',
    itemTitle: 'అంశం శీర్షిక',
    choosePng: 'PNG ఫైల్ ఎంచుకోండి',
    rightsLabel: 'ఈ పోర్ట్‌ఫోలియో ఉదాహరణపై నాకు హక్కులు ఉన్నాయి',
    rightsHint: 'సమర్పణకు ముందు అవసరం. మాల్వేర్ స్కానింగ్‌కు ప్రత్యామ్నాయం కాదు.',
    reelUrl: 'షోరీల్ URL',
    submitReel: 'సమీక్ష కోసం రీల్ సమర్పించండి',
    reviewsLink: 'క్రాఫ్ట్ మరియు రీల్ సమీక్షలు',
    uploadBtn: 'ప్రైవేట్ క్వారంటైన్‌కు అప్‌లోడ్ చేయండి',
    submitMetaBtn: 'మెటాడేటా అంశం సమర్పించండి',
    quotaTitle: 'నిల్వ కోటా',
    yourItems: 'మీ అంశాలు',
    noItemsTitle: 'ఇంకా పోర్ట్‌ఫోలియో అంశాలు సమర్పించబడలేదు',
    noItemsBody: 'క్వారంటైన్ స్థితిని ధృవీకరించడానికి సింథటిక్ PNG లేదా మెటాడేటా ఎంట్రీని అప్‌లోడ్ చేయండి.',
  },
  ta: {
    eyebrow: 'B04 · பாதுகாப்பான ஊடக தனிமைப்படுத்தல் (Uppy + Sharp Worker)',
    title: 'பணித்தொகுப்பு',
    subtitle: 'ஒவ்வொரு பதிவேற்றமும் தனிப்பட்ட தனிமைப்படுத்தலில் (`PENDING_SCAN`) நுழைகிறது. உரிமை அறிவிப்பு தீம்பொருள் சோதனையைத் தவிர்க்காது.',
    quarantineBadge: 'தனிமைப்படுத்தல் கட்டாயம்',
    addItem: 'பணித்தொகுப்பு உருப்படியைச் சேர்',
    itemTitle: 'உருப்படி தலைப்பு',
    choosePng: 'PNG கோப்பைத் தேர்ந்தெடு',
    rightsLabel: 'இந்தப் பணித்தொகுப்பு மாதிரியின் உரிமைகள் என்னிடம் உள்ளன',
    rightsHint: 'சமர்ப்பிக்கும் முன் தேவை. தீம்பொருள் சோதனையை மாற்றாது.',
    reelUrl: 'ஷோரீல் URL',
    submitReel: 'மதிப்பாய்வுக்கு ரீலைச் சமர்ப்பி',
    reviewsLink: 'கலை & ரீல் மதிப்பாய்வுகள்',
    uploadBtn: 'தனிப்பட்ட தனிமைப்படுத்தலுக்கு பதிவேற்று',
    submitMetaBtn: 'மெட்டாடேட்டா உருப்படியைச் சமர்ப்பி',
    quotaTitle: 'சேமிப்பக அளவு',
    yourItems: 'உங்கள் உருப்படிகள்',
    noItemsTitle: 'இன்னும் பணித்தொகுப்பு உருப்படிகள் சமர்ப்பிக்கப்படவில்லை',
    noItemsBody: 'தனிமைப்படுத்தல் நிலையைச் சரிபார்க்க செயற்கை PNG அல்லது மெட்டாடேட்டாவைப் பதிவேற்றவும்.',
  },
};

export default function PortfolioPage() {
  const { account, loading } = useAuth();
  const { locale, t } = useI18n();
  const copy = PF_COPY[locale] ?? PF_COPY.en;
  const [reelUrl, setReelUrl] = useState('');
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
    const res = await apiGet<'profile/me', MePortfolio>('profile/me');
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
      const result = await apiPost('profile/portfolio/reel', { title, url: reelUrl, rightsDeclared });
      if (result.ok) {
        await loadPortfolio();
        setNotice({ tone: 'success', text: 'Reel submitted for review. It remains private until approved.' });
      } else {
        setNotice({ tone: 'danger', text: formatApiError(result.error, result.status) });
      }
    } finally {
      setBusy(false);
    }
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
      const res = await apiPost('profile/portfolio', { title: title.trim(), rightsDeclared: true });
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

  if (loading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }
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
          <p className="mf-eyebrow">{copy.eyebrow}</p>
          <h1 className="mf-h1">{copy.title}</h1>
          <p className="mf-lead">{copy.subtitle}</p>
        </div>
        <Badge tone="warning"><Lock size={12} /> {copy.quarantineBadge}</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">{copy.addItem}</h2>
          <Field htmlFor="pf-title" label={copy.itemTitle}>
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
              aria-label={copy.choosePng}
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
              label={copy.rightsLabel}
              hint={copy.rightsHint}
            />
          </div>

          <label>
            {copy.reelUrl}
            <input className="mf-input" aria-label={copy.reelUrl} value={reelUrl} onChange={(e) => setReelUrl(e.target.value)} placeholder="https://vimeo.com/…" />
          </label>
          <p className="mf-hint">YouTube and Vimeo references require a rights declaration and independent review. No video is uploaded.</p>
          <button type="button" className="mf-btn mf-btn-secondary" disabled={busy || !rightsDeclared || !reelUrl || !title.trim()} onClick={submitReel}>
            {copy.submitReel}
          </button>
          <Link href="/reviews/profile">{copy.reviewsLink}</Link>
          <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !rightsDeclared || !title.trim()} onClick={handleUpload}>
            {busy ? 'Uploading…' : selectedFile ? copy.uploadBtn : copy.submitMetaBtn}
          </button>
        </div>

        <div className="mf-stack">
          <div className="mf-card mf-stack-sm">
            <div className="mf-row-between">
              <h2 className="mf-h3">{copy.quotaTitle}</h2>
              <span className="mf-mono mf-muted">{(uploadBytes / 1024).toFixed(1)} KiB / {(quotaBytes / (1024 * 1024)).toFixed(0)} MiB</span>
            </div>
            <div className="mf-progress-track">
              <div className="mf-progress-fill" style={{ width: `${Math.max(quotaPct, uploadBytes > 0 ? 2 : 0)}%` }} />
            </div>
            <span className="mf-hint">Atomic PostgreSQL quota reservation prevents concurrent overflow (`MF-132`).</span>
          </div>

          <div className="mf-card mf-stack">
            <div className="mf-row-between">
              <h2 className="mf-h2">{copy.yourItems} ({items.length})</h2>
              <Badge tone="neutral">Private until CLEAN</Badge>
            </div>
            {items.length === 0 ? (
              <EmptyState title={copy.noItemsTitle} body={copy.noItemsBody} />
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
