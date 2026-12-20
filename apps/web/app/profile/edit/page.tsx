'use client';

import {
  Award,
  CalendarClock,
  Eye,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Dialog,
  DialogContent,
  DialogTrigger,
  Field,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleSwitch,
} from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n } from '../../../lib/i18n';

interface CraftField {
  key: string;
  label: string;
  type: 'text' | 'list' | 'url' | 'boolean';
  maxLength: number;
}

interface CraftNode {
  id: string;
  department: string;
  label: string;
  localizedLabels: { en: string; te: string; hi: string };
  aliases: string[];
  fields: CraftField[];
}

interface DepartmentDef {
  id: string;
  label: { en: string; te: string; hi: string };
}

interface SavedCraft {
  craftId: string;
  department: string;
  label: string;
  attributes: Record<string, unknown>;
  publicFields: string[];
}

interface Interval {
  start: string;
  end: string;
}

interface MePayload {
  accountId: string;
  handle: string | null;
  handleLastRenamedAt: number | null;
  handleCooldownSeconds: number;
  stageName: string;
  legalName: string | null;
  pronouns: string | null;
  bio: string;
  bioPublic: boolean;
  links: string[];
  activePersona: string;
  availability: { city: string; workMode: string; timezone: string; intervals: Interval[] } | null;
  skills: { craftIds: string[]; languages: string[] };
  credentials: { id: string; title: string; tier: string; establishesIdentity: boolean; createdAt: number }[];
  badges: { id: string; tier: string; issuer: string; scope: string; expiresAt: number; disclosure: string }[];
  crafts: SavedCraft[];
}

interface PublicPreview {
  handle: string | null;
  portfolioCount: number;
  json: { stageName: string; bio?: string; pronouns?: string | null; links?: string[]; activePersonaLabel?: string };
  crafts?: { craftId: string; department: string; label: string; attributes: Record<string, unknown> }[];
}

export default function ProfileEditPage() {
  const { account, loading, refresh } = useAuth();
  const { locale } = useI18n();

  const [departments, setDepartments] = useState<DepartmentDef[]>([]);
  const [crafts, setCrafts] = useState<CraftNode[]>([]);
  const [savedCrafts, setSavedCrafts] = useState<SavedCraft[]>([]);

  const [handle, setHandle] = useState<string | null>(null);
  const [newHandle, setNewHandle] = useState('');
  const [handleLastRenamedAt, setHandleLastRenamedAt] = useState<number | null>(null);
  const [handleCooldownSeconds, setHandleCooldownSeconds] = useState(2592000);

  const [stageName, setStageName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [pronouns, setPronouns] = useState('');
  const [bio, setBio] = useState('');
  const [bioPublic, setBioPublic] = useState(false);
  const [linksText, setLinksText] = useState('');
  const [activePersona, setActivePersona] = useState('cinematographer');

  const [deptFilter, setDeptFilter] = useState('');
  const [craftQuery, setCraftQuery] = useState('');
  const [editingCraftId, setEditingCraftId] = useState('cinematographer');
  const [craftAttrs, setCraftAttrs] = useState<Record<string, string | boolean>>({});
  const [craftPublicFields, setCraftPublicFields] = useState<string[]>([]);

  const [city, setCity] = useState('');
  const [workMode, setWorkMode] = useState('ON_SITE');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [intervals, setIntervals] = useState<Interval[]>([{ start: '09:00', end: '18:00' }]);
  const [skillCrafts, setSkillCrafts] = useState('cinematographer');
  const [skillLangs, setSkillLangs] = useState('Telugu, English');

  const [credTitle, setCredTitle] = useState('');
  const [credentials, setCredentials] = useState<MePayload['credentials']>([]);
  const [badgeTier, setBadgeTier] = useState('PERSONAL_IDENTITY');
  const [badgeIssuer, setBadgeIssuer] = useState('synthetic-review');
  const [badgeScope, setBadgeScope] = useState('identity');
  const [badgeDays, setBadgeDays] = useState(30);
  const [badges, setBadges] = useState<MePayload['badges']>([]);

  const [publicPreview, setPublicPreview] = useState<PublicPreview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const [profileExists, setProfileExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const hydrateCraftForm = useCallback((craftId: string, list: SavedCraft[]) => {
    const existing = list.find((c) => c.craftId === craftId);
    if (!existing) {
      setCraftAttrs({});
      setCraftPublicFields([]);
      return;
    }
    const flat: Record<string, string | boolean> = {};
    for (const [k, v] of Object.entries(existing.attributes ?? {})) {
      flat[k] = Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? v : String(v ?? '');
    }
    setCraftAttrs(flat);
    setCraftPublicFields(existing.publicFields ?? []);
  }, []);

  const loadAll = useCallback(async () => {
    const taxRes = await apiFetch<{ departments: DepartmentDef[]; crafts: CraftNode[] }>('profile/taxonomy');
    if (taxRes.ok && taxRes.data.crafts) {
      setDepartments(taxRes.data.departments);
      setCrafts(taxRes.data.crafts);
    }
    const meRes = await apiFetch<MePayload>('profile/me');
    if (meRes.ok && meRes.data.accountId) {
      const m = meRes.data;
      setProfileExists(true);
      setHandle(m.handle);
      setHandleLastRenamedAt(m.handleLastRenamedAt);
      setHandleCooldownSeconds(m.handleCooldownSeconds || 2592000);
      setStageName(m.stageName ?? '');
      setLegalName(m.legalName ?? '');
      setPronouns(m.pronouns ?? '');
      setBio(m.bio ?? '');
      setBioPublic(Boolean(m.bioPublic));
      setLinksText((m.links ?? []).join('\n'));
      setActivePersona(m.activePersona || 'cinematographer');
      setEditingCraftId(m.activePersona || 'cinematographer');
      setSavedCrafts(m.crafts ?? []);
      hydrateCraftForm(m.activePersona || 'cinematographer', m.crafts ?? []);
      if (m.availability) {
        setCity(m.availability.city);
        setWorkMode(m.availability.workMode);
        setTimezone(m.availability.timezone);
        setIntervals(m.availability.intervals?.length ? m.availability.intervals : [{ start: '09:00', end: '18:00' }]);
      }
      if (m.skills?.craftIds?.length) setSkillCrafts(m.skills.craftIds.join(', '));
      if (m.skills?.languages?.length) setSkillLangs(m.skills.languages.join(', '));
      setCredentials(m.credentials ?? []);
      setBadges(m.badges ?? []);
    } else {
      // Load saved onboarding craft/languages defaults for first-time editors
      const obRes = await apiFetch<{ craftId?: string; languages?: string[] }>('profile/onboarding/resume');
      if (obRes.ok) {
        if (obRes.data.craftId) {
          setActivePersona(obRes.data.craftId);
          setEditingCraftId(obRes.data.craftId);
          setSkillCrafts(obRes.data.craftId);
        }
        if (obRes.data.languages?.length) setSkillLangs(obRes.data.languages.join(', '));
      }
    }
  }, [hydrateCraftForm]);

  useEffect(() => {
    if (account && account.status === 'CONTACTS_VERIFIED' && account.ageEligible) {
      void loadAll();
    }
  }, [account, loadAll]);

  const selectedCraft = crafts.find((c) => c.id === editingCraftId) ?? null;
  const visibleCrafts = crafts.filter((c) => {
    if (deptFilter && c.department !== deptFilter) return false;
    const q = craftQuery.trim().toLowerCase();
    if (!q) return true;
    return c.id.includes(q) || c.label.toLowerCase().includes(q) || c.aliases.some((a) => a.toLowerCase().includes(q));
  });

  function selectCraftForEditing(nextId: string) {
    setEditingCraftId(nextId);
    hydrateCraftForm(nextId, savedCrafts);
  }

  async function saveIdentity(e: React.FormEvent) {
    e.preventDefault();
    if (!stageName.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a public stage name.' });
      return;
    }
    const links = linksText.split('\n').map((l) => l.trim()).filter(Boolean);
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('profile/create', {
      method: 'POST',
      body: {
        stageName: stageName.trim(),
        legalName: legalName.trim(),
        pronouns: pronouns.trim() || null,
        bio: bio.trim(),
        links,
        activePersona,
        visibility: { bio: bioPublic ? 'PUBLIC' : 'PRIVATE' },
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setProfileExists(true);
    await loadAll();
    await refresh();
    setNotice({ tone: 'success', text: 'Profile identity saved. Legal name stays strictly private and your full workspace is now unlocked.' });
  }

  async function handleReserveOrRename() {
    if (!newHandle.trim()) return;
    setBusy(true);
    setNotice(null);
    const route = handle ? 'profile/handles/rename' : 'profile/handles/reserve';
    const res = await apiFetch<{ handle?: string; nextAllowedAt?: number; error?: string }>(route, {
      method: 'POST',
      body: handle ? { newHandle: newHandle.trim() } : { handle: newHandle.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      const extra = res.data?.nextAllowedAt
        ? ` Next rename allowed after ${new Date(res.data.nextAllowedAt).toLocaleDateString()}.`
        : '';
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) + extra });
      return;
    }
    setHandle(res.data.handle ?? newHandle.trim().toLowerCase());
    setNewHandle('');
    await loadAll();
    setNotice({ tone: 'success', text: `Handle updated to @${res.data.handle}.` });
  }

  async function saveCraftDetails() {
    if (!selectedCraft) return;
    const attributes: Record<string, unknown> = {};
    for (const f of selectedCraft.fields) {
      const raw = craftAttrs[f.key];
      if (raw === undefined || raw === '') continue;
      if (f.type === 'list') {
        attributes[f.key] = String(raw).split(',').map((v) => v.trim()).filter(Boolean);
      } else if (f.type === 'boolean') {
        attributes[f.key] = Boolean(raw);
      } else {
        attributes[f.key] = String(raw);
      }
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('profile/crafts/details', {
      method: 'POST',
      body: {
        craftId: selectedCraft.id,
        attributes,
        publicFields: craftPublicFields.filter((k) => selectedCraft.fields.some((f) => f.key === k)),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const listRes = await apiFetch<{ crafts: SavedCraft[] }>('profile/crafts/details');
    if (listRes.ok && listRes.data.crafts) {
      setSavedCrafts(listRes.data.crafts);
    }
    setNotice({ tone: 'success', text: `Saved ${selectedCraft.label} fields. Only toggled fields appear publicly.` });
  }

  async function saveDiscovery() {
    if (!city.trim()) {
      setNotice({ tone: 'danger', text: 'Enter your working city.' });
      return;
    }
    const craftIds = skillCrafts.split(',').map((s) => s.trim()).filter(Boolean);
    const languages = skillLangs.split(',').map((s) => s.trim()).filter(Boolean);
    setBusy(true);
    setNotice(null);
    const sRes = await apiFetch('profile/skills', { method: 'POST', body: { craftIds, languages } });
    if (!sRes.ok) {
      setBusy(false);
      setNotice({ tone: 'danger', text: formatApiError(sRes.error, sRes.status) });
      return;
    }
    const aRes = await apiFetch('profile/availability', {
      method: 'POST',
      body: { city: city.trim(), workMode, timezone: timezone.trim() || 'Asia/Kolkata', intervals },
    });
    setBusy(false);
    if (!aRes.ok) {
      setNotice({ tone: 'danger', text: formatApiError(aRes.error, aRes.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Skills, languages, and availability windows saved to PostgreSQL.' });
  }

  async function addCredential() {
    if (!credTitle.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('profile/credential', { method: 'POST', body: { title: credTitle.trim() } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setCredTitle('');
    await loadAll();
    setNotice({ tone: 'success', text: 'Self-reported credential added (clearly marked as non-identity-establishing).' });
  }

  async function addBadge() {
    setBusy(true);
    setNotice(null);
    const expiresAt = Date.now() + Math.max(1, Number(badgeDays)) * 24 * 60 * 60 * 1000;
    const res = await apiFetch('profile/badge', {
      method: 'POST',
      body: { tier: badgeTier, issuer: badgeIssuer.trim(), scope: badgeScope.trim(), expiresAt },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await loadAll();
    setNotice({ tone: 'success', text: 'Expiring disclosure badge recorded.' });
  }

  async function openPublicPreview() {
    if (!account) return;
    const qs = handle ? `handle=${encodeURIComponent(handle)}` : `accountId=${encodeURIComponent(account.accountId)}`;
    const res = await apiFetch<PublicPreview>(`profile/public?${qs}`);
    if (res.ok) {
      setPublicPreview(res.data);
      setPreviewOpen(true);
    } else {
      setNotice({ tone: 'warning', text: 'Save your profile identity first to generate a public projection.' });
    }
  }

  if (loading) return <div className="mf-card">Loading profile workspace…</div>;
  if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Sign in &amp; verify to edit your profile</h1>
        <p className="mf-lead">Profile editing requires a verified email, mobile OTP, and 18+ consent.</p>
        <div className="mf-row">
          <Link href="/signup" className="mf-btn mf-btn-primary">Create / verify account</Link>
        </div>
      </div>
    );
  }

  const cooldownActive = handleLastRenamedAt !== null && Date.now() - handleLastRenamedAt < handleCooldownSeconds * 1000;
  const nextRenameDate = handleLastRenamedAt
    ? new Date(handleLastRenamedAt + handleCooldownSeconds * 1000).toLocaleDateString()
    : null;

  return (
    <div>
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B04 · Creator Profile Workspace</p>
          <h1 className="mf-h1">Edit profile</h1>
          <p className="mf-lead">Every field defaults to private until you explicitly choose to share it publicly.</p>
        </div>
        <div className="mf-row">
          {handle && (
            <Link href={`/u/${encodeURIComponent(handle)}`} className="mf-btn mf-btn-secondary mf-btn-sm">
              Public URL: /u/{handle}
            </Link>
          )}
          <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
            <DialogTrigger asChild>
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" onClick={openPublicPreview}>
                <Eye size={15} /> Compare public vs private
              </button>
            </DialogTrigger>
            <DialogContent
              title="Public vs Private Comparison"
              description="Left: exactly what casting and anonymous visitors see. Right: private owner-only fields."
            >
              <div className="mf-grid-2">
                <div className="mf-card-subtle mf-stack-sm" data-public-preview>
                  <Badge tone="success">Public projection</Badge>
                  <h3 className="mf-h2">{publicPreview?.json.stageName ?? stageName}</h3>
                  {publicPreview?.handle && <div className="mf-muted">@{publicPreview.handle}</div>}
                  <div>{publicPreview?.json.bio || <span className="mf-muted">Bio hidden (private)</span>}</div>
                  <div className="mf-muted">{publicPreview?.portfolioCount ?? 0} cleared portfolio items</div>
                  {publicPreview?.crafts?.map((c) => (
                    <div key={c.craftId} className="mf-muted">
                      <strong>{c.label}:</strong> {JSON.stringify(c.attributes)}
                    </div>
                  ))}
                </div>
                <div className="mf-card-subtle mf-stack-sm" data-owner-preview>
                  <Badge tone="warning">Owner-only (RLS)</Badge>
                  <div><strong>Legal name:</strong> {legalName || '—'}</div>
                  <div><strong>Active persona:</strong> {activePersona}</div>
                  <div><strong>City / Mode:</strong> {city ? `${city} (${workMode})` : '—'}</div>
                  <div><strong>Saved crafts:</strong> {savedCrafts.length}</div>
                  <div className="mf-muted">Never returned by public views or unauthenticated routes.</div>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Tabs defaultValue="identity">
        <TabsList>
          <TabsTrigger value="identity"><UserCircle2 size={15} /> Identity &amp; Handle</TabsTrigger>
          <TabsTrigger value="crafts"><Sparkles size={15} /> Crafts ({savedCrafts.length})</TabsTrigger>
          <TabsTrigger value="availability"><CalendarClock size={15} /> Skills &amp; Availability</TabsTrigger>
          <TabsTrigger value="credentials"><Award size={15} /> Credentials &amp; Badges</TabsTrigger>
        </TabsList>

        <TabsContent value="identity">
          <div className="mf-grid-2">
            <form className="mf-card mf-stack" onSubmit={saveIdentity}>
              <div className="mf-card-head">
                <h2 className="mf-h2">Identity projection</h2>
                <Badge tone={profileExists ? 'success' : 'warning'}>{profileExists ? 'Saved' : 'Draft'}</Badge>
              </div>
              <Field htmlFor="prof-stage" label="Stage name" badge={<Badge tone="success">Public</Badge>} hint="Multilingual supported (e.g. Priya DP · ప్రియ).">
                <input id="prof-stage" className="mf-input" value={stageName} onChange={(e) => setStageName(e.target.value)} required />
              </Field>
              <Field htmlFor="prof-legal" label="Legal name" badge={<Badge tone="warning">Private</Badge>} hint="Never shown on public profiles or search.">
                <input id="prof-legal" className="mf-input" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
              </Field>
              <div className="mf-grid-2">
                <Field htmlFor="prof-pronouns" label="Pronouns (optional)">
                  <input id="prof-pronouns" className="mf-input" placeholder="she/her, they/them" value={pronouns} onChange={(e) => setPronouns(e.target.value)} />
                </Field>
                <Field htmlFor="prof-persona" label="Active persona">
                  <select id="prof-persona" className="mf-select" value={activePersona} onChange={(e) => setActivePersona(e.target.value)}>
                    {crafts.length > 0 ? departments.map((d) => (
                      <optgroup key={d.id} label={d.label[locale] ?? d.label.en}>
                        {crafts.filter((c) => c.department === d.id).map((c) => (
                          <option key={c.id} value={c.id}>{c.localizedLabels[locale] ?? c.label}</option>
                        ))}
                      </optgroup>
                    )) : <option value={activePersona}>{activePersona}</option>}
                  </select>
                </Field>
              </div>
              <Field htmlFor="prof-bio" label="Bio">
                <textarea id="prof-bio" className="mf-textarea" value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Describe your film experience and collaborations…" />
              </Field>
              <div className="mf-card-subtle">
                <ToggleSwitch
                  id="prof-bio-public"
                  checked={bioPublic}
                  onCheckedChange={setBioPublic}
                  label="Show bio publicly"
                  hint="Unchecked keeps your bio visible only to you."
                />
              </div>
              <Field htmlFor="prof-links" label="Public links (one per line)" hint="Only https:// or http:// links without embedded credentials.">
                <textarea id="prof-links" className="mf-textarea mf-mono" placeholder="https://example.invalid/reel" value={linksText} onChange={(e) => setLinksText(e.target.value)} />
              </Field>
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save identity'}
              </button>
            </form>

            <div className="mf-stack">
              <div className="mf-card mf-stack">
                <div className="mf-card-head">
                  <h2 className="mf-h2">Canonical handle</h2>
                  {handle ? <Badge tone="success">@{handle}</Badge> : <Badge tone="warning">Unreserved</Badge>}
                </div>
                <p className="mf-muted" style={{ margin: 0 }}>
                  {handle
                    ? `Current public address: /u/${handle}. Renaming retires the old alias permanently to prevent impersonation.`
                    : 'Reserve a canonical lowercase handle (3–30 characters) to enable your public URL.'}
                </p>
                {cooldownActive && handle && (
                  <Alert tone="warning">
                    Rename cooldown is active until <strong>{nextRenameDate}</strong> (30-day anti-impersonation policy). You can test the policy rejection below.
                  </Alert>
                )}
                <Field htmlFor="prof-handle" label={handle ? 'New handle' : 'Handle to reserve'}>
                  <div className="mf-row">
                    <input id="prof-handle" className="mf-input mf-mono" style={{ flex: 1 }} value={newHandle} placeholder="cinemacraft2" onChange={(e) => setNewHandle(e.target.value)} />
                    <button type="button" className="mf-btn mf-btn-secondary" disabled={busy || !newHandle.trim()} onClick={handleReserveOrRename}>
                      {handle ? 'Rename handle' : 'Reserve'}
                    </button>
                  </div>
                </Field>
              </div>

              <div className="mf-card mf-stack-sm">
                <h2 className="mf-h3">Saved craft personas</h2>
                {savedCrafts.length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>No department-specific fields saved yet. Open the Crafts tab to add details for any of the 55 film roles.</p>
                ) : (
                  <div className="mf-row">
                    {savedCrafts.map((sc) => (
                      <button
                        key={sc.craftId}
                        type="button"
                        className="mf-chip-btn"
                        data-selected={activePersona === sc.craftId}
                        onClick={() => setActivePersona(sc.craftId)}
                      >
                        {sc.label} ({sc.publicFields.length} public)
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="crafts">
          <div className="mf-card mf-stack">
            <div className="mf-card-head">
              <div>
                <h2 className="mf-h2">Department-specific craft details</h2>
                <p className="mf-muted" style={{ margin: 0 }}>No home address, government IDs, or biometrics are ever collected here (ADR-016 / ADR-019).</p>
              </div>
              {selectedCraft && <Badge tone="info">{selectedCraft.localizedLabels[locale] ?? selectedCraft.label}</Badge>}
            </div>

            <div className="mf-grid-3">
              <Field htmlFor="craft-dept" label="Department">
                <select id="craft-dept" className="mf-select" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                  <option value="">All 11 departments</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.label[locale] ?? d.label.en}</option>)}
                </select>
              </Field>
              <Field htmlFor="craft-q" label="Search role">
                <div style={{ position: 'relative' }}>
                  <Search size={15} style={{ position: 'absolute', left: 10, top: 12, color: '#5a6d69' }} />
                  <input id="craft-q" className="mf-input" style={{ paddingLeft: 32 }} placeholder="DP, gaffer, foley…" value={craftQuery} onChange={(e) => setCraftQuery(e.target.value)} />
                </div>
              </Field>
              <Field htmlFor="craft-pick" label="Role to edit">
                <select id="craft-pick" className="mf-select" value={editingCraftId} onChange={(e) => selectCraftForEditing(e.target.value)}>
                  {visibleCrafts.map((c) => (
                    <option key={c.id} value={c.id}>{c.localizedLabels[locale] ?? c.label}</option>
                  ))}
                </select>
              </Field>
            </div>

            {selectedCraft && (
              <div className="mf-grid-2">
                {selectedCraft.fields.map((field) => {
                  const isPublic = craftPublicFields.includes(field.key);
                  return (
                    <div key={field.key} className="mf-card-subtle mf-stack-sm">
                      {field.type === 'boolean' ? (
                        <ToggleSwitch
                          id={`cf-${field.key}`}
                          checked={Boolean(craftAttrs[field.key])}
                          onCheckedChange={(v) => setCraftAttrs((prev) => ({ ...prev, [field.key]: v }))}
                          label={field.label}
                        />
                      ) : (
                        <Field htmlFor={`cf-${field.key}`} label={field.label} hint={field.type === 'list' ? 'Comma-separated list' : undefined}>
                          <input
                            id={`cf-${field.key}`}
                            className="mf-input"
                            value={String(craftAttrs[field.key] ?? '')}
                            onChange={(e) => setCraftAttrs((prev) => ({ ...prev, [field.key]: e.target.value }))}
                          />
                        </Field>
                      )}
                      <ToggleSwitch
                        id={`cf-pub-${field.key}`}
                        checked={isPublic}
                        onCheckedChange={(checked) =>
                          setCraftPublicFields((prev) => checked ? [...new Set([...prev, field.key])] : prev.filter((k) => k !== field.key))
                        }
                        label={isPublic ? 'Visible on public card' : 'Private (owner only)'}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mf-row">
              <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !profileExists || !selectedCraft} onClick={saveCraftDetails}>
                Save craft details
              </button>
              {!profileExists && <span className="mf-muted">Save Identity first to unlock craft persistence.</span>}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="availability">
          <div className="mf-card mf-stack">
            <h2 className="mf-h2">Skills, languages &amp; working availability</h2>
            <div className="mf-grid-3">
              <Field htmlFor="av-city" label="City / base location">
                <input id="av-city" className="mf-input" placeholder="Hyderabad, Mumbai, Chennai" value={city} onChange={(e) => setCity(e.target.value)} />
              </Field>
              <Field htmlFor="av-mode" label="Work mode">
                <select id="av-mode" className="mf-select" value={workMode} onChange={(e) => setWorkMode(e.target.value)}>
                  <option value="ON_SITE">On-site</option>
                  <option value="HYBRID">Hybrid</option>
                  <option value="REMOTE">Remote</option>
                </select>
              </Field>
              <Field htmlFor="av-tz" label="Timezone">
                <input id="av-tz" className="mf-input mf-mono" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
              </Field>
            </div>

            <div className="mf-grid-2">
              <Field htmlFor="sk-crafts" label="Skill craft IDs (comma-separated)" hint="Example: cinematographer, gaffer, colorist">
                <input id="sk-crafts" className="mf-input mf-mono" value={skillCrafts} onChange={(e) => setSkillCrafts(e.target.value)} />
              </Field>
              <Field htmlFor="sk-langs" label="Working languages (comma-separated)" hint="Example: Telugu, English, Hindi">
                <input id="sk-langs" className="mf-input" value={skillLangs} onChange={(e) => setSkillLangs(e.target.value)} />
              </Field>
            </div>

            <div className="mf-card-subtle mf-stack-sm">
              <div className="mf-row-between">
                <strong>Availability intervals</strong>
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  onClick={() => setIntervals((prev) => [...prev, { start: '10:00', end: '17:00' }])}
                >
                  <Plus size={14} /> Add window
                </button>
              </div>
              {intervals.map((iv, idx) => (
                <div key={idx} className="mf-row">
                  <input
                    aria-label={`Window ${idx + 1} start`}
                    type="time"
                    className="mf-input"
                    style={{ maxWidth: 160 }}
                    value={iv.start}
                    onChange={(e) => setIntervals((prev) => prev.map((x, i) => i === idx ? { ...x, start: e.target.value } : x))}
                  />
                  <span>to</span>
                  <input
                    aria-label={`Window ${idx + 1} end`}
                    type="time"
                    className="mf-input"
                    style={{ maxWidth: 160 }}
                    value={iv.end}
                    onChange={(e) => setIntervals((prev) => prev.map((x, i) => i === idx ? { ...x, end: e.target.value } : x))}
                  />
                  {intervals.length > 1 && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      aria-label={`Remove window ${idx + 1}`}
                      onClick={() => setIntervals((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="mf-row">
              <button type="button" className="mf-btn mf-btn-primary" disabled={busy} onClick={saveDiscovery}>
                Save skills &amp; availability
              </button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="credentials">
          <div className="mf-grid-2">
            <div className="mf-card mf-stack">
              <div className="mf-card-head">
                <h2 className="mf-h2">Self-reported credentials</h2>
                <Badge tone="neutral">MF-025</Badge>
              </div>
              <p className="mf-muted" style={{ margin: 0 }}>Diplomas, workshops, and certificates are explicitly marked SELF_REPORTED and never establish identity.</p>
              <Field htmlFor="cred-title" label="Credential title">
                <div className="mf-row">
                  <input id="cred-title" className="mf-input" style={{ flex: 1 }} placeholder="Cinematography Diploma (FTII)" value={credTitle} onChange={(e) => setCredTitle(e.target.value)} />
                  <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !credTitle.trim()} onClick={addCredential}>Add</button>
                </div>
              </Field>
              <div className="mf-stack-sm">
                {credentials.map((c) => (
                  <div key={c.id} className="mf-card-subtle mf-row-between">
                    <div>
                      <strong>{c.title}</strong>
                      <div className="mf-muted">Does not establish identity</div>
                    </div>
                    <Badge tone="warning">{c.tier}</Badge>
                  </div>
                ))}
                {credentials.length === 0 && <span className="mf-muted">No credentials added yet.</span>}
              </div>
            </div>

            <div className="mf-card mf-stack">
              <div className="mf-card-head">
                <h2 className="mf-h2">Expiring disclosure badges</h2>
                <Badge tone="neutral">MF-028</Badge>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="bdg-tier" label="Tier">
                  <select id="bdg-tier" className="mf-select" value={badgeTier} onChange={(e) => setBadgeTier(e.target.value)}>
                    <option value="PERSONAL_IDENTITY">PERSONAL_IDENTITY</option>
                    <option value="ORG_REPRESENTATION">ORG_REPRESENTATION</option>
                  </select>
                </Field>
                <Field htmlFor="bdg-days" label="Expires in (days)">
                  <input id="bdg-days" type="number" min={1} max={365} className="mf-input" value={badgeDays} onChange={(e) => setBadgeDays(Number(e.target.value))} />
                </Field>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="bdg-issuer" label="Issuer">
                  <input id="bdg-issuer" className="mf-input" value={badgeIssuer} onChange={(e) => setBadgeIssuer(e.target.value)} />
                </Field>
                <Field htmlFor="bdg-scope" label="Scope">
                  <input id="bdg-scope" className="mf-input" value={badgeScope} onChange={(e) => setBadgeScope(e.target.value)} />
                </Field>
              </div>
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={addBadge}>
                <Shield size={15} /> Record badge (sandbox)
              </button>
              <div className="mf-stack-sm">
                {badges.map((b) => (
                  <div key={b.id} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between">
                      <strong>{b.tier}</strong>
                      <Badge tone="info">Expires {new Date(b.expiresAt).toLocaleDateString()}</Badge>
                    </div>
                    <div className="mf-muted">{b.disclosure}</div>
                    <div className="mf-hint">Issuer: {b.issuer} · Scope: {b.scope}</div>
                  </div>
                ))}
                {badges.length === 0 && <span className="mf-muted">No badges recorded yet.</span>}
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
