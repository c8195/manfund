'use client';

import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, EmptyState, Field, Skeleton } from '../../../components/ui';
import { apiPost, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';

interface AdminProject {
  id: string; ownerId: string; title: string; format: string; region: string;
  primaryLanguage: string; version: number; publisherVerified: boolean; photoIdLiveMatch: boolean;
  evidenceStatus: string; evidenceRef: string | null;
}

interface HeldTask {
  id: string; ownerId: string; opportunityId: string; title: string;
  durationMinutes: number; paid: boolean; status: string; holdReason: string | null;
}

const ADMIN_REVIEW_COPY: Record<Locale, {
  eyebrow: string;
  heading: string;
  lead: string;
  refresh: string;
  craftReviews: string;
  backProjects: string;
  accessDenied403: string;
  enterEvidence: string;
  conflict409: string;
  decisionSaved: string;
  indepRequired: string;
  mfaRequired: string;
  noGrantBody: string;
  mfaBody: string;
  needsMfaBody: string;
  verifyMfa: string;
  setupMfa: string;
  switchReviewer: string;
  projectsHeading: string;
  selfDenied: string;
  noProjects: string;
  ownHint: string;
  ownerLabel: string;
  evidenceRef: string;
  approveBtn: string;
  withdrawBtn: string;
  rejectBtn: string;
  heldHeading: string;
  noHeld: string;
  paid: string;
  unpaid: string;
  releaseBtn: string;
  closeBtn: string;
}> = {
  en: {
    eyebrow: 'Review workspace',
    heading: 'Project & assessment review',
    lead: 'Users with project-review permission review publisher identity, project evidence and assessment holds. A global administrator role or Studio Vault is not required.',
    refresh: 'Refresh reviews',
    craftReviews: 'Craft & reel reviews',
    backProjects: 'Back to Projects',
    accessDenied403: 'Your account does not currently have active project-review access with MFA. A user with that permission can review other users’ submissions.',
    enterEvidence: 'Enter the evidence reference you reviewed before approving.',
    conflict409: 'This project was updated since you loaded it. Refresh reviews and inspect the latest revision before deciding.',
    decisionSaved: 'Review decision saved.',
    indepRequired: 'Independent reviewer account required',
    mfaRequired: 'Fresh MFA verification required',
    noGrantBody: 'This creator account does not hold project-review permission (project owners cannot approve their own projects). Sign in with the separate local-reviewer account — or rerun .\\tools\\setup-local-reviewer.ps1 if its 8-hour grant expired.',
    mfaBody: 'Your MFA is active, but the review permission check denied access. Refresh reviews or renew the local reviewer assignment.',
    needsMfaBody: 'Your project-review permission is assigned, but your session needs a fresh 5-minute authenticator code (Verify MFA).',
    verifyMfa: 'Verify MFA',
    setupMfa: 'Set up or verify MFA',
    switchReviewer: 'Switch to local-reviewer',
    projectsHeading: 'Projects',
    selfDenied: 'Self-approval denied',
    noProjects: 'No projects in queue.',
    ownHint: 'Another reviewer must review your project.',
    ownerLabel: 'Owner',
    evidenceRef: 'Evidence reference',
    approveBtn: 'Approve Publisher & Evidence',
    withdrawBtn: 'Withdraw Evidence',
    rejectBtn: 'Reject',
    heldHeading: 'Held assessment tasks',
    noHeld: 'No tasks currently held by anti-free-labor caps.',
    paid: 'Paid',
    unpaid: 'Unpaid',
    releaseBtn: 'Release',
    closeBtn: 'Close',
  },
  hi: {
    eyebrow: 'समीक्षा कार्यक्षेत्र',
    heading: 'प्रोजेक्ट और मूल्यांकन समीक्षा',
    lead: 'प्रोजेक्ट-समीक्षा अनुमति वाले उपयोगकर्ता प्रकाशक पहचान, प्रोजेक्ट साक्ष्य और मूल्यांकन रोक की समीक्षा करते हैं।',
    refresh: 'समीक्षाएं रीफ्रेश करें',
    craftReviews: 'क्राफ्ट और रील समीक्षा',
    backProjects: 'प्रोजेक्ट्स पर वापस',
    accessDenied403: 'आपके खाते के पास वर्तमान में MFA के साथ सक्रिय प्रोजेक्ट-समीक्षा पहुंच नहीं है।',
    enterEvidence: 'स्वीकृत करने से पहले समीक्षा किया गया साक्ष्य संदर्भ दर्ज करें।',
    conflict409: 'आपके लोड करने के बाद यह प्रोजेक्ट अपडेट हुआ है। समीक्षाएं रीफ्रेश करें।',
    decisionSaved: 'समीक्षा निर्णय सहेजा गया।',
    indepRequired: 'स्वतंत्र समीक्षक खाता आवश्यक',
    mfaRequired: 'ताज़ा MFA सत्यापन आवश्यक',
    noGrantBody: 'इस क्रिएटर खाते में प्रोजेक्ट-समीक्षा अनुमति नहीं है। अलग समीक्षक खाते से साइन इन करें।',
    mfaBody: 'आपका MFA सक्रिय है, लेकिन समीक्षा अनुमति जांच ने पहुंच अस्वीकार कर दी।',
    needsMfaBody: 'आपकी समीक्षा अनुमति सक्रिय है, लेकिन ताज़ा MFA कोड आवश्यक है।',
    verifyMfa: 'MFA सत्यापित करें',
    setupMfa: 'MFA सेट अप या सत्यापित करें',
    switchReviewer: 'स्थानीय समीक्षक पर स्विच करें',
    projectsHeading: 'प्रोजेक्ट्स',
    selfDenied: 'स्व-स्वीकृति अस्वीकृत',
    noProjects: 'कतार में कोई प्रोजेक्ट नहीं है।',
    ownHint: 'किसी अन्य समीक्षक को आपके प्रोजेक्ट की समीक्षा करनी होगी।',
    ownerLabel: 'स्वामी',
    evidenceRef: 'साक्ष्य संदर्भ',
    approveBtn: 'प्रकाशक और साक्ष्य स्वीकृत करें',
    withdrawBtn: 'साक्ष्य वापस लें',
    rejectBtn: 'अस्वीकार करें',
    heldHeading: 'रोके गए मूल्यांकन कार्य',
    noHeld: 'वर्तमान में कोई कार्य रोका नहीं गया है।',
    paid: 'सशुल्क',
    unpaid: 'निःशुल्क',
    releaseBtn: 'रिलीज़ करें',
    closeBtn: 'बंद करें',
  },
  te: {
    eyebrow: 'సమీక్ష కార్యస్థలం',
    heading: 'ప్రాజెక్ట్ & అసెస్‌మెంట్ సమీక్ష',
    lead: 'ప్రాజెక్ట్-సమీక్ష అనుమతి ఉన్న వినియోగదారులు పబ్లిషర్ గుర్తింపు, ప్రాజెక్ట్ ఆధారాలు మరియు అసెస్‌మెంట్ హోల్డ్‌లను సమీక్షిస్తారు.',
    refresh: 'సమీక్షలను రిఫ్రెష్ చేయండి',
    craftReviews: 'క్రాఫ్ట్ & రీల్ సమీక్షలు',
    backProjects: 'ప్రాజెక్ట్‌లకు తిరిగి వెళ్ళండి',
    accessDenied403: 'మీ ఖాతాకు ప్రస్తుతం MFAతో ప్రాజెక్ట్-సమీక్ష యాక్సెస్ లేదు.',
    enterEvidence: 'ఆమోదించే ముందు సమీక్షించిన ఆధార సూచనను నమోదు చేయండి.',
    conflict409: 'మీరు లోడ్ చేసిన తర్వాత ఈ ప్రాజెక్ట్ నవీకరించబడింది. సమీక్షలను రిఫ్రెష్ చేయండి.',
    decisionSaved: 'సమీక్ష నిర్ణయం సేవ్ అయింది.',
    indepRequired: 'స్వతంత్ర సమీక్షకుల ఖాతా అవసరం',
    mfaRequired: 'తాజా MFA ధృవీకరణ అవసరం',
    noGrantBody: 'ఈ క్రియేటర్ ఖాతాకు ప్రాజెక్ట్-సమీక్ష అనుమతి లేదు. ప్రత్యేక సమీక్షకుల ఖాతాతో సైన్ ఇన్ చేయండి.',
    mfaBody: 'మీ MFA చురుకుగా ఉంది, కానీ సమీక్ష అనుమతి తనిఖీ యాక్సెస్‌ను నిరాకరించింది.',
    needsMfaBody: 'మీ సమీక్ష అనుమతి కేటాయించబడింది, కానీ తాజా MFA కోడ్ అవసరం.',
    verifyMfa: 'MFA ధృవీకరించండి',
    setupMfa: 'MFA సెటప్ లేదా ధృవీకరించండి',
    switchReviewer: 'స్థానిక సమీక్షకుడికి మారండి',
    projectsHeading: 'ప్రాజెక్ట్‌లు',
    selfDenied: 'స్వీయ ఆమోదం నిరాకరించబడింది',
    noProjects: 'క్యూలో ప్రాజెక్ట్‌లు లేవు.',
    ownHint: 'మీ ప్రాజెక్ట్‌ను మరొక సమీక్షకుడు సమీక్షించాలి.',
    ownerLabel: 'యజమాని',
    evidenceRef: 'ఆధార సూచన',
    approveBtn: 'పబ్లిషర్ & ఆధారం ఆమోదించండి',
    withdrawBtn: 'ఆధారం ఉపసంహరించండి',
    rejectBtn: 'తిరస్కరించండి',
    heldHeading: 'నిలిపివేసిన అసెస్‌మెంట్ పనులు',
    noHeld: 'నిలిపివేసిన పనులు ఏవీ లేవు.',
    paid: 'చెల్లింపు',
    unpaid: 'ఉచిత',
    releaseBtn: 'విడుదల చేయండి',
    closeBtn: 'మూసివేయండి',
  },
  ta: {
    eyebrow: 'மதிப்பாய்வு பணியிடம்',
    heading: 'திட்டம் & மதிப்பீடு ஆய்வு',
    lead: 'திட்ட-மதிப்பாய்வு அனுமதி கொண்ட பயனர்கள் வெளியீட்டாளர் அடையாளம், திட்ட ஆதாரம் மற்றும் மதிப்பீடு நிறுத்தங்களை மதிப்பாய்வு செய்கிறார்கள்.',
    refresh: 'மதிப்பாய்வுகளைப் புதுப்பி',
    craftReviews: 'கைவினை & ரீல் மதிப்பாய்வுகள்',
    backProjects: 'திட்டங்களுக்குத் திரும்பு',
    accessDenied403: 'உங்கள் கணக்கிற்கு தற்போது MFA உடன் திட்ட-மதிப்பாய்வு அணுகல் இல்லை.',
    enterEvidence: 'அங்கீகரிப்பதற்கு முன் மதிப்பாய்வு செய்த ஆதாரக் குறிப்பை உள்ளிடவும்.',
    conflict409: 'நீங்கள் ஏற்றிய பிறகு இந்தத் திட்டம் புதுப்பிக்கப்பட்டது. மதிப்பாய்வுகளைப் புதுப்பிக்கவும்.',
    decisionSaved: 'மதிப்பாய்வு முடிவு சேமிக்கப்பட்டது.',
    indepRequired: 'தனி மதிப்பாய்வாளர் கணக்கு தேவை',
    mfaRequired: 'புதிய MFA சரிபார்ப்பு தேவை',
    noGrantBody: 'இந்த உருவாக்குநர் கணக்கிற்கு திட்ட-மதிப்பாய்வு அனுமதி இல்லை. தனி மதிப்பாய்வாளர் கணக்கில் உள்நுழையவும்.',
    mfaBody: 'உங்கள் MFA செயலில் உள்ளது, ஆனால் மதிப்பாய்வு அனுமதி அணுகலை மறுத்தது.',
    needsMfaBody: 'உங்கள் மதிப்பாய்வு அனுமதி ஒதுக்கப்பட்டுள்ளது, ஆனால் புதிய MFA குறியீடு தேவை.',
    verifyMfa: 'MFA சரிபார்',
    setupMfa: 'MFA அமைக்கவும் அல்லது சரிபார்க்கவும்',
    switchReviewer: 'உள்ளூர் மதிப்பாய்வாளருக்கு மாறவும்',
    projectsHeading: 'திட்டங்கள்',
    selfDenied: 'சுய-ஒப்புதல் மறுக்கப்பட்டது',
    noProjects: 'வரிசையில் திட்டங்கள் இல்லை.',
    ownHint: 'மற்றொரு மதிப்பாய்வாளர் உங்கள் திட்டத்தை மதிப்பாய்வு செய்ய வேண்டும்.',
    ownerLabel: 'உரிமையாளர்',
    evidenceRef: 'ஆதாரக் குறிப்பு',
    approveBtn: 'வெளியீட்டாளர் & ஆதாரத்தை அங்கீகரிக்கவும்',
    withdrawBtn: 'ஆதாரத்தைத் திரும்பப் பெறவும்',
    rejectBtn: 'நிராகரி',
    heldHeading: 'நிறுத்தப்பட்ட மதிப்பீடு பணிகள்',
    noHeld: 'தற்போது நிறுத்தப்பட்ட பணிகள் எதுவும் இல்லை.',
    paid: 'கட்டணத்துடன்',
    unpaid: 'கட்டணமில்லா',
    releaseBtn: 'விடுவி',
    closeBtn: 'மூடு',
  },
};

export default function OpportunityAdminReviewPage() {
  const { account } = useAuth();
  const { locale } = useI18n();
  const c = ADMIN_REVIEW_COPY[locale];

  const [projects, setProjects] = useState<AdminProject[]>([]);
  const [heldTasks, setHeldTasks] = useState<HeldTask[]>([]);
  const [evidenceRefs, setEvidenceRefs] = useState<Record<string, string>>({});
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiPost<'opportunities/admin/review', { projects: AdminProject[]; heldTasks: HeldTask[] }>('opportunities/admin/review', { action: 'LIST' });
    setLoading(false);
    if (!res.ok) {
      setAllowed(res.status === 403 ? false : null);
      setNotice({ tone: 'warning', text: res.status === 403 ? c.accessDenied403 : formatApiError(res.error, res.status) });
      return;
    }
    setAllowed(true);
    setNotice(null);
    setProjects(res.data.projects ?? []);
    setHeldTasks(res.data.heldTasks ?? []);
  }, [c.accessDenied403]);

  useEffect(() => {
    void load();
  }, [load]);

  async function actProject(projectId: string, action: 'APPROVE_PROJECT' | 'WITHDRAW_PROJECT' | 'REJECT_PROJECT') {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const evidenceRef = (evidenceRefs[projectId] ?? project.evidenceRef ?? '').trim();
    if (action === 'APPROVE_PROJECT' && !evidenceRef) {
      setNotice({ tone: 'warning', text: c.enterEvidence });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiPost('opportunities/admin/review', {
      action,
      projectId,
      expectedVersion: project.version,
      evidenceRef,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({
        tone: 'danger',
        text: res.status === 409 ? c.conflict409 : formatApiError(res.error, res.status),
      });
      return;
    }
    await load();
    setNotice({ tone: 'success', text: c.decisionSaved });
  }

  async function actTask(taskId: string, action: 'RELEASE_TASK' | 'CLOSE_TASK') {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('opportunities/admin/review', { action, taskId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await load();
    setNotice({ tone: 'success', text: `Assessment task updated (${action}).` });
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row mf-wrap">
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void load()}>{c.refresh}</button>
          <Link href="/reviews/profile" className="mf-btn mf-btn-secondary mf-btn-sm">{c.craftReviews}</Link>
          <Link href="/projects" className="mf-btn mf-btn-ghost mf-btn-sm">{c.backProjects}</Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {loading && allowed === null && <Skeleton count={3} />}

      {allowed === false && (() => {
        const hasGrant = Boolean(account?.reviewAccess?.grantExpiresAt && new Date(account.reviewAccess.grantExpiresAt).getTime() > Date.now());
        const hasMfa = Boolean(account?.reviewAccess?.mfaExpiresAt && new Date(account.reviewAccess.mfaExpiresAt).getTime() > Date.now());
        return (
          <div className="mf-card mf-stack">
            <div className="mf-row">
              <ShieldAlert size={22} color="#a6540d" />
              <h2 className="mf-h2" style={{ margin: 0 }}>
                {!hasGrant ? c.indepRequired : c.mfaRequired}
              </h2>
            </div>
            <p className="mf-muted" style={{ margin: 0 }}>
              {!hasGrant ? c.noGrantBody : hasMfa ? c.mfaBody : c.needsMfaBody}
            </p>
            <div className="mf-row mf-wrap">
              <Link href="/settings/security" className="mf-btn mf-btn-primary">{hasGrant ? c.verifyMfa : c.setupMfa}</Link>
              {!hasGrant && <Link href="/login" className="mf-btn mf-btn-secondary">{c.switchReviewer}</Link>}
            </div>
          </div>
        );
      })()}

      {allowed === true && (
        <>
          <section className="mf-card mf-stack">
            <div className="mf-row-between">
              <div className="mf-row"><ShieldCheck size={19} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.projectsHeading} ({projects.length})</h2></div>
              <Badge tone="info">{c.selfDenied}</Badge>
            </div>
            {projects.length === 0 ? (
              <EmptyState title={c.projectsHeading} body={c.noProjects} />
            ) : projects.map((p) => (
              <div key={p.id} className="mf-card-subtle mf-stack-sm">
                {p.ownerId === account?.accountId && <p className="mf-hint">{c.ownHint}</p>}
                <div className="mf-row-between">
                  <strong>{p.title} ({p.format})</strong>
                  <Badge tone={p.evidenceStatus === 'APPROVED' && p.publisherVerified ? 'success' : 'warning'}>{p.evidenceStatus}</Badge>
                </div>
                <div className="mf-muted">{p.region} · {p.primaryLanguage} · {c.ownerLabel}: <code className="mf-mono">{p.ownerId.slice(0, 8)}…</code></div>
                <Field htmlFor={`ev-${p.id}`} label={c.evidenceRef}>
                  <input
                    id={`ev-${p.id}`}
                    className="mf-input mf-mono"
                    placeholder="ev_verified_callsheet_01"
                    value={evidenceRefs[p.id] ?? p.evidenceRef ?? ''}
                    onChange={(e) => setEvidenceRefs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                  />
                </Field>
                <div className="mf-row mf-wrap">
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !account || p.ownerId === account.accountId} onClick={() => actProject(p.id, 'APPROVE_PROJECT')}>
                    <CheckCircle2 size={14} /> {c.approveBtn}
                  </button>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !account || p.ownerId === account.accountId} onClick={() => actProject(p.id, 'WITHDRAW_PROJECT')}>
                    {c.withdrawBtn}
                  </button>
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy || !account || p.ownerId === account.accountId} onClick={() => actProject(p.id, 'REJECT_PROJECT')}>
                    <XCircle size={14} /> {c.rejectBtn}
                  </button>
                </div>
              </div>
            ))}
          </section>

          <section className="mf-card mf-stack">
            <h2 className="mf-h2">{c.heldHeading} ({heldTasks.length})</h2>
            {heldTasks.length === 0 ? (
              <EmptyState title={c.heldHeading} body={c.noHeld} />
            ) : heldTasks.map((t) => (
              <div key={t.id} className="mf-card-subtle mf-row-between mf-wrap">
                <div>
                  <strong>{t.title}</strong>
                  <div className="mf-muted">{t.durationMinutes} min · {t.paid ? c.paid : c.unpaid} · {t.holdReason}</div>
                </div>
                <div className="mf-row">
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => actTask(t.id, 'RELEASE_TASK')}>{c.releaseBtn}</button>
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => actTask(t.id, 'CLOSE_TASK')}>{c.closeBtn}</button>
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
