'use client';

import { ArrowRight, Clapperboard, Film, Plus } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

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

export default function ProjectsPage() {
  const { account, loading } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<'film' | 'music' | 'short' | 'reels' | 'series'>('short');
  const [region, setRegion] = useState('Hyderabad');
  const [primaryLanguage, setPrimaryLanguage] = useState('telugu');
  const [summary, setSummary] = useState('');
  const [epTitles, setEpTitles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const loadProjects = useCallback(async () => {
    const res = await apiFetch<{ projects: Project[] }>('opportunities/projects');
    if (res.ok) setProjects(res.data.projects ?? []);
  }, []);

  useEffect(() => {
    if (account?.status === 'CONTACTS_VERIFIED' && account.ageEligible) {
      void loadProjects();
    }
  }, [account, loadProjects]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('opportunities/projects', {
      method: 'POST',
      body: { title: title.trim(), format, region: region.trim(), primaryLanguage: primaryLanguage.trim(), summary: summary.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setTitle('');
    setSummary('');
    await loadProjects();
    setNotice({ tone: 'success', text: 'Project created (no Vault required for role-call drafting). Evidence verification is reviewer-controlled.' });
  }

  async function handleAddEpisode(projectId: string, nextNum: number) {
    const epTitle = (epTitles[projectId] ?? '').trim() || `Episode ${nextNum}`;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('opportunities/projects/episodes', {
      method: 'POST',
      body: { projectId, episodeNumber: nextNum, title: epTitle },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEpTitles(prev => ({ ...prev, [projectId]: '' }));
    await loadProjects();
    setNotice({ tone: 'success', text: `Added Episode ${nextNum} to series.` });
  }

  if (loading) return <div className="mf-card">Loading projects…</div>;
  if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) {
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

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B05 · Verified Projects (MF-079 / MF-120)</p>
          <h1 className="mf-h1">Projects</h1>
          <p className="mf-lead">Every format shares the same publication checks. Only series projects enable episode hierarchies, and no Vault is required to publish a role call.</p>
        </div>
        <Link href="/opportunities" className="mf-btn mf-btn-primary mf-btn-sm">
          Manage Role Calls <ArrowRight size={14} />
        </Link>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <form className="mf-card mf-stack" onSubmit={handleCreate}>
          <div className="mf-card-head">
            <h2 className="mf-h2" style={{ margin: 0 }}>Create project</h2>
            <Badge tone="info">No Vault needed</Badge>
          </div>
          <Field htmlFor="prj-title" label="Project title">
            <input id="prj-title" className="mf-input" placeholder="Midnight Auto" value={title} onChange={e => setTitle(e.target.value)} required />
          </Field>
          <div className="mf-grid-2">
            <Field htmlFor="prj-format" label="Production format">
              <select id="prj-format" className="mf-select" value={format} onChange={e => setFormat(e.target.value as Project['format'])}>
                <option value="film">Feature Film</option>
                <option value="short">Short Film</option>
                <option value="music">Music Video</option>
                <option value="reels">Reels / Digital</option>
                <option value="series">Series (supports episodes)</option>
              </select>
            </Field>
            <Field htmlFor="prj-lang" label="Primary language">
              <input id="prj-lang" className="mf-input" value={primaryLanguage} onChange={e => setPrimaryLanguage(e.target.value)} />
            </Field>
          </div>
          <Field htmlFor="prj-region" label="Region / shooting base">
            <input id="prj-region" className="mf-input" value={region} onChange={e => setRegion(e.target.value)} />
          </Field>
          <Field htmlFor="prj-sum" label="Public summary">
            <textarea id="prj-sum" className="mf-textarea" value={summary} onChange={e => setSummary(e.target.value)} placeholder="Brief non-confidential logline…" />
          </Field>
          <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
            <Plus size={16} /> Create project
          </button>
        </form>

        <div className="mf-stack">
          <h2 className="mf-h2">Your projects ({projects.length})</h2>
          {projects.length === 0 ? (
            <div className="mf-card mf-muted">No projects created yet. Create a short film, music video, feature, reel, or series on the left.</div>
          ) : projects.map(p => (
            <article key={p.id} className="mf-card mf-stack-sm">
              <div className="mf-row-between">
                <div className="mf-row">
                  {p.format === 'series' ? <Clapperboard size={18} color="#0f6b53" /> : <Film size={18} color="#0f6b53" />}
                  <strong>{p.title}</strong>
                </div>
                <div className="mf-row">
                  <Badge tone="neutral">{p.format}</Badge>
                  <Badge tone={p.evidenceStatus === 'APPROVED' && p.publisherVerified ? 'success' : 'warning'}>
                    {p.evidenceStatus === 'APPROVED' && p.publisherVerified ? 'Verified' : p.evidenceStatus}
                  </Badge>
                </div>
              </div>
              <div className="mf-row-between">
                <div className="mf-muted">{p.region} · {p.primaryLanguage} · No Vault required</div>
                <Link href={`/opportunities?projectId=${encodeURIComponent(p.id)}`} className="mf-btn mf-btn-primary mf-btn-sm">
                  + Draft role call
                </Link>
              </div>
              {p.evidenceStatus !== 'APPROVED' && (
                <div className="mf-hint">
                  Awaiting independent reviewer approval before role calls can publish (<Link href="/admin/review">Reviewer Console</Link>).
                </div>
              )}
              {p.summary && <p style={{ margin: 0, fontSize: '0.9rem' }}>{p.summary}</p>}
              {p.format === 'series' && (
                <div className="mf-card-subtle mf-stack-sm" style={{ marginTop: '0.4rem' }}>
                  <strong>Episodes ({p.episodes.length})</strong>
                  {p.episodes.map(ep => (
                    <div key={ep.id} className="mf-muted">Ep {ep.episodeNumber}: {ep.title}</div>
                  ))}
                  <div className="mf-row">
                    <input
                      aria-label={`New episode title for ${p.title}`}
                      className="mf-input"
                      style={{ flex: 1 }}
                      placeholder={`Episode ${p.episodes.length + 1} title`}
                      value={epTitles[p.id] ?? ''}
                      onChange={e => setEpTitles(prev => ({ ...prev, [p.id]: e.target.value }))}
                    />
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => handleAddEpisode(p.id, p.episodes.length + 1)}>
                      Add Episode
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
