import type { Locale } from '../../lib/i18n';

export interface CapInfo {
  accountId: string;
  hasFreshMfa: boolean;
  capabilities: string[];
}

export interface FlagRow {
  id: string;
  targetType: string;
  targetId: string;
  targetHandle: string | null;
  reporterHandle: string | null;
  reason: string;
  comment: string;
  status: string;
  decisionNote: string;
  classifierLabel: string | null;
  classifierScore: number | null;
  createdAt: string;
}

export interface WarningRow {
  id: string;
  accountId: string;
  accountHandle: string | null;
  issuerHandle: string | null;
  severity: string;
  reason: string;
  reversible: boolean;
  status: string;
  expiresAt: string | null;
  appealReason: string | null;
  appealDecision: string | null;
  appealReviewNote: string | null;
  createdAt: string;
}

export interface DomainBlockRow {
  domain: string;
  publicDomain: string;
  severity: 'silence' | 'suspend' | 'noop';
  reason: string;
  rejectMedia: boolean;
  rejectReports: boolean;
  obfuscate: boolean;
  publicComment: string;
  privateComment?: string;
}

export interface RetentionPolicyRow {
  id: string;
  scopeType: 'global' | 'channel' | 'moderation';
  displayName: string;
  retentionDays: number;
  enabled: boolean;
  updatedAt: string;
}

export interface ComplianceJobRow {
  id: string;
  scope: string;
  format: string;
  status: string;
  rowCount: number | null;
  retentionDaysApplied: number | null;
  artifactSha256: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface WebhookRow {
  id: string;
  name: string;
  targetUrl: string;
  eventTypes: string[];
  secretPrefix: string;
  enabled: boolean;
}

export interface WebhookDeliveryRow {
  id: string;
  webhookId: string;
  eventType: string;
  status: string;
  attempts: number;
  httpStatus: number | null;
  lastError: string | null;
  createdAt: string;
}

export interface LookupAccount {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

export interface ClassifyResult {
  label: string;
  compellingnessScore: number;
  suggestedSeverity: string;
  reversible: boolean;
  requiresHumanAppeal: boolean;
  engine: string;
  signals: Record<string, number>;
}

export function parsePromMetrics(raw: string): Array<{ name: string; value: string; help: string }> {
  const helps = new Map<string, string>();
  const out: Array<{ name: string; value: string; help: string }> = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('# HELP ')) {
      const rest = trimmed.slice(7);
      const sp = rest.indexOf(' ');
      if (sp > 0) helps.set(rest.slice(0, sp), rest.slice(sp + 1));
      continue;
    }
    if (trimmed.startsWith('#')) continue;
    const sp = trimmed.lastIndexOf(' ');
    if (sp > 0) {
      const name = trimmed.slice(0, sp);
      const value = trimmed.slice(sp + 1);
      out.push({ name, value, help: helps.get(name.split('{')[0]) ?? '' });
    }
  }
  return out;
}

export const ADMIN_MOD_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    govConsole: string;
    secMfa: string;
    tabFlags: string;
    tabWarnings: string;
    tabDomains: string;
    tabCompliance: string;
    tabWebhooks: string;
    tabMetrics: string;
    govGrantActivePrefix: string;
    govGrantMissingPrefix: string;
    classifierHeading: string;
    zeroAiBadge: string;
    targetTypeLabel: string;
    optPost: string;
    optArticle: string;
    optComment: string;
    optProfile: string;
    titleOrNameLabel: string;
    tagsCommaLabel: string;
    contentSummaryLabel: string;
    runClassifierBtn: string;
    scorePrefix: string;
    suggestedPrefix: string;
    queueHeading: string;
    refreshBtn: string;
    verifyMfaFlagsMsg: string;
    loadingFlagsMsg: string;
    noFlagsMsg: string;
    reportedByPrefix: string;
    decisionNoteLabel: string;
    decisionNotePlaceholder: string;
    removeBtn: string;
    retainBtn: string;
    dismissBtn: string;
    issueWarningHeading: string;
    targetHandleLabel: string;
    changeBtn: string;
    searchHandlePlaceholder: string;
    selectBadge: string;
    severityLabel: string;
    expiryHoursLabel: string;
    warnReasonLabel: string;
    issueWarningBtn: string;
    warningsQueueHeading: string;
    verifyMfaWarningsMsg: string;
    noWarningsMsg: string;
    issuedByPrefix: string;
    appealLabel: string;
    outcomeLabel: string;
    appealNoteLabel: string;
    appealNotePlaceholder: string;
    reverseRestoreBtn: string;
    upholdBtn: string;
    manageDomainBlocksHeading: string;
    exportCsvBtn: string;
    domainLabel: string;
    reasonLabel: string;
    publicCommentLabel: string;
    privateCommentLabel: string;
    rejectMediaLabel: string;
    rejectReportsLabel: string;
    obfuscateLabel: string;
    saveDomainBlockBtn: string;
    importCsvHeading: string;
    csvRowsLabel: string;
    csvRowsHint: string;
    importCsvBtn: string;
    currentDomainBlocksHeading: string;
    privateNotePrefix: string;
    retentionHeading: string;
    scopeLabel: string;
    optGlobal: string;
    optChannel: string;
    optModeration: string;
    policyNameLabel: string;
    retentionDaysLabel: string;
    policyEnabledLabel: string;
    saveRetentionBtn: string;
    daysSuffix: string;
    complianceHeading: string;
    exportScopeLabel: string;
    optAuditCsv: string;
    optModReport: string;
    optAccountArchive: string;
    formatLabel: string;
    optCsvFormulaSafe: string;
    optJson: string;
    keywordFilterLabel: string;
    queueExportBtn: string;
    rowsPrefix: string;
    retentionPrefix: string;
    pendingText: string;
    downloadBtn: string;
    oneTimeSecretLabel: string;
    oneTimeSecretHint: string;
    configWebhookHeading: string;
    webhookNameLabel: string;
    targetUrlLabel: string;
    targetUrlHint: string;
    eventTypesLabel: string;
    signingSecretLabel: string;
    saveWebhookBtn: string;
    configuredWebhooksHeading: string;
    enabledBadge: string;
    disabledBadge: string;
    prefixLabel: string;
    eventsPrefix: string;
    testDeliveryBtn: string;
    recentDeliveriesHeading: string;
    metricsHeading: string;
    metricsSubtitle: string;
    rawPromSummary: string;
  }
> = {
  en: {
    eyebrow: 'M8 · Admin Moderation, Compliance & Telemetry',
    heading: 'Moderation & Compliance Console',
    lead: 'Enforced by PostgreSQL governance capability + fresh MFA. Manage flagging queues, reversible ADR-018 warnings, independent appeals, domain blocks, compliance exports, SSRF-safe webhooks, and Prometheus metrics.',
    govConsole: 'Governance console',
    secMfa: 'Security & MFA',
    tabFlags: 'Flagging & Classifier',
    tabWarnings: 'Warnings & Appeals',
    tabDomains: 'Domain Blocks & CSV',
    tabCompliance: 'Compliance & Retention',
    tabWebhooks: 'Outbound Webhooks',
    tabMetrics: 'Metrics',
    govGrantActivePrefix: 'Governance operator grant + fresh MFA active',
    govGrantMissingPrefix: 'Governance capability + fresh MFA required for privileged moderation actions',
    classifierHeading: 'Deterministic local heuristic classifier',
    zeroAiBadge: 'Zero external AI calls',
    targetTypeLabel: 'Target type',
    optPost: 'Post',
    optArticle: 'Article',
    optComment: 'Comment',
    optProfile: 'Profile',
    titleOrNameLabel: 'Title or display name',
    tagsCommaLabel: 'Tags (comma-separated)',
    contentSummaryLabel: 'Content or summary',
    runClassifierBtn: 'Run local classifier',
    scorePrefix: 'Score:',
    suggestedPrefix: 'Suggested:',
    queueHeading: 'Content flagging queue',
    refreshBtn: 'Refresh',
    verifyMfaFlagsMsg: 'Verify fresh MFA with a governance grant to inspect the full flagging queue.',
    loadingFlagsMsg: 'Loading flags…',
    noFlagsMsg: 'No content flags in the queue.',
    reportedByPrefix: 'Reported by',
    decisionNoteLabel: 'Decision note',
    decisionNotePlaceholder: 'Moderator decision note…',
    removeBtn: 'Remove',
    retainBtn: 'Retain',
    dismissBtn: 'Dismiss',
    issueWarningHeading: 'Issue reversible ADR-018 account warning',
    targetHandleLabel: 'Target creator @handle',
    changeBtn: 'Change',
    searchHandlePlaceholder: 'Search @handle or stage name…',
    selectBadge: 'Select',
    severityLabel: 'Severity',
    expiryHoursLabel: 'Expires in hours (optional)',
    warnReasonLabel: 'Reason shown to account holder (min 10 characters)',
    issueWarningBtn: 'Issue reversible warning',
    warningsQueueHeading: 'Issued warnings & independent appeal queue',
    verifyMfaWarningsMsg: 'Verify fresh MFA with a governance grant to manage warnings and appeals.',
    noWarningsMsg: 'No warnings recorded.',
    issuedByPrefix: 'Issued by',
    appealLabel: 'Appeal:',
    outcomeLabel: 'Outcome:',
    appealNoteLabel: 'Appeal review note',
    appealNotePlaceholder: 'Independent reviewer note…',
    reverseRestoreBtn: 'Reverse & restore',
    upholdBtn: 'Uphold',
    manageDomainBlocksHeading: 'Manage domain blocks',
    exportCsvBtn: 'Export CSV',
    domainLabel: 'Domain',
    reasonLabel: 'Reason',
    publicCommentLabel: 'Public comment',
    privateCommentLabel: 'Private moderator comment (Gov+MFA only)',
    rejectMediaLabel: 'Reject media',
    rejectReportsLabel: 'Reject reports',
    obfuscateLabel: 'Obfuscate public domain',
    saveDomainBlockBtn: 'Save domain block',
    importCsvHeading: 'Import domain blocks (RFC 4180 CSV)',
    csvRowsLabel: 'CSV rows',
    csvRowsHint: 'Header: domain,severity,reason,reject_media,reject_reports,obfuscate,public_comment,private_comment',
    importCsvBtn: 'Import CSV',
    currentDomainBlocksHeading: 'Current domain blocks',
    privateNotePrefix: 'Private note:',
    retentionHeading: 'Data retention policies',
    scopeLabel: 'Scope',
    optGlobal: 'Global',
    optChannel: 'Channel',
    optModeration: 'Moderation',
    policyNameLabel: 'Policy name',
    retentionDaysLabel: 'Retention days (1–3650)',
    policyEnabledLabel: 'Policy enabled',
    saveRetentionBtn: 'Save retention policy',
    daysSuffix: 'days',
    complianceHeading: 'Compliance export jobs',
    exportScopeLabel: 'Export scope',
    optAuditCsv: 'Audit CSV',
    optModReport: 'Moderation report',
    optAccountArchive: 'Account archive',
    formatLabel: 'Format',
    optCsvFormulaSafe: 'CSV (formula-safe RFC 4180)',
    optJson: 'JSON',
    keywordFilterLabel: 'Keyword filter (optional)',
    queueExportBtn: 'Queue compliance export',
    rowsPrefix: 'Rows:',
    retentionPrefix: 'Retention:',
    pendingText: 'pending',
    downloadBtn: 'Download',
    oneTimeSecretLabel: 'One-time HMAC signing secret:',
    oneTimeSecretHint: 'copy this now; it will not be displayed again.',
    configWebhookHeading: 'Configure HMAC outbound webhook',
    webhookNameLabel: 'Webhook name',
    targetUrlLabel: 'Target URL',
    targetUrlHint: 'HTTPS public endpoint (private/CGNAT/link-local IPs blocked by SSRF guard).',
    eventTypesLabel: 'Event types (comma-separated)',
    signingSecretLabel: 'Signing secret (optional, auto-generated if blank)',
    saveWebhookBtn: 'Save webhook',
    configuredWebhooksHeading: 'Configured webhooks & deliveries',
    enabledBadge: 'Enabled',
    disabledBadge: 'Disabled',
    prefixLabel: 'Prefix:',
    eventsPrefix: 'Events:',
    testDeliveryBtn: 'Test delivery',
    recentDeliveriesHeading: 'Recent deliveries',
    metricsHeading: 'Prometheus /metrics overview',
    metricsSubtitle: 'Real aggregate non-PII exposition from PostgreSQL.',
    rawPromSummary: 'Raw Prometheus exposition',
  },
  hi: {
    eyebrow: 'M8 · एडमिन मॉडरेशन, अनुपालन व टेलीमेट्री',
    heading: 'मॉडरेशन व अनुपालन कंसोल',
    lead: 'PostgreSQL गवर्नेंस क्षमता + ताज़ा MFA द्वारा सुरक्षित। फ़्लैग कतार, प्रतिवर्ती ADR-018 चेतावनी, स्वतंत्र अपील, डोमेन ब्लॉक, अनुपालन निर्यात और वेबहुक प्रबंधित करें।',
    govConsole: 'गवर्नेंस कंसोल',
    secMfa: 'सुरक्षा व MFA',
    tabFlags: 'फ़्लैगिंग व क्लासिफ़ायर',
    tabWarnings: 'चेतावनी व अपील',
    tabDomains: 'डोमेन ब्लॉक व CSV',
    tabCompliance: 'अनुपालन व प्रतिधारण',
    tabWebhooks: 'आउटबाउंड वेबहुक',
    tabMetrics: 'मेट्रिक्स',
    govGrantActivePrefix: 'गवर्नेंस ऑपरेटर अनुमति + ताज़ा MFA सक्रिय है',
    govGrantMissingPrefix: 'विशेषाधिकार प्राप्त मॉडरेशन कार्रवाइयों के लिए गवर्नेंस क्षमता + ताज़ा MFA आवश्यक है',
    classifierHeading: 'नियतात्मक स्थानीय ह्यूरिस्टिक क्लासिफ़ायर',
    zeroAiBadge: 'शून्य बाहरी AI कॉल',
    targetTypeLabel: 'लक्ष्य प्रकार',
    optPost: 'पोस्ट',
    optArticle: 'लेख',
    optComment: 'टिप्पणी',
    optProfile: 'प्रोफ़ाइल',
    titleOrNameLabel: 'शीर्षक या प्रदर्शित नाम',
    tagsCommaLabel: 'टैग (अल्पविराम से अलग)',
    contentSummaryLabel: 'सामग्री या सारांश',
    runClassifierBtn: 'स्थानीय क्लासिफ़ायर चलाएँ',
    scorePrefix: 'स्कोर:',
    suggestedPrefix: 'सुझावित:',
    queueHeading: 'सामग्री फ़्लैगिंग कतार',
    refreshBtn: 'रीफ़्रेश करें',
    verifyMfaFlagsMsg: 'पूरी फ़्लैगिंग कतार देखने के लिए गवर्नेंस अनुमति के साथ ताज़ा MFA सत्यापित करें।',
    loadingFlagsMsg: 'फ़्लैग लोड हो रहे हैं…',
    noFlagsMsg: 'कतार में कोई सामग्री फ़्लैग नहीं है।',
    reportedByPrefix: 'रिपोर्टकर्ता:',
    decisionNoteLabel: 'निर्णय नोट',
    decisionNotePlaceholder: 'मॉडरेटर निर्णय नोट…',
    removeBtn: 'हटाएँ',
    retainBtn: 'बनाए रखें',
    dismissBtn: 'खारिज करें',
    issueWarningHeading: 'प्रतिवर्ती ADR-018 खाता चेतावनी जारी करें',
    targetHandleLabel: 'लक्ष्य क्रिएटर @हैंडल',
    changeBtn: 'बदलें',
    searchHandlePlaceholder: '@हैंडल या स्टेज नाम खोजें…',
    selectBadge: 'चुनें',
    severityLabel: 'गंभीरता',
    expiryHoursLabel: 'समाप्ति घंटे (वैकल्पिक)',
    warnReasonLabel: 'खाता धारक को दिखाया गया कारण (न्यूनतम 10 अक्षर)',
    issueWarningBtn: 'प्रतिवर्ती चेतावनी जारी करें',
    warningsQueueHeading: 'जारी चेतावनियाँ व स्वतंत्र अपील कतार',
    verifyMfaWarningsMsg: 'चेतावनियों और अपीलों का प्रबंधन करने के लिए गवर्नेंस अनुमति के साथ ताज़ा MFA सत्यापित करें।',
    noWarningsMsg: 'कोई चेतावनी दर्ज नहीं है।',
    issuedByPrefix: 'जारीकर्ता:',
    appealLabel: 'अपील:',
    outcomeLabel: 'परिणाम:',
    appealNoteLabel: 'अपील समीक्षा नोट',
    appealNotePlaceholder: 'स्वतंत्र समीक्षक नोट…',
    reverseRestoreBtn: 'पलटें व बहाल करें',
    upholdBtn: 'बरकरार रखें',
    manageDomainBlocksHeading: 'डोमेन ब्लॉक प्रबंधित करें',
    exportCsvBtn: 'CSV निर्यात करें',
    domainLabel: 'डोमेन',
    reasonLabel: 'कारण',
    publicCommentLabel: 'सार्वजनिक टिप्पणी',
    privateCommentLabel: 'निजी मॉडरेटर टिप्पणी (केवल Gov+MFA)',
    rejectMediaLabel: 'मीडिया अस्वीकार करें',
    rejectReportsLabel: 'रिपोर्ट अस्वीकार करें',
    obfuscateLabel: 'सार्वजनिक डोमेन अस्पष्ट करें',
    saveDomainBlockBtn: 'डोमेन ब्लॉक सहेजें',
    importCsvHeading: 'डोमेन ब्लॉक आयात करें (RFC 4180 CSV)',
    csvRowsLabel: 'CSV पंक्तियाँ',
    csvRowsHint: 'हेडर: domain,severity,reason,reject_media,reject_reports,obfuscate,public_comment,private_comment',
    importCsvBtn: 'CSV आयात करें',
    currentDomainBlocksHeading: 'वर्तमान डोमेन ब्लॉक',
    privateNotePrefix: 'निजी नोट:',
    retentionHeading: 'डेटा प्रतिधारण नीतियाँ',
    scopeLabel: 'दायरा',
    optGlobal: 'वैश्विक',
    optChannel: 'चैनल',
    optModeration: 'मॉडरेशन',
    policyNameLabel: 'नीति नाम',
    retentionDaysLabel: 'प्रतिधारण दिन (1–3650)',
    policyEnabledLabel: 'नीति सक्षम',
    saveRetentionBtn: 'प्रतिधारण नीति सहेजें',
    daysSuffix: 'दिन',
    complianceHeading: 'अनुपालन निर्यात कार्य',
    exportScopeLabel: 'निर्यात दायरा',
    optAuditCsv: 'ऑडिट CSV',
    optModReport: 'मॉडरेशन रिपोर्ट',
    optAccountArchive: 'खाता संग्रह',
    formatLabel: 'फ़ॉर्मैट',
    optCsvFormulaSafe: 'CSV (फ़ॉर्मूला-सुरक्षित RFC 4180)',
    optJson: 'JSON',
    keywordFilterLabel: 'कीवर्ड फ़िल्टर (वैकल्पिक)',
    queueExportBtn: 'अनुपालन निर्यात कतारबद्ध करें',
    rowsPrefix: 'पंक्तियाँ:',
    retentionPrefix: 'प्रतिधारण:',
    pendingText: 'लंबित',
    downloadBtn: 'डाउनलोड करें',
    oneTimeSecretLabel: 'एक-बार का HMAC साइनिंग सीक्रेट:',
    oneTimeSecretHint: 'इसे अभी कॉपी करें; यह दोबारा नहीं दिखाया जाएगा।',
    configWebhookHeading: 'HMAC आउटबाउंड वेबहुक कॉन्फ़िगर करें',
    webhookNameLabel: 'वेबहुक नाम',
    targetUrlLabel: 'लक्ष्य URL',
    targetUrlHint: 'HTTPS सार्वजनिक एंडपॉइंट (निजी/लोकल IP SSRF द्वारा अवरुद्ध)।',
    eventTypesLabel: 'इवेंट प्रकार (अल्पविराम से अलग)',
    signingSecretLabel: 'साइनिंग सीक्रेट (वैकल्पिक, रिक्त होने पर स्वतः निर्मित)',
    saveWebhookBtn: 'वेबहुक सहेजें',
    configuredWebhooksHeading: 'कॉन्फ़िगर किए गए वेबहुक व डिलीवरी',
    enabledBadge: 'सक्रिय',
    disabledBadge: 'अक्षम',
    prefixLabel: 'उपसर्ग:',
    eventsPrefix: 'इवेंट्स:',
    testDeliveryBtn: 'डिलीवरी जाँचें',
    recentDeliveriesHeading: 'हाल की डिलीवरी',
    metricsHeading: 'Prometheus /metrics सारांश',
    metricsSubtitle: 'PostgreSQL से वास्तविक गैर-PII समग्र डेटा।',
    rawPromSummary: 'कच्चा Prometheus डेटा',
  },
  te: {
    eyebrow: 'M8 · అడ్మిన్ మోడరేషన్, కంప్లైయన్స్ & టెలిమెట్రీ',
    heading: 'మోడరేషన్ & కంప్లైయన్స్ కన్సోల్',
    lead: 'PostgreSQL గవర్నెన్స్ సామర్థ్యం + తాజా MFA ద్వారా రక్షితం. ఫ్లాగింగ్ క్యూలు, పునరుద్ధరించగల ADR-018 హెచ్చరికలు, స్వతంత్ర అప్పీల్స్, డొమైన్ బ్లాక్‌లు మరియు ఎగుమతులను నిర్వహించండి.',
    govConsole: 'గవర్నెన్స్ కన్సోల్',
    secMfa: 'భద్రత & MFA',
    tabFlags: 'ఫ్లాగింగ్ & క్లాసిఫైయర్',
    tabWarnings: 'హెచ్చరికలు & అప్పీల్స్',
    tabDomains: 'డొమైన్ బ్లాక్‌లు & CSV',
    tabCompliance: 'కంప్లైయన్స్ & నిలుపుదల',
    tabWebhooks: 'అవుట్‌బౌండ్ వెబ్‌హుక్స్',
    tabMetrics: 'మెట్రిక్స్',
    govGrantActivePrefix: 'గవర్నెన్స్ ఆపరేటర్ అనుమతి + తాజా MFA క్రియాశీలం',
    govGrantMissingPrefix: 'అధికార మోడరేషన్ చర్యలకు గవర్నెన్స్ సామర్థ్యం + తాజా MFA అవసరం',
    classifierHeading: 'స్థానిక హ్యూరిస్టిక్ క్లాసిఫైయర్',
    zeroAiBadge: 'బాహ్య AI కాల్స్ లేవు',
    targetTypeLabel: 'లక్ష్య రకం',
    optPost: 'పోస్ట్',
    optArticle: 'వ్యాసం',
    optComment: 'వ్యాఖ్య',
    optProfile: 'ప్రొఫైల్',
    titleOrNameLabel: 'శీర్షిక లేదా ప్రదర్శన పేరు',
    tagsCommaLabel: 'ట్యాగ్‌లు (కామాతో వేరు చేయండి)',
    contentSummaryLabel: 'విషయం లేదా సారాంశం',
    runClassifierBtn: 'స్థానిక క్లాసిఫైయర్ అమలు చేయండి',
    scorePrefix: 'స్కోర్:',
    suggestedPrefix: 'సూచించబడింది:',
    queueHeading: 'కంటెంట్ ఫ్లాగింగ్ క్యూ',
    refreshBtn: 'రిఫ్రెష్',
    verifyMfaFlagsMsg: 'పూర్తి ఫ్లాగింగ్ క్యూ చూడడానికి గవర్నెన్స్ అనుమతితో తాజా MFA ధృవీకరించండి.',
    loadingFlagsMsg: 'ఫ్లాగ్‌లు లోడ్ అవుతున్నాయి…',
    noFlagsMsg: 'క్యూలో కంటెంట్ ఫ్లాగ్‌లు లేవు.',
    reportedByPrefix: 'నివేదించినవారు:',
    decisionNoteLabel: 'నిర్ణయ గమనిక',
    decisionNotePlaceholder: 'మోడరేటర్ నిర్ణయ గమనిక…',
    removeBtn: 'తొలగించు',
    retainBtn: 'నిలుపు',
    dismissBtn: 'తోసిపుచ్చు',
    issueWarningHeading: 'పునరుద్ధరించగల ADR-018 ఖాతా హెచ్చరిక జారీ చేయండి',
    targetHandleLabel: 'లక్ష్య క్రియేటర్ @హ్యాండిల్',
    changeBtn: 'మార్చు',
    searchHandlePlaceholder: '@హ్యాండిల్ లేదా స్టేజ్ పేరు వెతకండి…',
    selectBadge: 'ఎంచుకోండి',
    severityLabel: 'తీవ్రత',
    expiryHoursLabel: 'గడువు గంటలు (ఐచ్ఛికం)',
    warnReasonLabel: 'ఖాతాదారునికి చూపే కారణం (కనీసం 10 అక్షరాలు)',
    issueWarningBtn: 'హెచ్చరిక జారీ చేయండి',
    warningsQueueHeading: 'జారీ చేసిన హెచ్చరికలు & స్వతంత్ర అప్పీల్ క్యూ',
    verifyMfaWarningsMsg: 'హెచ్చరికలు మరియు అప్పీల్స్ నిర్వహించడానికి గవర్నెన్స్ అనుమతితో తాజా MFA ధృవీకరించండి.',
    noWarningsMsg: 'హెచ్చరికలు నమోదు కాలేదు.',
    issuedByPrefix: 'జారీ చేసినవారు:',
    appealLabel: 'అప్పీల్:',
    outcomeLabel: 'ఫలితం:',
    appealNoteLabel: 'అప్పీల్ సమీక్ష గమనిక',
    appealNotePlaceholder: 'స్వతంత్ర సమీక్షకుల గమనిక…',
    reverseRestoreBtn: 'తిరగదోడి పునరుద్ధరించండి',
    upholdBtn: 'సమర్థించండి',
    manageDomainBlocksHeading: 'డొమైన్ బ్లాక్‌లను నిర్వహించండి',
    exportCsvBtn: 'CSV ఎగుమతి',
    domainLabel: 'డొమైన్',
    reasonLabel: 'కారణం',
    publicCommentLabel: 'బహిరంగ వ్యాఖ్య',
    privateCommentLabel: 'ప్రైవేట్ మోడరేటర్ వ్యాఖ్య (Gov+MFA మాత్రమే)',
    rejectMediaLabel: 'మీడియాను తిరస్కరించండి',
    rejectReportsLabel: 'నివేదికలను తిరస్కరించండి',
    obfuscateLabel: 'పబ్లిక్ డొమైన్‌ను అస్పష్టం చేయండి',
    saveDomainBlockBtn: 'డొమైన్ బ్లాక్ సేవ్ చేయండి',
    importCsvHeading: 'డొమైన్ బ్లాక్‌లను దిగుమతి చేయండి (RFC 4180 CSV)',
    csvRowsLabel: 'CSV వరుసలు',
    csvRowsHint: 'హెడర్: domain,severity,reason,reject_media,reject_reports,obfuscate,public_comment,private_comment',
    importCsvBtn: 'CSV దిగుమతి చేయండి',
    currentDomainBlocksHeading: 'ప్రస్తుత డొమైన్ బ్లాక్‌లు',
    privateNotePrefix: 'ప్రైవేట్ గమనిక:',
    retentionHeading: 'డేటా నిలుపుదల విధానాలు',
    scopeLabel: 'పరిధి',
    optGlobal: 'గ్లోబల్',
    optChannel: 'ఛానెల్',
    optModeration: 'మోడరేషన్',
    policyNameLabel: 'విధానం పేరు',
    retentionDaysLabel: 'నిలుపుదల రోజులు (1–3650)',
    policyEnabledLabel: 'విధానం ప్రారంభించబడింది',
    saveRetentionBtn: 'నిలుపుదల విధానం సేవ్ చేయండి',
    daysSuffix: 'రోజులు',
    complianceHeading: 'కంప్లైయన్స్ ఎగుమతి పనులు',
    exportScopeLabel: 'ఎగుమతి పరిధి',
    optAuditCsv: 'ఆడిట్ CSV',
    optModReport: 'మోడరేషన్ నివేదిక',
    optAccountArchive: 'ఖాతా ఆర్కైవ్',
    formatLabel: 'ఫార్మాట్',
    optCsvFormulaSafe: 'CSV (ఫార్ములా-రక్షిత RFC 4180)',
    optJson: 'JSON',
    keywordFilterLabel: 'కీవర్డ్ ఫిల్టర్ (ఐచ్ఛికం)',
    queueExportBtn: 'కంప్లైయన్స్ ఎగుమతి క్యూ చేయండి',
    rowsPrefix: 'వరుసలు:',
    retentionPrefix: 'నిలుపుదల:',
    pendingText: 'పెండింగ్',
    downloadBtn: 'డౌన్‌లోడ్',
    oneTimeSecretLabel: 'ఒక్కసారి మాత్రమే HMAC సైనింగ్ సీక్రెట్:',
    oneTimeSecretHint: 'ఇప్పుడే కాపీ చేయండి; మళ్ళీ చూపబడదు.',
    configWebhookHeading: 'HMAC అవుట్‌బౌండ్ వెబ్‌హుక్ కాన్ఫిగర్ చేయండి',
    webhookNameLabel: 'వెబ్‌హుక్ పేరు',
    targetUrlLabel: 'లక్ష్య URL',
    targetUrlHint: 'HTTPS పబ్లిక్ ఎండ్‌పాయింట్ (ప్రైవేట్ IPలు SSRF ద్వారా నిరోధించబడ్డాయి).',
    eventTypesLabel: 'ఈవెంట్ రకాలు (కామాతో వేరు చేయండి)',
    signingSecretLabel: 'సైనింగ్ సీక్రెట్ (ఐచ్ఛికం)',
    saveWebhookBtn: 'వెబ్‌హుక్ సేవ్ చేయండి',
    configuredWebhooksHeading: 'కాన్ఫిగర్ చేసిన వెబ్‌హుక్స్ & డెలివరీలు',
    enabledBadge: 'ప్రారంభించబడింది',
    disabledBadge: 'నిలిపివేయబడింది',
    prefixLabel: 'ప్రిఫిక్స్:',
    eventsPrefix: 'ఈవెంట్లు:',
    testDeliveryBtn: 'డెలివరీ పరీక్ష',
    recentDeliveriesHeading: 'ఇటీవలి డెలివరీలు',
    metricsHeading: 'Prometheus /metrics అవలోకనం',
    metricsSubtitle: 'PostgreSQL నుండి వాస్తవ PII-రహిత సారాంశం.',
    rawPromSummary: 'ముడి Prometheus డేటా',
  },
  ta: {
    eyebrow: 'M8 · நிர்வாக நெறிப்படுத்தல், இணக்கம் & அளவீடுகள்',
    heading: 'நெறிப்படுத்தல் & இணக்கப் பலகம்',
    lead: 'PostgreSQL ஆளுமைத் திறன் + புதிய MFA மூலம் பாதுகாக்கப்பட்டது. புகார் வரிசைகள், எச்சரிக்கைகள், மேல்முறையீடுகள், டொமைன் தடைகள் மற்றும் இணக்க ஏற்றுமதிகளை நிர்வகிக்கவும்.',
    govConsole: 'ஆளுமைப் பலகம்',
    secMfa: 'பாதுகாப்பு & MFA',
    tabFlags: 'புகார்கள் & வகைப்படுத்தி',
    tabWarnings: 'எச்சரிக்கைகள் & மேல்முறையீடுகள்',
    tabDomains: 'டொமைன் தடைகள் & CSV',
    tabCompliance: 'இணக்கம் & தக்கவைப்பு',
    tabWebhooks: 'வெளிச்செல்லும் வெப்ஹுக்குகள்',
    tabMetrics: 'அளவீடுகள்',
    govGrantActivePrefix: 'ஆளுமை இயக்குநர் அனுமதி + புதிய MFA செயலில் உள்ளது',
    govGrantMissingPrefix: 'சிறப்பு நெறிப்படுத்தல் செயல்களுக்கு ஆளுமைத் திறன் + புதிய MFA தேவை',
    classifierHeading: 'உள்ளூர் வகைப்படுத்தி',
    zeroAiBadge: 'வெளிப்புற AI அழைப்புகள் இல்லை',
    targetTypeLabel: 'இலக்கு வகை',
    optPost: 'பதிவு',
    optArticle: 'கட்டுரை',
    optComment: 'கருத்து',
    optProfile: 'சுயவிவரம்',
    titleOrNameLabel: 'தலைப்பு அல்லது காட்சிப் பெயர்',
    tagsCommaLabel: 'குறிச்சொற்கள் (காற்புள்ளியால் பிரிக்கப்பட்டவை)',
    contentSummaryLabel: 'உள்ளடக்கம் அல்லது சுருக்கம்',
    runClassifierBtn: 'உள்ளூர் வகைப்படுத்தியை இயக்கு',
    scorePrefix: 'மதிப்பெண்:',
    suggestedPrefix: 'பரிந்துரை:',
    queueHeading: 'உள்ளடக்கப் புகார் வரிசை',
    refreshBtn: 'புதுப்பி',
    verifyMfaFlagsMsg: 'முழுப் புகார் வரிசையையும் பார்க்க ஆளுமை அனுமதியுடன் புதிய MFA-ஐச் சரிபார்க்கவும்.',
    loadingFlagsMsg: 'புகார்கள் ஏற்றப்படுகின்றன…',
    noFlagsMsg: 'வரிசையில் புகார்கள் எதுவும் இல்லை.',
    reportedByPrefix: 'புகார் அளித்தவர்:',
    decisionNoteLabel: 'முடிவு குறிப்பு',
    decisionNotePlaceholder: 'நெறிப்படுத்துநர் முடிவு குறிப்பு…',
    removeBtn: 'நீக்கு',
    retainBtn: 'வைத்திரு',
    dismissBtn: 'தள்ளுபடி செய்',
    issueWarningHeading: 'மீளக்கூடிய ADR-018 கணக்கு எச்சரிக்கையை வெளியிடு',
    targetHandleLabel: 'இலக்கு படைப்பாளர் @கைப்பிடி',
    changeBtn: 'மாற்று',
    searchHandlePlaceholder: '@கைப்பிடி அல்லது பெயரைத் தேடு…',
    selectBadge: 'தேர்ந்தெடு',
    severityLabel: 'தீவிரம்',
    expiryHoursLabel: 'காலாவதி மணிநேரம் (விருப்பம்)',
    warnReasonLabel: 'கணக்கு வைத்திருப்பவருக்குக் காட்டப்படும் காரணம் (குறைந்தது 10 எழுத்துகள்)',
    issueWarningBtn: 'எச்சரிக்கையை வெளியிடு',
    warningsQueueHeading: 'வெளியிடப்பட்ட எச்சரிக்கைகள் & மேல்முறையீட்டு வரிசை',
    verifyMfaWarningsMsg: 'எச்சரிக்கைகள் மற்றும் மேல்முறையீடுகளை நிர்வகிக்க ஆளுமை அனுமதியுடன் புதிய MFA-ஐச் சரிபார்க்கவும்.',
    noWarningsMsg: 'எச்சரிக்கைகள் எதுவும் பதிவு செய்யப்படவில்லை.',
    issuedByPrefix: 'வெளியிட்டவர்:',
    appealLabel: 'மேல்முறையீடு:',
    outcomeLabel: 'முடிவு:',
    appealNoteLabel: 'மேல்முறையீட்டு மதிப்பாய்வு குறிப்பு',
    appealNotePlaceholder: 'சுயாதீன மதிப்பாய்வாளர் குறிப்பு…',
    reverseRestoreBtn: 'மாற்றி மீட்டமை',
    upholdBtn: 'உறுதி செய்',
    manageDomainBlocksHeading: 'டொமைன் தடைகளை நிர்வகி',
    exportCsvBtn: 'CSV ஏற்றுமதி',
    domainLabel: 'டொமைன்',
    reasonLabel: 'காரணம்',
    publicCommentLabel: 'பொதுக் கருத்து',
    privateCommentLabel: 'தனிப்பட்ட நெறிப்படுத்துநர் கருத்து (Gov+MFA மட்டும்)',
    rejectMediaLabel: 'ஊடகத்தை நிராகரி',
    rejectReportsLabel: 'புகார்களை நிராகரி',
    obfuscateLabel: 'பொது டொமைனை மறை',
    saveDomainBlockBtn: 'டொமைன் தடையைச் சேமி',
    importCsvHeading: 'டொமைன் தடைகளை இறக்குமதி செய் (RFC 4180 CSV)',
    csvRowsLabel: 'CSV வரிசைகள்',
    csvRowsHint: 'தலைப்பு: domain,severity,reason,reject_media,reject_reports,obfuscate,public_comment,private_comment',
    importCsvBtn: 'CSV இறக்குமதி',
    currentDomainBlocksHeading: 'தற்போதைய டொமைன் தடைகள்',
    privateNotePrefix: 'தனிப்பட்ட குறிப்பு:',
    retentionHeading: 'தரவு தக்கவைப்புக் கொள்கைகள்',
    scopeLabel: 'எல்லை',
    optGlobal: 'உலகளாவிய',
    optChannel: 'சேனல்',
    optModeration: 'நெறிப்படுத்தல்',
    policyNameLabel: 'கொள்கைப் பெயர்',
    retentionDaysLabel: 'தக்கவைப்பு நாட்கள் (1–3650)',
    policyEnabledLabel: 'கொள்கை இயக்கப்பட்டது',
    saveRetentionBtn: 'தக்கவைப்புக் கொள்கையைச் சேமி',
    daysSuffix: 'நாட்கள்',
    complianceHeading: 'இணக்க ஏற்றுமதிப் பணிகள்',
    exportScopeLabel: 'ஏற்றுமதி எல்லை',
    optAuditCsv: 'தணிக்கை CSV',
    optModReport: 'நெறிப்படுத்தல் அறிக்கை',
    optAccountArchive: 'கணக்குக் காப்பகம்',
    formatLabel: 'வடிவம்',
    optCsvFormulaSafe: 'CSV (சூத்திர-பாதுகாப்பு RFC 4180)',
    optJson: 'JSON',
    keywordFilterLabel: 'முக்கியச்சொல் வடிகட்டி (விருப்பம்)',
    queueExportBtn: 'இணக்க ஏற்றுமதியை வரிசைப்படுத்து',
    rowsPrefix: 'வரிசைகள்:',
    retentionPrefix: 'தக்கவைப்பு:',
    pendingText: 'நிலுவையில்',
    downloadBtn: 'பதிவிறக்கு',
    oneTimeSecretLabel: 'ஒருமுறை HMAC கையொப்ப ரகசியம்:',
    oneTimeSecretHint: 'இதை இப்போதே நகலெடுக்கவும்; இது மீண்டும் காட்டப்படாது.',
    configWebhookHeading: 'HMAC வெளிச்செல்லும் வெப்ஹுக்கை அமை',
    webhookNameLabel: 'வெப்ஹுக் பெயர்',
    targetUrlLabel: 'இலக்கு URL',
    targetUrlHint: 'HTTPS பொது முகவரி (தனிப்பட்ட IPகள் SSRF மூலம் தடுக்கப்படும்).',
    eventTypesLabel: 'நிகழ்வு வகைகள் (காற்புள்ளியால் பிரிக்கப்பட்டவை)',
    signingSecretLabel: 'கையொப்ப ரகசியம் (விருப்பம்)',
    saveWebhookBtn: 'வெப்ஹுக்கைச் சேமி',
    configuredWebhooksHeading: 'அமைக்கப்பட்ட வெப்ஹுக்குகள் & அனுப்புதல்கள்',
    enabledBadge: 'இயக்கப்பட்டது',
    disabledBadge: 'முடக்கப்பட்டது',
    prefixLabel: 'முன்னொட்டு:',
    eventsPrefix: 'நிகழ்வுகள்:',
    testDeliveryBtn: 'சோதனை அனுப்புதல்',
    recentDeliveriesHeading: 'சமீபத்திய அனுப்புதல்கள்',
    metricsHeading: 'Prometheus /metrics கண்ணோட்டம்',
    metricsSubtitle: 'PostgreSQL-இலிருந்து உண்மையான PII-அற்ற சுருக்கம்.',
    rawPromSummary: 'மூல Prometheus தரவு',
  },
};

