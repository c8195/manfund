'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Building2,
  Edit3,
  Inbox,
  Mail,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, EmptyState, ErrorBoundary, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

interface OrgProfile {
  id: string;
  owner_id: string;
  org_type: 'COMPANY_STUDIO' | 'SPONSOR_VENDOR';
  display_name: string;
  region: string;
  visibility: 'PUBLIC' | 'PRIVATE';
  website_url: string | null;
}

interface OrgShowcase {
  id: string;
  orgId: string;
  slug: string;
  title: string;
  bodyMarkdown: string;
  bodyHtml: string;
  published: boolean;
  leadFormEnabled: boolean;
  leadFormTitle: string;
  leadFormDescription: string;
  leadButtonText: string;
  createdAt: string;
  updatedAt: string;
  orgDisplayName: string | null;
  orgType: string | null;
  orgRegion: string | null;
  orgVisibility: string | null;
  isOwner: boolean;
}

function slugifyShowcase(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

const ORGS_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    manageOrgs: string;
    consentBadge: string;
    directory: string;
    tabAll: string;
    tabMine: string;
  }
> = {
  en: {
    eyebrow: 'Organizations & Studios · Public Showcases & Consent-Gated Lead Inbox',
    heading: 'Organization showcases',
    lead: 'Explore verified studio and vendor showcase pages, send consent-gated enquiries, and manage owner-only lead inboxes.',
    manageOrgs: 'Manage Orgs & Credits',
    consentBadge: 'Consent-gated leads',
    directory: 'Showcase directory',
    tabAll: 'All visible',
    tabMine: 'My showcases',
  },
  hi: {
    eyebrow: 'संस्थाएँ व स्टूडियो · सार्वजनिक शोकेस व सहमति-आधारित लीड इनबॉक्स',
    heading: 'संस्था शोकेस',
    lead: 'सत्यापित स्टूडियो और विक्रेता शोकेस पृष्ठ देखें, सहमति-आधारित पूछताछ भेजें और स्वामी-केवल लीड इनबॉक्स प्रबंधित करें।',
    manageOrgs: 'संस्थाएँ व क्रेडिट्स प्रबंधित करें',
    consentBadge: 'सहमति-नियंत्रित लीड्स',
    directory: 'शोकेस निर्देशिका',
    tabAll: 'सभी दृश्य',
    tabMine: 'मेरे शोकेस',
  },
  te: {
    eyebrow: 'సంస్థలు & స్టూడియోలు · పబ్లిక్ షోకేసులు & సమ్మతి-ఆధారిత లీడ్ ఇన్‌బాక్స్',
    heading: 'సంస్థ ప్రదర్శనలు',
    lead: 'ధృవీకరించబడిన స్టూడియో మరియు వెండర్ షోకేస్ పేజీలను చూడండి, సమ్మతి-ఆధారిత విచారణలు పంపండి.',
    manageOrgs: 'సంస్థలు & క్రెడిట్స్ నిర్వహించు',
    consentBadge: 'సమ్మతి-ఆధారిత లీడ్స్',
    directory: 'షోకేస్ డైరెక్టరీ',
    tabAll: 'అన్ని',
    tabMine: 'నా షోకేసులు',
  },
  ta: {
    eyebrow: 'நிறுவனங்கள் & ஸ்டுடியோக்கள் · பொதுக் காட்சிகள் & ஒப்புதல்-அடிப்படையிலான இன்பாக்ஸ்',
    heading: 'நிறுவனக் காட்சிகள்',
    lead: 'சரிபார்க்கப்பட்ட ஸ்டுடியோ மற்றும் விற்பனையாளர் காட்சிப் பக்கங்களைப் பார்த்து, ஒப்புதலுடன் விசாரணைகளை அனுப்பவும்.',
    manageOrgs: 'நிறுவனங்கள் & வரவுகளை நிர்வகி',
    consentBadge: 'ஒப்புதல்-கட்டுப்படுத்தப்பட்ட விசாரணைகள்',
    directory: 'காட்சி அடைவு',
    tabAll: 'அனைத்தும்',
    tabMine: 'என் காட்சிகள்',
  },
};

export default function OrgShowcasesPage() {
  const { account, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = ORGS_COPY[locale];
  const queryClient = useQueryClient();
  const accountKey = account?.accountId ?? 'anon';

  const [tab, setTab] = useState<'all' | 'mine'>('all');
  const [searchText, setSearchText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  // Quick inline org creator (used when owner doesn't have an org yet or wants a new one)
  const [showNewOrg, setShowNewOrg] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgType, setNewOrgType] = useState<'COMPANY_STUDIO' | 'SPONSOR_VENDOR'>('COMPANY_STUDIO');
  const [newOrgRegion, setNewOrgRegion] = useState('Hyderabad');

  // Create / Edit Showcase form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [orgId, setOrgId] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [title, setTitle] = useState('');
  const [bodyMarkdown, setBodyMarkdown] = useState('');
  const [published, setPublished] = useState(false);
  const [leadFormEnabled, setLeadFormEnabled] = useState(true);
  const [leadFormTitle, setLeadFormTitle] = useState('Get in touch');
  const [leadFormDescription, setLeadFormDescription] = useState('');
  const [leadButtonText, setLeadButtonText] = useState('Send enquiry');

  const showcasesQuery = useQuery<OrgShowcase[]>({
    queryKey: ['org-showcases', accountKey, tab],
    queryFn: async () => {
      const qs = tab === 'mine' && account ? '?mine=1' : '';
      const res = await apiFetch<{ showcases?: OrgShowcase[] }>(`credits/orgs/showcases${qs}`);
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data.showcases ?? [];
    },
  });

  const orgsQuery = useQuery<OrgProfile[]>({
    queryKey: ['credits-orgs-for-showcase', accountKey],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ orgs?: OrgProfile[] }>('credits/orgs');
      if (!res.ok) return [];
      return res.data.orgs ?? [];
    },
  });

  const ownedOrgs = useMemo(() => {
    if (!account?.accountId) return [];
    return (orgsQuery.data ?? []).filter((o) => o.owner_id === account.accountId);
  }, [orgsQuery.data, account?.accountId]);

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'org_lead.created' || env.event === 'org_lead.updated') {
        void queryClient.invalidateQueries({ queryKey: ['org-showcases'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  useEffect(() => {
    if (!orgId && ownedOrgs[0]?.id) {
      setOrgId(ownedOrgs[0].id);
    }
  }, [orgId, ownedOrgs]);

  const filteredShowcases = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = showcasesQuery.data ?? [];
    if (!q) return list;
    return list.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        (s.orgDisplayName ?? '').toLowerCase().includes(q) ||
        (s.orgRegion ?? '').toLowerCase().includes(q),
    );
  }, [showcasesQuery.data, searchText]);

  function resetShowcaseForm() {
    setEditingId(null);
    setSlug('');
    setSlugTouched(false);
    setTitle('');
    setBodyMarkdown('');
    setPublished(false);
    setLeadFormEnabled(true);
    setLeadFormTitle('Get in touch');
    setLeadFormDescription('');
    setLeadButtonText('Send enquiry');
  }

  function startEditShowcase(s: OrgShowcase) {
    setEditingId(s.id);
    setOrgId(s.orgId);
    setSlug(s.slug);
    setSlugTouched(true);
    setTitle(s.title);
    setBodyMarkdown(s.bodyMarkdown ?? '');
    setPublished(Boolean(s.published));
    setLeadFormEnabled(Boolean(s.leadFormEnabled));
    setLeadFormTitle(s.leadFormTitle || 'Get in touch');
    setLeadFormDescription(s.leadFormDescription ?? '');
    setLeadButtonText(s.leadButtonText || 'Send enquiry');
    setNotice({ tone: 'info', text: `Editing showcase "${s.title}".` });
  }

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<OrgProfile>('credits/orgs', {
      method: 'POST',
      body: {
        orgType: newOrgType,
        displayName: newOrgName.trim(),
        region: newOrgRegion.trim() || 'Hyderabad',
        visibility: 'PUBLIC',
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNewOrgName('');
    setShowNewOrg(false);
    setOrgId(res.data.id);
    await queryClient.invalidateQueries({ queryKey: ['credits-orgs-for-showcase'] });
    setNotice({ tone: 'success', text: `Organization "${res.data.display_name}" created.` });
  }

  async function handleSaveShowcase(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId) {
      setNotice({ tone: 'danger', text: 'Select or create an organization first.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const effectiveSlug = (slug.trim() || slugifyShowcase(title)).toLowerCase();
    const res = await apiFetch<{ showcase: OrgShowcase }>('credits/orgs/showcases/upsert', {
      method: 'POST',
      body: {
        ...(editingId ? { id: editingId } : {}),
        orgId,
        slug: effectiveSlug,
        title: title.trim(),
        bodyMarkdown,
        published,
        leadFormEnabled,
        leadFormTitle: leadFormTitle.trim() || 'Get in touch',
        leadFormDescription: leadFormDescription.trim(),
        leadButtonText: leadButtonText.trim() || 'Send enquiry',
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const saved = res.data.showcase;
    resetShowcaseForm();
    await queryClient.invalidateQueries({ queryKey: ['org-showcases'] });
    setNotice({
      tone: 'success',
      text: saved.published
        ? `Showcase "${saved.title}" published.`
        : `Showcase draft "${saved.title}" saved (visible only to you until published).`,
    });
  }

  async function handleDeleteShowcase(s: OrgShowcase) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('credits/orgs/showcases/delete', {
      method: 'POST',
      body: { id: s.id, orgId: s.orgId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (editingId === s.id) resetShowcaseForm();
    await queryClient.invalidateQueries({ queryKey: ['org-showcases'] });
    setNotice({ tone: 'success', text: `Showcase "${s.title}" deleted.` });
  }

  return (
    <ErrorBoundary>
    <div className="mf-stack" data-testid="orgs-page">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          {account && (
            <Link href="/credits" className="mf-btn mf-btn-secondary mf-btn-sm">
              {c.manageOrgs}
            </Link>
          )}
          <Badge tone="info"><Building2 size={12} /> {c.consentBadge}</Badge>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {showcasesQuery.error && <Alert tone="danger">{showcasesQuery.error.message}</Alert>}

      <div className="mf-grid-2">
        {/* Directory column */}
        <section className="mf-card mf-stack-sm" aria-labelledby="orgs-directory-heading" data-testid="orgs-directory">
          <div className="mf-row-between">
            <h2 id="orgs-directory-heading" className="mf-h2">
              {c.directory} ({filteredShowcases.length})
            </h2>
            {account && (
              <div className="mf-tabs-list" role="group" aria-label="Showcase visibility filter" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className="mf-tab-trigger"
                  data-state={tab === 'all' ? 'active' : 'inactive'}
                  aria-pressed={tab === 'all'}
                  data-testid="orgs-tab-all"
                  onClick={() => setTab('all')}
                >
                  {c.tabAll}
                </button>
                <button
                  type="button"
                  className="mf-tab-trigger"
                  data-state={tab === 'mine' ? 'active' : 'inactive'}
                  aria-pressed={tab === 'mine'}
                  data-testid="orgs-tab-mine"
                  onClick={() => setTab('mine')}
                >
                  {c.tabMine}
                </button>
              </div>
            )}
          </div>

          <div className="mf-row" style={{ gap: '0.45rem' }}>
            <label htmlFor="orgs-search-input" className="mf-sr-only">Filter showcases</label>
            <Search size={15} className="mf-muted" aria-hidden="true" />
            <input
              id="orgs-search-input"
              data-testid="orgs-search-input"
              className="mf-input"
              style={{ flex: 1, minHeight: 36, padding: '0.35rem 0.75rem' }}
              placeholder="Filter by studio, title, slug, or region…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>

          {showcasesQuery.isLoading ? (
            <Skeleton count={3} label={t('loading')} />
          ) : filteredShowcases.length === 0 ? (
            <EmptyState
              title={t('emptyTitle')}
              body={tab === 'mine' ? 'You have not created any org showcase pages yet.' : 'No published organization showcases yet.'}
            />
          ) : (
            <div className="mf-stack-sm">
              {filteredShowcases.map((s) => (
                <article
                  key={s.id}
                  className="mf-card-subtle mf-stack-sm"
                  data-testid={`showcase-card-${s.slug}`}
                >
                  <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="mf-row" style={{ gap: '0.4rem', marginBottom: '0.2rem' }}>
                        {!s.published && <Badge tone="warning">Draft</Badge>}
                        {s.orgVisibility === 'PRIVATE' && <Badge tone="neutral">Private org</Badge>}
                        {s.leadFormEnabled && (
                          <Badge tone="success"><Mail size={11} /> Enquiries open</Badge>
                        )}
                        {s.isOwner && <Badge tone="info">Owner</Badge>}
                      </div>
                      <h3 className="mf-h3">
                        <Link
                          href={`/orgs/${encodeURIComponent(s.id)}`}
                          data-testid={`showcase-link-${s.slug}`}
                          style={{ textDecoration: 'none', color: 'var(--mf-ink)' }}
                        >
                          {s.title}
                        </Link>
                      </h3>
                      <div className="mf-muted" style={{ fontSize: '0.82rem' }}>
                        {s.orgDisplayName || 'Studio'}
                        {s.orgRegion ? ` · ${s.orgRegion}` : ''}
                        {' · '}
                        <span className="mf-mono">/{s.slug}</span>
                      </div>
                    </div>
                  </div>

                  <div className="mf-row-between">
                    <Link
                      href={`/orgs/${encodeURIComponent(s.id)}`}
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      data-testid={`showcase-open-${s.slug}`}
                    >
                      <span>{s.isOwner ? 'View & Lead Inbox' : 'View Showcase'}</span>
                      {s.isOwner ? <Inbox size={13} /> : <ArrowRight size={13} />}
                    </Link>

                    {s.isOwner && (
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        <button
                          type="button"
                          className="mf-btn mf-btn-ghost mf-btn-sm"
                          aria-label={`Edit ${s.title}`}
                          data-testid={`showcase-edit-${s.slug}`}
                          onClick={() => startEditShowcase(s)}
                        >
                          <Edit3 size={13} />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          className="mf-btn mf-btn-ghost mf-btn-sm"
                          aria-label={`Delete ${s.title}`}
                          data-testid={`showcase-delete-${s.slug}`}
                          disabled={busy}
                          onClick={() => void handleDeleteShowcase(s)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Create / Edit column */}
        <div className="mf-stack">
          {account ? (
            <>
              <form
                className="mf-card mf-stack-sm"
                onSubmit={handleSaveShowcase}
                aria-labelledby="showcase-form-heading"
                data-testid="showcase-form"
              >
                <div className="mf-row-between">
                  <h2 id="showcase-form-heading" className="mf-h2">
                    <Plus size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                    {editingId ? 'Edit organization showcase' : 'Create organization showcase'}
                  </h2>
                  {editingId && (
                    <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={resetShowcaseForm}>
                      Cancel edit
                    </button>
                  )}
                </div>

                {ownedOrgs.length === 0 ? (
                  <Alert tone="info">
                    You do not own any studio/vendor organization yet. Create one below or in <Link href="/credits">/credits</Link> first.
                  </Alert>
                ) : (
                  <Field htmlFor="showcase-org-select" label="Organization">
                    <select
                      id="showcase-org-select"
                      data-testid="showcase-org-select"
                      className="mf-select"
                      value={orgId}
                      onChange={(e) => setOrgId(e.target.value)}
                      required
                    >
                      {ownedOrgs.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.display_name} ({o.org_type})
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                <div>
                  <button
                    type="button"
                    className="mf-btn mf-btn-ghost mf-btn-sm"
                    data-testid="toggle-new-org-btn"
                    onClick={() => setShowNewOrg((v) => !v)}
                  >
                    <Building2 size={13} />
                    <span>{showNewOrg ? 'Hide quick org creator' : 'Create a new organization'}</span>
                  </button>
                </div>

                <div className="mf-grid-2">
                  <Field htmlFor="showcase-title" label="Showcase title">
                    <input
                      id="showcase-title"
                      data-testid="showcase-title-input"
                      className="mf-input"
                      value={title}
                      onChange={(e) => {
                        const next = e.target.value;
                        setTitle(next);
                        if (!slugTouched && !editingId) {
                          setSlug(slugifyShowcase(next));
                        }
                      }}
                      placeholder="Sunrise Post & Sound"
                      required
                      minLength={2}
                      maxLength={120}
                    />
                  </Field>
                  <Field htmlFor="showcase-slug" label="URL slug" hint="Lowercase letters, numbers, hyphens (3–64)">
                    <input
                      id="showcase-slug"
                      data-testid="showcase-slug-input"
                      className="mf-input mf-mono"
                      value={slug}
                      onChange={(e) => {
                        setSlugTouched(true);
                        setSlug(e.target.value.toLowerCase());
                      }}
                      placeholder="sunrise-post-sound"
                      required
                      pattern="[a-z0-9][a-z0-9\-]{1,62}[a-z0-9]"
                    />
                  </Field>
                </div>

                <Field htmlFor="showcase-body" label="Showcase page content (Markdown, sanitized on save)">
                  <textarea
                    id="showcase-body"
                    data-testid="showcase-body-input"
                    className="mf-textarea"
                    rows={5}
                    value={bodyMarkdown}
                    onChange={(e) => setBodyMarkdown(e.target.value)}
                    placeholder="## Capabilities&#10;Dolby Atmos mixing, DI color grading, and dailies pipeline."
                  />
                </Field>

                <ToggleSwitch
                  id="showcase-published"
                  checked={published}
                  onCheckedChange={setPublished}
                  label="Published publicly"
                  hint="Draft showcases remain invisible to non-owners."
                />

                <ToggleSwitch
                  id="showcase-lead-enabled"
                  checked={leadFormEnabled}
                  onCheckedChange={setLeadFormEnabled}
                  label="Enable consent-gated enquiry form"
                  hint="Submissions go strictly to the organization owner's private lead inbox."
                />

                {leadFormEnabled && (
                  <div className="mf-card-subtle mf-stack-sm">
                    <div className="mf-grid-2">
                      <Field htmlFor="lead-form-title" label="Enquiry form heading">
                        <input
                          id="lead-form-title"
                          data-testid="showcase-lead-title-input"
                          className="mf-input"
                          value={leadFormTitle}
                          onChange={(e) => setLeadFormTitle(e.target.value)}
                          maxLength={150}
                          required
                        />
                      </Field>
                      <Field htmlFor="lead-btn-text" label="Submit button label">
                        <input
                          id="lead-btn-text"
                          data-testid="showcase-lead-btn-input"
                          className="mf-input"
                          value={leadButtonText}
                          onChange={(e) => setLeadButtonText(e.target.value)}
                          maxLength={40}
                          required
                        />
                      </Field>
                    </div>
                    <Field htmlFor="lead-form-desc" label="Enquiry prompt description (optional)">
                      <input
                        id="lead-form-desc"
                        data-testid="showcase-lead-desc-input"
                        className="mf-input"
                        value={leadFormDescription}
                        onChange={(e) => setLeadFormDescription(e.target.value)}
                        placeholder="Share project dates, deliverables, and preferred contact method."
                        maxLength={500}
                      />
                    </Field>
                  </div>
                )}

                <button
                  type="submit"
                  className="mf-btn mf-btn-primary"
                  disabled={busy || ownedOrgs.length === 0}
                  data-testid="showcase-save-btn"
                >
                  {editingId ? 'Save showcase changes' : 'Save showcase page'}
                </button>
              </form>

              {showNewOrg && (
                <form
                  className="mf-card mf-stack-sm"
                  onSubmit={handleCreateOrg}
                  aria-labelledby="quick-org-heading"
                  data-testid="quick-org-form"
                >
                  <h3 id="quick-org-heading" className="mf-h3">Quick-create studio / vendor organization</h3>
                  <div className="mf-grid-2">
                    <Field htmlFor="quick-org-name" label="Organization name">
                      <input
                        id="quick-org-name"
                        data-testid="quick-org-name-input"
                        className="mf-input"
                        value={newOrgName}
                        onChange={(e) => setNewOrgName(e.target.value)}
                        required
                      />
                    </Field>
                    <Field htmlFor="quick-org-type" label="Type">
                      <select
                        id="quick-org-type"
                        className="mf-select"
                        value={newOrgType}
                        onChange={(e) => setNewOrgType(e.target.value as 'COMPANY_STUDIO' | 'SPONSOR_VENDOR')}
                      >
                        <option value="COMPANY_STUDIO">Company / Studio</option>
                        <option value="SPONSOR_VENDOR">Sponsor / Vendor</option>
                      </select>
                    </Field>
                  </div>
                  <Field htmlFor="quick-org-region" label="Region">
                    <input
                      id="quick-org-region"
                      className="mf-input"
                      value={newOrgRegion}
                      onChange={(e) => setNewOrgRegion(e.target.value)}
                    />
                  </Field>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} data-testid="quick-org-submit-btn">
                    Create organization
                  </button>
                </form>
              )}
            </>
          ) : (
            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2">Publish an organization showcase</h2>
              <p className="mf-muted" style={{ margin: 0 }}>
                Sign in to create showcase pages for your studio or vendor organization and review incoming enquiries.
              </p>
              <div>
                <Link href="/login?next=/orgs" className="mf-btn mf-btn-primary mf-btn-sm">
                  Sign in to manage showcases
                </Link>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
    </ErrorBoundary>
  );
}
