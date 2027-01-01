'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Globe,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Badge, EmptyState, ErrorBoundary, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

export interface SubcommunitySummary {
  id: string;
  slug: string;
  displayName: string;
  ownerId: string;
  ownerHandle: string | null;
  ownerStageName: string | null;
  description: string;
  domain: string | null;
  isRoot: boolean;
  defaultLocale: string;
  rulesMarkdown: string;
  discoverable: boolean;
  cacheVersion: number;
  memberCount: number;
  myRole: string | null;
  myStatus: string | null;
  isMember: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CacheSentinel {
  sentinelKey: string;
  generation: number;
  lastSubcommunityId: string | null;
  lastOp: string;
  updatedAt: string | null;
}

interface SpacesListResponse {
  spaces: SubcommunitySummary[];
  sentinel: CacheSentinel;
}

function slugifySpace(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

const SPACES_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    newSpace: string;
    closeForm: string;
    allSpaces: string;
    mySpaces: string;
    filterBtn: string;
    emptyMsg: string;
  }
> = {
  en: {
    eyebrow: 'Subcommunities · Space Isolation & Cache Sentinel',
    heading: 'Craft Spaces',
    lead: 'Dedicated subcommunities for film departments, regional guilds, and private crew rooms with isolated feeds and membership rules.',
    newSpace: 'New space',
    closeForm: 'Close form',
    allSpaces: 'All visible spaces',
    mySpaces: 'My spaces',
    filterBtn: 'Filter',
    emptyMsg: 'No spaces match this filter yet.',
  },
  hi: {
    eyebrow: 'उप-समुदाय · स्पेस अलगाव व कैश सेंटिनल',
    heading: 'शिल्प स्पेसेस',
    lead: 'फ़िल्म विभागों, क्षेत्रीय संघों और निजी क्रू कक्षों के लिए समर्पित उप-समुदाय।',
    newSpace: 'नया स्पेस',
    closeForm: 'फ़ॉर्म बंद करें',
    allSpaces: 'सभी दृश्य स्पेसेस',
    mySpaces: 'मेरे स्पेसेस',
    filterBtn: 'फ़िल्टर',
    emptyMsg: 'इस फ़िल्टर से कोई स्पेस मेल नहीं खाता।',
  },
  te: {
    eyebrow: 'ఉప-సమాజాలు · స్పేస్ ఐసోలేషన్ & క్యాష్ సెంటినెల్',
    heading: 'క్రాఫ్ట్ స్పేసెస్',
    lead: 'ఫిల్మ్ విభాగాలు, ప్రాంతీయ గిల్డ్‌లు మరియు ప్రైవేట్ క్రూ గదుల కోసం ప్రత్యేక ఉప-సమాజాలు.',
    newSpace: 'కొత్త స్పేస్',
    closeForm: 'ఫారమ్ మూసివేయి',
    allSpaces: 'అన్ని స్పేసెస్',
    mySpaces: 'నా స్పేసెస్',
    filterBtn: 'ఫిల్టర్',
    emptyMsg: 'ఈ ఫిల్టర్‌కు సరిపోయే స్పేసెస్ ఇంకా లేవు.',
  },
  ta: {
    eyebrow: 'துணைச் சமூகங்கள் · இடப் பிரிப்பு & தற்காலிக சேமிப்புக் காவல்',
    heading: 'கலை இடங்கள்',
    lead: 'திரைப்படத் துறைகள், பிராந்தியக் குழுக்கள் மற்றும் தனிப்பட்ட குழு அறைகளுக்கான பிரத்யேக துணைச் சமூகங்கள்.',
    newSpace: 'புதிய இடம்',
    closeForm: 'படிவத்தை மூடு',
    allSpaces: 'அனைத்து இடங்களும்',
    mySpaces: 'என் இடங்கள்',
    filterBtn: 'வடிகட்டு',
    emptyMsg: 'இந்த வடிகட்டிக்குப் பொருந்தும் இடங்கள் இல்லை.',
  },
};

export default function SpacesDirectoryPage() {
  const { account, stage, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = SPACES_COPY[locale];
  const queryClient = useQueryClient();
  const isReady = Boolean(account && stage === 'READY');

  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  // Create form state (zero raw UUID inputs!)
  const [displayName, setDisplayName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [domain, setDomain] = useState('');
  const [description, setDescription] = useState('');
  const [rulesMarkdown, setRulesMarkdown] = useState('');
  const [discoverable, setDiscoverable] = useState(true);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  const spacesQuery = useQuery<SpacesListResponse>({
    queryKey: ['community-spaces', account?.accountId ?? 'anon', scope, activeQuery],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (scope === 'mine' && isReady) qs.set('mine', '1');
      if (activeQuery) qs.set('q', activeQuery);
      const res = await apiFetch<SpacesListResponse>(`community/spaces?${qs.toString()}`);
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return {
        spaces: res.data.spaces ?? [],
        sentinel: res.data.sentinel ?? {
          sentinelKey: 'subcommunities_global',
          generation: 1,
          lastSubcommunityId: null,
          lastOp: 'INIT',
          updatedAt: null,
        },
      };
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'subcommunity.updated' || env.event === 'subcommunity.deleted') {
        void queryClient.invalidateQueries({ queryKey: ['community-spaces'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  async function handleCreateSpace(e: React.FormEvent) {
    e.preventDefault();
    const cleanSlug = (slug.trim() || slugifySpace(displayName)).toLowerCase();
    if (!cleanSlug || !displayName.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a space name and URL slug.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ space?: SubcommunitySummary; sentinel?: CacheSentinel }>('community/spaces/upsert', {
      method: 'POST',
      body: {
        slug: cleanSlug,
        displayName: displayName.trim(),
        domain: domain.trim() || null,
        description: description.trim(),
        rulesMarkdown: rulesMarkdown.trim(),
        discoverable,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setDisplayName('');
    setSlug('');
    setSlugEdited(false);
    setDomain('');
    setDescription('');
    setRulesMarkdown('');
    setDiscoverable(true);
    setShowCreate(false);
    setNotice({
      tone: 'success',
      text: `Space "${res.data.space?.displayName ?? cleanSlug}" created (cache sentinel gen ${res.data.sentinel?.generation ?? 'updated'}).`,
    });
    await queryClient.invalidateQueries({ queryKey: ['community-spaces'] });
  }

  const spaces = spacesQuery.data?.spaces ?? [];
  const sentinel = spacesQuery.data?.sentinel;

  return (
    <ErrorBoundary>
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          <span data-testid="spaces-sentinel-badge">
            <Badge tone="info">
              <RefreshCw size={12} aria-hidden="true" />
              Sentinel gen {sentinel?.generation ?? 1}
            </Badge>
          </span>
          {isReady && (
            <button
              type="button"
              className="mf-btn mf-btn-primary mf-btn-sm"
              data-testid="toggle-create-space-btn"
              aria-expanded={showCreate}
              onClick={() => setShowCreate((v) => !v)}
            >
              <Plus size={14} aria-hidden="true" />
              <span>{showCreate ? c.closeForm : c.newSpace}</span>
            </button>
          )}
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {spacesQuery.error && <Alert tone="danger">{spacesQuery.error.message}</Alert>}

      {isReady && showCreate && (
        <section className="mf-card mf-stack" aria-label="Create subcommunity space">
          <div className="mf-card-head" style={{ marginBottom: '0.25rem', paddingBottom: '0.65rem' }}>
            <div>
              <h2 className="mf-h2">Create a subcommunity space</h2>
              <p className="mf-muted" style={{ margin: 0 }}>
                Use a memorable slug and optional domain routing label. Private spaces require owner invites.
              </p>
            </div>
          </div>

          <form className="mf-stack" data-testid="create-space-form" onSubmit={(e) => void handleCreateSpace(e)}>
            <div className="mf-grid-2">
              <Field htmlFor="space-display-name" label="Space title">
                <input
                  id="space-display-name"
                  className="mf-input"
                  value={displayName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDisplayName(val);
                    if (!slugEdited) setSlug(slugifySpace(val));
                  }}
                  placeholder="e.g. Sound Designers Guild"
                  required
                />
              </Field>
              <Field htmlFor="space-slug" label="URL slug" hint="2–49 chars: lowercase letters, numbers, dashes, or underscores.">
                <input
                  id="space-slug"
                  className="mf-input"
                  value={slug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setSlug(slugifySpace(e.target.value));
                  }}
                  placeholder="sound-designers"
                  required
                />
              </Field>
            </div>

            <div className="mf-grid-2">
              <Field htmlFor="space-domain" label="Custom domain (optional)" hint="Lowercase host label, e.g. sound.manfund.local">
                <input
                  id="space-domain"
                  className="mf-input"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value.toLowerCase())}
                  placeholder="sound.manfund.local"
                />
              </Field>
              <Field htmlFor="space-description" label="Summary">
                <input
                  id="space-description"
                  className="mf-input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Foley, field recording, and Dolby Atmos workflows"
                />
              </Field>
            </div>

            <Field htmlFor="space-rules" label="Space rules (Markdown)">
              <textarea
                id="space-rules"
                className="mf-textarea"
                style={{ minHeight: 80 }}
                value={rulesMarkdown}
                onChange={(e) => setRulesMarkdown(e.target.value)}
                placeholder="1. Credit collaborators accurately. 2. Keep private dailies inside invite-only rooms."
              />
            </Field>

            <ToggleSwitch
              id="space-discoverable"
              checked={discoverable}
              onCheckedChange={setDiscoverable}
              label="Discoverable space"
              hint="When off, this space is strictly hidden from non-members and excluded from public feeds."
            />

            <div className="mf-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="mf-btn mf-btn-ghost" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button
                type="submit"
                className="mf-btn mf-btn-primary"
                data-testid="create-space-submit"
                disabled={busy || !displayName.trim() || !slug.trim()}
              >
                <Layers size={15} aria-hidden="true" />
                <span>{busy ? 'Creating…' : 'Create space'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filter & Search Bar */}
      <div className="mf-card mf-stack-sm" style={{ padding: '1rem 1.2rem' }}>
        <div className="mf-row-between" style={{ gap: '0.75rem' }}>
          <div className="mf-tabs-list" role="group" aria-label="Space directory filter" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className="mf-tab-trigger"
              data-state={scope === 'all' ? 'active' : 'inactive'}
              onClick={() => setScope('all')}
            >
              {c.allSpaces}
            </button>
            {isReady && (
              <button
                type="button"
                className="mf-tab-trigger"
                data-state={scope === 'mine' ? 'active' : 'inactive'}
                onClick={() => setScope('mine')}
              >
                {c.mySpaces}
              </button>
            )}
          </div>

          <form
            className="mf-row"
            style={{ flex: 1, maxWidth: 420 }}
            onSubmit={(e) => {
              e.preventDefault();
              setActiveQuery(searchInput.trim());
            }}
          >
            <label htmlFor="spaces-search-input" className="mf-sr-only">
              Search spaces by name or slug
            </label>
            <input
              id="spaces-search-input"
              className="mf-input"
              style={{ flex: 1, minHeight: 36 }}
              placeholder="Search spaces by title or slug…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm">
              <Search size={14} aria-hidden="true" />
              <span>{c.filterBtn}</span>
            </button>
          </form>
        </div>
      </div>

      {/* Directory Grid */}
      {spacesQuery.isLoading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : spaces.length === 0 ? (
        <EmptyState
          title={t('emptyTitle')}
          body={c.emptyMsg}
          action={
            !isReady ? (
              <Link href="/login?next=%2Fspaces" className="mf-btn mf-btn-primary mf-btn-sm">
                Sign in to create or join spaces
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="mf-grid-2" data-testid="spaces-directory-grid">
          {spaces.map((sp) => (
            <Link
              key={sp.id}
              href={`/spaces/${encodeURIComponent(sp.slug)}`}
              className="mf-card mf-stack-sm"
              style={{ textDecoration: 'none', color: 'inherit' }}
              data-testid={`space-card-${sp.slug}`}
            >
              <div className="mf-row-between" style={{ gap: '0.5rem' }}>
                <div className="mf-row" style={{ gap: '0.45rem' }}>
                  <h2 className="mf-h3" style={{ margin: 0 }}>{sp.displayName}</h2>
                  {sp.isRoot && (
                    <Badge tone="success">
                      <Sparkles size={11} aria-hidden="true" /> Root
                    </Badge>
                  )}
                </div>
                <div className="mf-row" style={{ gap: '0.35rem' }}>
                  {sp.discoverable ? (
                    <Badge tone="info">
                      <Globe size={11} aria-hidden="true" /> Discoverable
                    </Badge>
                  ) : (
                    <Badge tone="warning">
                      <Lock size={11} aria-hidden="true" /> Private
                    </Badge>
                  )}
                  <Badge tone="neutral">v{sp.cacheVersion}</Badge>
                </div>
              </div>

              <div className="mf-row mf-muted" style={{ gap: '0.6rem', fontSize: '0.82rem' }}>
                <span className="mf-mono">/{sp.slug}</span>
                {sp.domain && (
                  <>
                    <span>·</span>
                    <span className="mf-mono">{sp.domain}</span>
                  </>
                )}
              </div>

              {sp.description && (
                <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--mf-ink-soft)' }}>
                  {sp.description}
                </p>
              )}

              <div className="mf-row-between" style={{ marginTop: 'auto', paddingTop: '0.4rem' }}>
                <span className="mf-row mf-hint" style={{ gap: '0.35rem' }}>
                  <Users size={13} aria-hidden="true" />
                  <span>{sp.memberCount ?? 0} {(sp.memberCount ?? 0) === 1 ? 'member' : 'members'}</span>
                  {sp.ownerHandle && <span>· @{sp.ownerHandle}</span>}
                </span>
                {sp.myRole && <Badge tone="success">{sp.myRole}</Badge>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
    </ErrorBoundary>
  );
}
