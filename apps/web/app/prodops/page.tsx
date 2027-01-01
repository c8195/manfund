'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Download, Film, GitBranch, Lock, Receipt, Save, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, EmptyState, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiGet, apiPost, formatApiError, type ProxyApiPostEndpoint } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

interface ProjectOpt { id: string; title: string }
interface TimelineItem { id: number; event_type: string; summary: string; created_at: string }
interface ClaimOpt { id: string; label: string }

const PRODOPS_COPY: Record<Locale, {
  eyebrow: string;
  lead: string;
  nonTransactional: string;
  signInTitle: string;
  signInBtn: string;
  activeProject: string;
  createProjectFirst: string;
  baselineHeading: string;
  saveBaseline: string;
  budgetHeading: string;
  deptPlaceholder: string;
  catPlaceholder: string;
  plannedPlaceholder: string;
  addBudgetLine: string;
  expDescPlaceholder: string;
  expAmtPlaceholder: string;
  expRefPlaceholder: string;
  submitExpense: string;
  claimSelectLabel: string;
  noClaimsOpt: string;
  selectClaimOpt: string;
  approveStage1: string;
  approveStage2: string;
  attendanceHeading: string;
  checkInPlaceholder: string;
  attendanceConsent: string;
  logCheckIn: string;
  autosaveHeading: string;
  draftPlaceholder: string;
  saveDraft: string;
  lookbookHeading: string;
  titlePlaceholder: string;
  addEmbed: string;
  epkHeading: string;
  epkNote: string;
  generateEpk: string;
  timelineHeading: string;
  emptyTimelineTitle: string;
  emptyTimelineBody: string;
}> = {
  en: {
    eyebrow: 'Phase L3 · Non-Transactional Vault Ops (MF-134–146 / MF-152 / MF-154)',
    lead: 'Zero payment execution (ADR-012) and zero biometrics (ADR-019). Two-person expense approval blocks self-approval; EPK exports are evidence only.',
    nonTransactional: 'Non-transactional',
    signInTitle: 'Sign in to open Production Vault Ops',
    signInBtn: 'Sign in',
    activeProject: 'Active project',
    createProjectFirst: 'Create a project first on /projects',
    baselineHeading: 'Production lock baseline (MF-135)',
    saveBaseline: 'Save baseline',
    budgetHeading: 'Non-transactional budget & expenses (MF-141/142/154)',
    deptPlaceholder: 'Department',
    catPlaceholder: 'Category',
    plannedPlaceholder: 'Planned INR',
    addBudgetLine: 'Add budget line',
    expDescPlaceholder: 'Expense description (min 5 chars)',
    expAmtPlaceholder: 'Amount',
    expRefPlaceholder: 'Receipt ref',
    submitExpense: 'Submit expense claim',
    claimSelectLabel: 'Expense claim for two-person approval',
    noClaimsOpt: 'Submit an expense claim above to select it',
    selectClaimOpt: 'Select an expense claim',
    approveStage1: 'Approve stage 1',
    approveStage2: 'Approve stage 2',
    attendanceHeading: 'Consent-first attendance (MF-146 / ADR-019)',
    checkInPlaceholder: 'Check-in note',
    attendanceConsent: 'I explicitly opt in (no biometrics / selfies collected)',
    logCheckIn: 'Log check-in',
    autosaveHeading: 'Version-checked autosave (MF-138)',
    draftPlaceholder: 'Draft content…',
    saveDraft: 'Save draft',
    lookbookHeading: 'Lookbook mood reel embed (MF-152)',
    titlePlaceholder: 'Title',
    addEmbed: 'Add embed',
    epkHeading: 'EPK & chain-of-title export (MF-144)',
    epkNote: 'Compiled evidence pack only — never a legal clearance certificate.',
    generateEpk: 'Generate EPK JSON',
    timelineHeading: 'Activity timeline',
    emptyTimelineTitle: 'No activity recorded yet',
    emptyTimelineBody: 'Save a production baseline or log Vault ops actions for this project to populate the timeline.',
  },
  hi: {
    eyebrow: 'चरण L3 · गैर-लेनदेन वॉल्ट ऑप्स (MF-134–146 / MF-152 / MF-154)',
    lead: 'शून्य भुगतान निष्पादन (ADR-012) और शून्य बायोमेट्रिक्स (ADR-019)। दो-व्यक्ति व्यय स्वीकृति स्व-स्वीकृति को रोकती है; EPK निर्यात केवल साक्ष्य है।',
    nonTransactional: 'गैर-लेनदेन',
    signInTitle: 'प्रोडक्शन वॉल्ट ऑप्स खोलने के लिए साइन इन करें',
    signInBtn: 'साइन इन',
    activeProject: 'सक्रिय प्रोजेक्ट',
    createProjectFirst: 'पहले /projects पर एक प्रोजेक्ट बनाएं',
    baselineHeading: 'प्रोडक्शन लॉक बेसलाइन (MF-135)',
    saveBaseline: 'बेसलाइन सहेजें',
    budgetHeading: 'गैर-लेनदेन बजट और व्यय (MF-141/142/154)',
    deptPlaceholder: 'विभाग',
    catPlaceholder: 'श्रेणी',
    plannedPlaceholder: 'नियोजित INR',
    addBudgetLine: 'बजट लाइन जोड़ें',
    expDescPlaceholder: 'व्यय विवरण (न्यूनतम 5 अक्षर)',
    expAmtPlaceholder: 'राशि',
    expRefPlaceholder: 'रसीद संदर्भ',
    submitExpense: 'व्यय दावा सबमिट करें',
    claimSelectLabel: 'दो-व्यक्ति स्वीकृति के लिए व्यय दावा',
    noClaimsOpt: 'चयन करने के लिए ऊपर व्यय दावा सबमिट करें',
    selectClaimOpt: 'व्यय दावा चुनें',
    approveStage1: 'चरण 1 स्वीकृत करें',
    approveStage2: 'चरण 2 स्वीकृत करें',
    attendanceHeading: 'सहमति-प्रथम उपस्थिति (MF-146 / ADR-019)',
    checkInPlaceholder: 'चेक-इन नोट',
    attendanceConsent: 'मैं स्पष्ट रूप से सहमत हूँ (कोई बायोमेट्रिक्स / सेल्फ़ी नहीं)',
    logCheckIn: 'चेक-इन दर्ज करें',
    autosaveHeading: 'संस्करण-जांचित ऑटोसेव (MF-138)',
    draftPlaceholder: 'ड्राफ्ट सामग्री…',
    saveDraft: 'ड्राफ्ट सहेजें',
    lookbookHeading: 'लुकबुक मूड रील एम्बेड (MF-152)',
    titlePlaceholder: 'शीर्षक',
    addEmbed: 'एम्बेड जोड़ें',
    epkHeading: 'EPK और चेन-ऑफ़-टाइटल निर्यात (MF-144)',
    epkNote: 'केवल संकलित साक्ष्य पैक — कानूनी क्लीयरेंस प्रमाणपत्र नहीं।',
    generateEpk: 'EPK JSON बनाएं',
    timelineHeading: 'गतिविधि समयरेखा',
    emptyTimelineTitle: 'अभी तक कोई गतिविधि दर्ज नहीं',
    emptyTimelineBody: 'इस प्रोजेक्ट के लिए बेसलाइन या वॉल्ट ऑप्स कार्रवाई सहेजें।',
  },
  te: {
    eyebrow: 'దశ L3 · నాన్-ట్రాన్సాక్షనల్ వాల్ట్ ఆప్స్ (MF-134–146 / MF-152 / MF-154)',
    lead: 'చెల్లింపు అమలు లేదు (ADR-012) మరియు బయోమెట్రిక్స్ లేవు (ADR-019). ఇద్దరు-వ్యక్తుల వ్యయ ఆమోదం స్వీయ-ఆమోదాన్ని నిరోధిస్తుంది; EPK ఎగుమతి ఆధారం మాత్రమే.',
    nonTransactional: 'నాన్-ట్రాన్సాక్షనల్',
    signInTitle: 'ప్రొడక్షన్ వాల్ట్ ఆప్స్ తెరవడానికి సైన్ ఇన్ చేయండి',
    signInBtn: 'సైన్ ఇన్',
    activeProject: 'చురుకైన ప్రాజెక్ట్',
    createProjectFirst: 'ముందుగా /projects లో ప్రాజెక్ట్ సృష్టించండి',
    baselineHeading: 'ప్రొడక్షన్ లాక్ బేస్‌లైన్ (MF-135)',
    saveBaseline: 'బేస్‌లైన్ సేవ్ చేయండి',
    budgetHeading: 'నాన్-ట్రాన్సాక్షనల్ బడ్జెట్ & ఖర్చులు (MF-141/142/154)',
    deptPlaceholder: 'విభాగం',
    catPlaceholder: 'వర్గం',
    plannedPlaceholder: 'ప్రణాళికాబద్ధమైన INR',
    addBudgetLine: 'బడ్జెట్ లైన్ జోడించండి',
    expDescPlaceholder: 'ఖర్చు వివరణ (కనీసం 5 అక్షరాలు)',
    expAmtPlaceholder: 'మొత్తం',
    expRefPlaceholder: 'రసీదు సూచన',
    submitExpense: 'ఖర్చు క్లెయిమ్ సమర్పించండి',
    claimSelectLabel: 'ఇద్దరు-వ్యక్తుల ఆమోదం కోసం ఖర్చు క్లెయిమ్',
    noClaimsOpt: 'ఎంచుకోవడానికి పైన ఖర్చు క్లెయిమ్ సమర్పించండి',
    selectClaimOpt: 'ఖర్చు క్లెయిమ్ ఎంచుకోండి',
    approveStage1: 'దశ 1 ఆమోదించండి',
    approveStage2: 'దశ 2 ఆమోదించండి',
    attendanceHeading: 'సమ్మతి-మొదటి హాజరు (MF-146 / ADR-019)',
    checkInPlaceholder: 'చెక్-ఇన్ గమనిక',
    attendanceConsent: 'నేను స్పష్టంగా సమ్మతిస్తున్నాను (బయోమెట్రిక్స్ / సెల్ఫీలు సేకరించబడవు)',
    logCheckIn: 'చెక్-ఇన్ నమోదు చేయండి',
    autosaveHeading: 'వెర్షన్-తనిఖీ ఆటోసేవ్ (MF-138)',
    draftPlaceholder: 'డ్రాఫ్ట్ కంటెంట్…',
    saveDraft: 'డ్రాఫ్ట్ సేవ్ చేయండి',
    lookbookHeading: 'లుక్‌బుక్ మూడ్ రీల్ ఎంబెడ్ (MF-152)',
    titlePlaceholder: 'శీర్షిక',
    addEmbed: 'ఎంబెడ్ జోడించండి',
    epkHeading: 'EPK & చైన్-ఆఫ్-టైటిల్ ఎగుమతి (MF-144)',
    epkNote: 'సంకలనం చేసిన ఆధారాల ప్యాక్ మాత్రమే — చట్టపరమైన క్లియరెన్స్ సర్టిఫికేట్ కాదు.',
    generateEpk: 'EPK JSON రూపొందించండి',
    timelineHeading: 'కార్యాచరణ కాలక్రమం',
    emptyTimelineTitle: 'ఇంకా కార్యాచరణ నమోదు కాలేదు',
    emptyTimelineBody: 'కాలక్రమాన్ని చూడటానికి బేస్‌లైన్ లేదా వాల్ట్ ఆప్స్ చర్యను సేవ్ చేయండి.',
  },
  ta: {
    eyebrow: 'நிலை L3 · பரிவர்த்தனையற்ற வால்ட் ஆப்ஸ் (MF-134–146 / MF-152 / MF-154)',
    lead: 'பணம் செலுத்துதல் இல்லை (ADR-012) மற்றும் பயோமெட்ரிக்ஸ் இல்லை (ADR-019). இரு-நபர் செலவு ஒப்புதல் சுய-ஒப்புதலைத் தடுக்கிறது; EPK ஏற்றுமதி சான்று மட்டுமே.',
    nonTransactional: 'பரிவர்த்தனையற்றது',
    signInTitle: 'தயாரிப்பு வால்ட் ஆப்ஸைத் திறக்க உள்நுழையவும்',
    signInBtn: 'உள்நுழையவும்',
    activeProject: 'செயலில் உள்ள திட்டம்',
    createProjectFirst: 'முதலில் /projects இல் ஒரு திட்டத்தை உருவாக்கவும்',
    baselineHeading: 'தயாரிப்பு பூட்டு அடிப்படை (MF-135)',
    saveBaseline: 'அடிப்படையை சேமி',
    budgetHeading: 'பரிவர்த்தனையற்ற பட்ஜெட் & செலவுகள் (MF-141/142/154)',
    deptPlaceholder: 'துறை',
    catPlaceholder: 'வகை',
    plannedPlaceholder: 'திட்டமிட்ட INR',
    addBudgetLine: 'பட்ஜெட் வரியைச் சேர்',
    expDescPlaceholder: 'செலவு விளக்கம் (குறைந்தது 5 எழுத்துகள்)',
    expAmtPlaceholder: 'தொகை',
    expRefPlaceholder: 'ரசீது குறிப்பு',
    submitExpense: 'செலவு கோரிக்கையை சமர்ப்பி',
    claimSelectLabel: 'இரு-நபர் ஒப்புதலுக்கான செலவு கோரிக்கை',
    noClaimsOpt: 'தேர்ந்தெடுக்க மேலே செலவு கோரிக்கையை சமர்ப்பிக்கவும்',
    selectClaimOpt: 'செலவு கோரிக்கையைத் தேர்ந்தெடுக்கவும்',
    approveStage1: 'நிலை 1 ஒப்புதல்',
    approveStage2: 'நிலை 2 ஒப்புதல்',
    attendanceHeading: 'சம்மதம்-முதல் வருகை (MF-146 / ADR-019)',
    checkInPlaceholder: 'செக்-இన్ குறிப்பு',
    attendanceConsent: 'நான் வெளிப்படையாக சம்மதிக்கிறேன் (பயோமெட்ரிக்ஸ் / செல்ஃபி இல்லை)',
    logCheckIn: 'வருகை பதிவு செய்',
    autosaveHeading: 'பதிப்பு-சரிபார்க்கப்பட்ட தானியங்கி சேமிப்பு (MF-138)',
    draftPlaceholder: 'வரைவு உள்ளடக்கம்…',
    saveDraft: 'வரைவை சேமி',
    lookbookHeading: 'லுக்-புக் மூட் ரீல் உட்பொதிவு (MF-152)',
    titlePlaceholder: 'தலைப்பு',
    addEmbed: 'உட்பொதிவை சேர்',
    epkHeading: 'EPK & உரிமைச் சங்கிலி ஏற்றுமதி (MF-144)',
    epkNote: 'தொகுக்கப்பட்ட சான்று தொகுப்பு மட்டுமே — சட்ட அனுமதிச் சான்றிதழ் அல்ல.',
    generateEpk: 'EPK JSON உருவாக்கு',
    timelineHeading: 'செயல்பாட்டு காலவரிசை',
    emptyTimelineTitle: 'இன்னும் செயல்பாடு பதிவு செய்யப்படவில்லை',
    emptyTimelineBody: 'காலவரிசையை நிரப்ப இந்த திட்டத்திற்கு அடிப்படை அல்லது வால்ட் ஆப்ஸ் செயலை சேமிக்கவும்.',
  },
};

export default function ProdOpsPage() {
  const { account, loading } = useAuth();
  const { locale, t } = useI18n();
  const c = PRODOPS_COPY[locale] ?? PRODOPS_COPY.en;
  const qc = useQueryClient();

  const [projectId, setProjectId] = useState('');
  const [epkPreview, setEpkPreview] = useState('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [basePhase, setBasePhase] = useState('PRODUCTION_LOCKED');
  const [baseLabel, setBaseLabel] = useState('Shoot Lock v1');

  const [autoKey, setAutoKey] = useState('script-notes-1');
  const [autoText, setAutoText] = useState('');
  const [autoSavedText, setAutoSavedText] = useState('');
  const [autoVersion, setAutoVersion] = useState<number | undefined>(undefined);
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoConflict, setAutoConflict] = useState<{
    key: string;
    currentVersion: number | null;
    currentContentText: string;
    errorCode: string;
  } | null>(null);
  const autoKeyRef = useRef(autoKey);
  const autoLoadSeqRef = useRef(0);
  const autoSaveSeqRef = useRef(0);
  autoKeyRef.current = autoKey;
  const autoDirty = autoText !== autoSavedText;

  async function loadAutosaveDraft(targetKey: string) {
    const trimmed = targetKey.trim();
    if (!canLoad || trimmed.length < 2) return;
    const seq = ++autoLoadSeqRef.current;
    setAutoLoading(true);
    const res = await apiGet<'prodops/autosave', { draft: { resource_key: string; content?: { text?: string }; version: number } | null }>(
      'prodops/autosave',
      { resourceKey: trimmed },
    );
    if (seq !== autoLoadSeqRef.current || autoKeyRef.current.trim() !== trimmed) return;
    setAutoLoading(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.draft) {
      const serverText = typeof res.data.draft.content?.text === 'string' ? res.data.draft.content.text : '';
      setAutoText(serverText);
      setAutoSavedText(serverText);
      setAutoVersion(Number(res.data.draft.version));
    } else {
      setAutoText('');
      setAutoSavedText('');
      setAutoVersion(undefined);
    }
    setAutoConflict(null);
  }

  async function saveAutosaveDraft({ forceOverwrite = false } = {}) {
    const savedKey = autoKey.trim();
    const submittedText = autoText;
    if (savedKey.length < 2) {
      setNotice({ tone: 'danger', text: 'Draft key must be at least 2 characters.' });
      return;
    }
    const saveSeq = ++autoSaveSeqRef.current;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<
      'prodops/autosave',
      { version?: number; content?: { text?: string }; error?: string; currentVersion?: number | null; currentContent?: { text?: string } | null }
    >('prodops/autosave', {
      resourceKey: savedKey,
      content: { text: submittedText },
      ...(forceOverwrite ? { forceOverwrite: true } : { expectedVersion: autoVersion }),
    });
    if (saveSeq === autoSaveSeqRef.current) setBusy(false);
    // Guard against key switches or superseded saves while the request was in flight (R05).
    if (autoKeyRef.current.trim() !== savedKey || saveSeq !== autoSaveSeqRef.current) {
      if (res.ok) {
        setNotice({ tone: 'info', text: `Draft "${savedKey}" saved in background (v${res.data.version}).` });
      } else {
        setNotice({
          tone: res.status === 409 ? 'warning' : 'danger',
          text: `Draft "${savedKey}" did not save: ${formatApiError(res.error, res.status)}`,
        });
      }
      return;
    }
    if (!res.ok) {
      if (res.status === 409 && (res.error === 'DRAFT_VERSION_CONFLICT' || res.error === 'DRAFT_VERSION_REQUIRED')) {
        const serverText = typeof res.data?.currentContent?.text === 'string' ? res.data.currentContent.text : JSON.stringify(res.data?.currentContent ?? {});
        setAutoConflict({
          key: savedKey,
          currentVersion: typeof res.data?.currentVersion === 'number' ? res.data.currentVersion : null,
          currentContentText: serverText,
          errorCode: res.error,
        });
        setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
        return;
      }
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const nextVersion = Number(res.data.version);
    const persistedText = typeof res.data.content?.text === 'string' ? res.data.content.text : submittedText;
    setAutoVersion(nextVersion);
    setAutoSavedText(persistedText);
    setAutoConflict(null);
    await qc.invalidateQueries({ queryKey: ['prodops-graph', accountKey, projectId] });
    if (autoKeyRef.current.trim() === savedKey && saveSeq === autoSaveSeqRef.current) {
      setNotice({ tone: 'success', text: `Autosave draft "${savedKey}" stored (v${nextVersion}).` });
    }
  }

  const [dept, setDept] = useState('CAMERA');
  const [cat, setCat] = useState('RENTAL');
  const [planned, setPlanned] = useState('10000');
  const [budgetLineId, setBudgetLineId] = useState('');

  const [expDesc, setExpDesc] = useState('');
  const [expAmt, setExpAmt] = useState('5000');
  const [expRef, setExpRef] = useState('receipt-001');
  const [submittedClaims, setSubmittedClaims] = useState<ClaimOpt[]>([]);
  const [approveClaimId, setApproveClaimId] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<{ dataUrl: string; contentType: string; claimantHandle: string; originalSha256: string } | null>(null);

  const [shootDate, setShootDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attConsent, setAttConsent] = useState(false);
  const [attNote, setAttNote] = useState('');
  const [attShift, setAttShift] = useState('GENERAL');
  const [attLocation, setAttLocation] = useState('');
  const [attSelfieFile, setAttSelfieFile] = useState<File | null>(null);
  const [webauthnBusy, setWebauthnBusy] = useState(false);
  const [webauthnStatus, setWebauthnStatus] = useState<'idle' | 'attached' | 'error'>('idle');
  const [webauthnAssertion, setWebauthnAssertion] = useState<{
    challenge: string;
    credentialId: string;
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
  } | null>(null);

  const [lbTitle, setLbTitle] = useState('');
  const [lbUrl, setLbUrl] = useState('');

  const canLoad = Boolean(account?.status === 'CONTACTS_VERIFIED' && account.ageEligible);
  const accountKey = account?.accountId ?? 'anon';

  const projectsQuery = useQuery({
    queryKey: ['prodops-projects', accountKey],
    enabled: canLoad,
    queryFn: async () => {
      const res = await apiGet<'opportunities/projects', { projects: ProjectOpt[] }>('opportunities/projects');
      return res.ok ? (res.data.projects ?? []) : [];
    },
  });

  const projects = projectsQuery.data ?? [];

  useEffect(() => {
    if (!projectId && projects[0]?.id) {
      setProjectId(projects[0].id);
    }
  }, [projects, projectId]);

  const graphQuery = useQuery({
    queryKey: ['prodops-graph', accountKey, projectId],
    enabled: canLoad && Boolean(projectId),
    queryFn: async () => {
      const res = await apiGet<'prodops/graph', { timeline: TimelineItem[] }>('prodops/graph', { projectId });
      return res.ok ? (res.data.timeline ?? []) : [];
    },
  });

  const timeline = graphQuery.data ?? [];

  useEffect(() => {
    setWebauthnAssertion(null);
    setWebauthnStatus('idle');
  }, [projectId, accountKey]);

  async function runAction(
    endpoint: ProxyApiPostEndpoint,
    body: Record<string, unknown>,
    okMsg: string,
    onSuccess?: (data: Record<string, unknown>) => void,
    onError?: (errorCode: string | undefined) => void,
  ) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<ProxyApiPostEndpoint, Record<string, unknown>>(endpoint, body);
    setBusy(false);
    if (!res.ok) {
      onError?.(res.error);
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    onSuccess?.(res.data);
    await qc.invalidateQueries({ queryKey: ['prodops-graph', accountKey, projectId] });
    setNotice({ tone: 'success', text: okMsg });
  }

  async function readFileDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('FILE_READ_FAILED'));
      reader.readAsDataURL(file);
    });
  }

  function bufferToBase64Url(buf: ArrayBuffer | Uint8Array): string {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  function base64UrlToUint8Array(value: string): Uint8Array<ArrayBuffer> {
    const padded = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
    const binary = atob(padded);
    const buffer = new ArrayBuffer(binary.length);
    const out = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  async function verifyPasskeyAttendance() {
    if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials?.get) {
      setWebauthnStatus('error');
      setNotice({ tone: 'warning', text: 'WebAuthn passkeys are not supported in this browser. Enroll a passkey on /settings/security or use manual opt-in check-in.' });
      return;
    }
    setWebauthnBusy(true);
    setNotice(null);
    try {
      const passkeysRes = await apiGet<'superset/passkeys', { credentials: Array<{ credential_id?: string; revoked_at?: string | null; transports?: string[] | null }> }>('superset/passkeys');
      const activeCreds = passkeysRes.ok
        ? (passkeysRes.data.credentials ?? []).filter((pk) => !pk.revoked_at && Boolean(pk.credential_id))
        : [];
      const chalRes = await apiPost<'superset/passkeys/challenge', { challenge: string; rpId: string; origin: string }>(
        'superset/passkeys/challenge',
        {
          purpose: 'assert',
          rpId: window.location.hostname,
          origin: window.location.origin,
        },
      );
      if (!chalRes.ok || !chalRes.data?.challenge) {
        setWebauthnStatus('error');
        setNotice({ tone: 'danger', text: formatApiError(chalRes.error, chalRes.status) });
        return;
      }
      const VALID_TRANSPORTS = new Set<AuthenticatorTransport>(['ble', 'hybrid', 'internal', 'nfc', 'usb']);
      const allowCredentials = activeCreds.map((pk) => {
        const transports = Array.isArray(pk.transports)
          ? pk.transports.filter((tr): tr is AuthenticatorTransport => VALID_TRANSPORTS.has(tr as AuthenticatorTransport))
          : [];
        return {
          type: 'public-key' as const,
          id: base64UrlToUint8Array(String(pk.credential_id)),
          ...(transports.length > 0 ? { transports } : {}),
        };
      });
      const cred = await navigator.credentials.get({
        publicKey: {
          challenge: base64UrlToUint8Array(chalRes.data.challenge),
          rpId: chalRes.data.rpId || window.location.hostname,
          ...(allowCredentials.length > 0 ? { allowCredentials } : {}),
          userVerification: 'preferred',
          timeout: 60_000,
        },
      }) as PublicKeyCredential | null;
      if (!cred || !(cred.response instanceof AuthenticatorAssertionResponse)) {
        setWebauthnStatus('error');
        setNotice({ tone: 'warning', text: 'Passkey assertion was cancelled or returned no authenticator response.' });
        return;
      }
      setWebauthnAssertion({
        challenge: chalRes.data.challenge,
        credentialId: cred.id,
        clientDataJSON: bufferToBase64Url(cred.response.clientDataJSON),
        authenticatorData: bufferToBase64Url(cred.response.authenticatorData),
        signature: bufferToBase64Url(cred.response.signature),
      });
      setWebauthnStatus('attached');
      setNotice({ tone: 'success', text: 'Passkey assertion ready. Submit check-in to verify server-side with ES256/RS256/EdDSA.' });
    } catch (err) {
      setWebauthnStatus('error');
      const msg = err instanceof Error && err.name === 'NotAllowedError'
        ? 'Passkey prompt cancelled or no matching passkey found. Enroll one on /settings/security.'
        : 'Passkey assertion failed. Enroll a passkey on /settings/security or retry.';
      setNotice({ tone: 'warning', text: msg });
    } finally {
      setWebauthnBusy(false);
    }
  }

  async function uploadReceipt() {
    if (!approveClaimId.trim() || !receiptFile) return;
    if (receiptFile.size > 4 * 1024 * 1024) {
      setNotice({ tone: 'danger', text: 'Receipt file exceeds the 4 MiB limit.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const contentBase64 = await readFileDataUrl(receiptFile);
      const res = await apiPost<'prodops/expenses/receipt', Record<string, unknown>>('prodops/expenses/receipt', {
        claimId: approveClaimId.trim(),
        contentType: receiptFile.type || 'application/pdf',
        contentBase64,
      });
      if (!res.ok) {
        setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      } else {
        setReceiptFile(null);
        setNotice({ tone: 'success', text: 'Encrypted expense receipt uploaded (SHA-256 verified, zero payment execution).' });
      }
    } catch {
      setNotice({ tone: 'danger', text: 'Could not read receipt file locally.' });
    } finally {
      setBusy(false);
    }
  }

  async function viewReceipt() {
    if (!approveClaimId.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'prodops/expenses/receipt/view', { dataUrl: string; contentType: string; claimantHandle: string; originalSha256: string }>('prodops/expenses/receipt/view', {
      claimId: approveClaimId.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setReceiptPreview(res.data);
  }

  async function exportEpk() {
    if (!projectId) return;
    setBusy(true);
    setNotice(null);
    const res = await apiGet<'prodops/epk', Record<string, unknown>>('prodops/epk', { projectId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEpkPreview(JSON.stringify(res.data, null, 2));
    setNotice({ tone: 'success', text: 'EPK evidence pack generated (legalClearanceCertificate = false).' });
  }

  if (loading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }
  if (!account) {
    return (
      <div className="mf-card mf-stack">
        <h1 className="mf-h1">{c.signInTitle}</h1>
        <Link href="/login" className="mf-btn mf-btn-primary">{c.signInBtn}</Link>
      </div>
    );
  }

  return (
    <div className="mf-stack" style={{ minWidth: 0 }}>
      <div className="mf-page-head">
        <div style={{ minWidth: 0 }}>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{t('prodopsTitle')}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <Badge tone="warning"><Lock size={12} /> {c.nonTransactional}</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Field htmlFor="po-proj" label={c.activeProject}>
        <select
          id="po-proj"
          className="mf-select"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
        >
          {projects.length === 0 && <option value="">{c.createProjectFirst}</option>}
          {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
      </Field>

      {projectsQuery.isLoading && <Skeleton count={3} label={t('loading')} />}

      <div className="mf-grid-2">
        <div className="mf-stack" style={{ minWidth: 0 }}>
          <form
            className="mf-card mf-stack-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void runAction('prodops/baseline', { projectId, phase: basePhase, label: baseLabel }, 'Production baseline recorded.');
            }}
          >
            <h2 className="mf-h2"><ShieldCheck size={16} /> {c.baselineHeading}</h2>
            <select className="mf-select" aria-label={c.baselineHeading} value={basePhase} onChange={(e) => setBasePhase(e.target.value)}>
              {['DEVELOPMENT', 'PRE_PRODUCTION', 'PRODUCTION_LOCKED', 'POST_PRODUCTION', 'WRAPPED'].map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <input className="mf-input" aria-label={c.baselineHeading} value={baseLabel} onChange={(e) => setBaseLabel(e.target.value)} required />
            <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !projectId}>{c.saveBaseline}</button>
          </form>

          <form
            className="mf-card mf-stack-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(
                'prodops/budgets',
                { projectId, department: dept, category: cat, plannedAmount: Number(planned) },
                'Budget line added.',
                (d) => setBudgetLineId(String(d.id ?? '')),
              );
            }}
          >
            <h2 className="mf-h2"><Receipt size={16} /> {c.budgetHeading}</h2>
            <div className="mf-grid-2">
              <input className="mf-input" aria-label={c.deptPlaceholder} value={dept} onChange={(e) => setDept(e.target.value)} placeholder={c.deptPlaceholder} />
              <input className="mf-input" aria-label={c.catPlaceholder} value={cat} onChange={(e) => setCat(e.target.value)} placeholder={c.catPlaceholder} />
            </div>
            <input className="mf-input" aria-label={c.plannedPlaceholder} type="number" value={planned} onChange={(e) => setPlanned(e.target.value)} placeholder={c.plannedPlaceholder} />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId}>{c.addBudgetLine}</button>
            <hr style={{ border: 0, borderTop: '1px solid var(--mf-border)' }} />
            <input
              className="mf-input"
              aria-label={c.expDescPlaceholder}
              placeholder={c.expDescPlaceholder}
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
            />
            <div className="mf-grid-2">
              <input className="mf-input" aria-label={c.expAmtPlaceholder} type="number" value={expAmt} onChange={(e) => setExpAmt(e.target.value)} placeholder={c.expAmtPlaceholder} />
              <input className="mf-input mf-mono" aria-label={c.expRefPlaceholder} value={expRef} onChange={(e) => setExpRef(e.target.value)} placeholder={c.expRefPlaceholder} />
            </div>
            <button
              type="button"
              className="mf-btn mf-btn-primary mf-btn-sm"
              disabled={busy || !projectId || expDesc.trim().length < 5}
              onClick={() => void runAction(
                'prodops/expenses',
                { projectId, budgetLineId: budgetLineId || undefined, description: expDesc, amount: Number(expAmt), receiptRef: expRef },
                'Expense claim submitted (payment_execution_enabled = false).',
                (d) => {
                  const claimId = String(d.id ?? '');
                  if (claimId) {
                    const label = `${expDesc.trim()} · ${expAmt} INR (${claimId.slice(0, 8)}…)`;
                    setSubmittedClaims((prev) => [{ id: claimId, label }, ...prev.filter((x) => x.id !== claimId)]);
                    setApproveClaimId(claimId);
                  }
                },
              )}
            >
              {c.submitExpense}
            </button>
            <Field htmlFor="po-claim-select" label={c.claimSelectLabel}>
              <select
                id="po-claim-select"
                className="mf-select"
                value={approveClaimId}
                onChange={(e) => setApproveClaimId(e.target.value)}
              >
                <option value="">{submittedClaims.length === 0 ? c.noClaimsOpt : c.selectClaimOpt}</option>
                {submittedClaims.map((cl) => (
                  <option key={cl.id} value={cl.id}>{cl.label}</option>
                ))}
              </select>
            </Field>
            <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || !approveClaimId.trim()}
                onClick={() => void runAction('prodops/expenses/approve', { claimId: approveClaimId.trim(), stage: 1 }, 'Stage 1 approved (no self-approval).')}
              >
                {c.approveStage1}
              </button>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || !approveClaimId.trim()}
                onClick={() => void runAction('prodops/expenses/approve', { claimId: approveClaimId.trim(), stage: 2 }, 'Stage 2 approved (APPROVED_NO_PAYOUT).')}
              >
                {c.approveStage2}
              </button>
            </div>
            <Field htmlFor="po-receipt-file" label="Upload real receipt bill (PNG / JPEG / WebP / PDF, max 4 MiB)">
              <input
                id="po-receipt-file"
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                className="mf-input"
                onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
              />
            </Field>
            <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || !approveClaimId.trim() || !receiptFile}
                onClick={() => void uploadReceipt()}
              >
                Upload Receipt
              </button>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || !approveClaimId.trim()}
                onClick={() => void viewReceipt()}
              >
                View Watermarked Receipt (Admin)
              </button>
            </div>
            {receiptPreview && (
              <div className="mf-card-subtle mf-stack-sm">
                <div className="mf-row-between mf-wrap" style={{ gap: '0.4rem' }}>
                  <span style={{ fontSize: '0.82rem' }}>
                    <strong>Watermarked Receipt</strong> · <code>{receiptPreview.claimantHandle}</code> · SHA-256 <code>{receiptPreview.originalSha256.slice(0, 12)}…</code>
                  </span>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setReceiptPreview(null)}>Close</button>
                </div>
                {receiptPreview.contentType.startsWith('image/') ? (
                  <img src={receiptPreview.dataUrl} alt="Watermarked expense receipt" style={{ maxWidth: '100%', borderRadius: 8 }} />
                ) : (
                  <iframe title="Watermarked expense receipt PDF" src={receiptPreview.dataUrl} style={{ width: '100%', height: 320, borderRadius: 8 }} />
                )}
              </div>
            )}
          </form>

          <form
            className="mf-card mf-stack-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              let selfiePayload: Record<string, unknown> = {};
              if (attSelfieFile) {
                if (attSelfieFile.size > 2 * 1024 * 1024) {
                  setNotice({ tone: 'danger', text: 'Optional selfie exceeds the 2 MiB limit.' });
                  return;
                }
                try {
                  selfiePayload = {
                    selfieOptIn: true,
                    selfieContentType: attSelfieFile.type || 'image/jpeg',
                    selfieBase64: await readFileDataUrl(attSelfieFile),
                  };
                } catch {
                  setNotice({ tone: 'danger', text: 'Could not read optional selfie file locally.' });
                  return;
                }
              }
              await runAction(
                'prodops/attendance',
                {
                  projectId,
                  shootDate,
                  shiftLabel: attShift,
                  locationNote: attLocation,
                  consentOptIn: attConsent,
                  biometricRequested: false,
                  note: attNote,
                  ...(webauthnAssertion ? { webauthnAssertion } : {}),
                  ...selfiePayload,
                },
                webauthnAssertion
                  ? 'Passkey-verified opt-in attendance logged (server-verified assertion, zero biometrics).'
                  : 'Opt-in attendance logged (zero raw biometrics stored).',
                () => {
                  setWebauthnAssertion(null);
                  setWebauthnStatus('idle');
                },
                (errCode) => {
                  if (errCode && errCode.startsWith('WEBAUTHN_')) {
                    setWebauthnAssertion(null);
                    setWebauthnStatus('error');
                  }
                },
              );
              setAttSelfieFile(null);
            }}
          >
            <h2 className="mf-h2"><ClipboardCheck size={16} /> {c.attendanceHeading}</h2>
            <div className="mf-grid-2">
              <input className="mf-input" type="date" aria-label={c.attendanceHeading} value={shootDate} onChange={(e) => setShootDate(e.target.value)} required />
              <select className="mf-select" aria-label="Shift label" value={attShift} onChange={(e) => setAttShift(e.target.value)}>
                <option value="GENERAL">GENERAL</option>
                <option value="DAY">DAY</option>
                <option value="NIGHT">NIGHT</option>
              </select>
            </div>
            <input className="mf-input" aria-label="Location note" placeholder="Location / stage note (optional)" value={attLocation} onChange={(e) => setAttLocation(e.target.value)} />
            <input className="mf-input" aria-label={c.checkInPlaceholder} placeholder={c.checkInPlaceholder} value={attNote} onChange={(e) => setAttNote(e.target.value)} />
            <Field htmlFor="att-selfie-opt" label="Optional opt-in selfie receipt (SHA-256 hash only; raw image never stored)">
              <input
                id="att-selfie-opt"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="mf-input"
                onChange={(e) => setAttSelfieFile(e.target.files?.[0] ?? null)}
              />
            </Field>
            <ToggleSwitch
              id="att-opt"
              checked={attConsent}
              onCheckedChange={(next) => {
                setAttConsent(next);
                if (!next) {
                  setWebauthnAssertion(null);
                  setWebauthnStatus('idle');
                }
              }}
              label={c.attendanceConsent}
            />
            <div className="mf-row mf-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || webauthnBusy || !projectId || !attConsent}
                onClick={() => void verifyPasskeyAttendance()}
              >
                {webauthnBusy ? 'Waiting for passkey…' : (webauthnAssertion ? 'Re-verify with Passkey' : 'Verify with Passkey (WebAuthn)')}
              </button>
              {webauthnStatus === 'attached' && (
                <Badge tone="success">Assertion ready (single-use)</Badge>
              )}
              {webauthnStatus === 'error' && (
                <Badge tone="warning">No assertion attached</Badge>
              )}
              <Link href="/settings/security" className="mf-hint" style={{ fontSize: '0.78rem' }}>Manage passkeys</Link>
            </div>
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId || !attConsent}>{c.logCheckIn}</button>
          </form>
        </div>

        <div className="mf-stack" style={{ minWidth: 0 }}>
          <form
            className="mf-card mf-stack-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void saveAutosaveDraft();
            }}
          >
            <div className="mf-card-head" style={{ gap: '0.5rem' }}>
              <h2 className="mf-h2" style={{ margin: 0 }}><Save size={16} /> {c.autosaveHeading}</h2>
              {autoDirty && <Badge tone="warning">Unsaved changes ({autoKey})</Badge>}
            </div>
            <div className="mf-row" style={{ gap: '0.5rem' }}>
              <input
                className="mf-input mf-mono"
                style={{ flex: 1 }}
                aria-label={c.autosaveHeading}
                value={autoKey}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  setAutoKey(nextKey);
                  setAutoVersion(undefined);
                  setAutoSavedText('');
                  setAutoConflict(null);
                }}
              />
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || autoLoading || !canLoad || autoKey.trim().length < 2}
                onClick={() => void loadAutosaveDraft(autoKey)}
              >
                {autoLoading ? 'Loading…' : 'Load'}
              </button>
            </div>
            <textarea className="mf-textarea" aria-label={c.draftPlaceholder} value={autoText} onChange={(e) => setAutoText(e.target.value)} placeholder={c.draftPlaceholder} />
            {autoConflict && autoConflict.key === autoKey.trim() && (
              <div className="mf-card-subtle mf-stack-sm" role="alert" data-testid="autosave-conflict-panel">
                <p className="mf-hint" style={{ margin: 0 }}>
                  <strong>Conflict ({autoConflict.errorCode})</strong> — Server has {autoConflict.currentVersion !== null ? `v${autoConflict.currentVersion}` : 'a newer draft'}. Your local text was preserved.
                </p>
                <pre className="mf-mono" style={{ fontSize: '0.75rem', margin: 0, whiteSpace: 'pre-wrap' }}>{autoConflict.currentContentText}</pre>
                <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    disabled={busy}
                    onClick={() => {
                      setAutoText(autoConflict.currentContentText);
                      setAutoSavedText(autoConflict.currentContentText);
                      if (autoConflict.currentVersion !== null) setAutoVersion(autoConflict.currentVersion);
                      setAutoConflict(null);
                    }}
                  >
                    Reload latest
                  </button>
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    disabled={busy}
                    onClick={() => void saveAutosaveDraft({ forceOverwrite: true })}
                  >
                    Overwrite with my text
                  </button>
                  <button
                    type="button"
                    className="mf-btn mf-btn-ghost mf-btn-sm"
                    onClick={() => setAutoConflict(null)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>
              {c.saveDraft} {autoVersion ? `(v${autoVersion})` : ''}
            </button>
          </form>

          <form
            className="mf-card mf-stack-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void runAction('prodops/lookbook', { projectId, title: lbTitle, embedUrl: lbUrl }, 'Lookbook mood reel reference added.');
            }}
          >
            <h2 className="mf-h2"><Film size={16} /> {c.lookbookHeading}</h2>
            <input className="mf-input" aria-label={c.titlePlaceholder} placeholder={c.titlePlaceholder} value={lbTitle} onChange={(e) => setLbTitle(e.target.value)} required />
            <input className="mf-input" aria-label={c.lookbookHeading} placeholder="https://vimeo.com/..." value={lbUrl} onChange={(e) => setLbUrl(e.target.value)} required />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId}>{c.addEmbed}</button>
          </form>

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2"><Download size={16} /> {c.epkHeading}</h2>
            <p className="mf-hint" style={{ margin: 0 }}>{c.epkNote}</p>
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !projectId} onClick={() => void exportEpk()}>
              {c.generateEpk}
            </button>
            {epkPreview && (
              <pre className="mf-card-subtle mf-mono" style={{ fontSize: '0.75rem', overflowX: 'auto' }}>{epkPreview}</pre>
            )}
          </section>

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2"><GitBranch size={16} /> {c.timelineHeading} ({timeline.length})</h2>
            {graphQuery.isLoading ? (
              <Skeleton count={3} label={t('loading')} />
            ) : timeline.length === 0 ? (
              <EmptyState title={c.emptyTimelineTitle} body={c.emptyTimelineBody} />
            ) : (
              timeline.map((item) => (
                <div key={item.id} className="mf-card-subtle mf-row-between mf-wrap" style={{ gap: '0.4rem' }}>
                  <span><strong>{item.event_type}</strong> — {item.summary}</span>
                  <span className="mf-hint">{new Date(item.created_at).toLocaleString()}</span>
                </div>
              ))
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
