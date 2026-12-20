'use client';

import { ArrowRight, Filter, Search, ShieldCheck, UserCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field, Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';

interface SearchItem {
  id: string; projectTitle: string; projectFormat: string; craftId: string; craftLabel: string;
  title: string; duties: string; language: string; region: string;
  engagementType: string; payStatus: string; currency: string | null;
  amountMin: number | null; amountMax: number | null; payBasis: string | null; expensesNote: string;
}

interface SearchProfile {
  accountId: string; handle: string; stageName: string; pronouns: string | null;
  bio: string | null; craftId: string; craftLabel: string | null;
  region: string | null; workMode: string | null; languages: string[]; clearedPortfolioCount: number;
}

const CURRENCY_SYM: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };
const BASIS_TEXT: Record<string, string> = { HOUR: 'per hour', DAY: 'per day', WEEK: 'per week', MONTH: 'per month', PROJECT: 'per project' };
function formatPay(i: SearchItem) {
  if (i.payStatus === 'UNPAID') return `UNPAID · ${i.engagementType}`;
  const sym = CURRENCY_SYM[i.currency ?? 'INR'] ?? `${i.currency} `;
  const fmt = (n: number | null) => new Intl.NumberFormat('en-IN').format(Number(n ?? 0));
  return `${sym}${fmt(i.amountMin)}–${fmt(i.amountMax)} ${BASIS_TEXT[i.payBasis ?? 'DAY'] ?? ''}`;
}

export default function SearchPage() {
  const [q, setQ] = useState('');
  const [language, setLanguage] = useState('');
  const [region, setRegion] = useState('');
  const [payStatus, setPayStatus] = useState('');
  const [format, setFormat] = useState('');

  const [items, setItems] = useState<SearchItem[]>([]);
  const [profiles, setProfiles] = useState<SearchProfile[]>([]);
  const [total, setTotal] = useState(0);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(async (overrideQ?: string, cursor?: string | null) => {
    const queryText = (overrideQ ?? q).trim();
    const params = new URLSearchParams();
    if (queryText) params.set('q', queryText);
    if (language.trim()) params.set('language', language.trim());
    if (region.trim()) params.set('region', region.trim());
    if (payStatus) params.set('payStatus', payStatus);
    if (format) params.set('format', format);
    if (cursor) params.set('cursor', cursor);

    setBusy(true);
    setError(null);
    const res = await apiFetch<{
      total: number; expandedTerms: string[];
      items: SearchItem[]; profiles: SearchProfile[]; nextCursor: string | null;
    }>(`opportunities/search?${params.toString()}`);
    setBusy(false);
    if (!res.ok) {
      setError(formatApiError(res.error, res.status));
      return;
    }
    setTotal(res.data.total ?? 0);
    setExpanded(res.data.expandedTerms ?? []);
    setNextCursor(res.data.nextCursor ?? null);
    setProfiles(res.data.profiles ?? []);
    setItems(prev => (cursor ? [...prev, ...(res.data.items ?? [])] : (res.data.items ?? [])));
  }, [q, language, region, payStatus, format]);

  useEffect(() => {
    const initialQ = typeof window !== 'undefined' ? (new URLSearchParams(window.location.search).get('q') ?? '') : '';
    if (initialQ) setQ(initialQ);
    void runSearch(initialQ, null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B05 · Universal Multilingual Search (MF-156 / MF-157 / MF-158)</p>
          <h1 className="mf-h1">Search role calls &amp; crew</h1>
          <p className="mf-lead">Search published role calls and opted-in public creator profiles across 11 film departments with curated English, Telugu, and Hindi aliases.</p>
        </div>
        <Badge tone="success"><ShieldCheck size={12} /> Security-barrier view</Badge>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      <form className="mf-card mf-stack" onSubmit={e => { e.preventDefault(); void runSearch(undefined, null); }}>
        <div className="mf-row">
          <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
            <Search size={16} style={{ position: 'absolute', left: 10, top: 12, color: '#5a6d69' }} />
            <input
              aria-label="Search role calls and creators"
              className="mf-input"
              style={{ paddingLeft: 34 }}
              placeholder="Try: DP, editor, sound, gaffer, foley, Hyderabad…"
              value={q}
              onChange={e => setQ(e.target.value)}
            />
          </div>
          <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
            <Filter size={15} /> {busy ? 'Searching…' : 'Search'}
          </button>
        </div>

        <div className="mf-grid-3">
          <Field htmlFor="sr-lang" label="Language">
            <input id="sr-lang" className="mf-input" placeholder="telugu, hindi, english" value={language} onChange={e => setLanguage(e.target.value)} />
          </Field>
          <Field htmlFor="sr-reg" label="Region">
            <input id="sr-reg" className="mf-input" placeholder="Hyderabad, Mumbai" value={region} onChange={e => setRegion(e.target.value)} />
          </Field>
          <div className="mf-grid-2">
            <Field htmlFor="sr-pay" label="Pay status">
              <select id="sr-pay" className="mf-select" value={payStatus} onChange={e => setPayStatus(e.target.value)}>
                <option value="">All</option>
                <option value="PAID">Paid</option>
                <option value="UNPAID">Unpaid</option>
              </select>
            </Field>
            <Field htmlFor="sr-fmt" label="Format">
              <select id="sr-fmt" className="mf-select" value={format} onChange={e => setFormat(e.target.value)}>
                <option value="">All</option>
                <option value="film">Film</option>
                <option value="short">Short</option>
                <option value="music">Music</option>
                <option value="reels">Reels</option>
                <option value="series">Series</option>
              </select>
            </Field>
          </div>
        </div>

        {expanded.length > 0 && (
          <div className="mf-hint">Expanded multilingual terms: <code className="mf-mono">{expanded.slice(0, 8).join(', ')}</code></div>
        )}
      </form>

      <Tabs defaultValue="opportunities">
        <TabsList>
          <TabsTrigger value="opportunities">Published Role Calls ({total})</TabsTrigger>
          <TabsTrigger value="creators"><UserCircle2 size={15} /> Creators ({profiles.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="opportunities">
          <div className="mf-stack">
            {items.length === 0 ? (
              <div className="mf-card mf-stack-sm">
                <strong>No published role calls match yet.</strong>
                <span className="mf-muted">Only role calls on reviewer-verified projects with approved evidence appear publicly. Check the Creators tab or draft a project in /projects.</span>
              </div>
            ) : items.map(item => (
              <Link
                key={item.id}
                href={`/opportunities/${encodeURIComponent(item.id)}`}
                className="mf-card mf-stack-sm"
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                <div className="mf-row-between">
                  <h2 className="mf-h3" style={{ margin: 0 }}>{item.title}</h2>
                  <div className="mf-row">
                    <Badge tone={item.payStatus === 'PAID' ? 'success' : 'warning'}>{item.payStatus} · {item.engagementType}</Badge>
                    <Badge tone="neutral">{item.projectFormat}</Badge>
                  </div>
                </div>
                <div className="mf-muted">{item.projectTitle} · {item.craftLabel} · {item.region} · {item.language}</div>
                {item.duties && <p style={{ margin: 0, fontSize: '0.9rem' }}>{item.duties}</p>}
                <div className="mf-row-between">
                  <strong>{formatPay(item)}</strong>
                  <span className="mf-row" style={{ color: 'var(--mf-primary)', fontSize: '0.86rem', fontWeight: 600 }}>
                    View &amp; draft application <ArrowRight size={14} />
                  </span>
                </div>
              </Link>
            ))}
            {nextCursor && (
              <div style={{ textAlign: 'center' }}>
                <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => void runSearch(undefined, nextCursor)}>
                  Load next page (keyset cursor)
                </button>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="creators">
          <div className="mf-grid-2">
            {profiles.length === 0 ? (
              <div className="mf-card mf-muted">No opted-in public creators match these filters yet. Only verified profiles with handles appear here (legal names &amp; contacts never exposed).</div>
            ) : profiles.map(p => (
              <Link
                key={p.accountId}
                href={`/u/${encodeURIComponent(p.handle)}`}
                className="mf-card mf-stack-sm"
                style={{ textDecoration: 'none', color: 'inherit' }}
              >
                <div className="mf-row-between">
                  <strong>{p.stageName}</strong>
                  <Badge tone="info">{p.craftLabel ?? p.craftId}</Badge>
                </div>
                <div className="mf-muted">@{p.handle}{p.region ? ` · ${p.region}` : ''}{p.workMode ? ` (${p.workMode})` : ''}</div>
                {p.bio && <p style={{ margin: 0, fontSize: '0.9rem' }}>{p.bio}</p>}
                <div className="mf-row-between">
                  <span className="mf-hint">{p.languages.join(', ') || 'Languages not listed'}</span>
                  <span className="mf-hint">{p.clearedPortfolioCount} cleared items</span>
                </div>
              </Link>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
