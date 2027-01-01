'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Clapperboard, Film, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Badge, EmptyState, Field, Skeleton } from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

interface Episode {
  id: string;
  episodeNumber: number;
  title: string;
}

interface Project {
  id: string;
  title: string;
  format: 'film' | 'music' | 'short' | 'reels' | 'series';
  region: string;
  primaryLanguage: string;
  summary: string;
  publisherVerified: boolean;
  photoIdLiveMatch: boolean;
  evidenceStatus: string;
  requiresVault: boolean;
  episodes: Episode[];
}

const PRJ_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    manageCalls: string;
    createHeading: string;
    noVaultNeeded: string;
    projectTitle: string;
    formatLabel: string;
    primaryLang: string;
    regionLabel: string;
    summaryLabel: string;
    createBtn: string;
    yourProjects: string;
    noProjectsTitle: string;
    noProjectsBody: string;
  }
> = {
  en: {
    eyebrow: 'B05 · Verified Projects (MF-079 / MF-120)',
    title: 'Projects',
    subtitle: 'Every format shares the same publication checks. Only series projects enable episode hierarchies, and no Vault is required to publish a role call.',
    manageCalls: 'Manage Role Calls',
    createHeading: 'Create project',
    noVaultNeeded: 'No Vault needed',
    projectTitle: 'Project title',
    formatLabel: 'Production format',
    primaryLang: 'Primary language',
    regionLabel: 'Region / shooting base',
    summaryLabel: 'Public summary',
    createBtn: 'Create project',
    yourProjects: 'Your projects',
    noProjectsTitle: 'No projects created yet',
    noProjectsBody: 'Create a short film, music video, feature, reel, or series on the left.',
  },
  hi: {
    eyebrow: 'B05 · सत्यापित प्रोजेक्ट्स (MF-079 / MF-120)',
    title: 'प्रोजेक्ट्स',
    subtitle: 'प्रत्येक प्रारूप में समान प्रकाशन जाँच लागू होती है। केवल सीरीज़ प्रोजेक्ट्स में एपिसोड पदानुक्रम होता है, और रोल कॉल प्रकाशित करने के लिए वॉल्ट आवश्यक नहीं है।',
    manageCalls: 'रोल कॉल्स प्रबंधित करें',
    createHeading: 'प्रोजेक्ट बनाएँ',
    noVaultNeeded: 'वॉल्ट आवश्यक नहीं',
    projectTitle: 'प्रोजेक्ट शीर्षक',
    formatLabel: 'प्रोडक्शन प्रारूप',
    primaryLang: 'प्रमुख भाषा',
    regionLabel: 'क्षेत्र / शूटिंग स्थान',
    summaryLabel: 'सार्वजनिक सारांश',
    createBtn: 'प्रोजेक्ट बनाएँ',
    yourProjects: 'आपके प्रोजेक्ट्स',
    noProjectsTitle: 'अभी तक कोई प्रोजेक्ट नहीं बना है',
    noProjectsBody: 'बाईं ओर एक शॉर्ट फ़िल्म, म्यूज़िक वीडियो, फ़ीचर या सीरीज़ बनाएँ।',
  },
  te: {
    eyebrow: 'B05 · ధృవీకరించబడిన ప్రాజెక్ట్స్ (MF-079 / MF-120)',
    title: 'ప్రాజెక్ట్స్',
    subtitle: 'ప్రతి ఫార్మాట్‌కు ఒకే ప్రచురణ తనిఖీలు ఉంటాయి. సిరీస్ ప్రాజెక్ట్స్‌లో మాత్రమే ఎపిసోడ్‌లు ఉంటాయి మరియు రోల్ కాల్ ప్రచురించడానికి వాల్ట్ అవసరం లేదు.',
    manageCalls: 'రోల్ కాల్స్ నిర్వహించండి',
    createHeading: 'ప్రాజెక్ట్ సృష్టించండి',
    noVaultNeeded: 'వాల్ట్ అవసరం లేదు',
    projectTitle: 'ప్రాజెక్ట్ శీర్షిక',
    formatLabel: 'ప్రొడక్షన్ ఫార్మాట్',
    primaryLang: 'ప్రధాన భాష',
    regionLabel: 'ప్రాంతం / షూటింగ్ బేస్',
    summaryLabel: 'ప్రజా సారాంశం',
    createBtn: 'ప్రాజెక్ట్ సృష్టించండి',
    yourProjects: 'మీ ప్రాజెక్ట్స్',
    noProjectsTitle: 'ఇంకా ప్రాజెక్ట్స్ సృష్టించబడలేదు',
    noProjectsBody: 'ఎడమవైపు ఒక షార్ట్ ఫిల్మ్, మ్యూజిక్ వీడియో, ఫీచర్ లేదా సిరీస్ సృష్టించండి.',
  },
  ta: {
    eyebrow: 'B05 · சரிபார்க்கப்பட்ட திட்டங்கள் (MF-079 / MF-120)',
    title: 'திட்டங்கள்',
    subtitle: 'அனைத்து வடிவங்களுக்கும் ஒரே வெளியீட்டுச் சரிபார்ப்புகள் பொருந்தும். தொடர் திட்டங்களில் மட்டுமே அத்தியாயங்கள் இருக்கும்; பணி அழைப்பை வெளியிட வால்ட் தேவையில்லை.',
    manageCalls: 'பணி அழைப்புகளை நிர்வகி',
    createHeading: 'திட்டத்தை உருவாக்கு',
    noVaultNeeded: 'வால்ட் தேவையில்லை',
    projectTitle: 'திட்டத் தலைப்பு',
    formatLabel: 'தயாரிப்பு வடிவம்',
    primaryLang: 'முதன்மை மொழி',
    regionLabel: 'பகுதி / படப்பிடிப்பு இடம்',
    summaryLabel: 'பொதுச் சுருக்கம்',
    createBtn: 'திட்டத்தை உருவாக்கு',
    yourProjects: 'உங்கள் திட்டங்கள்',
    noProjectsTitle: 'இன்னும் திட்டங்கள் உருவாக்கப்படவில்லை',
    noProjectsBody: 'இடதுபுறத்தில் ஒரு குறும்படம், இசைக் காணொளி, திரைப்படம் அல்லது தொடரை உருவாக்கவும்.',
  },
};

export default function ProjectsPage() {
  const { account, loading } = useAuth();
  const { locale, t } = useI18n();
  const copy = PRJ_COPY[locale] ?? PRJ_COPY.en;
  const queryClient = useQueryClient();
  const ready = Boolean(account?.status === 'CONTACTS_VERIFIED' && account?.ageEligible);
  const accountId = account?.accountId ?? 'anon';

  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<'film' | 'music' | 'short' | 'reels' | 'series'>('short');
  const [region, setRegion] = useState('Hyderabad');
  const [primaryLanguage, setPrimaryLanguage] = useState('telugu');
  const [summary, setSummary] = useState('');
  const [epTitles, setEpTitles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const projectsQuery = useQuery({
    queryKey: ['projects-list', accountId],
    enabled: ready,
    queryFn: async () => {
      const res = await apiGet<'opportunities/projects', { projects: Project[] }>('opportunities/projects');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.projects ?? [];
    },
  });

  const projects = projectsQuery.data ?? [];

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('opportunities/projects', {
      title: title.trim(),
      format,
      region: region.trim(),
      primaryLanguage: primaryLanguage.trim(),
      summary: summary.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setTitle('');
    setSummary('');
    await queryClient.invalidateQueries({ queryKey: ['projects-list', accountId] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard-progress', accountId] });
    setNotice({ tone: 'success', text: 'Project created (no Vault required for role-call drafting). Evidence verification is reviewer-controlled.' });
  }

  async function handleAddEpisode(projectId: string, nextNum: number) {
    const epTitle = (epTitles[projectId] ?? '').trim() || `Episode ${nextNum}`;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('opportunities/projects/episodes', {
      projectId,
      episodeNumber: nextNum,
      title: epTitle,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEpTitles((prev) => ({ ...prev, [projectId]: '' }));
    await queryClient.invalidateQueries({ queryKey: ['projects-list', accountId] });
    setNotice({ tone: 'success', text: `Added Episode ${nextNum} to series.` });
  }

  if (loading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Verify your account to create projects</h1>
        <p className="mf-lead">Verified adult accounts can create projects across film, music, short, reels, and series formats without setting up a Vault first.</p>
        <div className="mf-row">
          <Link href="/signup" className="mf-btn mf-btn-primary">Continue verification</Link>
          <Link href="/search" className="mf-btn mf-btn-secondary">Browse public search</Link>
        </div>
      </div>
    );
  }

  const verifiedCount = projects.filter((p) => p.evidenceStatus === 'APPROVED' && p.publisherVerified).length;

  return (
    <div className="mf-stack" style={{ gap: '1.35rem' }}>
      <header className="mf-atelier-header">
        <div>
          <p className="mf-atelier-kicker">
            <span className="mf-atelier-kicker-dot" aria-hidden="true" />
            <span>05 · {copy.eyebrow}</span>
          </p>
          <h1 className="mf-atelier-title">
            {copy.title}{' '}
            <span className="mf-atelier-title-accent">Slate</span>
          </h1>
          <p className="mf-lead" style={{ marginTop: '0.45rem' }}>{copy.subtitle}</p>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <span className="mf-atelier-meta-pill">{projects.length} total · {verifiedCount} verified</span>
          <Link href="/opportunities" className="mf-btn mf-btn-primary mf-btn-sm">
            {copy.manageCalls} <ArrowRight size={14} />
          </Link>
        </div>
      </header>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-atelier-split-5-7">
        <div className="mf-stack">
          <form className="mf-atelier-card mf-stack" onSubmit={handleCreate}>
            <div className="mf-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <h2 className="mf-h2" style={{ margin: 0 }}>{copy.createHeading}</h2>
              <Badge tone="info">{copy.noVaultNeeded}</Badge>
            </div>
            <Field htmlFor="prj-title" label={copy.projectTitle}>
              <input id="prj-title" className="mf-input" placeholder="Midnight Auto" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </Field>
            <div className="mf-grid-2">
              <Field htmlFor="prj-format" label={copy.formatLabel}>
                <select id="prj-format" className="mf-select" value={format} onChange={(e) => setFormat(e.target.value as Project['format'])}>
                  <option value="film">Feature Film</option>
                  <option value="short">Short Film</option>
                  <option value="music">Music Video</option>
                  <option value="reels">Reels / Digital</option>
                  <option value="series">Series (supports episodes)</option>
                </select>
              </Field>
              <Field htmlFor="prj-lang" label={copy.primaryLang}>
                <input id="prj-lang" className="mf-input" value={primaryLanguage} onChange={(e) => setPrimaryLanguage(e.target.value)} />
              </Field>
            </div>
            <Field htmlFor="prj-region" label={copy.regionLabel}>
              <input id="prj-region" className="mf-input" value={region} onChange={(e) => setRegion(e.target.value)} />
            </Field>
            <Field htmlFor="prj-sum" label={copy.summaryLabel}>
              <textarea id="prj-sum" className="mf-textarea" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Brief non-confidential logline…" />
            </Field>
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
              <Plus size={16} /> {copy.createBtn}
            </button>
          </form>

          <aside className="mf-obsidian-card mf-stack-sm">
            <span className="mf-atelier-mono" style={{ fontSize: '0.68rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: '#e58d6b' }}>
              Publication &amp; Vault Policy
            </span>
            <h3 className="mf-atelier-serif" style={{ margin: 0, fontSize: '1.45rem', color: '#f4efe8' }}>
              Draft first, unlock Vault when hiring
            </h3>
            <p className="mf-obsidian-muted" style={{ margin: 0, fontSize: '0.86rem', lineHeight: 1.55 }}>
              Role-call drafting works across every format with no Studio Vault required. Independent reviewer verification unlocks public listing and confidential Vault provisioning.
            </p>
            <div className="mf-row" style={{ flexWrap: 'wrap', paddingTop: '0.25rem' }}>
              <Link href="/reviews" className="mf-atelier-pill-tag" data-accent="copper" style={{ textDecoration: 'none' }}>
                Review workspace →
              </Link>
              <Link href="/vault" className="mf-atelier-pill-tag" style={{ textDecoration: 'none' }}>
                Studio Vault →
              </Link>
            </div>
          </aside>
        </div>

        <div className="mf-stack">
          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <h2 className="mf-h2" style={{ margin: 0 }}>{copy.yourProjects} ({projects.length})</h2>
            <span className="mf-hint mf-atelier-mono">{verifiedCount} / {projects.length} approved</span>
          </div>
          {projectsQuery.isLoading ? (
            <div className="mf-atelier-card">
              <Skeleton count={3} label={t('loading')} />
            </div>
          ) : projects.length === 0 ? (
            <EmptyState title={copy.noProjectsTitle} body={copy.noProjectsBody} />
          ) : (
            projects.map((p) => {
              const isVerified = p.evidenceStatus === 'APPROVED' && p.publisherVerified;
              return (
                <article key={p.id} className="mf-atelier-card mf-stack-sm">
                  <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div className="mf-row">
                      {p.format === 'series' ? <Clapperboard size={18} color="var(--mf-primary)" /> : <Film size={18} color="var(--mf-primary)" />}
                      <h3 className="mf-atelier-serif" style={{ margin: 0, fontSize: '1.55rem', color: 'var(--mf-ink)' }}>{p.title}</h3>
                    </div>
                    <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                      <Badge tone="neutral">{p.format}</Badge>
                      <Badge tone={isVerified ? 'success' : 'warning'}>
                        {isVerified ? 'Verified' : p.evidenceStatus}
                      </Badge>
                    </div>
                  </div>
                  <div className="mf-atelier-progress-track" aria-hidden="true">
                    <div className="mf-atelier-progress-fill" data-tone={isVerified ? 'info' : undefined} style={{ width: isVerified ? '100%' : '45%' }} />
                  </div>
                  <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                      <span className="mf-atelier-chip-mono">{p.region}</span>
                      <span className="mf-atelier-chip-mono">{p.primaryLanguage}</span>
                      <span className="mf-atelier-chip-mono">No Vault required</span>
                    </div>
                    <Link href={`/opportunities?projectId=${encodeURIComponent(p.id)}`} className="mf-btn mf-btn-primary mf-btn-sm">
                      + Draft role call
                    </Link>
                  </div>
                  {!isVerified && (
                    <div className="mf-hint">
                      Awaiting independent reviewer approval before role calls can publish (<Link href="/reviews">Review workspace</Link>).
                    </div>
                  )}
                  {p.summary && <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>{p.summary}</p>}
                  {p.format === 'series' && (
                    <div className="mf-card-subtle mf-stack-sm" style={{ marginTop: '0.4rem' }}>
                      <strong>Episodes ({p.episodes.length})</strong>
                      {p.episodes.map((ep) => (
                        <div key={ep.id} className="mf-muted">Ep {ep.episodeNumber}: {ep.title}</div>
                      ))}
                      <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                        <input
                          aria-label={`New episode title for ${p.title}`}
                          className="mf-input"
                          style={{ flex: 1, minWidth: 160 }}
                          placeholder={`Episode ${p.episodes.length + 1} title`}
                          value={epTitles[p.id] ?? ''}
                          onChange={(e) => setEpTitles((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        />
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => handleAddEpisode(p.id, p.episodes.length + 1)}>
                          Add Episode
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
