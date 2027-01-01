'use client';

import { ArrowLeft, ArrowRight, CheckCircle2, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Field, Skeleton, Stepper } from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import {
  beginResumeRequest,
  beginTaxonomyRequest,
  captureFieldEditRevisions,
  computeResumeHydration,
  createHydrationGuardState,
  extractOnboardingErrorCode,
  invalidateResumeRequests,
  invalidateTaxonomyRequests,
  markFieldDirty,
  markStepDirty,
  recordConfirmedSave,
  savedFieldsForOnboardingStep,
  shouldApplyResumeError,
  shouldApplyTaxonomyResponse,
  syncHydrationAccount,
  validateTaxonomyResponse,
  type OnboardingFieldKey,
  type ResumeHydrationPlan,
} from '../../lib/onboarding-hydration';

type LocalizedMap = Partial<Record<Locale, string>> & { en: string };

interface CraftNode {
  id: string;
  department: string;
  label: string;
  localizedLabels: LocalizedMap;
  aliases: string[];
}

interface DepartmentDef {
  id: string;
  label: LocalizedMap;
}

interface ResumeCredit {
  id: string;
  projectTitle: string;
  roleTitle: string;
  department: string;
  creditYear: number | null;
  status: string;
}

interface ResumePayload {
  craftId?: string | null;
  languages?: string[];
  goals?: string[];
  skippedSteps?: string[];
  completedSteps?: string[];
  creditsDecision?: 'ADD_LATER' | 'RECORDED' | null;
  creditId?: string | null;
  credit?: ResumeCredit | null;
  reservedHandle?: string | null;
}

type TaxonomyLoadError = { kind: 'api'; text: string } | { kind: 'missing' } | null;

const CREDIT_DEPARTMENTS = [
  'DIRECTION',
  'CINEMATOGRAPHY',
  'SOUND',
  'EDITING',
  'PRODUCTION',
  'WRITING',
  'ART',
  'VFX',
  'MUSIC',
  'COSTUME',
  'OTHER',
] as const;

function creditDraftKey(projectTitle: string, roleTitle: string, department: string, creditYear: string): string {
  return JSON.stringify([projectTitle.trim(), roleTitle.trim(), department.trim().toUpperCase(), creditYear.trim()]);
}

const OB_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    steps: [string, string, string, string, string];
    verifyFirstTitle: string;
    verifyFirstBody: string;
    continueSignup: string;
    chooseCraft: string;
    deptFilter: string;
    allDepts: string;
    searchRole: string;
    saveContinue: string;
    workingLangs: string;
    langsLabel: string;
    langsHint: string;
    back: string;
    skip: string;
    creativeGoals: string;
    goalsLabel: string;
    goalsHint: string;
    priorCredits: string;
    creditsLead: string;
    creditsAddLaterTitle: string;
    creditsAddLaterHint: string;
    creditsRecordTitle: string;
    creditsRecordHint: string;
    creditProjectLabel: string;
    creditRoleLabel: string;
    creditDeptLabel: string;
    creditYearLabel: string;
    creditSelfReportedNote: string;
    creditSaveContinue: string;
    creditSavedBadge: string;
    reserveTitle: string;
    canonicalHandle: string;
    reserveBtn: string;
    buildProfile: string;
    retrySetup: string;
    retryTaxonomy: string;
    taxonomyUnavailable: string;
    taxonomyRolesUnavailable: string;
    handleAlreadyReservedNote: string;
    handleAlreadyReservedUnavailable: string;
  }
> = {
  en: {
    eyebrow: 'Guided Setup',
    title: 'Onboarding',
    subtitle: 'Pick your primary film craft from 11 departments (55 roles), languages, goals, and your unique public handle.',
    steps: ['Primary Craft', 'Languages', 'Creative Goals', 'Credits', 'Reserve Handle'],
    verifyFirstTitle: 'Complete verification first',
    verifyFirstBody: 'Onboarding requires a verified email, mobile OTP, and 18+ consent.',
    continueSignup: 'Continue signup',
    chooseCraft: 'Choose your primary craft',
    deptFilter: 'Department filter',
    allDepts: 'All departments',
    searchRole: 'Search role or alias',
    saveContinue: 'Save & continue',
    workingLangs: 'Working languages',
    langsLabel: 'Languages (comma-separated)',
    langsHint: 'Example: Telugu, English, Hindi, Tamil',
    back: 'Back',
    skip: 'Skip for now',
    creativeGoals: 'Creative goals',
    goalsLabel: 'Goals (comma-separated)',
    goalsHint: 'Example: Narrative features, documentary sound, indie shorts',
    priorCredits: 'Prior credits (optional)',
    creditsLead: 'Credits are live in MAN-FUND. Add a self-reported screen credit now, or choose Add later to finish onboarding and enrich your profile anytime from Credits or Profile Editor.',
    creditsAddLaterTitle: 'Add later',
    creditsAddLaterHint: 'Save this decision now and continue to handle reservation. You can add credits anytime after setup.',
    creditsRecordTitle: 'Record a credit now',
    creditsRecordHint: 'Save one self-reported film or series credit before continuing.',
    creditProjectLabel: 'Project title',
    creditRoleLabel: 'Role title',
    creditDeptLabel: 'Department',
    creditYearLabel: 'Year (optional)',
    creditSelfReportedNote: 'Saved as SELF_REPORTED. You can link it to a verified project and request corroboration in Credits after setup.',
    creditSaveContinue: 'Save credit & continue',
    creditSavedBadge: 'Saved decision',
    reserveTitle: 'Reserve your unique handle',
    canonicalHandle: 'Canonical handle',
    reserveBtn: 'Reserve handle',
    buildProfile: 'Build your profile',
    retrySetup: 'Retry loading setup',
    retryTaxonomy: 'Retry loading roles',
    taxonomyUnavailable: 'Film craft roles could not be loaded. Retry to continue choosing your primary craft.',
    taxonomyRolesUnavailable: 'Craft roles are unavailable until taxonomy finishes loading.',
    handleAlreadyReservedNote: 'is already reserved on your account. Continue to build your profile.',
    handleAlreadyReservedUnavailable: 'A handle is already reserved on your account, but it could not be loaded right now. Retry loading setup to continue.',
  },
  hi: {
    eyebrow: 'मार्गदर्शित सेटअप',
    title: 'ऑनबोर्डिंग',
    subtitle: '11 विभागों (55 भूमिकाओं) से अपना प्रमुख कौशल, भाषाएँ, लक्ष्य और अद्वितीय सार्वजनिक हैंडल चुनें।',
    steps: ['प्रमुख कौशल', 'भाषाएँ', 'रचनात्मक लक्ष्य', 'क्रेडिट्स', 'हैंडल आरक्षित करें'],
    verifyFirstTitle: 'पहले सत्यापन पूरा करें',
    verifyFirstBody: 'ऑनबोर्डिंग के लिए सत्यापित ईमेल, मोबाइल OTP और 18+ सहमति आवश्यक है।',
    continueSignup: 'साइनअप जारी रखें',
    chooseCraft: 'अपना प्रमुख कौशल चुनें',
    deptFilter: 'विभाग फ़िल्टर',
    allDepts: 'सभी विभाग',
    searchRole: 'भूमिका या उपनाम खोजें',
    saveContinue: 'सहेजें व आगे बढ़ें',
    workingLangs: 'कार्यकारी भाषाएँ',
    langsLabel: 'भाषाएँ (अल्पविराम से अलग)',
    langsHint: 'उदाहरण: तेलुगु, अंग्रेज़ी, हिन्दी, तमिल',
    back: 'वापस',
    skip: 'अभी छोड़ें',
    creativeGoals: 'रचनात्मक लक्ष्य',
    goalsLabel: 'लक्ष्य (अल्पविराम से अलग)',
    goalsHint: 'उदाहरण: फ़ीचर फ़िल्में, डॉक्यूमेंट्री ध्वनि, इंडी शॉर्ट्स',
    priorCredits: 'पिछले क्रेडिट्स (वैकल्पिक)',
    creditsLead: 'MAN-FUND में क्रेडिट्स अब उपलब्ध हैं। अभी एक स्व-घोषित स्क्रीन क्रेडिट जोड़ें, या अभी बाद में जोड़ें चुनकर सेटअप पूरा करें और बाद में क्रेडिट्स या प्रोफ़ाइल संपादक से जोड़ें।',
    creditsAddLaterTitle: 'बाद में जोड़ें',
    creditsAddLaterHint: 'यह निर्णय सहेजें और हैंडल आरक्षित करने आगे बढ़ें। सेटअप के बाद कभी भी क्रेडिट्स जोड़ सकते हैं।',
    creditsRecordTitle: 'अभी एक क्रेडिट दर्ज करें',
    creditsRecordHint: 'आगे बढ़ने से पहले एक स्व-घोषित फ़िल्म या सीरीज़ क्रेडिट सहेजें।',
    creditProjectLabel: 'प्रोजेक्ट शीर्षक',
    creditRoleLabel: 'भूमिका शीर्षक',
    creditDeptLabel: 'विभाग',
    creditYearLabel: 'वर्ष (वैकल्पिक)',
    creditSelfReportedNote: 'SELF_REPORTED के रूप में सहेजा जाता है। सेटअप के बाद क्रेडिट्स पृष्ठ से सत्यापन का अनुरोध कर सकते हैं।',
    creditSaveContinue: 'क्रेडिट सहेजें व आगे बढ़ें',
    creditSavedBadge: 'सहेजा गया निर्णय',
    reserveTitle: 'अपना अद्वितीय हैंडल आरक्षित करें',
    canonicalHandle: 'कैनोनिकल हैंडल',
    reserveBtn: 'हैंडल आरक्षित करें',
    buildProfile: 'अपनी प्रोफ़ाइल बनाएँ',
    retrySetup: 'सेटअप पुनः लोड करें',
    retryTaxonomy: 'भूमिकाएँ पुनः लोड करें',
    taxonomyUnavailable: 'फ़िल्म भूमिकाएँ लोड नहीं हो सकीं। अपना प्रमुख कौशल चुनने के लिए पुनः प्रयास करें।',
    taxonomyRolesUnavailable: 'टैक्सोनॉमी लोड होने तक भूमिकाएँ अनुपलब्ध हैं।',
    handleAlreadyReservedNote: 'आपके खाते पर पहले से आरक्षित है। प्रोफ़ाइल बनाने के लिए आगे बढ़ें।',
    handleAlreadyReservedUnavailable: 'आपके खाते पर एक हैंडल पहले से आरक्षित है, लेकिन वह अभी लोड नहीं हो सका। जारी रखने के लिए सेटअप पुनः लोड करें।',
  },
  te: {
    eyebrow: 'మార్గదర్శిత సెటప్',
    title: 'ఆన్‌బోర్డింగ్',
    subtitle: '11 విభాగాలు (55 పాత్రలు) నుండి మీ ప్రధాన కళ, భాషలు, లక్ష్యాలు మరియు ప్రత్యేక ప్రజా హ్యాండిల్‌ను ఎంచుకోండి.',
    steps: ['ప్రధాన కళ', 'భాషలు', 'సృజనాత్మక లక్ష్యాలు', 'క్రెడిట్స్', 'హ్యాండిల్ రిజర్వ్'],
    verifyFirstTitle: 'ముందుగా ధృవీకరణ పూర్తి చేయండి',
    verifyFirstBody: 'ఆన్‌బోర్డింగ్‌కు ధృవీకరించబడిన ఇమెయిల్, మొబైల్ OTP మరియు 18+ సమ్మతి అవసరం.',
    continueSignup: 'సైన్అప్ కొనసాగించండి',
    chooseCraft: 'మీ ప్రధాన కళను ఎంచుకోండి',
    deptFilter: 'విభాగం ఫిల్టర్',
    allDepts: 'అన్ని విభాగాలు',
    searchRole: 'పాత్ర లేదా మారుపేరు వెతకండి',
    saveContinue: 'సేవ్ & కొనసాగించండి',
    workingLangs: 'పని భాషలు',
    langsLabel: 'భాషలు (కామాతో వేరు చేయబడినవి)',
    langsHint: 'ఉదాహరణ: తెలుగు, ఇంగ్లీష్, హిందీ, తమిళం',
    back: 'వెనుకకు',
    skip: 'ప్రస్తుతం దాటవేయండి',
    creativeGoals: 'సృజనాత్మక లక్ష్యాలు',
    goalsLabel: 'లక్ష్యాలు (కామాతో వేరు చేయబడినవి)',
    goalsHint: 'ఉదాహరణ: ఫీచర్ సినిమాలు, డాక్యుమెంటరీ సౌండ్, ఇండీ షార్ట్స్',
    priorCredits: 'మునుపటి క్రెడిట్స్ (ఐచ్ఛికం)',
    creditsLead: 'MAN-FUND లో క్రెడిట్స్ ఇప్పుడు అందుబాటులో ఉన్నాయి. ఇప్పుడే స్వీయ-ప్రకటిత స్క్రీన్ క్రెడిట్ నమోదు చేయండి లేదా తర్వాత జోడించండి ఎంచుకుని సెటప్ పూర్తి చేసి ఎప్పుడైనా క్రెడిట్స్ లేదా ప్రొఫైల్ ఎడిటర్‌లో జోడించండి.',
    creditsAddLaterTitle: 'తర్వాత జోడించండి',
    creditsAddLaterHint: 'ఈ నిర్ణయాన్ని సేవ్ చేసి హ్యాండిల్ రిజర్వేషన్‌కు కొనసాగండి. సెటప్ తర్వాత ఎప్పుడైనా క్రెడిట్స్ జోడించవచ్చు.',
    creditsRecordTitle: 'ఇప్పుడే ఒక క్రెడిట్ నమోదు చేయండి',
    creditsRecordHint: 'కొనసాగే ముందు ఒక స్వీయ-ప్రకటిత సినిమా లేదా సిరీస్ క్రెడిట్‌ను సేవ్ చేయండి.',
    creditProjectLabel: 'ప్రాజెక్ట్ శీర్షిక',
    creditRoleLabel: 'పాత్ర శీర్షిక',
    creditDeptLabel: 'విభాగం',
    creditYearLabel: 'సంవత్సరం (ఐచ్ఛికం)',
    creditSelfReportedNote: 'SELF_REPORTED గా సేవ్ చేయబడుతుంది. సెటప్ తర్వాత క్రెడిట్స్ పేజీలో ధృవీకరణ అభ్యర్థించవచ్చు.',
    creditSaveContinue: 'క్రెడిట్ సేవ్ చేసి కొనసాగండి',
    creditSavedBadge: 'సేవ్ చేసిన నిర్ణయం',
    reserveTitle: 'మీ ప్రత్యేక హ్యాండిల్‌ను రిజర్వ్ చేయండి',
    canonicalHandle: 'కానానికల్ హ్యాండిల్',
    reserveBtn: 'హ్యాండిల్ రిజర్వ్ చేయండి',
    buildProfile: 'మీ ప్రొఫైల్‌ను నిర్మించండి',
    retrySetup: 'సెటప్ మళ్లీ లోడ్ చేయండి',
    retryTaxonomy: 'పాత్రలు మళ్లీ లోడ్ చేయండి',
    taxonomyUnavailable: 'సినిమా పాత్రలను లోడ్ చేయడం సాధ్యం కాలేదు. కొనసాగడానికి మళ్లీ ప్రయత్నించండి.',
    taxonomyRolesUnavailable: 'టాక్సానమీ లోడ్ అయ్యే వరకు పాత్రలు అందుబాటులో ఉండవు.',
    handleAlreadyReservedNote: 'మీ ఖాతాలో ఇప్పటికే రిజర్వ్ చేయబడింది. ప్రొఫైల్ నిర్మించడానికి కొనసాగండి.',
    handleAlreadyReservedUnavailable: 'మీ ఖాతాలో ఒక హ్యాండిల్ ఇప్పటికే రిజర్వ్ చేయబడింది, కానీ ప్రస్తుతం లోడ్ కాలేదు. కొనసాగడానికి సెటప్ మళ్లీ లోడ్ చేయండి.',
  },
  ta: {
    eyebrow: 'வழிகாட்டப்பட்ட அமைப்பு',
    title: 'தொடக்க வழிகாட்டி',
    subtitle: '11 பிரிவுகளிலிருந்து (55 பணிகள்) உங்கள் முதன்மைக் கலை, மொழிகள், இலக்குகள் மற்றும் தனித்துவமான பொது @பெயரைத் தேர்ந்தெடுக்கவும்.',
    steps: ['முதன்மைக் கலை', 'மொழிகள்', 'படைப்பு இலக்குகள்', 'வரவுகள்', '@பெயர் பதிவு'],
    verifyFirstTitle: 'முதலில் சரிபார்ப்பை முடிக்கவும்',
    verifyFirstBody: 'தொடக்க வழிகாட்டிக்கு சரிபார்க்கப்பட்ட மின்னஞ்சல், கைபேசி OTP மற்றும் 18+ ஒப்புதல் தேவை.',
    continueSignup: 'பதிவைத் தொடரவும்',
    chooseCraft: 'உங்கள் முதன்மைக் கலையைத் தேர்ந்தெடுக்கவும்',
    deptFilter: 'துறை வடிகட்டி',
    allDepts: 'அனைத்துத் துறைகள்',
    searchRole: 'பணி அல்லது மாற்றுப்பெயர் தேடு',
    saveContinue: 'சேமி & தொடரவும்',
    workingLangs: 'வேலை மொழிகள்',
    langsLabel: 'மொழிகள் (காற்புள்ளியால் பிரிக்கப்பட்டவை)',
    langsHint: 'எடுத்துக்காட்டு: தமிழ், தெலுங்கு, ஆங்கிலம், இந்தி',
    back: 'பின்',
    skip: 'இப்போதைக்குத் தவிர்',
    creativeGoals: 'படைப்பு இலக்குகள்',
    goalsLabel: 'இலக்குகள் (காற்புள்ளியால் பிரிக்கப்பட்டவை)',
    goalsHint: 'எடுத்துக்காட்டு: கதைத் திரைப்படங்கள், ஆவணப்பட ஒலி, குறும்படங்கள்',
    priorCredits: 'முந்தைய வரவுகள் (விருப்பம்)',
    creditsLead: 'MAN-FUND இல் வரவுகள் இப்போது செயல்பாட்டில் உள்ளன. இப்போது ஒரு சுய-அறிவிப்பு திரை வரவைப் பதிவு செய்யவும், அல்லது பின்னர் சேர்க்கவும் என்பதைத் தேர்ந்தெடுத்து அமைப்பை முடித்து பின்னர் வரவுகள் அல்லது சுயவிவரத் திருத்தியில் சேர்க்கவும்.',
    creditsAddLaterTitle: 'பின்னர் சேர்க்கவும்',
    creditsAddLaterHint: 'இந்த முடிவைச் சேமித்து @பெயர் பதிவுக்குச் செல்லவும். அமைப்புக்குப் பிறகு எப்போது வேண்டுமானாலும் வரவுகளைச் சேர்க்கலாம்.',
    creditsRecordTitle: 'இப்போது ஒரு வரவைப் பதிவு செய்',
    creditsRecordHint: 'தொடர்வதற்கு முன் ஒரு சுய-அறிவிப்பு திரைப்பட அல்லது தொடர் வரவைச் சேமிக்கவும்.',
    creditProjectLabel: 'திட்டத் தலைப்பு',
    creditRoleLabel: 'பணித் தலைப்பு',
    creditDeptLabel: 'துறை',
    creditYearLabel: 'ஆண்டு (விருப்பம்)',
    creditSelfReportedNote: 'SELF_REPORTED எனச் சேமிக்கப்படும். அமைப்புக்குப் பிறகு வரவுகள் பக்கத்தில் சரிபார்ப்பு கோரலாம்.',
    creditSaveContinue: 'வரவைச் சேமித்துத் தொடர்',
    creditSavedBadge: 'சேமிக்கப்பட்ட முடிவு',
    reserveTitle: 'உங்கள் தனித்துவமான @பெயரைப் பதிவு செய்யுங்கள்',
    canonicalHandle: 'நியம @பெயர்',
    reserveBtn: '@பெயரைப் பதிவு செய்',
    buildProfile: 'உங்கள் சுயவிவரத்தை உருவாக்கவும்',
    retrySetup: 'அமைப்பை மீண்டும் ஏற்றுக',
    retryTaxonomy: 'பணிகளை மீண்டும் ஏற்றுக',
    taxonomyUnavailable: 'திரைப்படப் பணிகளை ஏற்ற முடியவில்லை. தொடர மீண்டும் முயற்சிக்கவும்.',
    taxonomyRolesUnavailable: 'வகைப்பாடு ஏற்றப்படும் வரை பணிகள் கிடைக்காது.',
    handleAlreadyReservedNote: 'உங்கள் கணக்கில் ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது. சுயவிவரத்தை உருவாக்கத் தொடரவும்.',
    handleAlreadyReservedUnavailable: 'உங்கள் கணக்கில் ஒரு @பெயர் ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது, ஆனால் இப்போது ஏற்ற முடியவில்லை. தொடர அமைப்பை மீண்டும் ஏற்றவும்.',
  },
};

function pickLocalized(map: LocalizedMap | undefined, locale: Locale, fallback = ''): string {
  if (!map) return fallback;
  return map[locale] ?? map.en ?? fallback;
}

export default function OnboardingPage() {
  const { account, loading, refresh, handle: accountHandle } = useAuth();
  const router = useRouter();
  const { locale, t } = useI18n();
  const copy = OB_COPY[locale] ?? OB_COPY.en;

  const [departments, setDepartments] = useState<DepartmentDef[]>([]);
  const [crafts, setCrafts] = useState<CraftNode[]>([]);
  const [taxonomyLoading, setTaxonomyLoading] = useState(true);
  const [taxonomyError, setTaxonomyError] = useState<TaxonomyLoadError>(null);
  const [deptFilter, setDeptFilter] = useState('');
  const [craftQuery, setCraftQuery] = useState('');

  const [step, setStep] = useState(0);
  const [craftId, setCraftId] = useState('');
  const [languages, setLanguages] = useState('');
  const [goals, setGoals] = useState('');
  const [creditsMode, setCreditsMode] = useState<'ADD_LATER' | 'RECORDED'>('ADD_LATER');
  const [persistedCreditsDecision, setPersistedCreditsDecision] = useState<'ADD_LATER' | 'RECORDED' | null>(null);
  const [savedCredit, setSavedCredit] = useState<ResumeCredit | null>(null);
  const [pendingCredit, setPendingCredit] = useState<{ key: string; credit: ResumeCredit } | null>(null);
  const [creditProjectTitle, setCreditProjectTitle] = useState('');
  const [creditRoleTitle, setCreditRoleTitle] = useState('');
  const [creditDepartment, setCreditDepartment] = useState<string>('DIRECTION');
  const [creditYear, setCreditYear] = useState('');
  const [handle, setHandle] = useState('');
  const [reservedHandle, setReservedHandle] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [resumeLoadError, setResumeLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const guardRef = useRef(createHydrationGuardState(null));
  const taxonomyAbortRef = useRef<AbortController | null>(null);
  const resumeAbortRef = useRef<AbortController | null>(null);

  const accountId = account?.accountId ?? null;
  const accountStatus = account?.status ?? null;
  const ageEligible = Boolean(account?.ageEligible);
  const accountStage = account?.stage ?? null;
  const hasExistingHandle = Boolean(accountHandle || account?.hasHandle || account?.handle);
  const existingHandleValue = accountHandle ?? account?.handle ?? null;
  const hasCompletedProfile = Boolean(account?.hasProfile || accountStage === 'READY');
  const canLoadOnboarding = Boolean(
    accountId &&
    accountStatus === 'CONTACTS_VERIFIED' &&
    ageEligible &&
    !hasExistingHandle &&
    accountStage !== 'READY' &&
    accountStage !== 'NEEDS_PROFILE',
  );

  const abortTaxonomy = useCallback(() => {
    invalidateTaxonomyRequests(guardRef.current);
    if (taxonomyAbortRef.current) {
      taxonomyAbortRef.current.abort();
      taxonomyAbortRef.current = null;
    }
  }, []);

  const abortResume = useCallback(() => {
    invalidateResumeRequests(guardRef.current);
    if (resumeAbortRef.current) {
      resumeAbortRef.current.abort();
      resumeAbortRef.current = null;
    }
  }, []);

  const loadTaxonomy = useCallback(async () => {
    abortTaxonomy();
    const controller = new AbortController();
    taxonomyAbortRef.current = controller;
    const generation = beginTaxonomyRequest(guardRef.current);
    setTaxonomyLoading(true);
    setTaxonomyError(null);
    const res = await apiGet<'profile/taxonomy', { departments: DepartmentDef[]; crafts: CraftNode[] }>(
      'profile/taxonomy',
      undefined,
      { signal: controller.signal },
    );
    if (taxonomyAbortRef.current === controller) {
      taxonomyAbortRef.current = null;
    }
    if (!shouldApplyTaxonomyResponse(guardRef.current, generation, controller.signal.aborted || res.error === 'REQUEST_ABORTED')) {
      return;
    }
    setTaxonomyLoading(false);
    const validated = validateTaxonomyResponse<DepartmentDef, CraftNode>(res);
    if (!validated.ok) {
      setTaxonomyError(
        validated.kind === 'api'
          ? { kind: 'api', text: formatApiError(res.error, res.status) }
          : { kind: 'missing' },
      );
      return;
    }
    setDepartments(validated.departments);
    setCrafts(validated.crafts);
    setTaxonomyError(null);
  }, [abortTaxonomy]);

  useEffect(() => {
    void loadTaxonomy();
    return () => {
      abortTaxonomy();
    };
  }, [abortTaxonomy, loadTaxonomy]);

  useEffect(() => {
    const switched = syncHydrationAccount(guardRef.current, accountId);
    if (!switched) return;
    abortResume();
    setStep(0);
    setCraftId('');
    setLanguages('');
    setGoals('');
    setCreditsMode('ADD_LATER');
    setPersistedCreditsDecision(null);
    setSavedCredit(null);
    setPendingCredit(null);
    setCreditProjectTitle('');
    setCreditRoleTitle('');
    setCreditDepartment('DIRECTION');
    setCreditYear('');
    setHandle('');
    setReservedHandle(null);
    setBusy(false);
    setResumeLoadError(null);
    setNotice(null);
  }, [accountId, abortResume]);

  const applyHydrationPlan = useCallback((plan: ResumeHydrationPlan) => {
    if (plan.applyReservedHandle && plan.reservedHandle) {
      setReservedHandle(plan.reservedHandle);
    }
    if (plan.applyStep && plan.nextStep !== null) {
      setStep(plan.nextStep);
    }
    if (plan.craftId !== undefined) setCraftId(plan.craftId);
    if (plan.languages !== undefined) setLanguages(plan.languages);
    if (plan.goals !== undefined) setGoals(plan.goals);
    if (plan.applyCreditsMeta) {
      setPersistedCreditsDecision(plan.persistedCreditsDecision);
      setSavedCredit(plan.savedCredit);
    }
    if (plan.creditsMode !== undefined) {
      setCreditsMode(plan.creditsMode);
    }
    if (plan.creditFields) {
      setCreditProjectTitle(plan.creditFields.projectTitle);
      setCreditRoleTitle(plan.creditFields.roleTitle);
      setCreditDepartment(plan.creditFields.department);
      setCreditYear(plan.creditFields.creditYear);
      setPendingCredit({
        key: creditDraftKey(
          plan.creditFields.projectTitle,
          plan.creditFields.roleTitle,
          plan.creditFields.department,
          plan.creditFields.creditYear,
        ),
        credit: plan.creditFields.credit,
      });
    }
  }, []);

  const loadResume = useCallback(async (): Promise<ResumePayload | null> => {
    if (!guardRef.current.accountId) return null;
    abortResume();
    const controller = new AbortController();
    resumeAbortRef.current = controller;
    const ticket = beginResumeRequest(guardRef.current);
    if (!ticket) return null;
    setResumeLoadError(null);
    const res = await apiGet<'profile/onboarding/resume', ResumePayload>(
      'profile/onboarding/resume',
      undefined,
      { signal: controller.signal },
    );
    if (resumeAbortRef.current === controller) {
      resumeAbortRef.current = null;
    }
    const aborted = controller.signal.aborted || res.error === 'REQUEST_ABORTED';
    if (!res.ok) {
      if (!shouldApplyResumeError(guardRef.current, ticket, aborted)) {
        return null;
      }
      if (res.status === 401) {
        setResumeLoadError(formatApiError(res.error, res.status));
        void refresh();
        return null;
      }
      setResumeLoadError(formatApiError(res.error, res.status));
      return null;
    }
    const plan = computeResumeHydration(guardRef.current, ticket, res.data, { aborted });
    if (!plan.apply) {
      return null;
    }
    applyHydrationPlan(plan);
    setResumeLoadError(null);
    return res.data;
  }, [abortResume, applyHydrationPlan, refresh]);

  useEffect(() => {
    if (!canLoadOnboarding) {
      abortResume();
      return;
    }
    void loadResume();
    return () => {
      abortResume();
    };
  }, [accountId, canLoadOnboarding, abortResume, loadResume]);

  useEffect(() => {
    if (hasExistingHandle || accountStage === 'READY' || accountStage === 'NEEDS_PROFILE') {
      if (existingHandleValue) setReservedHandle(existingHandleValue);
      router.replace(hasCompletedProfile ? '/' : '/profile/edit');
    }
  }, [hasExistingHandle, existingHandleValue, hasCompletedProfile, accountStage, router]);

  const filteredCrafts = crafts.filter((c) => {
    if (deptFilter && c.department !== deptFilter) return false;
    const q = craftQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      c.id.includes(q) ||
      c.label.toLowerCase().includes(q) ||
      (Array.isArray(c.aliases) && c.aliases.some((a) => typeof a === 'string' && a.toLowerCase().includes(q))) ||
      (Boolean(c.localizedLabels) &&
        typeof c.localizedLabels === 'object' &&
        Object.values(c.localizedLabels).some((l) => typeof l === 'string' && l.toLowerCase().includes(q)))
    );
  });

  async function saveStep(
    payload: { step: string; data?: Record<string, unknown>; skip?: boolean },
    expectedFieldRevisions?: Partial<Record<OnboardingFieldKey, number>>,
  ): Promise<{ ok: boolean; status: number; error?: string; outcomeUncertain?: boolean }> {
    const reqAccountId = guardRef.current.accountId;
    const savedFields = savedFieldsForOnboardingStep(payload.step);
    const fieldRevisions = expectedFieldRevisions ?? captureFieldEditRevisions(guardRef.current, savedFields);
    abortResume();
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'profile/onboarding/step', ResumePayload>(
      'profile/onboarding/step',
      payload,
      {
        requiredFields: ['completedSteps', 'skippedSteps'],
        validate: (d) => {
          const rec = d as { completedSteps?: unknown; skippedSteps?: unknown };
          const issues: string[] = [];
          if (!Array.isArray(rec.completedSteps)) issues.push('invalid:completedSteps');
          if (!Array.isArray(rec.skippedSteps)) issues.push('invalid:skippedSteps');
          return issues.length === 0 ? true : { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues };
        },
      },
    );
    if (reqAccountId !== guardRef.current.accountId) {
      return { ok: false, status: 0, error: 'ACCOUNT_CHANGED' };
    }
    setBusy(false);
    if (!res.ok) {
      if (res.status === 401) {
        void refresh();
      }
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return { ok: false, status: res.status, error: res.error, outcomeUncertain: res.outcomeUncertain };
    }
    const completed = Array.isArray(res.data?.completedSteps) && res.data.completedSteps.includes(payload.step);
    const skipped = Array.isArray(res.data?.skippedSteps) && res.data.skippedSteps.includes(payload.step);
    const expectedDecision = payload.step === 'credits'
      ? (payload.skip === true
          ? res.data?.creditsDecision === 'ADD_LATER' && skipped && !completed
          : res.data?.creditsDecision === 'RECORDED' &&
            completed && !skipped &&
            Boolean(payload.data?.creditId) &&
            res.data?.creditId === payload.data?.creditId)
      : (payload.skip === true ? skipped && !completed : completed && !skipped);
    if (!expectedDecision) {
      setNotice({ tone: 'danger', text: 'Your step decision was not confirmed by the server. Please retry.' });
      return { ok: false, status: res.status, error: 'DECISION_NOT_CONFIRMED' };
    }
    const ticket = recordConfirmedSave(guardRef.current, savedFields, fieldRevisions);
    if (ticket) {
      const plan = computeResumeHydration(guardRef.current, ticket, res.data, { authoritativeStep: true });
      if (plan.apply) {
        applyHydrationPlan(plan);
      }
    }
    setResumeLoadError(null);
    setNotice({ tone: 'success', text: 'Saved. You can safely close or refresh and resume later.' });
    return { ok: true, status: res.status };
  }

  async function saveCreditsDecision() {
    if (creditsMode === 'ADD_LATER') {
      await saveStep({ step: 'credits', skip: true, data: { decision: 'ADD_LATER' } });
      return;
    }
    const pt = creditProjectTitle.trim();
    const rt = creditRoleTitle.trim();
    const yrRaw = creditYear.trim();
    if (pt.length < 2 || pt.length > 140) {
      setNotice({ tone: 'danger', text: formatApiError('INVALID_PROJECT_TITLE', 400) });
      return;
    }
    if (rt.length < 2 || rt.length > 100) {
      setNotice({ tone: 'danger', text: formatApiError('INVALID_ROLE_TITLE', 400) });
      return;
    }
    let parsedYear: number | null = null;
    if (yrRaw) {
      parsedYear = Number(yrRaw);
      if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 2100) {
        setNotice({ tone: 'danger', text: formatApiError('INVALID_CREDIT_YEAR', 400) });
        return;
      }
    }
    const key = creditDraftKey(pt, rt, creditDepartment, yrRaw);
    let creditId: string | null = null;
    let newlyCreated = false;
    if (savedCredit && creditDraftKey(savedCredit.projectTitle, savedCredit.roleTitle, savedCredit.department, savedCredit.creditYear != null ? String(savedCredit.creditYear) : '') === key) {
      creditId = savedCredit.id;
    } else if (pendingCredit && pendingCredit.key === key) {
      creditId = pendingCredit.credit.id;
    }
    const creditFieldRevisions = captureFieldEditRevisions(
      guardRef.current,
      savedFieldsForOnboardingStep('credits'),
    );
    abortResume();
    if (!creditId) {
      const reqAccountId = guardRef.current.accountId;
      setBusy(true);
      setNotice(null);
      const existing = await apiGet<'credits/credits', {
        credits?: Array<{
          id?: string;
          project_id?: string | null;
          project_title?: string;
          role_title?: string;
          department?: string;
          credit_year?: number | null;
          status?: string;
        }>;
      }>('credits/credits', undefined, {
        requiredFields: ['credits'],
        validate: (d) =>
          Array.isArray((d as { credits?: unknown })?.credits)
            ? true
            : { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues: ['invalid:credits'] },
      });
      if (reqAccountId !== guardRef.current.accountId) return;
      if (!existing.ok) {
        setBusy(false);
        setNotice({ tone: 'danger', text: formatApiError(existing.error, existing.status) });
        return;
      }
      const match = (existing.data?.credits ?? []).find((c) => (
        c.id &&
        c.project_id == null &&
        c.status === 'SELF_REPORTED' &&
        creditDraftKey(
          c.project_title ?? '',
          c.role_title ?? '',
          c.department ?? 'DIRECTION',
          c.credit_year != null ? String(c.credit_year) : '',
        ) === key
      ));
      if (match?.id) {
        const reusedCredit: ResumeCredit = {
          id: match.id,
          projectTitle: match.project_title ?? pt,
          roleTitle: match.role_title ?? rt,
          department: match.department ?? creditDepartment,
          creditYear: match.credit_year ?? parsedYear,
          status: match.status ?? 'SELF_REPORTED',
        };
        setPendingCredit({ key, credit: reusedCredit });
        creditId = reusedCredit.id;
      } else {
        const created = await apiPost<'credits/credits', {
          id?: string;
          project_title?: string;
          role_title?: string;
          department?: string;
          credit_year?: number | null;
          status?: string;
        }>('credits/credits', {
          projectTitle: pt,
          roleTitle: rt,
          department: creditDepartment,
          creditYear: parsedYear,
        }, {
          requiredFields: ['id'],
          validate: (d) =>
            typeof (d as { id?: unknown })?.id === 'string' &&
            (d as { id: string }).id.trim().length > 0
              ? true
              : { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues: ['invalid:id'] },
        });
        if (reqAccountId !== guardRef.current.accountId) return;
        if (!created.ok || !created.data?.id) {
          setBusy(false);
          setNotice({ tone: 'danger', text: formatApiError(created.error, created.status) });
          return;
        }
        const nextCredit: ResumeCredit = {
          id: created.data.id,
          projectTitle: created.data.project_title ?? pt,
          roleTitle: created.data.role_title ?? rt,
          department: created.data.department ?? creditDepartment,
          creditYear: created.data.credit_year ?? parsedYear,
          status: created.data.status ?? 'SELF_REPORTED',
        };
        setPendingCredit({ key, credit: nextCredit });
        creditId = nextCredit.id;
        newlyCreated = true;
      }
    }
    const reqAccountId = guardRef.current.accountId;
    const stepRes = await saveStep({
      step: 'credits',
      skip: false,
      data: { decision: 'RECORDED', creditId },
    }, creditFieldRevisions);
    if (reqAccountId !== guardRef.current.accountId) return;
    if (!stepRes.ok) {
      if (stepRes.error === 'CREDIT_NOT_FOUND') {
        setPendingCredit((prev) => (prev?.credit.id === creditId ? null : prev));
      } else if (stepRes.outcomeUncertain === true || stepRes.status === 0 || stepRes.status >= 500 || stepRes.status === 429) {
        setNotice({
          tone: 'warning',
          text: newlyCreated
            ? 'Your credit was saved as SELF_REPORTED, but the onboarding step could not be recorded yet. Click Save credit & continue to retry without duplicating it.'
            : 'Your existing credit is ready, but the onboarding step could not be recorded yet. Click Save credit & continue to retry without duplicating it.',
        });
      }
    }
  }

  async function handleReserve() {
    const reqAccountId = guardRef.current.accountId;
    abortResume();
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'profile/handles/reserve', { handle?: string; status?: string | number; code?: string; error?: string }>(
      'profile/handles/reserve',
      { handle: handle.trim() },
      {
        requiredFields: ['handle'],
        validate: (d) =>
          typeof (d as { handle?: unknown })?.handle === 'string' &&
          (d as { handle: string }).handle.trim().length > 0
            ? true
            : { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues: ['invalid:handle'] },
      },
    );
    if (reqAccountId !== guardRef.current.accountId) return;
    setBusy(false);
    if (!res.ok) {
      const code = extractOnboardingErrorCode(res.data, res.error);
      if (code === 'ACCOUNT_ALREADY_HAS_HANDLE') {
        recordConfirmedSave(guardRef.current, ['handle']);
        const payloadHandle =
          typeof res.data?.handle === 'string' && res.data.handle.trim().length > 0
            ? res.data.handle.trim().toLowerCase()
            : null;
        if (payloadHandle) {
          setReservedHandle(payloadHandle);
          setStep(4);
          setResumeLoadError(null);
        }
        const current = await refresh();
        if (reqAccountId !== guardRef.current.accountId) return;
        if (current?.hasHandle || current?.handle) {
          const authHandle = current.handle ?? payloadHandle;
          if (authHandle) setReservedHandle(authHandle);
          router.replace(current.hasProfile || current.stage === 'READY' ? '/' : '/profile/edit');
          return;
        }
        let restoredHandle = payloadHandle;
        if (!restoredHandle) {
          const resumed = await loadResume();
          if (reqAccountId !== guardRef.current.accountId) return;
          if (typeof resumed?.reservedHandle === 'string' && resumed.reservedHandle.trim().length > 0) {
            restoredHandle = resumed.reservedHandle.trim().toLowerCase();
          }
        }
        if (restoredHandle) {
          setReservedHandle(restoredHandle);
          setStep(4);
          setResumeLoadError(null);
          setNotice({ tone: 'info', text: `@${restoredHandle} ${copy.handleAlreadyReservedNote}` });
          return;
        }
        setNotice({ tone: 'warning', text: copy.handleAlreadyReservedUnavailable });
        return;
      }
      setNotice({ tone: 'danger', text: formatApiError(code, res.status) });
      return;
    }
    const nextHandle = (res.data.handle ?? handle.trim()).toLowerCase();
    recordConfirmedSave(guardRef.current, ['handle']);
    setReservedHandle(nextHandle);
    setStep(4);
    setResumeLoadError(null);
    const current = await refresh();
    if (reqAccountId !== guardRef.current.accountId) return;
    if (current?.hasHandle || current?.handle) {
      router.replace(current.hasProfile || current.stage === 'READY' ? '/' : '/profile/edit');
      return;
    }
    setNotice({ tone: 'success', text: `Handle @${nextHandle} reserved! Continue to build your creator profile.` });
  }

  if (loading) {
    return (
      <div className="mf-card" style={{ maxWidth: 880, margin: '0 auto' }}>
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">{copy.verifyFirstTitle}</h1>
        <p className="mf-lead">{copy.verifyFirstBody}</p>
        <div className="mf-row">
          <Link href="/signup" className="mf-btn mf-btn-primary">{copy.continueSignup} <ArrowRight size={15} /></Link>
        </div>
      </div>
    );
  }

  if (accountHandle || account.hasHandle || account.stage === 'READY' || account.stage === 'NEEDS_PROFILE') {
    return (
      <div className="mf-card" style={{ maxWidth: 880, margin: '0 auto' }}>
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  const selectedCraft = crafts.find((c) => c.id === craftId);
  const previewCraftLabel = selectedCraft
    ? pickLocalized(selectedCraft.localizedLabels, locale, selectedCraft.label)
    : 'Select primary craft';
  const previewHandle = (reservedHandle || handle.trim().toLowerCase() || 'your-handle').replace(/^@/, '');
  const previewLanguages = languages.split(',').map((s) => s.trim()).filter(Boolean);
  const previewGoals = goals.split(',').map((s) => s.trim()).filter(Boolean);
  const rawHandleForInitials = (reservedHandle || handle.trim()).replace(/^@/, '');
  const previewInitials = rawHandleForInitials ? rawHandleForInitials.slice(0, 2).toUpperCase() : 'MF';

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto' }} className="mf-stack">
      <header className="mf-atelier-header">
        <div>
          <p className="mf-atelier-kicker">
            <span className="mf-atelier-kicker-dot" aria-hidden="true" />
            <span>02 · {copy.eyebrow}</span>
          </p>
          <h1 className="mf-atelier-title">
            {copy.title}{' '}
            <span className="mf-atelier-title-accent">Calibration</span>
          </h1>
          <p className="mf-lead" style={{ marginTop: '0.45rem' }}>{copy.subtitle}</p>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <span className="mf-atelier-meta-pill">Step {Math.min(step + 1, 5)} of 5</span>
          {reservedHandle && <Badge tone="success">@{reservedHandle}</Badge>}
        </div>
      </header>

      <Stepper steps={copy.steps} currentIndex={reservedHandle && step === 4 ? 5 : step} />
      {resumeLoadError && (
        <div data-testid="onboarding-resume-retry">
          <Alert tone="warning">
            {resumeLoadError}{' '}
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" data-testid="onboarding-resume-retry-btn" onClick={() => void loadResume()}>
              {copy.retrySetup}
            </button>
          </Alert>
        </div>
      )}
      {taxonomyError && (
        <div data-testid="onboarding-taxonomy-retry">
          <Alert tone="warning">
            {taxonomyError.kind === 'api' ? taxonomyError.text : copy.taxonomyUnavailable}{' '}
            <button
              type="button"
              className="mf-btn mf-btn-secondary mf-btn-sm"
              data-testid="onboarding-taxonomy-retry-btn"
              disabled={taxonomyLoading}
              onClick={() => void loadTaxonomy()}
            >
              {copy.retryTaxonomy}
            </button>
          </Alert>
        </div>
      )}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-atelier-split-7-5">
        <div className="mf-stack">
      {step === 0 && (
        <div className="mf-atelier-card mf-stack">
          <div className="mf-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <h2 className="mf-h2">{copy.chooseCraft}</h2>
              <p className="mf-muted" style={{ margin: 0 }}>Search across all {departments.length || 11} departments and {crafts.length || 55} roles (try DP, gaffer, foley, VFX).</p>
            </div>
            {selectedCraft && <Badge tone="info">{pickLocalized(selectedCraft.localizedLabels, locale, selectedCraft.label)}</Badge>}
          </div>

          <div className="mf-grid-2">
            <Field htmlFor="ob-dept" label={copy.deptFilter}>
              <select id="ob-dept" className="mf-select" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                <option value="">{copy.allDepts} ({crafts.length || 55})</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{pickLocalized(d.label, locale, d.id)}</option>
                ))}
              </select>
            </Field>
            <Field htmlFor="ob-search" label={copy.searchRole}>
              <div style={{ position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--mf-ink-muted)' }} />
                <input
                  id="ob-search"
                  className="mf-input"
                  style={{ paddingLeft: 34 }}
                  placeholder="DP, gaffer, colorist, foley…"
                  value={craftQuery}
                  onChange={(e) => setCraftQuery(e.target.value)}
                />
              </div>
            </Field>
          </div>

          <div className="mf-row" style={{ maxHeight: 280, overflowY: 'auto', padding: '0.25rem 0' }}>
            {taxonomyLoading && crafts.length === 0 ? (
              <Skeleton count={2} label={t('loading')} />
            ) : (
              <>
                {filteredCrafts.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="mf-chip-btn"
                    data-selected={craftId === c.id}
                    data-craft-id={c.id}
                    onClick={() => {
                      markFieldDirty(guardRef.current, 'craftId');
                      setCraftId(c.id);
                    }}
                  >
                    {pickLocalized(c.localizedLabels, locale, c.label)}
                  </button>
                ))}
                {filteredCrafts.length === 0 && (
                  <span className="mf-muted">
                    {taxonomyError && crafts.length === 0
                      ? copy.taxonomyRolesUnavailable
                      : 'No matching film roles found.'}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem', paddingTop: '0.65rem', borderTop: '1px solid var(--mf-border)' }}>
            <span className="mf-muted">Selected ID: <code className="mf-mono">{craftId}</code></span>
            <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !craftId} onClick={() => void saveStep({ step: 'craft', data: { craftId } })}>
              {copy.saveContinue} <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="mf-atelier-card mf-stack">
          <h2 className="mf-h2">{copy.workingLangs}</h2>
          <Field htmlFor="ob-lang" label={copy.langsLabel} hint={copy.langsHint}>
            <input
              id="ob-lang"
              className="mf-input"
              value={languages}
              onChange={(e) => {
                markFieldDirty(guardRef.current, 'languages');
                setLanguages(e.target.value);
              }}
            />
          </Field>
          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem', paddingTop: '0.65rem', borderTop: '1px solid var(--mf-border)' }}>
            <button
              type="button"
              className="mf-btn mf-btn-secondary"
              onClick={() => {
                markStepDirty(guardRef.current);
                setStep(0);
              }}
            >
              <ArrowLeft size={15} /> {copy.back}
            </button>
            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => void saveStep({ step: 'languages', skip: true })}>{copy.skip}</button>
              <button
                type="button"
                className="mf-btn mf-btn-primary"
                disabled={busy}
                onClick={() => void saveStep({ step: 'languages', data: { languages: languages.split(',').map((s) => s.trim()).filter(Boolean) } })}
              >
                {copy.saveContinue} <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="mf-atelier-card mf-stack">
          <h2 className="mf-h2">{copy.creativeGoals}</h2>
          <Field htmlFor="ob-goals" label={copy.goalsLabel} hint={copy.goalsHint}>
            <input
              id="ob-goals"
              className="mf-input"
              value={goals}
              onChange={(e) => {
                markFieldDirty(guardRef.current, 'goals');
                setGoals(e.target.value);
              }}
            />
          </Field>
          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem', paddingTop: '0.65rem', borderTop: '1px solid var(--mf-border)' }}>
            <button
              type="button"
              className="mf-btn mf-btn-secondary"
              onClick={() => {
                markStepDirty(guardRef.current);
                setStep(1);
              }}
            >
              <ArrowLeft size={15} /> {copy.back}
            </button>
            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => void saveStep({ step: 'goals', skip: true })}>{copy.skip}</button>
              <button
                type="button"
                className="mf-btn mf-btn-primary"
                disabled={busy}
                onClick={() => void saveStep({ step: 'goals', data: { goals: goals.split(',').map((s) => s.trim()).filter(Boolean) } })}
              >
                {copy.saveContinue} <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="mf-atelier-card mf-stack" data-testid="onboarding-credits-step">
          <div className="mf-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <h2 className="mf-h2">{copy.priorCredits}</h2>
              <p className="mf-muted" style={{ margin: 0 }}>{copy.creditsLead}</p>
            </div>
            {persistedCreditsDecision && (
              <span data-testid="credits-decision-badge">
                <Badge tone="success">
                  {copy.creditSavedBadge}: {persistedCreditsDecision === 'RECORDED' ? copy.creditsRecordTitle : copy.creditsAddLaterTitle}
                </Badge>
              </span>
            )}
          </div>

          <div className="mf-grid-2" role="radiogroup" aria-label={copy.priorCredits}>
            <button
              type="button"
              role="radio"
              aria-checked={creditsMode === 'ADD_LATER'}
              data-testid="credits-mode-later"
              className="mf-card-subtle mf-stack-sm"
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                border: creditsMode === 'ADD_LATER' ? '2px solid var(--mf-primary)' : '1px solid var(--mf-border)',
              }}
              onClick={() => {
                markFieldDirty(guardRef.current, 'creditsMode');
                setCreditsMode('ADD_LATER');
                setNotice(null);
              }}
            >
              <strong>{copy.creditsAddLaterTitle}</strong>
              <span className="mf-muted">{copy.creditsAddLaterHint}</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={creditsMode === 'RECORDED'}
              data-testid="credits-mode-record"
              className="mf-card-subtle mf-stack-sm"
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                border: creditsMode === 'RECORDED' ? '2px solid var(--mf-primary)' : '1px solid var(--mf-border)',
              }}
              onClick={() => {
                markFieldDirty(guardRef.current, 'creditsMode');
                setCreditsMode('RECORDED');
                setNotice(null);
              }}
            >
              <strong>{copy.creditsRecordTitle}</strong>
              <span className="mf-muted">{copy.creditsRecordHint}</span>
            </button>
          </div>

          {creditsMode === 'RECORDED' && (
            <div className="mf-card-subtle mf-stack" data-testid="credits-record-form">
              {savedCredit ? (
                <div className="mf-row-between" data-testid="credits-saved-summary">
                  <div>
                    <strong>{savedCredit.projectTitle}</strong>
                    <div className="mf-muted">
                      {savedCredit.roleTitle} · {savedCredit.department}
                      {savedCredit.creditYear != null ? ` · ${savedCredit.creditYear}` : ''}
                    </div>
                  </div>
                  <Badge tone="info">{savedCredit.status}</Badge>
                </div>
              ) : persistedCreditsDecision === 'RECORDED' ? (
                <p className="mf-muted" style={{ margin: 0 }} data-testid="credits-missing-summary">
                  Your previously linked credit is no longer available. You can record a new credit below or switch to Add later.
                </p>
              ) : null}
              <div className="mf-grid-2">
                <Field htmlFor="ob-credit-project" label={copy.creditProjectLabel}>
                  <input
                    id="ob-credit-project"
                    className="mf-input"
                    value={creditProjectTitle}
                    placeholder="Monsoon Echoes"
                    onChange={(e) => {
                      markFieldDirty(guardRef.current, 'creditProjectTitle');
                      setCreditProjectTitle(e.target.value);
                    }}
                  />
                </Field>
                <Field htmlFor="ob-credit-role" label={copy.creditRoleLabel}>
                  <input
                    id="ob-credit-role"
                    className="mf-input"
                    value={creditRoleTitle}
                    placeholder="Sound Recordist"
                    onChange={(e) => {
                      markFieldDirty(guardRef.current, 'creditRoleTitle');
                      setCreditRoleTitle(e.target.value);
                    }}
                  />
                </Field>
                <Field htmlFor="ob-credit-dept" label={copy.creditDeptLabel}>
                  <select
                    id="ob-credit-dept"
                    className="mf-select"
                    value={creditDepartment}
                    onChange={(e) => {
                      markFieldDirty(guardRef.current, 'creditDepartment');
                      setCreditDepartment(e.target.value);
                    }}
                  >
                    {CREDIT_DEPARTMENTS.map((dept) => (
                      <option key={dept} value={dept}>{dept}</option>
                    ))}
                  </select>
                </Field>
                <Field htmlFor="ob-credit-year" label={copy.creditYearLabel}>
                  <input
                    id="ob-credit-year"
                    type="number"
                    min={1900}
                    max={2100}
                    className="mf-input"
                    value={creditYear}
                    placeholder="2025"
                    onChange={(e) => {
                      markFieldDirty(guardRef.current, 'creditYear');
                      setCreditYear(e.target.value);
                    }}
                  />
                </Field>
              </div>
              <p className="mf-muted" style={{ margin: 0 }}>{copy.creditSelfReportedNote}</p>
            </div>
          )}

          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem', paddingTop: '0.65rem', borderTop: '1px solid var(--mf-border)' }}>
            <button
              type="button"
              className="mf-btn mf-btn-secondary"
              onClick={() => {
                markStepDirty(guardRef.current);
                setStep(2);
              }}
            >
              <ArrowLeft size={15} /> {copy.back}
            </button>
            <button
              type="button"
              className="mf-btn mf-btn-primary"
              data-testid="credits-save-continue"
              disabled={busy}
              onClick={() => void saveCreditsDecision()}
            >
              {creditsMode === 'RECORDED' ? copy.creditSaveContinue : copy.saveContinue} <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="mf-atelier-card mf-stack">
          <h2 className="mf-h2">{copy.reserveTitle}</h2>
          <p className="mf-muted" style={{ margin: 0 }}>Your handle powers your public URL (`/u/your-handle`). Canonical lowercase, 3–30 chars, 30-day rename cooldown after reservation.</p>

          {reservedHandle ? (
            <div className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }} data-testid="onboarding-reserved-handle-card">
              <div className="mf-row">
                <CheckCircle2 size={22} color="var(--mf-primary)" />
                <div>
                  <strong>@{reservedHandle}</strong>
                  <div className="mf-muted">Handle reserved and locked to your account.</div>
                </div>
              </div>
              <Link href="/profile/edit" className="mf-btn mf-btn-primary" data-testid="onboarding-next-action">
                {copy.buildProfile} <ArrowRight size={16} />
              </Link>
            </div>
          ) : (
            <>
              <Field htmlFor="ob-handle" label={copy.canonicalHandle} hint="Example: CinemaCraft → cinemacraft">
                <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                  <input
                    id="ob-handle"
                    className="mf-input mf-mono"
                    style={{ flex: 1, minWidth: 160 }}
                    value={handle}
                    placeholder="priyadp"
                    onChange={(e) => {
                      markFieldDirty(guardRef.current, 'handle');
                      setHandle(e.target.value);
                    }}
                  />
                  <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !handle.trim()} onClick={handleReserve}>
                    {copy.reserveBtn}
                  </button>
                </div>
              </Field>
              <div className="mf-row-between" style={{ paddingTop: '0.65rem', borderTop: '1px solid var(--mf-border)' }}>
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary"
                  onClick={() => {
                    markStepDirty(guardRef.current);
                    setStep(3);
                  }}
                >
                  <ArrowLeft size={15} /> {copy.back}
                </button>
              </div>
            </>
          )}
        </div>
      )}
        </div>

        {/* Right: Live Obsidian Credential Pass Preview (bound to real state) */}
        <aside className="mf-atelier-sticky mf-stack-sm" aria-label="Live credential preview">
          <div className="mf-row-between" style={{ padding: '0 0.25rem' }}>
            <span className="mf-atelier-mono" style={{ fontSize: '0.68rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--mf-ink-muted)' }}>
              Live Credential Preview
            </span>
            <span className="mf-atelier-mono" style={{ fontSize: '0.68rem', color: 'var(--mf-info)' }}>
              Auto-updates
            </span>
          </div>
          <div className="mf-obsidian-card mf-stack">
            <div className="mf-atelier-pass-head">
              <span
                className="mf-atelier-avatar-tile"
                data-tone="lg"
                data-script={/[\u0900-\u0d7f]/.test(previewInitials) ? 'indic' : undefined}
                aria-hidden="true"
              >
                {previewInitials}
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="mf-atelier-serif" style={{ fontSize: '1.55rem', lineHeight: 1.08, color: '#f4efe8', overflowWrap: 'anywhere' }}>
                  {reservedHandle ? `@${reservedHandle}` : previewHandle}
                </div>
                <p className="mf-obsidian-muted" style={{ margin: '0.25rem 0 0', fontSize: '0.84rem' }}>
                  {previewCraftLabel}
                </p>
                <span className="mf-atelier-pill-tag" data-accent="copper" style={{ marginTop: '0.5rem' }}>
                  {reservedHandle ? 'Handle locked' : `Step ${Math.min(step + 1, 5)} / 5`}
                </span>
              </div>
            </div>

            <div className="mf-obsidian-divider" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.9rem', padding: '0.95rem 0' }}>
              <div>
                <div className="mf-atelier-mono" style={{ fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'rgba(244,239,232,0.52)' }}>
                  Department
                </div>
                <div style={{ marginTop: '0.2rem', fontSize: '0.85rem', fontWeight: 500 }}>
                  {selectedCraft?.department || 'Pending'}
                </div>
              </div>
              <div>
                <div className="mf-atelier-mono" style={{ fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'rgba(244,239,232,0.52)' }}>
                  Credits
                </div>
                <div style={{ marginTop: '0.2rem', fontSize: '0.85rem', fontWeight: 500 }}>
                  {savedCredit
                    ? savedCredit.projectTitle
                    : persistedCreditsDecision === 'ADD_LATER'
                      ? 'Add later'
                      : 'Pending'}
                </div>
              </div>
            </div>

            <div className="mf-stack-sm" style={{ gap: '0.5rem' }}>
              <div className="mf-atelier-mono" style={{ fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'rgba(244,239,232,0.52)' }}>
                Languages &amp; Goals
              </div>
              <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                {previewLanguages.length > 0 ? (
                  previewLanguages.slice(0, 4).map((lang) => (
                    <span key={lang} className="mf-atelier-pill-tag">{lang}</span>
                  ))
                ) : (
                  <span className="mf-atelier-pill-tag">Languages not set</span>
                )}
                {previewGoals.slice(0, 2).map((goal) => (
                  <span key={goal} className="mf-atelier-pill-tag" data-accent="copper">{goal}</span>
                ))}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
