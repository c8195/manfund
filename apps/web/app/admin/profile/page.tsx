'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPost, formatApiError } from '../../../lib/api';
import { useI18n, type Locale } from '../../../lib/i18n';
import { Skeleton } from '../../../components/ui';

interface Node { id: string; label: string; department: string; revision: number; retired: boolean; successor_id: string | null; aliases: string[]; localized_labels: Record<string, string> }
interface Reel { id: string; title: string; reel_url: string; reference_status: string; rights_declared: boolean }
interface BadgeOption { id: string; tier: string; scope?: string }

const ADMIN_PROFILE_COPY: Record<Locale, {
  heading: string;
  checking: string;
  verified: string;
  mfaRequired: string;
  backPortfolio: string;
  craftTaxonomy: string;
  role: string;
  selectRole: string;
  retiredTag: string;
  roleLabel: string;
  department: string;
  selectDept: string;
  aliases: string;
  localizedLabel: string;
  saveTaxonomy: string;
  taxonomySaved: string;
  updateFailed: string;
  successorRole: string;
  selectSuccessor: string;
  mergeNote: string;
  mergeSelected: string;
  revisionHistory: string;
  revisionWord: string;
  reelReview: string;
  openReel: string;
  rightsDeclared: string;
  yes: string;
  no: string;
  approvalNote: string;
  approveReel: string;
  rejectReel: string;
  withdrawReel: string;
  reelSaved: string;
  badgeHeading: string;
  badgeNote: string;
  caseId: string;
  action: string;
  issueAction: string;
  revokeAction: string;
  tier: string;
  validityDays: string;
  claimScope: string;
  verificationSource: string;
  badgeSelect: string;
  noBadges: string;
  issueBadgeBtn: string;
  revokeBadgeBtn: string;
  badgeFailed: string;
}> = {
  en: {
    heading: 'Craft and reel reviews',
    checking: 'Checking review permission…',
    verified: 'Review access verified.',
    mfaRequired: 'Active review permission and current MFA are required.',
    backPortfolio: 'Back to portfolio',
    craftTaxonomy: 'Craft taxonomy',
    role: 'Role',
    selectRole: 'Select a role',
    retiredTag: ' — retired',
    roleLabel: 'Role label',
    department: 'Department',
    selectDept: 'Select a department',
    aliases: 'Aliases',
    localizedLabel: 'Localized label',
    saveTaxonomy: 'Save taxonomy revision',
    taxonomySaved: 'Taxonomy revision saved. Historical labels are preserved.',
    updateFailed: 'The update could not be saved. Try again.',
    successorRole: 'Successor role',
    selectSuccessor: 'Select a successor',
    mergeNote: 'Merging retires the selected role and maps future searches to its successor. Historical labels remain available.',
    mergeSelected: 'Merge selected role',
    revisionHistory: 'Revision history',
    revisionWord: 'Revision',
    reelReview: 'Reel review',
    openReel: 'Open submitted reel',
    rightsDeclared: 'Rights declared',
    yes: 'yes',
    no: 'no',
    approvalNote: 'Approval covers this URL reference and presentation permission. No video bytes are downloaded or malware-scanned.',
    approveReel: 'Approve reel',
    rejectReel: 'Reject reel',
    withdrawReel: 'Withdraw reel',
    reelSaved: 'Reel decision saved.',
    badgeHeading: 'Identity badge review (MF-036)',
    badgeNote: 'Requires an assigned review case, active officer grant, and fresh non-revoked MFA. Reviewers cannot issue badges for their own account.',
    caseId: 'Review case ID',
    action: 'Action',
    issueAction: 'Issue badge',
    revokeAction: 'Revoke badge',
    tier: 'Tier',
    validityDays: 'Validity (days)',
    claimScope: 'Claim scope',
    verificationSource: 'Verification source',
    badgeSelect: 'Issued badge',
    noBadges: 'No issued badges loaded',
    issueBadgeBtn: 'Issue verified badge',
    revokeBadgeBtn: 'Revoke badge',
    badgeFailed: 'Badge review could not be saved. Try again.',
  },
  hi: {
    heading: 'क्राफ्ट और रील समीक्षा',
    checking: 'समीक्षा अनुमति की जाँच हो रही है…',
    verified: 'समीक्षा पहुंच सत्यापित।',
    mfaRequired: 'सक्रिय समीक्षा अनुमति और वर्तमान MFA आवश्यक है।',
    backPortfolio: 'पोर्टफोलियो पर वापस जाएं',
    craftTaxonomy: 'क्राफ्ट वर्गीकरण',
    role: 'भूमिका',
    selectRole: 'भूमिका चुनें',
    retiredTag: ' — सेवानिवृत्त',
    roleLabel: 'भूमिका लेबल',
    department: 'विभाग',
    selectDept: 'विभाग चुनें',
    aliases: 'उपनाम',
    localizedLabel: 'स्थानीय लेबल',
    saveTaxonomy: 'वर्गीकरण संशोधन सहेजें',
    taxonomySaved: 'वर्गीकरण संशोधन सहेजा गया। ऐतिहासिक लेबल सुरक्षित हैं।',
    updateFailed: 'अपडेट सहेजा नहीं जा सका। पुनः प्रयास करें।',
    successorRole: 'उत्तराधिकारी भूमिका',
    selectSuccessor: 'उत्तराधिकारी चुनें',
    mergeNote: 'मर्ज करने से चयनित भूमिका सेवानिवृत्त होती है और भविष्य की खोजें उत्तराधिकारी पर मैप होती हैं।',
    mergeSelected: 'चयनित भूमिका मर्ज करें',
    revisionHistory: 'संशोधन इतिहास',
    revisionWord: 'संशोधन',
    reelReview: 'रील समीक्षा',
    openReel: 'सबमिट की गई रील खोलें',
    rightsDeclared: 'अधिकार घोषित',
    yes: 'हाँ',
    no: 'नहीं',
    approvalNote: 'स्वीकृति केवल URL संदर्भ और प्रस्तुति अनुमति को कवर करती है।',
    approveReel: 'रील स्वीकृत करें',
    rejectReel: 'रील अस्वीकार करें',
    withdrawReel: 'रील वापस लें',
    reelSaved: 'रील निर्णय सहेजा गया।',
    badgeHeading: 'पहचान बैज समीक्षा (MF-036)',
    badgeNote: 'नियत समीक्षा केस, सक्रिय अधिकारी अनुमति और ताज़ा MFA आवश्यक है।',
    caseId: 'समीक्षा केस ID',
    action: 'कार्रवाई',
    issueAction: 'बैज जारी करें',
    revokeAction: 'बैज रद्द करें',
    tier: 'स्तर',
    validityDays: 'वैधता (दिन)',
    claimScope: 'दावा दायरा',
    verificationSource: 'सत्यापन स्रोत',
    badgeSelect: 'जारी किया गया बैज',
    noBadges: 'कोई जारी बैज लोड नहीं है',
    issueBadgeBtn: 'सत्यापित बैज जारी करें',
    revokeBadgeBtn: 'बैज रद्द करें',
    badgeFailed: 'बैज समीक्षा सहेजी नहीं जा सकी।',
  },
  te: {
    heading: 'క్రాఫ్ట్ మరియు రీల్ సమీక్షలు',
    checking: 'సమీక్ష అనుమతి తనిఖీ చేస్తోంది…',
    verified: 'సమీక్ష యాక్సెస్ ధృవీకరించబడింది.',
    mfaRequired: 'చురుకైన సమీక్ష అనుమతి మరియు ప్రస్తుత MFA అవసరం.',
    backPortfolio: 'పోర్ట్‌ఫోలియోకు తిరిగి వెళ్ళండి',
    craftTaxonomy: 'క్రాఫ్ట్ వర్గీకరణ',
    role: 'పాత్ర',
    selectRole: 'పాత్రను ఎంచుకోండి',
    retiredTag: ' — విరమించబడింది',
    roleLabel: 'పాత్ర లేబుల్',
    department: 'విభాగం',
    selectDept: 'విభాగాన్ని ఎంచుకోండి',
    aliases: 'మారుపేర్లు',
    localizedLabel: 'స్థానిక లేబుల్',
    saveTaxonomy: 'వర్గీకరణ సవరణను సేవ్ చేయండి',
    taxonomySaved: 'వర్గీకరణ సవరణ సేవ్ అయింది. పాత లేబుళ్లు భద్రంగా ఉంటాయి.',
    updateFailed: 'నవీకరణ సేవ్ కాలేదు. మళ్లీ ప్రయత్నించండి.',
    successorRole: 'తదుపరి పాత్ర',
    selectSuccessor: 'తదుపరి పాత్రను ఎంచుకోండి',
    mergeNote: 'విలీనం చేయడం వల్ల ఎంచుకున్న పాత్ర విరమించబడి భవిష్యత్ శోధనలు తదుపరి పాత్రకు మ్యాప్ అవుతాయి.',
    mergeSelected: 'ఎంచుకున్న పాత్రను విలీనం చేయండి',
    revisionHistory: 'సవరణ చరిత్ర',
    revisionWord: 'సవరణ',
    reelReview: 'రీల్ సమీక్ష',
    openReel: 'సమర్పించిన రీల్ తెరవండి',
    rightsDeclared: 'హక్కులు ప్రకటించబడ్డాయి',
    yes: 'అవును',
    no: 'కాదు',
    approvalNote: 'ఆమోదం ఈ URL సూచన మరియు ప్రదర్శన అనుమతిని మాత్రమే కవర్ చేస్తుంది.',
    approveReel: 'రీల్ ఆమోదించండి',
    rejectReel: 'రీల్ తిరస్కరించండి',
    withdrawReel: 'రీల్ ఉపసంహరించండి',
    reelSaved: 'రీల్ నిర్ణయం సేవ్ అయింది.',
    badgeHeading: 'గుర్తింపు బ్యాడ్జ్ సమీక్ష (MF-036)',
    badgeNote: 'కేటాయించిన సమీక్ష కేసు, అధికారి అనుమతి మరియు తాజా MFA అవసరం.',
    caseId: 'సమీక్ష కేసు ID',
    action: 'చర్య',
    issueAction: 'బ్యాడ్జ్ జారీ చేయండి',
    revokeAction: 'బ్యాడ్జ్ రద్దు చేయండి',
    tier: 'స్థాయి',
    validityDays: 'చెల్లుబాటు (రోజులు)',
    claimScope: 'క్లెయిమ్ పరిధి',
    verificationSource: 'ధృవీకరణ మూలం',
    badgeSelect: 'జారీ చేసిన బ్యాడ్జ్',
    noBadges: 'జారీ చేసిన బ్యాడ్జ్‌లు లేవు',
    issueBadgeBtn: 'ధృవీకరించిన బ్యాడ్జ్ జారీ చేయండి',
    revokeBadgeBtn: 'బ్యాడ్జ్ రద్దు చేయండి',
    badgeFailed: 'బ్యాడ్జ్ సమీక్ష సేవ్ కాలేదు.',
  },
  ta: {
    heading: 'கைவினை மற்றும் ரீல் மதிப்பாய்வுகள்',
    checking: 'மதிப்பாய்வு அனுமதி சரிபார்க்கப்படுகிறது…',
    verified: 'மதிப்பாய்வு அணுகல் சரிபார்க்கப்பட்டது.',
    mfaRequired: 'செயலில் உள்ள மதிப்பாய்வு அனுமதி மற்றும் புதிய MFA தேவை.',
    backPortfolio: 'போர்ட்ஃபோலியோவிற்குத் திரும்பு',
    craftTaxonomy: 'கைவினை வகைப்பாடு',
    role: 'பங்கு',
    selectRole: 'பங்கைத் தேர்ந்தெடுக்கவும்',
    retiredTag: ' — ஓய்வு பெற்றது',
    roleLabel: 'பங்கு பெயர்',
    department: 'துறை',
    selectDept: 'துறையைத் தேர்ந்தெடுக்கவும்',
    aliases: 'மாற்றுப் பெயர்கள்',
    localizedLabel: 'உள்ளூர் பெயர்',
    saveTaxonomy: 'வகைப்பாடு திருத்தத்தைச் சேமிக்கவும்',
    taxonomySaved: 'வகைப்பாடு திருத்தம் சேமிக்கப்பட்டது. பழைய பெயர்கள் பாதுகாக்கப்படுகின்றன.',
    updateFailed: 'புதுப்பிப்பைச் சேமிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.',
    successorRole: 'வாரிசு பங்கு',
    selectSuccessor: 'வாரிசைத் தேர்ந்தெடுக்கவும்',
    mergeNote: 'இணைப்பது தேர்ந்தெடுத்த பங்கை ஓய்வு பெறச் செய்து எதிர்கால தேடல்களை வாரிசுக்கு மாற்றும்.',
    mergeSelected: 'தேர்ந்தெடுத்த பங்கை இணைக்கவும்',
    revisionHistory: 'திருத்த வரலாறு',
    revisionWord: 'திருத்தம்',
    reelReview: 'ரீல் மதிப்பாய்வு',
    openReel: 'சமர்ப்பிக்கப்பட்ட ரீலைத் திறக்கவும்',
    rightsDeclared: 'உரிமைகள் அறிவிக்கப்பட்டன',
    yes: 'ஆம்',
    no: 'இல்லை',
    approvalNote: 'ஒப்புதல் இந்த URL குறிப்பு மற்றும் காட்சி அனுமதியை மட்டுமே உள்ளடக்கியது.',
    approveReel: 'ரீலை அங்கீகரிக்கவும்',
    rejectReel: 'ரீலை நிராகரிக்கவும்',
    withdrawReel: 'ரீலைத் திரும்பப் பெறவும்',
    reelSaved: 'ரீல் முடிவு சேமிக்கப்பட்டது.',
    badgeHeading: 'அடையாள பேட்ஜ் மதிப்பாய்வு (MF-036)',
    badgeNote: 'ஒதுக்கப்பட்ட மதிப்பாய்வு வழக்கு, அதிகாரி அனுமதி மற்றும் புதிய MFA தேவை.',
    caseId: 'மதிப்பாய்வு வழக்கு ID',
    action: 'செயல்',
    issueAction: 'பேட்ஜ் வழங்கவும்',
    revokeAction: 'பேட்ஜை ரத்து செய்யவும்',
    tier: 'நிலை',
    validityDays: 'செல்லுபடியாகும் நாட்கள்',
    claimScope: 'உரிமை வரம்பு',
    verificationSource: 'சரிபார்ப்பு மூலம்',
    badgeSelect: 'வழங்கப்பட்ட பேட்ஜ்',
    noBadges: 'வழங்கப்பட்ட பேட்ஜ்கள் இல்லை',
    issueBadgeBtn: 'சரிபார்க்கப்பட்ட பேட்ஜ் வழங்கவும்',
    revokeBadgeBtn: 'பேட்ஜை ரத்து செய்யவும்',
    badgeFailed: 'பேட்ஜ் மதிப்பாய்வைச் சேமிக்க முடியவில்லை.',
  },
};

export default function ProfileAdministration() {
  const { locale } = useI18n();
  const c = ADMIN_PROFILE_COPY[locale];

  const [nodes, setNodes] = useState<Node[]>([]);
  const [history, setHistory] = useState<{ node_id: string; revision: number; snapshot: Node }[]>([]);
  const [reels, setReels] = useState<Reel[]>([]);
  const [badges, setBadges] = useState<BadgeOption[]>([]);
  const [selected, setSelected] = useState('');
  const [label, setLabel] = useState('');
  const [department, setDepartment] = useState('');
  const [aliases, setAliases] = useState('');
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [successor, setSuccessor] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(c.checking);
  const [busy, setBusy] = useState(false);
  const [badgeCaseId, setBadgeCaseId] = useState('');
  const [badgeAction, setBadgeAction] = useState<'ISSUE' | 'REVOKE'>('ISSUE');
  const [badgeId, setBadgeId] = useState('');
  const [badgeTier, setBadgeTier] = useState<'PERSONAL_IDENTITY' | 'ORG_REPRESENTATION'>('PERSONAL_IDENTITY');
  const [badgeScope, setBadgeScope] = useState('Verified synthetic identity');
  const [badgeSource, setBadgeSource] = useState('LOCAL-CASE-REVIEW');
  const [badgeDays, setBadgeDays] = useState(90);

  async function reviewBadge(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const expiresAt = Date.now() + Math.max(1, Number(badgeDays) || 90) * 86_400_000;
      const body = badgeAction === 'ISSUE'
        ? { caseId: badgeCaseId.trim(), action: 'ISSUE', tier: badgeTier, scope: badgeScope.trim(), verificationSource: badgeSource.trim(), expiresAt }
        : { caseId: badgeCaseId.trim(), action: 'REVOKE', badgeId: badgeId.trim() };
      const res = await apiPost<'profile/badge/review', { badgeId: string; action: string }>('profile/badge/review', body);
      if (res.ok) {
        if (badgeAction === 'ISSUE' && res.data.badgeId) {
          setBadges((prev) => [{ id: res.data.badgeId, tier: badgeTier, scope: badgeScope.trim() }, ...prev.filter((b) => b.id !== res.data.badgeId)]);
          setBadgeId(res.data.badgeId);
        } else if (badgeAction === 'REVOKE') {
          setBadges((prev) => prev.filter((b) => b.id !== badgeId));
          setBadgeId('');
        }
        setNotice(`Badge ${res.data.action.toLowerCase()}d (${res.data.badgeId}).`);
      } else {
        setNotice(formatApiError(res.error, res.status));
      }
    } catch {
      setNotice(c.badgeFailed);
    } finally {
      setBusy(false);
    }
  }

  async function load() {
    setLoading(true);
    const [tax, reviewRes, meRes] = await Promise.all([
      apiPost<'profile/taxonomy/admin', { nodes: Node[]; history: { node_id: string; revision: number; snapshot: Node }[] }>('profile/taxonomy/admin', { action: 'LIST' }),
      apiPost<'profile/portfolio/review', { items: Reel[] }>('profile/portfolio/review', { action: 'LIST' }),
      apiGet<'profile/me', { badges?: BadgeOption[] }>('profile/me'),
    ]);
    setNodes(tax.ok ? tax.data.nodes : []);
    setHistory(tax.ok ? tax.data.history : []);
    setReels(reviewRes.ok ? reviewRes.data.items : []);
    if (meRes.ok && Array.isArray(meRes.data.badges)) {
      setBadges((prev) => {
        const merged = [...prev];
        for (const b of meRes.data.badges ?? []) {
          if (!merged.some((m) => m.id === b.id)) merged.push(b);
        }
        return merged;
      });
    }
    setNotice(tax.ok || reviewRes.ok ? c.verified : c.mfaRequired);
    setLoading(false);
  }

  useEffect(() => { void load(); }, []);

  function choose(id: string) {
    const node = nodes.find((n) => n.id === id);
    setSelected(id);
    setLabel(node?.label ?? '');
    setDepartment(node?.department ?? '');
    setAliases(node?.aliases.join(', ') ?? '');
    setTranslations(node?.localized_labels ?? {});
  }

  async function change(action: string, id = selected) {
    setBusy(true);
    try {
      const node = nodes.find((n) => n.id === id);
      const result = await apiPost('profile/taxonomy/admin', {
        action,
        id,
        expectedRevision: node?.revision,
        label,
        department,
        aliases: aliases.split(',').map((v) => v.trim()).filter(Boolean),
        localizedLabels: translations,
        successorId: successor,
      });
      if (!result.ok) {
        setNotice(formatApiError(result.error, result.status));
        return;
      }
      await load();
      setNotice(c.taxonomySaved);
    } catch {
      setNotice(c.updateFailed);
    } finally {
      setBusy(false);
    }
  }

  async function review(id: string, action: string) {
    setBusy(true);
    try {
      const result = await apiPost('profile/portfolio/review', { id, action });
      if (result.ok) {
        await load();
        setNotice(c.reelSaved);
      } else {
        setNotice(formatApiError(result.error, result.status));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mf-container mf-stack" style={{ padding: '1rem 0', minWidth: 0, maxWidth: '100%' }}>
      <h1 className="mf-h1">{c.heading}</h1>
      <p role="status">{notice}</p>
      <Link href="/portfolio">{c.backPortfolio}</Link>

      {loading && <Skeleton count={3} />}

      {nodes.length > 0 && (
        <section className="mf-card mf-stack">
          <h2 className="mf-h2">{c.craftTaxonomy}</h2>
          <label className="mf-field">
            {c.role}
            <select style={{ minWidth: 0 }} className="mf-select" aria-label="Taxonomy role" value={selected} onChange={(e) => choose(e.target.value)}>
              <option value="">{c.selectRole}</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>{n.label} ({n.id}){n.retired ? c.retiredTag : ''}</option>
              ))}
            </select>
          </label>
          <label className="mf-field">
            {c.roleLabel}
            <input className="mf-input" aria-label="Role label" value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label className="mf-field">
            {c.department}
            <select style={{ minWidth: 0 }} className="mf-select" aria-label="Role department" value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">{c.selectDept}</option>
              {[...new Set(nodes.map((n) => n.department))].map((d) => (
                <option key={d} value={d}>{d.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </label>
          <label className="mf-field">
            {c.aliases}
            <input className="mf-input" aria-label="Role aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} />
          </label>
          {[...new Set(['en', 'te', 'hi', 'ta', ...Object.keys(translations)])].map((loc) => (
            <label className="mf-field" key={loc}>
              {c.localizedLabel} ({loc})
              <input
                className="mf-input"
                aria-label={`Localized label (${loc})`}
                value={translations[loc] ?? ''}
                onChange={(e) => setTranslations({ ...translations, [loc]: e.target.value })}
              />
            </label>
          ))}
          <button
            type="button"
            className="mf-btn mf-btn-primary"
            disabled={busy || !selected || nodes.find((n) => n.id === selected)?.retired}
            onClick={() => void change('EDIT')}
          >
            {c.saveTaxonomy}
          </button>
          <label className="mf-field">
            {c.successorRole}
            <select style={{ minWidth: 0 }} className="mf-select" aria-label="Successor role" value={successor} onChange={(e) => setSuccessor(e.target.value)}>
              <option value="">{c.selectSuccessor}</option>
              {nodes.filter((n) => !n.retired && n.id !== selected).map((n) => (
                <option key={n.id} value={n.id}>{n.label}</option>
              ))}
            </select>
          </label>
          <p>{c.mergeNote}</p>
          <button
            type="button"
            className="mf-btn mf-btn-secondary"
            disabled={busy || !selected || !successor || nodes.find((n) => n.id === selected)?.retired}
            onClick={() => void change('MERGE')}
          >
            {c.mergeSelected}
          </button>
          <h3 className="mf-h3">{c.revisionHistory}</h3>
          <ul>
            {history.filter((h) => h.node_id === selected).map((h) => (
              <li key={h.revision}>{c.revisionWord} {h.revision} — {h.snapshot.label}</li>
            ))}
          </ul>
        </section>
      )}

      {reels.length > 0 && (
        <section className="mf-card mf-stack">
          <h2 className="mf-h2">{c.reelReview}</h2>
          {reels.map((item) => (
            <article key={item.id} className="mf-card-subtle mf-stack-sm">
              <h3>{item.title}</h3>
              <a href={item.reel_url} target="_blank" rel="noopener noreferrer">{c.openReel}</a>
              <p>{item.reference_status}. {c.rightsDeclared} {item.rights_declared ? c.yes : c.no}.</p>
              <p>{c.approvalNote}</p>
              <div className="mf-row mf-wrap">
                {(['APPROVE', 'REJECT', 'WITHDRAW'] as const).map((action) => (
                  <button
                    key={action}
                    type="button"
                    className="mf-btn mf-btn-secondary"
                    disabled={busy}
                    onClick={() => void review(item.id, action)}
                  >
                    {action === 'APPROVE' ? c.approveReel : action === 'REJECT' ? c.rejectReel : c.withdrawReel}
                  </button>
                ))}
              </div>
            </article>
          ))}
        </section>
      )}

      <form className="mf-card mf-stack" onSubmit={reviewBadge}>
        <h2 className="mf-h2">{c.badgeHeading}</h2>
        <p className="mf-muted" style={{ margin: 0 }}>{c.badgeNote}</p>
        <div className="mf-grid-2">
          <label className="mf-field">{c.caseId}<input className="mf-input" value={badgeCaseId} onChange={(e) => setBadgeCaseId(e.target.value)} required /></label>
          <label className="mf-field">{c.action}<select className="mf-select" value={badgeAction} onChange={(e) => setBadgeAction(e.target.value as 'ISSUE' | 'REVOKE')}><option value="ISSUE">{c.issueAction}</option><option value="REVOKE">{c.revokeAction}</option></select></label>
        </div>
        {badgeAction === 'ISSUE' ? (
          <div className="mf-grid-2">
            <label className="mf-field">{c.tier}<select className="mf-select" value={badgeTier} onChange={(e) => setBadgeTier(e.target.value as 'PERSONAL_IDENTITY' | 'ORG_REPRESENTATION')}><option value="PERSONAL_IDENTITY">PERSONAL_IDENTITY</option><option value="ORG_REPRESENTATION">ORG_REPRESENTATION</option></select></label>
            <label className="mf-field">{c.validityDays}<input type="number" min={1} max={365} className="mf-input" value={badgeDays} onChange={(e) => setBadgeDays(Number(e.target.value))} /></label>
            <label className="mf-field">{c.claimScope}<input className="mf-input" value={badgeScope} onChange={(e) => setBadgeScope(e.target.value)} required /></label>
            <label className="mf-field">{c.verificationSource}<input className="mf-input" value={badgeSource} onChange={(e) => setBadgeSource(e.target.value)} required /></label>
          </div>
        ) : (
          <label className="mf-field">
            {c.badgeSelect}
            <select className="mf-select" value={badgeId} onChange={(e) => setBadgeId(e.target.value)} required>
              <option value="">{badges.length === 0 ? c.noBadges : c.badgeSelect}</option>
              {badges.map((b) => (
                <option key={b.id} value={b.id}>{b.tier}{b.scope ? ` — ${b.scope}` : ''}</option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !badgeCaseId.trim() || (badgeAction === 'REVOKE' && !badgeId)}>
          {badgeAction === 'ISSUE' ? c.issueBadgeBtn : c.revokeBadgeBtn}
        </button>
      </form>
    </div>
  );
}
