'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch, apiGet, apiPost, type ProxyApiEndpoint, type ProxyApiPostEndpoint } from '../../lib/api';
import { useI18n, type Locale } from '../../lib/i18n';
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

const STUDIO_CLIENT_COPY: Record<Locale, {
  brandTitle: string;
  mainTitle: string;
  subtitle: string;
  serviceStatus: string;
  steps: [string, string, string, string, string, string];
  saving: string;
  startBanner: string;
  step1Title: string;
  subjectLabel: string;
  emailLabel: string;
  registerBtn: string;
  step2Title: string;
  emailTokenLabel: string;
  verifyEmailBtn: string;
  phoneLabel: string;
  issueOtpBtn: string;
  otpPlaceholder: string;
  verifyOtpBtn: string;
  step3Title: string;
  ageLabel: string;
  marketingLabel: string;
  saveConsentBtn: string;
  step4Title: string;
  handleLabel: string;
  reserveHandleBtn: string;
  step5Title: string;
  stageNameLabel: string;
  legalNameLabel: string;
  deptFilterLabel: (n: number) => string;
  allDepts: (n: number) => string;
  searchRolesLabel: string;
  searchRolesPlaceholder: string;
  activePersonaLabel: string;
  deptFieldsHeading: string;
  showPublicly: string;
  saveCraftDetailsBtn: string;
  languagesLabel: string;
  goalsLabel: string;
  skipCreditsLabel: string;
  resumeBtn: string;
  bioLabel: string;
  bioPublicLabel: string;
  saveProfileBtn: string;
  saveSkillsBtn: string;
  rightsLabel: string;
  pngLabel: string;
  addPortfolioBtn: string;
  loadPreviewsBtn: string;
  step6Title: string;
  fetchEventsBtn: string;
  revokeSessionBtn: string;
  publicProfileTitle: string;
  approvedExamples: string;
  privateDetailsTitle: string;
}> = {
  en: {
    brandTitle: 'MAN-FUND   /   CREATOR STUDIO',
    mainTitle: 'Build your film profile',
    subtitle: 'Local sandbox · Use fictional details only. Data clears when the local server stops.',
    serviceStatus: 'Service status',
    steps: ['Account', 'Contacts', 'Consent', 'Handle', 'Profile', 'Review'],
    saving: 'Saving…',
    startBanner: 'Start with the sample account below. Email and phone checks are simulated.',
    step1Title: '1. Sign Up',
    subjectLabel: 'Synthetic OIDC subject',
    emailLabel: 'Synthetic email (@example.invalid)',
    registerBtn: 'Register & Issue Challenge',
    step2Title: '2. Verify Email & Mobile OTP',
    emailTokenLabel: 'Email challenge token (auto-filled)',
    verifyEmailBtn: 'Verify Email',
    phoneLabel: 'Synthetic phone (+91000000XXXX)',
    issueOtpBtn: 'Issue OTP',
    otpPlaceholder: '6-digit OTP',
    verifyOtpBtn: 'Verify OTP',
    step3Title: '3. Age Gate & Consent',
    ageLabel: 'Age (18+ required)',
    marketingLabel: 'Optional marketing updates (can stay declined)',
    saveConsentBtn: 'Save Eligibility & Consent',
    step4Title: '4. Reserve Handle',
    handleLabel: 'Canonical handle (3-30 chars)',
    reserveHandleBtn: 'Reserve Unique Handle',
    step5Title: '5. Profile & Portfolio',
    stageNameLabel: 'Stage name (public, multilingual)',
    legalNameLabel: 'Legal name (private — never public)',
    deptFilterLabel: (n) => `Filter by film department (${n} departments)`,
    allDepts: (n) => `All departments (${n} roles)`,
    searchRolesLabel: 'Search roles (e.g. DP, gaffer, foley, VFX)',
    searchRolesPlaceholder: 'Search 55 film roles…',
    activePersonaLabel: 'Active persona',
    deptFieldsHeading: 'Department fields:',
    showPublicly: 'Show publicly (unchecked = private)',
    saveCraftDetailsBtn: 'Save Craft Details',
    languagesLabel: 'Working languages',
    goalsLabel: 'Creative goals',
    skipCreditsLabel: 'Skip credits for now',
    resumeBtn: 'Resume Onboarding',
    bioLabel: 'Bio',
    bioPublicLabel: 'Show bio in public projection',
    saveProfileBtn: 'Save Profile',
    saveSkillsBtn: 'Save Skills',
    rightsLabel: 'I own the rights to this portfolio example.',
    pngLabel: 'Private PNG (optional, synthetic only, up to 40 KiB)',
    addPortfolioBtn: 'Add Portfolio Item',
    loadPreviewsBtn: 'Load Public vs Owner Views',
    step6Title: '6. Security Events & Revoke',
    fetchEventsBtn: 'Fetch Security Events',
    revokeSessionBtn: 'Revoke Current Session',
    publicProfileTitle: 'Public profile',
    approvedExamples: 'approved examples',
    privateDetailsTitle: 'Private details · only you',
  },
  hi: {
    brandTitle: 'MAN-FUND   /   क्रिएटर स्टूडियो',
    mainTitle: 'अपनी फ़िल्म प्रोफ़ाइल बनाएं',
    subtitle: 'स्थानीय सैंडबॉक्स · केवल काल्पनिक विवरण उपयोग करें।',
    serviceStatus: 'सेवा स्थिति',
    steps: ['खाता', 'संपर्क', 'सहमति', 'हैंडल', 'प्रोफ़ाइल', 'समीक्षा'],
    saving: 'सहेजा जा रहा है…',
    startBanner: 'नीचे दिए गए नमूना खाते से शुरू करें। ईमेल और फ़ोन जांच सिम्युलेटेड हैं।',
    step1Title: '1. साइन अप',
    subjectLabel: 'सिंथेटिक OIDC विषय',
    emailLabel: 'सिंथेटिक ईमेल (@example.invalid)',
    registerBtn: 'रजिस्टर करें और चैलेंज जारी करें',
    step2Title: '2. ईमेल और मोबाइल OTP सत्यापित करें',
    emailTokenLabel: 'ईमेल चैलेंज टोकन (स्वतः भरा)',
    verifyEmailBtn: 'ईमेल सत्यापित करें',
    phoneLabel: 'सिंथेटिक फ़ोन (+91000000XXXX)',
    issueOtpBtn: 'OTP जारी करें',
    otpPlaceholder: '6-अंकीय OTP',
    verifyOtpBtn: 'OTP सत्यापित करें',
    step3Title: '3. आयु सीमा और सहमति',
    ageLabel: 'आयु (18+ आवश्यक)',
    marketingLabel: 'वैकल्पिक मार्केटिंग अपडेट',
    saveConsentBtn: 'पात्रता और सहमति सहेजें',
    step4Title: '4. हैंडल आरक्षित करें',
    handleLabel: 'कैननिकल हैंडल (3-30 अक्षर)',
    reserveHandleBtn: 'यूनिक हैंडल आरक्षित करें',
    step5Title: '5. प्रोफ़ाइल और पोर्टफोलियो',
    stageNameLabel: 'मंच नाम (सार्वजनिक, बहुभाषी)',
    legalNameLabel: 'कानूनी नाम (निजी — कभी सार्वजनिक नहीं)',
    deptFilterLabel: (n) => `फ़िल्म विभाग से फ़िल्टर करें (${n} विभाग)`,
    allDepts: (n) => `सभी विभाग (${n} भूमिकाएँ)`,
    searchRolesLabel: 'भूमिकाएँ खोजें (जैसे DP, gaffer, foley, VFX)',
    searchRolesPlaceholder: '55 फ़िल्म भूमिकाएँ खोजें…',
    activePersonaLabel: 'सक्रिय भूमिका',
    deptFieldsHeading: 'विभाग फ़ील्ड:',
    showPublicly: 'सार्वजनिक रूप से दिखाएं (अचयनित = निजी)',
    saveCraftDetailsBtn: 'क्राफ्ट विवरण सहेजें',
    languagesLabel: 'कार्य भाषाएँ',
    goalsLabel: 'रचनात्मक लक्ष्य',
    skipCreditsLabel: 'अभी के लिए क्रेडिट छोड़ें',
    resumeBtn: 'ऑनबोर्डिंग फिर से शुरू करें',
    bioLabel: 'परिचय',
    bioPublicLabel: 'सार्वजनिक प्रोफ़ाइल में परिचय दिखाएं',
    saveProfileBtn: 'प्रोफ़ाइल सहेजें',
    saveSkillsBtn: 'कौशल सहेजें',
    rightsLabel: 'इस पोर्टफोलियो उदाहरण के अधिकार मेरे पास हैं।',
    pngLabel: 'निजी PNG (वैकल्पिक, 40 KiB तक)',
    addPortfolioBtn: 'पोर्टफोलियो आइटम जोड़ें',
    loadPreviewsBtn: 'सार्वजनिक बनाम स्वामी दृश्य लोड करें',
    step6Title: '6. सुरक्षा ईवेंट और निरस्त करें',
    fetchEventsBtn: 'सुरक्षा ईवेंट प्राप्त करें',
    revokeSessionBtn: 'वर्तमान सत्र निरस्त करें',
    publicProfileTitle: 'सार्वजनिक प्रोफ़ाइल',
    approvedExamples: 'स्वीकृत उदाहरण',
    privateDetailsTitle: 'निजी विवरण · केवल आप',
  },
  te: {
    brandTitle: 'MAN-FUND   /   క్రియేటర్ స్టూడియో',
    mainTitle: 'మీ ఫిల్మ్ ప్రొఫైల్‌ను రూపొందించండి',
    subtitle: 'స్థానిక శాండ్‌బాక్స్ · కల్పిత వివరాలను మాత్రమే ఉపయోగించండి.',
    serviceStatus: 'సేవ స్థితి',
    steps: ['ఖాతా', 'సంప్రదింపు', 'సమ్మతి', 'హ్యాండిల్', 'ప్రొఫైల్', 'సమీక్ష'],
    saving: 'సేవ్ అవుతోంది…',
    startBanner: 'దిగువ ఉన్న నమూనా ఖాతాతో ప్రారంభించండి. ఇమెయిల్ మరియు ఫోన్ తనిఖీలు అనుకరించబడినవి.',
    step1Title: '1. సైన్ అప్',
    subjectLabel: 'సింథటిక్ OIDC సబ్జెక్ట్',
    emailLabel: 'సింథటిక్ ఇమెయిల్ (@example.invalid)',
    registerBtn: 'నమోదు & ఛాలెంజ్ జారీ చేయండి',
    step2Title: '2. ఇమెయిల్ & మొబైల్ OTP ధృవీకరించండి',
    emailTokenLabel: 'ఇమెయిల్ ఛాలెంజ్ టోకెన్',
    verifyEmailBtn: 'ఇమెయిల్ ధృవీకరించండి',
    phoneLabel: 'సింథటిక్ ఫోన్ (+91000000XXXX)',
    issueOtpBtn: 'OTP జారీ చేయండి',
    otpPlaceholder: '6-అంకెల OTP',
    verifyOtpBtn: 'OTP ధృవీకరించండి',
    step3Title: '3. వయస్సు & సమ్మతి',
    ageLabel: 'వయస్సు (18+ అవసరం)',
    marketingLabel: 'ఐచ్ఛిక మార్కెటింగ్ నవీకరణలు',
    saveConsentBtn: 'అర్హత & సమ్మతి సేవ్ చేయండి',
    step4Title: '4. హ్యాండిల్ రిజర్వ్ చేయండి',
    handleLabel: 'హ్యాండిల్ (3-30 అక్షరాలు)',
    reserveHandleBtn: 'ప్రత్యేక హ్యాండిల్ రిజర్వ్ చేయండి',
    step5Title: '5. ప్రొఫైల్ & పోర్ట్‌ఫోలియో',
    stageNameLabel: 'వేదిక పేరు (ప్రజా)',
    legalNameLabel: 'చట్టపరమైన పేరు (ప్రైవేట్)',
    deptFilterLabel: (n) => `విభాగం ద్వారా ఫిల్టర్ చేయండి (${n} విభాగాలు)`,
    allDepts: (n) => `అన్ని విభాగాలు (${n} పాత్రలు)`,
    searchRolesLabel: 'పాత్రలను శోధించండి',
    searchRolesPlaceholder: '55 సినిమా పాత్రలను శోధించండి…',
    activePersonaLabel: 'చురుకైన పాత్ర',
    deptFieldsHeading: 'విభాగ ఫీల్డ్‌లు:',
    showPublicly: 'ప్రజలకు చూపించు (అన్‌చెక్ = ప్రైవేట్)',
    saveCraftDetailsBtn: 'క్రాఫ్ట్ వివరాలు సేవ్ చేయండి',
    languagesLabel: 'పని భాషలు',
    goalsLabel: 'సృజనాత్మక లక్ష్యాలు',
    skipCreditsLabel: 'ప్రస్తుతానికి క్రెడిట్లు దాటవేయండి',
    resumeBtn: 'ఆన్‌బోర్డింగ్ కొనసాగించండి',
    bioLabel: 'బయో',
    bioPublicLabel: 'ప్రజా వీక్షణలో బయో చూపించు',
    saveProfileBtn: 'ప్రొఫైల్ సేవ్ చేయండి',
    saveSkillsBtn: 'నైపుణ్యాలు సేవ్ చేయండి',
    rightsLabel: 'ఈ పోర్ట్‌ఫోలియో ఉదాహరణపై నాకు హక్కులు ఉన్నాయి.',
    pngLabel: 'ప్రైవేట్ PNG (గరిష్టం 40 KiB)',
    addPortfolioBtn: 'పోర్ట్‌ఫోలియో అంశం జోడించండి',
    loadPreviewsBtn: 'ప్రజా vs యజమాని వీక్షణలు లోడ్ చేయండి',
    step6Title: '6. భద్రతా ఈవెంట్లు & రద్దు',
    fetchEventsBtn: 'భద్రతా ఈవెంట్లు పొందండి',
    revokeSessionBtn: 'ప్రస్తుత సెషన్ రద్దు చేయండి',
    publicProfileTitle: 'ప్రజా ప్రొఫైల్',
    approvedExamples: 'ఆమోదించిన నమూనాలు',
    privateDetailsTitle: 'ప్రైవేట్ వివరాలు · మీరు మాత్రమే',
  },
  ta: {
    brandTitle: 'MAN-FUND   /   படைப்பாளர் ஸ்டுடியோ',
    mainTitle: 'உங்கள் திரைப்பட சுயவிவரத்தை உருவாக்குங்கள்',
    subtitle: 'உள்ளூர் சாண்ட்பாக்ஸ் · கற்பனை விவரங்களை மட்டுமே பயன்படுத்தவும்.',
    serviceStatus: 'சேவை நிலை',
    steps: ['கணக்கு', 'தொடர்பு', 'சம்மதம்', 'பெயர்', 'சுயவிவரம்', 'மதிப்பாய்வு'],
    saving: 'சேமிக்கிறது…',
    startBanner: 'கீழே உள்ள மாதிரி கணக்குடன் தொடங்கவும். மின்னஞ்சல் மற்றும் தொலைபேசி சரிபார்ப்புகள் உருவகப்படுத்தப்பட்டவை.',
    step1Title: '1. பதிவு செய்',
    subjectLabel: 'செயற்கை OIDC பொருள்',
    emailLabel: 'செயற்கை மின்னஞ்சல் (@example.invalid)',
    registerBtn: 'பதிவு & சவால் வழங்கவும்',
    step2Title: '2. மின்னஞ்சல் & மொபைல் OTP சரிபார்',
    emailTokenLabel: 'மின்னஞ்சல் சவால் டோக்கன்',
    verifyEmailBtn: 'மின்னஞ்சல் சரிபார்',
    phoneLabel: 'செயற்கை தொலைபேசி (+91000000XXXX)',
    issueOtpBtn: 'OTP வழங்கவும்',
    otpPlaceholder: '6-இலக்க OTP',
    verifyOtpBtn: 'OTP சரிபார்',
    step3Title: '3. வயது & சம்மதம்',
    ageLabel: 'வயது (18+ தேவை)',
    marketingLabel: 'விருப்ப சந்தைப்படுத்தல் புதுப்பிப்புகள்',
    saveConsentBtn: 'தகுதி & சம்மதம் சேமி',
    step4Title: '4. கைப்பிடி ஒதுக்கவும்',
    handleLabel: 'கைப்பிடி (3-30 எழுத்துகள்)',
    reserveHandleBtn: 'தனிப்பட்ட கைப்பிடி ஒதுக்கவும்',
    step5Title: '5. சுயவிவரம் & பணித்தொகுப்பு',
    stageNameLabel: 'மேடைப் பெயர் (பொது)',
    legalNameLabel: 'சட்டப் பெயர் (தனிப்பட்டது)',
    deptFilterLabel: (n) => `துறை வாரியாக வடிகட்டு (${n} துறைகள்)`,
    allDepts: (n) => `அனைத்து துறைகள் (${n} பங்குகள்)`,
    searchRolesLabel: 'பங்குகளைத் தேடு',
    searchRolesPlaceholder: '55 திரைப்பட பங்குகளைத் தேடு…',
    activePersonaLabel: 'செயலில் உள்ள பங்கு',
    deptFieldsHeading: 'துறை புலங்கள்:',
    showPublicly: 'பொதுவில் காட்டு (தேர்வு செய்யாதது = தனிப்பட்டது)',
    saveCraftDetailsBtn: 'கைவினை விவரங்களை சேமி',
    languagesLabel: 'பணி மொழிகள்',
    goalsLabel: 'படைப்பு இலக்குகள்',
    skipCreditsLabel: 'இப்போதைக்கு வரவுகளைத் தவிர்க்கவும்',
    resumeBtn: 'தொடக்க வழிகாட்டியைத் தொடர்',
    bioLabel: 'சுயவிவரக் குறிப்பு',
    bioPublicLabel: 'பொதுப் பார்வையில் குறிப்பைக் காட்டு',
    saveProfileBtn: 'சுயவிவரத்தை சேமி',
    saveSkillsBtn: 'திறன்களை சேமி',
    rightsLabel: 'இந்தப் பணித்தொகுப்பு மாதிரிக்கான உரிமைகள் என்னிடம் உள்ளன.',
    pngLabel: 'தனிப்பட்ட PNG (அதிகபட்சம் 40 KiB)',
    addPortfolioBtn: 'பணித்தொகுப்பு உருப்படியைச் சேர்',
    loadPreviewsBtn: 'பொது vs உரிமையாளர் பார்வைகளை ஏற்று',
    step6Title: '6. பாதுகாப்பு நிகழ்வுகள் & ரத்து',
    fetchEventsBtn: 'பாதுகாப்பு நிகழ்வுகளைப் பெறு',
    revokeSessionBtn: 'தற்போதைய அமர்வை ரத்து செய்',
    publicProfileTitle: 'பொது சுயவிவரம்',
    approvedExamples: 'அங்கீகரிக்கப்பட்ட மாதிரிகள்',
    privateDetailsTitle: 'தனிப்பட்ட விவரங்கள் · நீங்கள் மட்டும்',
  },
};

export default function StudioClient() {
  const { locale } = useI18n();
  const c = STUDIO_CLIENT_COPY[locale] ?? STUDIO_CLIENT_COPY.en;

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
    legalName: string; portfolio: { id: string; title: string; scanStatus: string }[];
    crafts?: { craftId: string; label: string; attributes: Record<string, unknown> }[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    void apiGet<'profile/taxonomy', { departments?: DepartmentDef[]; crafts?: CraftNode[] }>('profile/taxonomy')
      .then((res) => {
        if (active && res.ok && res.data?.departments && res.data?.crafts) {
          setDepartments(res.data.departments);
          setCrafts(res.data.crafts);
        }
      });
    return () => { active = false; };
  }, []);

  const selectedCraft = crafts.find((craft) => craft.id === persona) ?? null;
  const visibleCrafts = crafts.filter((craft) => {
    if (deptFilter && craft.department !== deptFilter) return false;
    const q = craftQuery.trim().toLowerCase();
    if (!q) return true;
    return craft.id.includes(q) || craft.label.toLowerCase().includes(q) || craft.aliases.some((a) => a.toLowerCase().includes(q));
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

  async function callApi<T = Record<string, unknown>>(
    endpoint: ProxyApiEndpoint | `${ProxyApiEndpoint}?${string}`,
    body?: unknown,
    method: 'GET' | 'POST' = body ? 'POST' : 'GET',
  ) {
    const headers: Record<string, string> = {};
    if (sessionToken) headers.authorization = `Bearer ${sessionToken}`;
    setBusy(true);
    const route = endpoint.split('?')[0];
    try {
      const res = await apiFetch<T>(endpoint, { method, headers, body: method === 'POST' ? (body ?? {}) : undefined });
      if (res.status === 401) clearSession();
      const json = (res.data ?? {}) as Record<string, unknown>;
      const feedback: Record<string, string> = {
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
      const message = res.ok
        ? feedback[route] ?? 'Updated.'
        : res.status === 409
          ? 'Already in use. Choose a different subject or handle.'
          : res.status === 503 || res.status === 0
            ? 'Local service unavailable. Check the local runner and try again.'
            : String(res.error ?? 'Request failed').replaceAll('_', ' ').toLowerCase();
      setLastLog({ endpoint: route, status: res.status, message });
      return { status: res.status, data: res.data };
    } catch {
      setLastLog({ endpoint: route, status: 0, message: 'Connection interrupted. Check the local runner before retrying.' });
      return { status: 0, data: null };
    } finally {
      setBusy(false);
    }
  }

  function authHeaders(): Record<string, string> | undefined {
    return sessionToken ? { authorization: `Bearer ${sessionToken}` } : undefined;
  }

  async function onRegister() {
    const r = await callApi<{
      account: { accountId: string; status: string };
      session: { token: string };
      challenge: { token: string };
    }>('auth/register' as ProxyApiPostEndpoint, {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject,
      email,
    });
    if (r.status === 201 && r.data) {
      setAccountId(r.data.account.accountId);
      setSessionToken(r.data.session.token);
      setEmailChallengeToken(r.data.challenge.token);
      setContactStatus(r.data.account.status);
    }
  }

  async function onVerifyEmail() {
    const r = await callApi<{ status: string }>('auth/email/verify', { token: emailChallengeToken });
    if (r.status === 200 && r.data) setContactStatus(r.data.status);
  }

  async function onIssueOtp() {
    const r = await callApi<{ code: string }>('auth/otp/issue', { phone, purpose: 'REGISTRATION' });
    if (r.status === 201 && r.data) setOtpCode(r.data.code);
  }

  async function onVerifyOtp() {
    const r = await callApi<{ status: string }>('auth/otp/verify', { phone, purpose: 'REGISTRATION', code: otpCode });
    if (r.status === 200 && r.data) setContactStatus(r.data.status);
  }

  async function onSaveConsent() {
    const result = await callApi<{ ageEligible: boolean }>('auth/consent', {
      isAdultConfirmed: ageYears >= 18,
      ageYears,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'marketing', noticeVersion: '2026-12-v1', granted: marketing },
      ],
    });
    setEligible(result.status === 200 && result.data?.ageEligible === true);
  }

  async function onReserveHandle() {
    setReserved((await callApi('profile/handles/reserve', { handle })).status === 201);
  }

  async function onResume() {
    const r = await callApi<{ languages: string[]; goals: string[]; skippedSteps: string[]; craftId?: string }>('profile/onboarding/resume', undefined, 'GET');
    if (r.status !== 200 || !r.data) return;
    setLanguages(r.data.languages.join(', '));
    setGoals(r.data.goals.join(', '));
    setSkipCredits(r.data.skippedSteps.includes('credits'));
    if (r.data.craftId) setPersona(r.data.craftId);
  }

  async function onSaveProfile() {
    const split = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean);
    const choices = [
      { step: 'craft', data: { craftId: persona } },
      { step: 'languages', data: { languages: split(languages) } },
      { step: 'goals', data: { goals: split(goals) } },
      ...(skipCredits ? [{ step: 'credits', skip: true, data: { decision: 'ADD_LATER' } }] : []),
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
        payload[f.key] = String(val).split(',').map((v) => v.trim()).filter(Boolean);
      } else if (f.type === 'boolean') {
        payload[f.key] = Boolean(val);
      } else {
        payload[f.key] = String(val);
      }
    }
    await callApi('profile/crafts/details' as ProxyApiPostEndpoint, {
      craftId: selectedCraft.id,
      attributes: payload,
      publicFields: craftPublicFields.filter((k) => selectedCraft.fields.some((f) => f.key === k)),
    });
  }

  async function onSaveDiscovery() {
    const skills = await callApi('profile/skills', {
      craftIds: [selectedCraft?.id ?? persona],
      languages: languages.split(',').map((v) => v.trim()).filter(Boolean),
    });
    if (skills.status !== 200) return;
    await apiGet('profile/me', undefined, { headers: authHeaders() });
  }

  async function onLoadPreviews() {
    const pub = await callApi<typeof publicPreview>(`profile/public?accountId=${encodeURIComponent(accountId)}`, undefined, 'GET');
    if (pub.status === 200 && pub.data) setPublicPreview(pub.data);
    const me = await callApi<typeof ownerPreview>('profile/me', undefined, 'GET');
    if (me.status === 200 && me.data) setOwnerPreview(me.data);
  }

  async function onLoadEvents() {
    const r = await apiGet<'auth/security-events', unknown>('auth/security-events', { accountId }, { headers: authHeaders() });
    if (r.status === 401) clearSession();
    if (r.ok) setEvents(r.data);
  }

  async function onRevokeSession() {
    const r = await apiPost('auth/session/revoke', { deviceId: 'registration' }, { headers: authHeaders() });
    if (r.ok) clearSession();
  }

  return (
    <div className="studio">
      <header className="studio-header">
        <div>
          <strong>{c.brandTitle}</strong>
          <h1>{c.mainTitle}</h1>
          <div>{c.subtitle}</div>
        </div>
        <a href="/">{c.serviceStatus}</a>
      </header>
      <ol className="studio-progress" aria-label="Profile progress">
        {c.steps.map((name, i) => (
          <li key={name} aria-current={i + 1 === step ? 'step' : undefined} data-done={i < step - 1}>
            {i < step - 1 ? '✓' : '0' + (i + 1)} {name}
          </li>
        ))}
      </ol>
      <div className="studio-banner" role="status" data-error={lastLog && (lastLog.status >= 400 || !lastLog.status)}>
        {busy ? c.saving : lastLog?.message ?? c.startBanner}
      </div>
      <fieldset className="studio-grid" disabled={busy}>
        <section className="studio-card" aria-label="Step 1 Register">
          <h2>{c.step1Title}</h2>
          <label>
            {c.subjectLabel}
            <input type="text" disabled={!!sessionToken} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label>
            {c.emailLabel}
            <input type="email" disabled={!!sessionToken} value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="studio-btn" type="button" disabled={!!sessionToken} onClick={onRegister}>{c.registerBtn}</button>
        </section>

        <section className="studio-card" aria-label="Step 2 Verify Contacts">
          <h2>{c.step2Title}</h2>
          <label>
            {c.emailTokenLabel}
            <input type="password" value={emailChallengeToken} onChange={(e) => setEmailChallengeToken(e.target.value)} />
          </label>
          <button className="studio-btn" type="button" disabled={!sessionToken || contactStatus !== 'INCOMPLETE_EMAIL_REQUIRED'} onClick={onVerifyEmail}>{c.verifyEmailBtn}</button>
          <label>
            {c.phoneLabel}
            <input type="text" disabled={contacts} value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <div className="studio-row">
            <button className="studio-btn secondary" type="button" disabled={contactStatus !== 'INCOMPLETE_PHONE_REQUIRED'} onClick={onIssueOtp}>{c.issueOtpBtn}</button>
            <input type="text" aria-label="OTP code" value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder={c.otpPlaceholder} />
            <button className="studio-btn" type="button" disabled={!sessionToken || !otpCode || contacts} onClick={onVerifyOtp}>{c.verifyOtpBtn}</button>
          </div>
        </section>

        <section className="studio-card" aria-label="Step 3 Consent">
          <h2>{c.step3Title}</h2>
          <label>
            {c.ageLabel}
            <input type="number" value={ageYears} onChange={(e) => { setAgeYears(Number(e.target.value)); setEligible(false); }} />
          </label>
          <label className="studio-check">
            <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
            {c.marketingLabel}
          </label>
          <button className="studio-btn" type="button" disabled={!contacts} onClick={onSaveConsent}>{c.saveConsentBtn}</button>
        </section>

        <section className="studio-card" aria-label="Step 4 Handle">
          <h2>{c.step4Title}</h2>
          <label>
            {c.handleLabel}
            <input type="text" disabled={reserved} value={handle} onChange={(e) => setHandle(e.target.value)} />
          </label>
          <button className="studio-btn" type="button" disabled={!eligible || reserved} onClick={onReserveHandle}>{c.reserveHandleBtn}</button>
        </section>

        <section className="studio-card" aria-label="Step 5 Profile and Portfolio">
          <h2>{c.step5Title}</h2>
          <label>
            {c.stageNameLabel}
            <input type="text" value={stageName} onChange={(e) => setStageName(e.target.value)} />
          </label>
          <label>
            {c.legalNameLabel}
            <input type="text" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
          </label>
          <label>
            {c.deptFilterLabel(departments.length || 11)}
            <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
              <option value="">{c.allDepts(crafts.length || 55)}</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.label.en}</option>)}
            </select>
          </label>
          <label>
            {c.searchRolesLabel}
            <input type="text" value={craftQuery} placeholder={c.searchRolesPlaceholder} onChange={(e) => setCraftQuery(e.target.value)} />
          </label>
          <label>
            {c.activePersonaLabel}
            <select value={persona} onChange={(e) => { setPersona(e.target.value); setCraftAttrs({}); setCraftPublicFields([]); }}>
              {visibleCrafts.length > 0
                ? departments
                  .filter((d) => !deptFilter || d.id === deptFilter)
                  .map((d) => {
                    const group = visibleCrafts.filter((craft) => craft.department === d.id);
                    if (group.length === 0) return null;
                    return (
                      <optgroup key={d.id} label={d.label.en}>
                        {group.map((craft) => <option key={craft.id} value={craft.id}>{craft.label}</option>)}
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
              <strong>{c.deptFieldsHeading} {selectedCraft.label}</strong>
              {selectedCraft.fields.map((field) => (
                <div key={field.key} style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  {field.type === 'boolean' ? (
                    <label className="studio-check">
                      <input
                        type="checkbox"
                        checked={Boolean(craftAttrs[field.key])}
                        onChange={(e) => setCraftAttrs((prev) => ({ ...prev, [field.key]: e.target.checked }))}
                      />
                      {field.label}
                    </label>
                  ) : (
                    <label>
                      {field.label}
                      <input
                        type="text"
                        value={String(craftAttrs[field.key] ?? '')}
                        onChange={(e) => setCraftAttrs((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      />
                    </label>
                  )}
                  <label className="studio-check" style={{ fontSize: '0.78rem' }}>
                    <input
                      type="checkbox"
                      checked={craftPublicFields.includes(field.key)}
                      onChange={(e) => setCraftPublicFields((prev) =>
                        e.target.checked ? [...prev, field.key] : prev.filter((k) => k !== field.key))}
                    />
                    {c.showPublicly}
                  </label>
                </div>
              ))}
              <button type="button" className="studio-btn secondary" disabled={!saved} onClick={onSaveCraftDetails}>
                {c.saveCraftDetailsBtn}
              </button>
            </div>
          )}
          <label>
            {c.languagesLabel}
            <input type="text" value={languages} placeholder="Telugu, English" onChange={(e) => setLanguages(e.target.value)} />
          </label>
          <label>
            {c.goalsLabel}
            <input type="text" value={goals} placeholder="Sound editing, field recording" onChange={(e) => setGoals(e.target.value)} />
          </label>
          <label className="studio-check">
            <input type="checkbox" checked={skipCredits} onChange={(e) => setSkipCredits(e.target.checked)} />
            {c.skipCreditsLabel}
          </label>
          <button type="button" className="studio-btn secondary" disabled={!eligible} onClick={onResume}>{c.resumeBtn}</button>
          <label>
            {c.bioLabel}
            <textarea rows={2} value={bio} onChange={(e) => setBio(e.target.value)} />
          </label>
          <label className="studio-check">
            <input type="checkbox" checked={bioPublic} onChange={(e) => setBioPublic(e.target.checked)} />
            {c.bioPublicLabel}
          </label>
          <button className="studio-btn" type="button" disabled={!eligible || !reserved} onClick={onSaveProfile}>{c.saveProfileBtn}</button>
          <button className="studio-btn secondary" type="button" disabled={!saved} onClick={onSaveDiscovery}>{c.saveSkillsBtn}</button>
          <label className="studio-check">
            <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />
            {c.rightsLabel}
          </label>
          <label>
            {c.pngLabel}
            <input ref={image} type="file" accept="image/png" disabled={!saved} />
          </label>
          <div className="studio-row">
            <input type="text" aria-label="Portfolio item title" value={portfolioTitle} onChange={(e) => setPortfolioTitle(e.target.value)} />
            <button className="studio-btn secondary" type="button" disabled={!saved || !rights} onClick={onAddPortfolio}>{c.addPortfolioBtn}</button>
          </div>
          <button className="studio-btn secondary" type="button" disabled={!saved} onClick={onLoadPreviews}>{c.loadPreviewsBtn}</button>
        </section>

        <section className="studio-card" aria-label="Step 6 Security">
          <h2>{c.step6Title}</h2>
          <div className="studio-row">
            <button className="studio-btn secondary" type="button" disabled={!sessionToken} onClick={onLoadEvents}>{c.fetchEventsBtn}</button>
            <button className="studio-btn danger" type="button" disabled={!sessionToken} onClick={onRevokeSession}>{c.revokeSessionBtn}</button>
          </div>
          {events !== null && <pre style={{ fontSize: '0.78rem', overflowX: 'auto' }}>{JSON.stringify(events, null, 2)}</pre>}
          {publicPreview !== null && (
            <div data-public>
              <strong>{c.publicProfileTitle}</strong>
              <h3>{publicPreview.json.stageName}</h3>
              <div>@{publicPreview.handle}</div>
              <div>{publicPreview.json.bio}</div>
              <div>{publicPreview.portfolioCount} {c.approvedExamples}</div>
              {publicPreview.crafts && publicPreview.crafts.length > 0 && (
                <pre style={{ fontSize: '0.75rem', overflowX: 'auto' }}>{JSON.stringify(publicPreview.crafts, null, 2)}</pre>
              )}
            </div>
          )}
          {ownerPreview !== null && (
            <div data-owner>
              <strong>{c.privateDetailsTitle}</strong>
              <div>{ownerPreview.legalName}</div>
              {ownerPreview.portfolio.map((item) =>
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
