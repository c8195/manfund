'use client';

import { useEffect, useRef, useState } from 'react';
import './studio.css';

interface ApiLog {
  endpoint: string;
  status: number;
  message: string;
}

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

export default function StudioClient() {
  const [subject, setSubject] = useState('studio-demo-1');
  const [email, setEmail] = useState('creator@example.invalid');
  const [phone, setPhone] = useState('+910000000042');
  const [ageYears, setAgeYears] = useState(25);
  const [marketing, setMarketing] = useState(false);

  const [accountId, setAccountId] = useState('');
  const [sessionToken, setSessionToken] = useState('');
  const [emailChallengeToken, setEmailChallengeToken] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [contactStatus, setContactStatus] = useState('NOT_REGISTERED');

  const [handle, setHandle] = useState('CinemaCraft');
  const [stageName, setStageName] = useState('Priya DP (ప్రియ)');
  const [legalName, setLegalName] = useState('Priya Secret Legal Name');
  const [bio, setBio] = useState('Director of photography working in Telugu and English.');
  const [bioPublic, setBioPublic] = useState(false);
  const [languages, setLanguages] = useState('');
  const [goals, setGoals] = useState('');
  const [skipCredits, setSkipCredits] = useState(false);
  const [persona, setPersona] = useState('actor');
  const [departments, setDepartments] = useState<DepartmentDef[]>([]);
  const [crafts, setCrafts] = useState<CraftNode[]>([]);
  const [deptFilter, setDeptFilter] = useState('');
  const [craftQuery, setCraftQuery] = useState('');
  const [craftAttrs, setCraftAttrs] = useState<Record<string, string | boolean>>({});
  const [craftPublicFields, setCraftPublicFields] = useState<string[]>([]);
  const [portfolioTitle, setPortfolioTitle] = useState('Night Shoot Reel 2026');
  const image = useRef<HTMLInputElement>(null);
  const [publicPreview, setPublicPreview] = useState<{
    json: { stageName: string; bio?: string }; handle: string; portfolioCount: number;
    crafts?: { craftId: string; label: string; attributes: Record<string, unknown> }[];
  } | null>(null);
  const [ownerPreview, setOwnerPreview] = useState<{
    legalName: string; portfolio: {id: string; title: string; scanStatus: string}[];
    crafts?: { craftId: string; label: string; attributes: Record<string, unknown> }[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/proxy/profile/taxonomy', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (active && data?.departments && data?.crafts) {
          setDepartments(data.departments);
          setCrafts(data.crafts);
        }
      })
      .catch(() => { /* Keep default options usable if API isn't up yet. */ });
    return () => { active = false; };
  }, []);

  const selectedCraft = crafts.find(c => c.id === persona) ?? null;
  const visibleCrafts = crafts.filter(c => {
    if (deptFilter && c.department !== deptFilter) return false;
    const q = craftQuery.trim().toLowerCase();
    if (!q) return true;
    return c.id.includes(q) || c.label.toLowerCase().includes(q) || c.aliases.some(a => a.toLowerCase().includes(q));
  });
  const [events, setEvents] = useState<unknown>(null);
  const [lastLog, setLastLog] = useState<ApiLog | null>(null);

  const [eligible, setEligible] = useState(false);
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reserved, setReserved] = useState(false);
  const [saved, setSaved] = useState(false);
  const contacts = contactStatus === 'CONTACTS_VERIFIED';
  const step = !sessionToken ? 1 : !contacts ? 2 : !eligible ? 3 : !reserved ? 4 : !saved ? 5 : 6;

  function clearSession() {
    setSessionToken(''); setAccountId(''); setOtpCode(''); setEmailChallengeToken('');
    setLanguages(''); setGoals(''); setSkipCredits(false); setPersona('actor');
    setEligible(false); setSaved(false); setReserved(false); setRights(false);
    setPublicPreview(null); setOwnerPreview(null); setEvents(null);
    setLegalName(''); setStageName(''); setBio(''); setMarketing(false); setBioPublic(false);
    if (image.current) image.current.value = '';
    setContactStatus('SESSION_ENDED');
  }

  async function callApi(endpoint: string, body?: unknown, method: 'GET' | 'POST' = body ? 'POST' : 'GET') {
    const headers: Record<string, string> = {};
    if (sessionToken) headers.authorization = `Bearer ${sessionToken}`;
    if (method === 'POST') headers['content-type'] = 'application/json';
    setBusy(true);
    const route = endpoint.split('?')[0];
    try {
      const res = await fetch(`/api/proxy/${endpoint}`, {
        method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        cache: 'no-store', signal: AbortSignal.timeout(10000),
      });
      const json = await res.json();
      if (res.status === 401) clearSession();
      const feedback: Record<string,string> = {
        'auth/register': 'Account created. Verify your email next.',
        'auth/email/verify': 'Email verified. Request a phone code.',
        'auth/otp/issue': 'Local code filled in. Select Verify OTP.',
        'auth/otp/verify': 'Contacts verified. Confirm your eligibility.',
        'auth/consent': json.ageEligible ? 'Eligibility saved.' : 'This pilot is for adults aged 18 and over.',
        'profile/handles/reserve': 'Handle reserved.',
        'profile/create': 'Profile saved. Compare your public and private views below.',
        'profile/crafts/details': 'Craft-specific fields saved (private by default unless checked).',
        'profile/portfolio': json.quarantined ? 'Saved in private quarantine. Scan pending.' : 'Pending review. This item is still private.',
        'auth/session/revoke': 'Signed out. Private previews cleared.',
      };
      const message = res.ok ? feedback[route] ?? 'Updated.' :
        res.status === 409 ? 'Already in use. Choose a different subject or handle.' :
        res.status === 503 ? 'Local service unavailable. Check the local runner and try again.' :
        String(json.error ?? 'Request failed').replaceAll('_',' ').toLowerCase();
      setLastLog({ endpoint: route, status: res.status, message });
      return { status: res.status, data: json };
    } catch {
      setLastLog({ endpoint: route, status: 0, message: 'Connection interrupted. Check the local runner before retrying.' });
      return { status: 0, data: null };
    } finally { setBusy(false); }
  }

  async function onRegister() {
    const r = await callApi('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject,
      email,
    });
    if (r.status === 201) {
      setAccountId(r.data.account.accountId);
      setSessionToken(r.data.session.token);
      setEmailChallengeToken(r.data.challenge.token);
      setContactStatus(r.data.account.status);
    }
  }

  async function onVerifyEmail() {
    const r = await callApi('auth/email/verify', { token: emailChallengeToken });
    if (r.status === 200) setContactStatus(r.data.status);
  }

  async function onIssueOtp() {
    const r = await callApi('auth/otp/issue', { phone, purpose: 'REGISTRATION' });
    if (r.status === 201) setOtpCode(r.data.code);
  }

  async function onVerifyOtp() {
    const r = await callApi('auth/otp/verify', { phone, purpose: 'REGISTRATION', code: otpCode });
    if (r.status === 200) setContactStatus(r.data.status);
  }

  async function onSaveConsent() {
    const result = await callApi('auth/consent', {
      isAdultConfirmed: ageYears >= 18,
      ageYears,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'marketing', noticeVersion: '2026-12-v1', granted: marketing },
      ],
    });
    setEligible(result.status === 200 && result.data.ageEligible === true);
  }

  async function onReserveHandle() {
    setReserved((await callApi('profile/handles/reserve', { handle })).status === 201);
  }

  async function onResume() {
    const r = await callApi('profile/onboarding/resume');
    if (r.status !== 200) return;
    setLanguages(r.data.languages.join(', '));
    setGoals(r.data.goals.join(', '));
    setSkipCredits(r.data.skippedSteps.includes('credits'));
    if (r.data.craftId) setPersona(r.data.craftId);
  }

  async function onSaveProfile() {
    const split = (value: string) => value.split(',').map(part => part.trim()).filter(Boolean);
    const choices = [
      { step: 'craft', data: { craftId: persona } },
      { step: 'languages', data: { languages: split(languages) } },
      { step: 'goals', data: { goals: split(goals) } },
      { step: 'credits', skip: skipCredits },
    ];
    for (const choice of choices) {
      const r = await callApi('profile/onboarding/step', choice);
      if (r.status !== 200) return;
    }
    const response = await callApi('profile/create', {
      stageName,
      legalName,
      pronouns: null,
      bio,
      activePersona: persona,
      visibility: { bio: bioPublic ? 'PUBLIC' : 'PRIVATE' },
    });
    if (response.status === 201) {
      setSaved(true); setPublicPreview(null); setOwnerPreview(null);
    }
  }

  async function onAddPortfolio() {
    const file = image.current?.files?.[0];
    if (file && (file.type !== 'image/png' || file.size > 40960 || file.size === 0)) {
      setLastLog({ endpoint: 'portfolio', status: 400, message: 'Choose a PNG no larger than 40 KiB.' });
      return;
    }
    const png = file ? btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer()))) : undefined;
    const result = await callApi('profile/portfolio', { title: portfolioTitle, rightsDeclared: rights, png });
    if (result.status === 201) {
      if (image.current) image.current.value = '';
      setRights(false); setOwnerPreview(null);
    }
  }

  async function onSaveCraftDetails() {
    if (!selectedCraft) return;
    const payload: Record<string, unknown> = {};
    for (const f of selectedCraft.fields) {
      const val = craftAttrs[f.key];
      if (val === undefined || val === '') continue;
      if (f.type === 'list') {
        payload[f.key] = String(val).split(',').map(v => v.trim()).filter(Boolean);
      } else if (f.type === 'boolean') {
        payload[f.key] = Boolean(val);
      } else {
        payload[f.key] = String(val);
      }
    }
    await callApi('profile/crafts/details', {
      craftId: selectedCraft.id,
      attributes: payload,
      publicFields: craftPublicFields.filter(k => selectedCraft.fields.some(f => f.key === k)),
    });
  }

  async function onSaveDiscovery() {
    await callApi('profile/skills', { craftIds: [persona], languages: languages.split(',').map(v => v.trim()).filter(Boolean) });
    await callApi('profile/availability', { city: 'Hyderabad', workMode: 'ON_SITE', timezone: 'Asia/Kolkata', intervals: [{ start: '09:00', end: '18:00' }] });
  }

  async function onLoadPreviews() {
    const pub = await callApi(`profile/public?accountId=${encodeURIComponent(accountId)}`, undefined, 'GET');
    if (pub.status === 200) setPublicPreview(pub.data);
    const me = await callApi('profile/me', undefined, 'GET');
    if (me.status === 200) setOwnerPreview(me.data);
  }

  async function onLoadEvents() {
    const r = await callApi(`auth/security-events?accountId=${encodeURIComponent(accountId)}`, undefined, 'GET');
    if (r.status === 200) setEvents(r.data);
  }

  async function onRevokeSession() {
    const r = await callApi('auth/session/revoke', { deviceId: 'registration' });
    if (r.status === 200) clearSession();
  }

  return (
    <div className="studio">
      <header className="studio-header">
        <div>
          <strong>MAN-FUND &nbsp; / &nbsp; CREATOR STUDIO</strong>
          <h1>Build your film profile</h1>
          <div>Local sandbox · Use fictional details only. Data clears when the local server stops.</div>
        </div>
        <a href="/">Service status</a>
      </header>
      <ol className="studio-progress" aria-label="Profile progress">
        {['Account','Contacts','Consent','Handle','Profile','Review'].map((name, i) =>
          <li key={name} aria-current={i + 1 === step ? 'step' : undefined} data-done={i < step - 1}>
            {i < step - 1 ? '✓' : '0' + (i+1)} {name}
          </li>)}
      </ol>
      <div className="studio-banner" role="status" data-error={lastLog && (lastLog.status >= 400 || !lastLog.status)}>
        {busy ? 'Saving…' : lastLog?.message ?? 'Start with the sample account below. Email and phone checks are simulated.'}
      </div>
      <fieldset className="studio-grid" disabled={busy}>
        <section className="studio-card" aria-label="Step 1 Register">
          <h2>1. Sign Up</h2>
          <label>
            Synthetic OIDC subject
            <input type="text" disabled={!!sessionToken} value={subject} onChange={e => setSubject(e.target.value)} />
          </label>
          <label>
            Synthetic email (@example.invalid)
            <input type="email" disabled={!!sessionToken} value={email} onChange={e => setEmail(e.target.value)} />
          </label>
          <button className="studio-btn" type="button" disabled={!!sessionToken} onClick={onRegister}>Register &amp; Issue Challenge</button>
        </section>

        <section className="studio-card" aria-label="Step 2 Verify Contacts">
          <h2>2. Verify Email &amp; Mobile OTP</h2>
          <label>
            Email challenge token (auto-filled)
            <input type="password" value={emailChallengeToken} onChange={e => setEmailChallengeToken(e.target.value)} />
          </label>
          <button className="studio-btn" type="button" disabled={!sessionToken || contactStatus !== 'INCOMPLETE_EMAIL_REQUIRED'} onClick={onVerifyEmail}>Verify Email</button>
          <label>
            Synthetic phone (+91000000XXXX)
            <input type="text" disabled={contacts} value={phone} onChange={e => setPhone(e.target.value)} />
          </label>
          <div className="studio-row">
            <button className="studio-btn secondary" type="button" disabled={contactStatus !== 'INCOMPLETE_PHONE_REQUIRED'} onClick={onIssueOtp}>Issue OTP</button>
            <input type="text" aria-label="OTP code" value={otpCode} onChange={e => setOtpCode(e.target.value)} placeholder="6-digit OTP" />
            <button className="studio-btn" type="button" disabled={!sessionToken || !otpCode || contacts} onClick={onVerifyOtp}>Verify OTP</button>
          </div>
        </section>

        <section className="studio-card" aria-label="Step 3 Consent">
          <h2>3. Age Gate &amp; Consent</h2>
          <label>
            Age (18+ required)
            <input type="number" value={ageYears} onChange={e => { setAgeYears(Number(e.target.value)); setEligible(false); }} />
          </label>
          <label className="studio-check">
            <input type="checkbox" checked={marketing} onChange={e => setMarketing(e.target.checked)} />
            Optional marketing updates (can stay declined)
          </label>
          <button className="studio-btn" type="button" disabled={!contacts} onClick={onSaveConsent}>Save Eligibility &amp; Consent</button>
        </section>

        <section className="studio-card" aria-label="Step 4 Handle">
          <h2>4. Reserve Handle</h2>
          <label>
            Canonical handle (3-30 chars)
            <input type="text" disabled={reserved} value={handle} onChange={e => setHandle(e.target.value)} />
          </label>
          <button className="studio-btn" type="button" disabled={!eligible || reserved} onClick={onReserveHandle}>Reserve Unique Handle</button>
        </section>

        <section className="studio-card" aria-label="Step 5 Profile and Portfolio">
          <h2>5. Profile &amp; Portfolio</h2>
          <label>
            Stage name (public, multilingual)
            <input type="text" value={stageName} onChange={e => setStageName(e.target.value)} />
          </label>
          <label>
            Legal name (private — never public)
            <input type="text" value={legalName} onChange={e => setLegalName(e.target.value)} />
          </label>
          <label>
            Filter by film department ({departments.length || 11} departments)
            <select value={deptFilter} onChange={e => setDeptFilter(e.target.value)}>
              <option value="">All departments ({crafts.length || 55} roles)</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.label.en}</option>)}
            </select>
          </label>
          <label>
            Search roles (e.g. DP, gaffer, foley, VFX)
            <input type="text" value={craftQuery} placeholder="Search 55 film roles…" onChange={e => setCraftQuery(e.target.value)} />
          </label>
          <label>
            Active persona
            <select value={persona} onChange={e => { setPersona(e.target.value); setCraftAttrs({}); setCraftPublicFields([]); }}>
              {visibleCrafts.length > 0
                ? departments
                  .filter(d => !deptFilter || d.id === deptFilter)
                  .map(d => {
                    const group = visibleCrafts.filter(c => c.department === d.id);
                    if (group.length === 0) return null;
                    return (
                      <optgroup key={d.id} label={d.label.en}>
                        {group.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                      </optgroup>
                    );
                  })
                : (
                  <>
                    <option value="actor">actor</option>
                    <option value="producer">producer</option>
                    <option value="editor">editor</option>
                    <option value="sound">sound</option>
                  </>
                )}
            </select>
          </label>
          {selectedCraft && (
            <div style={{ borderTop: '1px solid #cad4cb', paddingTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <strong>Department fields: {selectedCraft.label}</strong>
              {selectedCraft.fields.map(field => (
                <div key={field.key} style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  {field.type === 'boolean' ? (
                    <label className="studio-check">
                      <input
                        type="checkbox"
                        checked={Boolean(craftAttrs[field.key])}
                        onChange={e => setCraftAttrs(prev => ({ ...prev, [field.key]: e.target.checked }))}
                      />
                      {field.label}
                    </label>
                  ) : (
                    <label>
                      {field.label}
                      <input
                        type="text"
                        value={String(craftAttrs[field.key] ?? '')}
                        onChange={e => setCraftAttrs(prev => ({ ...prev, [field.key]: e.target.value }))}
                      />
                    </label>
                  )}
                  <label className="studio-check" style={{ fontSize: '0.78rem' }}>
                    <input
                      type="checkbox"
                      checked={craftPublicFields.includes(field.key)}
                      onChange={e => setCraftPublicFields(prev =>
                        e.target.checked ? [...prev, field.key] : prev.filter(k => k !== field.key))}
                    />
                    Show publicly (unchecked = private)
                  </label>
                </div>
              ))}
              <button type="button" className="studio-btn secondary" disabled={!saved} onClick={onSaveCraftDetails}>
                Save Craft Details
              </button>
            </div>
          )}
          <label>
            Working languages
            <input type="text" value={languages} placeholder="Telugu, English" onChange={e => setLanguages(e.target.value)} />
          </label>
          <label>
            Creative goals
            <input type="text" value={goals} placeholder="Sound editing, field recording" onChange={e => setGoals(e.target.value)} />
          </label>
          <label className="studio-check">
            <input type="checkbox" checked={skipCredits} onChange={e => setSkipCredits(e.target.checked)} />
            Skip credits for now
          </label>
          <button type="button" className="studio-btn secondary" disabled={!eligible} onClick={onResume}>Resume Onboarding</button>
          <label>
            Bio
            <textarea rows={2} value={bio} onChange={e => setBio(e.target.value)} />
          </label>
          <label className="studio-check">
            <input type="checkbox" checked={bioPublic} onChange={e => setBioPublic(e.target.checked)} />
            Show bio in public projection
          </label>
          <button className="studio-btn" type="button" disabled={!eligible || !reserved} onClick={onSaveProfile}>Save Profile</button>
          <button className="studio-btn secondary" type="button" disabled={!saved} onClick={onSaveDiscovery}>Save Skills &amp; Availability</button>
          <label className="studio-check">
            <input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} />
            I own the rights to this portfolio example.
          </label>
          <label>
            Private PNG (optional, synthetic only, up to 40 KiB)
            <input ref={image} type="file" accept="image/png" disabled={!saved} />
          </label>
          <div className="studio-row">
            <input type="text" aria-label="Portfolio item title" value={portfolioTitle} onChange={e => setPortfolioTitle(e.target.value)} />
            <button className="studio-btn secondary" type="button" disabled={!saved || !rights} onClick={onAddPortfolio}>Add Portfolio Item</button>
          </div>
          <button className="studio-btn secondary" type="button" disabled={!saved} onClick={onLoadPreviews}>Load Public vs Owner Views</button>
        </section>

        <section className="studio-card" aria-label="Step 6 Security">
          <h2>6. Security Events &amp; Revoke</h2>
          <div className="studio-row">
            <button className="studio-btn secondary" type="button" disabled={!sessionToken} onClick={onLoadEvents}>Fetch Security Events</button>
            <button className="studio-btn danger" type="button" disabled={!sessionToken} onClick={onRevokeSession}>Revoke Current Session</button>
          </div>
          {events !== null && <pre style={{ fontSize: '0.78rem', overflowX: 'auto' }}>{JSON.stringify(events, null, 2)}</pre>}
          {publicPreview !== null && (
            <div data-public>
              <strong>Public profile</strong>
              <h3>{publicPreview.json.stageName}</h3>
              <div>@{publicPreview.handle}</div>
              <div>{publicPreview.json.bio}</div>
              <div>{publicPreview.portfolioCount} approved examples</div>
              {publicPreview.crafts && publicPreview.crafts.length > 0 && (
                <pre style={{ fontSize: '0.75rem', overflowX: 'auto' }}>{JSON.stringify(publicPreview.crafts, null, 2)}</pre>
              )}
            </div>
          )}
          {ownerPreview !== null && (
            <div data-owner>
              <strong>Private details · only you</strong>
              <div>{ownerPreview.legalName}</div>
              {ownerPreview.portfolio.map(item =>
                <div key={item.id}>{item.title} · {item.scanStatus}</div>)}
              {ownerPreview.crafts && ownerPreview.crafts.length > 0 && (
                <pre style={{ fontSize: '0.75rem', overflowX: 'auto' }}>{JSON.stringify(ownerPreview.crafts, null, 2)}</pre>
              )}
            </div>
          )}
        </section>
      </fieldset>
    </div>
  );
}
