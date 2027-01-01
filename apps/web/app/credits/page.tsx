'use client';

import { ArrowRightLeft, Award, Building2, Flag, KeyRound, ShieldCheck, UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AccountHandlePicker, Alert, Badge, EmptyState, Field, Skeleton } from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

interface CreditRow {
  id: string; account_id: string; project_id: string | null; project_title: string;
  role_title: string; department: string; credit_year: number | null; status: string;
  evidence_ref?: string | null;
}
interface OrgRow { id: string; owner_id: string; org_type: string; display_name: string; region: string; visibility: string; website_url: string | null }
interface MemberRow { id: string; org_id: string; account_id: string; role_group_id: string | null; status: string }
interface GroupRow { id: string; org_id: string; name: string; permissions: string[]; version: number }
interface PasskeyRow { id: string; label: string; status: string; created_at: string }
interface ProjectOpt { id: string; title: string }
interface TransferOpt { id: string; label: string }

const ORG_PERMS = ['LISTINGS_EDIT', 'MEMBERS_INVITE', 'CREDITS_DRAFT', 'REPORTS_VIEW'];

const CREDITS_COPY: Record<Locale, {
  eyebrow: string;
  badge: string;
  signInTitle: string;
  signInBtn: string;
  creditsHeading: string;
  linkProject: string;
  externalFilm: string;
  projectTitle: string;
  roleTitle: string;
  department: string;
  year: string;
  saveCredit: string;
  evidenceRef: string;
  noCreditsTitle: string;
  noCreditsBody: string;
  corroborate: string;
  dispute: string;
  openDispute: string;
  submitDispute: string;
  cancel: string;
  publicBridge: string;
  orgsHeading: string;
  name: string;
  type: string;
  companyStudio: string;
  sponsorVendor: string;
  region: string;
  website: string;
  createOrg: string;
  activeOrg: string;
  bulkGroups: string;
  saveRoleGroup: string;
  inviteMember: string;
  inviteLabel: string;
  inviteGroupLabel: string;
  noRoleGroup: string;
  sendInvite: string;
  accept: string;
  decline: string;
  revoke: string;
  fanHeading: string;
  fanNote: string;
  fanKindLabel: string;
  fanNameLabel: string;
  fanGenresLabel: string;
  fanBioLabel: string;
  filmFan: string;
  filmCritic: string;
  saveFan: string;
  transferHeading: string;
  selectProject: string;
  incomingOwner: string;
  transferReasonLabel: string;
  initiateTransfer: string;
  selectTransfer: string;
  noTransferOpt: string;
  acceptTransfer: string;
  finalizeTransfer: string;
  passkeyHeading: string;
  passkeyDeviceLabel: string;
  recordPasskey: string;
}> = {
  en: {
    eyebrow: 'Phase L1 · Credits, Orgs, Ownership Transfer & Passkeys',
    badge: 'Full L1 Console',
    signInTitle: 'Sign in to manage credits & organizations',
    signInBtn: 'Sign in',
    creditsHeading: 'Screen credits',
    linkProject: 'Link existing project (optional for corroborated credit)',
    externalFilm: 'External / self-reported film',
    projectTitle: 'Project title',
    roleTitle: 'Role title',
    department: 'Department',
    year: 'Year',
    saveCredit: 'Save credit',
    evidenceRef: 'Corroboration evidence reference (for project owners)',
    noCreditsTitle: 'No credits yet',
    noCreditsBody: 'Add a self-reported or project-linked credit above.',
    corroborate: 'Corroborate credit',
    dispute: 'Dispute',
    openDispute: 'Open dispute for credit',
    submitDispute: 'Submit dispute',
    cancel: 'Cancel',
    publicBridge: 'Public verified bridge count:',
    orgsHeading: 'Studio / vendor organizations',
    name: 'Name',
    type: 'Type',
    companyStudio: 'Company / Studio',
    sponsorVendor: 'Sponsor / Vendor',
    region: 'Region',
    website: 'Website (https://)',
    createOrg: 'Create organization',
    activeOrg: 'Active organization',
    bulkGroups: 'Bulk role-group permissions (MF-036)',
    saveRoleGroup: 'Save role group',
    inviteMember: 'Invite member (MF-035)',
    inviteLabel: 'Member account',
    inviteGroupLabel: 'Role group',
    noRoleGroup: 'No role group',
    sendInvite: 'Send invite',
    accept: 'Accept',
    decline: 'Decline',
    revoke: 'Revoke',
    fanHeading: 'Limited Fan / Critic Profile (MF-033)',
    fanNote: 'Grants zero hiring, Studio Vault, or privileged access.',
    fanKindLabel: 'Persona type',
    fanNameLabel: 'Public display name',
    fanGenresLabel: 'Favorite genres',
    fanBioLabel: 'Short bio',
    filmFan: 'Film Fan',
    filmCritic: 'Film Critic',
    saveFan: 'Save fan/critic profile',
    transferHeading: 'Dual-approval owner transfer (MF-153)',
    selectProject: 'Select your project',
    incomingOwner: 'Incoming owner account',
    transferReasonLabel: 'Transfer reason',
    initiateTransfer: 'Initiate transfer',
    selectTransfer: 'Pending transfer',
    noTransferOpt: 'Initiate a transfer above to select it',
    acceptTransfer: 'Accept (incoming owner)',
    finalizeTransfer: 'Finalize (governance MFA)',
    passkeyHeading: 'Passkey metadata (MF-005)',
    passkeyDeviceLabel: 'Device label',
    recordPasskey: 'Record',
  },
  hi: {
    eyebrow: 'चरण L1 · क्रेडिट्स, संगठन, स्वामित्व हस्तांतरण और पासकी',
    badge: 'पूर्ण L1 कंसोल',
    signInTitle: 'क्रेडिट्स और संगठनों को प्रबंधित करने के लिए साइन इन करें',
    signInBtn: 'साइन इन',
    creditsHeading: 'स्क्रीन क्रेडिट्स',
    linkProject: 'मौजूदा प्रोजेक्ट लिंक करें (वैकल्पिक)',
    externalFilm: 'बाहरी / स्व-घोषित फ़िल्म',
    projectTitle: 'प्रोजेक्ट शीर्षक',
    roleTitle: 'भूमिका शीर्षक',
    department: 'विभाग',
    year: 'वर्ष',
    saveCredit: 'क्रेडिट सहेजें',
    evidenceRef: 'सत्यापन साक्ष्य संदर्भ (प्रोजेक्ट स्वामियों के लिए)',
    noCreditsTitle: 'अभी तक कोई क्रेडिट नहीं',
    noCreditsBody: 'ऊपर से स्व-घोषित या प्रोजेक्ट क्रेडिट जोड़ें।',
    corroborate: 'क्रेडिट सत्यापित करें',
    dispute: 'विवाद',
    openDispute: 'क्रेडिट के लिए विवाद खोलें',
    submitDispute: 'विवाद सबमिट करें',
    cancel: 'रद्द करें',
    publicBridge: 'सार्वजनिक सत्यापित ब्रिज संख्या:',
    orgsHeading: 'स्टूडियो / विक्रेता संगठन',
    name: 'नाम',
    type: 'प्रकार',
    companyStudio: 'कंपनी / स्टूडियो',
    sponsorVendor: 'प्रायोजक / विक्रेता',
    region: 'क्षेत्र',
    website: 'वेबसाइट (https://)',
    createOrg: 'संगठन बनाएं',
    activeOrg: 'सक्रिय संगठन',
    bulkGroups: 'भूमिका-समूह अनुमतियां (MF-036)',
    saveRoleGroup: 'भूमिका समूह सहेजें',
    inviteMember: 'सदस्य आमंत्रित करें (MF-035)',
    inviteLabel: 'सदस्य खाता',
    inviteGroupLabel: 'भूमिका समूह',
    noRoleGroup: 'कोई भूमिका समूह नहीं',
    sendInvite: 'आमंत्रण भेजें',
    accept: 'स्वीकार करें',
    decline: 'अस्वीकार करें',
    revoke: 'निरस्त करें',
    fanHeading: 'सीमित फैन / आलोचक प्रोफ़ाइल (MF-033)',
    fanNote: 'कोई हायरिंग, वॉल्ट या विशेषाधिकार नहीं देता।',
    fanKindLabel: 'प्रोफ़ाइल प्रकार',
    fanNameLabel: 'सार्वजनिक प्रदर्शन नाम',
    fanGenresLabel: 'पसंदीदा शैलियाँ',
    fanBioLabel: 'संक्षिप्त परिचय',
    filmFan: 'फ़िल्म फैन',
    filmCritic: 'फ़िल्म आलोचक',
    saveFan: 'फैन/आलोचक प्रोफ़ाइल सहेजें',
    transferHeading: 'दोहरी-स्वीकृति स्वामी हस्तांतरण (MF-153)',
    selectProject: 'अपना प्रोजेक्ट चुनें',
    incomingOwner: 'नया स्वामी खाता',
    transferReasonLabel: 'हस्तांतरण कारण',
    initiateTransfer: 'हस्तांतरण शुरू करें',
    selectTransfer: 'लंबित हस्तांतरण',
    noTransferOpt: 'चयन करने के लिए ऊपर हस्तांतरण शुरू करें',
    acceptTransfer: 'स्वीकार करें (नया स्वामी)',
    finalizeTransfer: 'अंतिम रूप दें (गवर्नेंस MFA)',
    passkeyHeading: 'पासकी मेटाडेटा (MF-005)',
    passkeyDeviceLabel: 'डिवाइस लेबल',
    recordPasskey: 'रिकॉर्ड करें',
  },
  te: {
    eyebrow: 'దశ L1 · క్రెడిట్లు, సంస్థలు, యాజమాన్య బదిలీ & పాస్‌కీలు',
    badge: 'పూర్తి L1 కన్సోల్',
    signInTitle: 'క్రెడిట్లు & సంస్థలను నిర్వహించడానికి సైన్ ఇన్ చేయండి',
    signInBtn: 'సైన్ ఇన్',
    creditsHeading: 'స్క్రీన్ క్రెడిట్లు',
    linkProject: 'ఇప్పటికే ఉన్న ప్రాజెక్ట్‌ను లింక్ చేయండి (ఐచ్ఛికం)',
    externalFilm: 'బాహ్య / స్వీయ-ప్రకటిత చిత్రం',
    projectTitle: 'ప్రాజెక్ట్ శీర్షిక',
    roleTitle: 'పాత్ర శీర్షిక',
    department: 'విభాగం',
    year: 'సంవత్సరం',
    saveCredit: 'క్రెడిట్ సేవ్ చేయండి',
    evidenceRef: 'ధృవీకరణ ఆధార సూచన (ప్రాజెక్ట్ యజమానులకు)',
    noCreditsTitle: 'ఇంకా క్రెడిట్లు లేవు',
    noCreditsBody: 'పైన స్వీయ-ప్రకటిత లేదా ప్రాజెక్ట్ క్రెడిట్ జోడించండి.',
    corroborate: 'క్రెడిట్ ధృవీకరించండి',
    dispute: 'వివాదం',
    openDispute: 'క్రెడిట్‌పై వివాదం తెరవండి',
    submitDispute: 'వివాదం సమర్పించండి',
    cancel: 'రద్దు చేయండి',
    publicBridge: 'పబ్లిక్ ధృవీకరించిన బ్రిడ్జ్ సంఖ్య:',
    orgsHeading: 'స్టూడియో / విక్రేత సంస్థలు',
    name: 'పేరు',
    type: 'రకం',
    companyStudio: 'కంపెనీ / స్టూడియో',
    sponsorVendor: 'స్పాన్సర్ / విక్రేత',
    region: 'ప్రాంతం',
    website: 'వెబ్‌సైట్ (https://)',
    createOrg: 'సంస్థను సృష్టించండి',
    activeOrg: 'చురుకైన సంస్థ',
    bulkGroups: 'బల్క్ రోల్-గ్రూప్ అనుమతులు (MF-036)',
    saveRoleGroup: 'రోల్ గ్రూప్ సేవ్ చేయండి',
    inviteMember: 'సభ్యుడిని ఆహ్వానించండి (MF-035)',
    inviteLabel: 'సభ్యుని ఖాతా',
    inviteGroupLabel: 'రోల్ గ్రూప్',
    noRoleGroup: 'రోల్ గ్రూప్ లేదు',
    sendInvite: 'ఆహ్వానం పంపండి',
    accept: 'అంగీకరించండి',
    decline: 'తిరస్కరించండి',
    revoke: 'రద్దు చేయండి',
    fanHeading: 'పరిమిత ఫ్యాన్ / క్రిటిక్ ప్రొఫైల్ (MF-033)',
    fanNote: 'నియామకం, స్టూడియో వాల్ట్ లేదా ప్రత్యేక యాక్సెస్ ఇవ్వదు.',
    fanKindLabel: 'ప్రొఫైల్ రకం',
    fanNameLabel: 'ప్రజా ప్రదర్శన పేరు',
    fanGenresLabel: 'ఇష్టమైన శైలులు',
    fanBioLabel: 'సంక్షిప్త బయో',
    filmFan: 'ఫిల్మ్ ఫ్యాన్',
    filmCritic: 'ఫిల్మ్ క్రిటిక్',
    saveFan: 'ఫ్యాన్/క్రిటిక్ ప్రొఫైల్ సేవ్ చేయండి',
    transferHeading: 'ద్వంద్వ-ఆమోద యాజమాన్య బదిలీ (MF-153)',
    selectProject: 'మీ ప్రాజెక్ట్ ఎంచుకోండి',
    incomingOwner: 'కొత్త యజమాని ఖాతా',
    transferReasonLabel: 'బదిలీ కారణం',
    initiateTransfer: 'బదిలీ ప్రారంభించండి',
    selectTransfer: 'పెండింగ్ బదిలీ',
    noTransferOpt: 'ఎంచుకోవడానికి పైన బదిలీని ప్రారంభించండి',
    acceptTransfer: 'అంగీకరించండి (కొత్త యజమాని)',
    finalizeTransfer: 'ఖరారు చేయండి (గవర్నెన్స్ MFA)',
    passkeyHeading: 'పాస్‌కీ మెటాడేటా (MF-005)',
    passkeyDeviceLabel: 'పరికరం లేబుల్',
    recordPasskey: 'నమోదు చేయండి',
  },
  ta: {
    eyebrow: 'நிலை L1 · வரவுகள், நிறுவனங்கள், உரிமை மாற்றம் & பாஸ்கீகள்',
    badge: 'முழு L1 கன்சோல்',
    signInTitle: 'வரவுகள் & நிறுவனங்களை நிர்வகிக்க உள்நுழையவும்',
    signInBtn: 'உள்நுழையவும்',
    creditsHeading: 'திரை வரவுகள்',
    linkProject: 'உள்ள திட்டத்தை இணைக்கவும் (விருப்பத்தேர்வு)',
    externalFilm: 'வெளி / சுய-அறிவிப்பு படம்',
    projectTitle: 'திட்டத் தலைப்பு',
    roleTitle: 'பங்கு தலைப்பு',
    department: 'துறை',
    year: 'ஆண்டு',
    saveCredit: 'வரவை சேமி',
    evidenceRef: 'உறுதிப்படுத்தல் ஆதாரக் குறிப்பு (திட்ட உரிமையாளர்களுக்கு)',
    noCreditsTitle: 'இன்னும் வரவுகள் இல்லை',
    noCreditsBody: 'மேலே சுய-அறிவிப்பு அல்லது திட்ட வரவைச் சேர்க்கவும்.',
    corroborate: 'வரவை உறுதிப்படுத்து',
    dispute: 'சர்ச்சை',
    openDispute: 'வரவுக்கான சர்ச்சையைத் திற',
    submitDispute: 'சர்ச்சையை சமர்ப்பி',
    cancel: 'ரத்து செய்',
    publicBridge: 'பொது சரிபார்க்கப்பட்ட பாலம் எண்ணிக்கை:',
    orgsHeading: 'ஸ்டுடியோ / விற்பனையாளர் நிறுவனங்கள்',
    name: 'பெயர்',
    type: 'வகை',
    companyStudio: 'நிறுவனம் / ஸ்டுடியோ',
    sponsorVendor: 'ஸ்பான்சர் / விற்பனையாளர்',
    region: 'பகுதி',
    website: 'இணையதளம் (https://)',
    createOrg: 'நிறுவனத்தை உருவாக்கு',
    activeOrg: 'செயலில் உள்ள நிறுவனம்',
    bulkGroups: 'மொத்த பங்கு-குழு அனுமதிகள் (MF-036)',
    saveRoleGroup: 'பங்கு குழுவை சேமி',
    inviteMember: 'உறுப்பினரை அழைக்கவும் (MF-035)',
    inviteLabel: 'உறுப்பினர் கணக்கு',
    inviteGroupLabel: 'பங்கு குழு',
    noRoleGroup: 'பங்கு குழு இல்லை',
    sendInvite: 'அழைப்பை அனுப்பு',
    accept: 'ஏற்றுக்கொள்',
    decline: 'நிராகரி',
    revoke: 'ரத்து செய்',
    fanHeading: 'வரையறுக்கப்பட்ட ரசிகர் / விமர்சகர் சுயவிவரம் (MF-033)',
    fanNote: 'வேலைவாய்ப்பு, ஸ்டுடியோ வால்ட் அல்லது சிறப்பு அனுமதி கிடையாது.',
    fanKindLabel: 'சுயவிவர வகை',
    fanNameLabel: 'பொது காட்சிப் பெயர்',
    fanGenresLabel: 'விருப்ப வகைகள்',
    fanBioLabel: 'குறுகிய அறிமுகம்',
    filmFan: 'திரைப்பட ரசிகர்',
    filmCritic: 'திரைப்பட விமர்சகர்',
    saveFan: 'ரசிகர்/விமர்சகர் சுயவிவரத்தை சேமி',
    transferHeading: 'இரு-ஒப்புதல் உரிமையாளர் மாற்றம் (MF-153)',
    selectProject: 'உங்கள் திட்டத்தைத் தேர்ந்தெடுக்கவும்',
    incomingOwner: 'புதிய உரிமையாளர் கணக்கு',
    transferReasonLabel: 'மாற்றக் காரணம்',
    initiateTransfer: 'மாற்றத்தைத் தொடங்கு',
    selectTransfer: 'நிலுவையில் உள்ள மாற்றம்',
    noTransferOpt: 'தேர்ந்தெடுக்க மேலே மாற்றத்தைத் தொடங்கவும்',
    acceptTransfer: 'ஏற்றுக்கொள் (புதிய உரிமையாளர்)',
    finalizeTransfer: 'இறுதி செய் (ஆளுமை MFA)',
    passkeyHeading: 'பாஸ்கீ மெட்டாடேட்டா (MF-005)',
    passkeyDeviceLabel: 'சாதனப் பெயர்',
    recordPasskey: 'பதிவு செய்',
  },
};

export default function CreditsAndOrgsPage() {
  const { account, loading } = useAuth();
  const { locale, t } = useI18n();
  const c = CREDITS_COPY[locale];
  const qc = useQueryClient();

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [projectId, setProjectId] = useState('');
  const [projectTitle, setProjectTitle] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [department, setDepartment] = useState('DIRECTION');
  const [creditYear, setCreditYear] = useState('2026');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeCreditId, setDisputeCreditId] = useState('');

  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState<'COMPANY_STUDIO' | 'SPONSOR_VENDOR'>('COMPANY_STUDIO');
  const [orgRegion, setOrgRegion] = useState('Hyderabad');
  const [orgWebsite, setOrgWebsite] = useState('');
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [groupName, setGroupName] = useState('Producers');
  const [groupPerms, setGroupPerms] = useState<string[]>(['LISTINGS_EDIT', 'CREDITS_DRAFT']);
  const [inviteAcctId, setInviteAcctId] = useState('');
  const [inviteGroupId, setInviteGroupId] = useState('');

  const [fanKind, setFanKind] = useState<'FAN' | 'CRITIC'>('FAN');
  const [fanName, setFanName] = useState('');
  const [fanGenres, setFanGenres] = useState('Drama, Thriller');
  const [fanBio, setFanBio] = useState('');

  const [trProjectId, setTrProjectId] = useState('');
  const [trToOwnerId, setTrToOwnerId] = useState('');
  const [trReason, setTrReason] = useState('');
  const [trId, setTrId] = useState('');
  const [initiatedTransfers, setInitiatedTransfers] = useState<TransferOpt[]>([]);

  const [pkLabel, setPkLabel] = useState('');

  const canLoad = Boolean(account?.status === 'CONTACTS_VERIFIED' && account.ageEligible);
  const queryKey = ['credits-console', account?.accountId ?? 'anon'] as const;

  const consoleQuery = useQuery({
    queryKey,
    enabled: canLoad,
    queryFn: async () => {
      const [cRes, pubRes, oRes, pRes, prRes] = await Promise.all([
        apiGet<'credits/credits', { credits: CreditRow[] }>('credits/credits'),
        apiGet<'credits/public', { credits: CreditRow[] }>('credits/public'),
        apiGet<'credits/orgs', { orgs: OrgRow[]; members: MemberRow[]; groups: GroupRow[] }>('credits/orgs'),
        apiGet<'credits/passkeys', { passkeys: PasskeyRow[] }>('credits/passkeys'),
        apiGet<'opportunities/projects', { projects: ProjectOpt[] }>('opportunities/projects'),
      ]);
      return {
        credits: cRes.ok ? (cRes.data.credits ?? []) : [],
        publicCredits: pubRes.ok ? (pubRes.data.credits ?? []) : [],
        orgs: oRes.ok ? (oRes.data.orgs ?? []) : [],
        members: oRes.ok ? (oRes.data.members ?? []) : [],
        groups: oRes.ok ? (oRes.data.groups ?? []) : [],
        passkeys: pRes.ok ? (pRes.data.passkeys ?? []) : [],
        projects: prRes.ok ? (prRes.data.projects ?? []) : [],
      };
    },
  });

  const credits = consoleQuery.data?.credits ?? [];
  const publicCredits = consoleQuery.data?.publicCredits ?? [];
  const orgs = consoleQuery.data?.orgs ?? [];
  const members = consoleQuery.data?.members ?? [];
  const groups = consoleQuery.data?.groups ?? [];
  const passkeys = consoleQuery.data?.passkeys ?? [];
  const projects = consoleQuery.data?.projects ?? [];

  useEffect(() => {
    if (!selectedOrgId && orgs[0]?.id) setSelectedOrgId(orgs[0].id);
  }, [orgs, selectedOrgId]);

  useEffect(() => {
    if (!trProjectId && projects[0]?.id) setTrProjectId(projects[0].id);
  }, [projects, trProjectId]);

  async function reload() {
    await qc.invalidateQueries({ queryKey });
  }

  async function addCredit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const chosenProj = projects.find((p) => p.id === projectId);
    const res = await apiPost('credits/credits', {
      projectId: projectId || undefined,
      projectTitle: (chosenProj?.title || projectTitle).trim(),
      roleTitle: roleTitle.trim(),
      department,
      creditYear: Number(creditYear) || undefined,
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setProjectTitle(''); setRoleTitle(''); setProjectId('');
    await reload();
    setNotice({ tone: 'success', text: projectId ? 'Credit submitted as PENDING_REVIEW for owner corroboration.' : 'Credit saved as SELF_REPORTED (kept distinct from identity/skills).' });
  }

  async function corroborateCredit(creditId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('credits/credits/corroborate', {
      creditId,
      evidenceRef: evidenceRef.trim() || 'call-sheet-verified',
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setEvidenceRef('');
    await reload();
    setNotice({ tone: 'success', text: 'Credit corroborated and published to verified public bridge.' });
  }

  async function submitDispute(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('credits/credits/dispute', {
      creditId: disputeCreditId,
      reason: disputeReason.trim(),
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setDisputeReason(''); setDisputeCreditId('');
    setNotice({ tone: 'success', text: 'Credit dispute logged for review.' });
  }

  async function addOrg(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'credits/orgs', OrgRow>('credits/orgs', {
      orgType,
      displayName: orgName,
      region: orgRegion,
      websiteUrl: orgWebsite.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setOrgName(''); setOrgWebsite(''); setSelectedOrgId(res.data.id);
    await reload();
    setNotice({ tone: 'success', text: 'Organization profile created.' });
  }

  async function saveRoleGroup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('credits/orgs/role-group', {
      orgId: selectedOrgId,
      name: groupName.trim(),
      permissions: groupPerms,
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    await reload();
    setNotice({ tone: 'success', text: 'Role-group permissions bulk updated atomically.' });
  }

  async function inviteMember(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('credits/orgs/members/invite', {
      orgId: selectedOrgId,
      accountId: inviteAcctId.trim(),
      roleGroupId: inviteGroupId || undefined,
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setInviteAcctId('');
    await reload();
    setNotice({ tone: 'success', text: 'Membership invite sent (PENDING).' });
  }

  async function respondMember(memberId: string, decision: 'ACTIVE' | 'DECLINED' | 'REVOKED') {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('credits/orgs/members/respond', { memberId, decision });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    await reload();
    setNotice({ tone: 'success', text: `Membership updated to ${decision}.` });
  }

  async function saveFanProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('credits/fan-profile', {
      personaKind: fanKind,
      displayName: fanName.trim(),
      favoriteGenres: fanGenres.split(',').map((s) => s.trim()).filter(Boolean),
      bio: fanBio.trim(),
      visibility: 'PUBLIC',
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({ tone: 'success', text: `Limited ${fanKind} profile saved (zero hiring/Vault authority).` });
  }

  async function initiateTransfer(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'credits/transfers', { id: string }>('credits/transfers', {
      projectId: trProjectId,
      toOwnerId: trToOwnerId.trim(),
      reason: trReason.trim(),
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    const projTitle = projects.find((p) => p.id === trProjectId)?.title ?? 'Project';
    setInitiatedTransfers((prev) => [{ id: res.data.id, label: `${projTitle} (${res.data.id.slice(0, 8)}…)` }, ...prev.filter((x) => x.id !== res.data.id)]);
    setTrId(res.data.id);
    setNotice({ tone: 'success', text: `Transfer initiated (${res.data.id.slice(0, 8)}…). Waiting for incoming owner acceptance + governance MFA.` });
  }

  async function transferAction(action: 'accept' | 'finalize') {
    setBusy(true);
    setNotice(null);
    const endpoint = action === 'accept' ? 'credits/transfers/accept' : 'credits/transfers/finalize';
    const res = await apiPost(endpoint, { transferId: trId.trim() });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({
      tone: 'success',
      text: action === 'accept'
        ? 'Incoming owner accepted — now requires independent governance MFA.'
        : 'Ownership transfer finalized and audited.',
    });
  }

  async function addPasskey(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('credits/passkeys', {
      label: pkLabel.trim(),
      credentialId: `local-${Date.now()}-${pkLabel.replace(/\s+/g, '-')}`,
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setPkLabel('');
    await reload();
    setNotice({ tone: 'success', text: 'Passkey metadata recorded (Keycloak MFA remains authoritative).' });
  }

  if (loading) return <Skeleton count={4} />;
  if (!account) {
    return (
      <div className="mf-card mf-stack">
        <h1 className="mf-h1">{c.signInTitle}</h1>
        <Link href="/login" className="mf-btn mf-btn-primary">{c.signInBtn}</Link>
      </div>
    );
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{t('creditsTitle')}</h1>
          <p className="mf-lead">{t('creditsSubtitle')}</p>
        </div>
        <Badge tone="info"><ShieldCheck size={12} /> {c.badge}</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {consoleQuery.isLoading && <Skeleton count={3} />}

      <div className="mf-grid-2">
        <section className="mf-card mf-stack">
          <h2 className="mf-h2"><Award size={18} /> {c.creditsHeading}</h2>
          <form className="mf-stack-sm" onSubmit={addCredit}>
            <Field htmlFor="cr-proj-pick" label={c.linkProject}>
              <select id="cr-proj-pick" className="mf-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">{c.externalFilm}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </Field>
            {!projectId && (
              <Field htmlFor="cr-proj" label={c.projectTitle}>
                <input id="cr-proj" className="mf-input" value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} required />
              </Field>
            )}
            <div className="mf-grid-2">
              <Field htmlFor="cr-role" label={c.roleTitle}><input id="cr-role" className="mf-input" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} required /></Field>
              <Field htmlFor="cr-dept" label={c.department}>
                <select id="cr-dept" className="mf-select" value={department} onChange={(e) => setDepartment(e.target.value)}>
                  {['DIRECTION', 'CINEMATOGRAPHY', 'EDITING', 'SOUND', 'PRODUCTION', 'ART', 'COSTUME', 'VFX', 'ACTING', 'WRITING'].map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </Field>
            </div>
            <Field htmlFor="cr-year" label={c.year}><input id="cr-year" type="number" min={1900} max={2100} className="mf-input" value={creditYear} onChange={(e) => setCreditYear(e.target.value)} /></Field>
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>{c.saveCredit}</button>
          </form>

          <Field htmlFor="cr-ev" label={c.evidenceRef}>
            <input id="cr-ev" className="mf-input mf-mono" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} placeholder="call-sheet-12" />
          </Field>
          {credits.length === 0 ? (
            <EmptyState title={c.noCreditsTitle} body={c.noCreditsBody} />
          ) : credits.map((cr) => (
            <div key={cr.id} className="mf-card-subtle mf-stack-sm">
              <div className="mf-row-between">
                <div><strong>{cr.project_title}</strong><div className="mf-muted">{cr.role_title} · {cr.department}{cr.credit_year ? ` · ${cr.credit_year}` : ''}</div></div>
                <Badge tone={cr.status === 'VERIFIED' ? 'success' : 'warning'}>{cr.status}</Badge>
              </div>
              <div className="mf-row mf-wrap" style={{ gap: '0.5rem' }}>
                {cr.status === 'PENDING_REVIEW' && cr.project_id && cr.account_id !== account.accountId && (
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void corroborateCredit(cr.id)}>{c.corroborate}</button>
                )}
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setDisputeCreditId(cr.id)}><Flag size={13} /> {c.dispute}</button>
              </div>
            </div>
          ))}
          {disputeCreditId && (
            <form className="mf-card-subtle mf-stack-sm" onSubmit={submitDispute}>
              <strong>{c.openDispute} {disputeCreditId.slice(0, 8)}…</strong>
              <input className="mf-input" aria-label={c.openDispute} placeholder="Explain discrepancy (min 10 chars)" value={disputeReason} onChange={(e) => setDisputeReason(e.target.value)} required minLength={10} />
              <div className="mf-row"><button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.submitDispute}</button><button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setDisputeCreditId('')}>{c.cancel}</button></div>
            </form>
          )}
          <div className="mf-hint">{c.publicBridge} <strong>{publicCredits.length}</strong></div>
        </section>

        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <h2 className="mf-h2"><Building2 size={18} /> {c.orgsHeading}</h2>
            <form className="mf-stack-sm" onSubmit={addOrg}>
              <div className="mf-grid-2">
                <Field htmlFor="org-name" label={c.name}><input id="org-name" className="mf-input" value={orgName} onChange={(e) => setOrgName(e.target.value)} required /></Field>
                <Field htmlFor="org-type" label={c.type}>
                  <select id="org-type" className="mf-select" value={orgType} onChange={(e) => setOrgType(e.target.value as 'COMPANY_STUDIO' | 'SPONSOR_VENDOR')}>
                    <option value="COMPANY_STUDIO">{c.companyStudio}</option>
                    <option value="SPONSOR_VENDOR">{c.sponsorVendor}</option>
                  </select>
                </Field>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="org-reg" label={c.region}><input id="org-reg" className="mf-input" value={orgRegion} onChange={(e) => setOrgRegion(e.target.value)} /></Field>
                <Field htmlFor="org-web" label={c.website}><input id="org-web" className="mf-input" value={orgWebsite} onChange={(e) => setOrgWebsite(e.target.value)} placeholder="https://..." /></Field>
              </div>
              <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy}>{c.createOrg}</button>
            </form>
            {orgs.length > 0 && (
              <>
                <Field htmlFor="org-sel" label={c.activeOrg}>
                  <select id="org-sel" className="mf-select" value={selectedOrgId} onChange={(e) => setSelectedOrgId(e.target.value)}>
                    {orgs.map((o) => <option key={o.id} value={o.id}>{o.display_name} ({o.org_type})</option>)}
                  </select>
                </Field>
                <form className="mf-card-subtle mf-stack-sm" onSubmit={saveRoleGroup}>
                  <strong><Users size={14} /> {c.bulkGroups}</strong>
                  <input className="mf-input" aria-label={c.bulkGroups} value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group name" required />
                  <div className="mf-row mf-wrap" style={{ gap: '0.5rem' }}>
                    {ORG_PERMS.map((p) => (
                      <label key={p} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.82rem' }}>
                        <input type="checkbox" checked={groupPerms.includes(p)} onChange={(e) => setGroupPerms((prev) => e.target.checked ? [...prev, p] : prev.filter((x) => x !== p))} />
                        {p}
                      </label>
                    ))}
                  </div>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !selectedOrgId}>{c.saveRoleGroup}</button>
                </form>
                <form className="mf-card-subtle mf-stack-sm" onSubmit={inviteMember}>
                  <strong><UserPlus size={14} /> {c.inviteMember}</strong>
                  <AccountHandlePicker
                    id="org-invite-picker"
                    label={c.inviteLabel}
                    value={inviteAcctId || null}
                    onSelect={(acct) => setInviteAcctId(acct?.accountId ?? '')}
                    placeholder="Search member @handle..."
                  />
                  <Field htmlFor="org-invite-group" label={c.inviteGroupLabel}>
                    <select id="org-invite-group" className="mf-select" value={inviteGroupId} onChange={(e) => setInviteGroupId(e.target.value)}>
                      <option value="">{c.noRoleGroup}</option>
                      {groups.filter((g) => g.org_id === selectedOrgId).map((g) => <option key={g.id} value={g.id}>{g.name} ({g.permissions.join(', ')})</option>)}
                    </select>
                  </Field>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !selectedOrgId || !inviteAcctId}>{c.sendInvite}</button>
                </form>
                {members.map((m) => (
                  <div key={m.id} className="mf-card-subtle mf-row-between mf-wrap" style={{ gap: '0.4rem' }}>
                    <span className="mf-mono" style={{ fontSize: '0.8rem' }}>{m.account_id.slice(0, 8)}… · <Badge tone={m.status === 'ACTIVE' ? 'success' : 'warning'}>{m.status}</Badge></span>
                    <div className="mf-row" style={{ gap: '0.3rem' }}>
                      {m.status === 'PENDING' && m.account_id === account.accountId && (
                        <>
                          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void respondMember(m.id, 'ACTIVE')}>{c.accept}</button>
                          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void respondMember(m.id, 'DECLINED')}>{c.decline}</button>
                        </>
                      )}
                      {m.status === 'ACTIVE' && (
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void respondMember(m.id, 'REVOKED')}>{c.revoke}</button>
                      )}
                    </div>
                  </div>
                ))}
              </>
            )}
          </section>

          <form className="mf-card mf-stack-sm" onSubmit={saveFanProfile}>
            <h2 className="mf-h2">{c.fanHeading}</h2>
            <p className="mf-hint" style={{ margin: 0 }}>{c.fanNote}</p>
            <div className="mf-grid-2">
              <Field htmlFor="fan-kind" label={c.fanKindLabel}>
                <select id="fan-kind" className="mf-select" value={fanKind} onChange={(e) => setFanKind(e.target.value as 'FAN' | 'CRITIC')}>
                  <option value="FAN">{c.filmFan}</option>
                  <option value="CRITIC">{c.filmCritic}</option>
                </select>
              </Field>
              <Field htmlFor="fan-name" label={c.fanNameLabel}>
                <input id="fan-name" className="mf-input" placeholder="Public display name" value={fanName} onChange={(e) => setFanName(e.target.value)} required />
              </Field>
            </div>
            <Field htmlFor="fan-genres" label={c.fanGenresLabel}>
              <input id="fan-genres" className="mf-input" placeholder="Favorite genres (comma-separated)" value={fanGenres} onChange={(e) => setFanGenres(e.target.value)} />
            </Field>
            <Field htmlFor="fan-bio" label={c.fanBioLabel}>
              <input id="fan-bio" className="mf-input" placeholder="Short bio" value={fanBio} onChange={(e) => setFanBio(e.target.value)} />
            </Field>
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.saveFan}</button>
          </form>

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2"><ArrowRightLeft size={16} /> {c.transferHeading}</h2>
            <form className="mf-stack-sm" onSubmit={initiateTransfer}>
              <Field htmlFor="transfer-project" label={c.selectProject}>
                <select id="transfer-project" className="mf-select" value={trProjectId} onChange={(e) => setTrProjectId(e.target.value)} required>
                  <option value="">{c.selectProject}</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
              </Field>
              <AccountHandlePicker
                id="transfer-owner-picker"
                label={c.incomingOwner}
                value={trToOwnerId || null}
                onSelect={(acct) => setTrToOwnerId(acct?.accountId ?? '')}
                placeholder="Search incoming owner @handle..."
              />
              <Field htmlFor="transfer-reason" label={c.transferReasonLabel}>
                <input id="transfer-reason" className="mf-input" placeholder="Reason (min 10 chars)" value={trReason} onChange={(e) => setTrReason(e.target.value)} required minLength={10} />
              </Field>
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !trProjectId || !trToOwnerId}>{c.initiateTransfer}</button>
            </form>
            <Field htmlFor="transfer-select" label={c.selectTransfer}>
              <select id="transfer-select" className="mf-select" value={trId} onChange={(e) => setTrId(e.target.value)}>
                <option value="">{initiatedTransfers.length === 0 ? c.noTransferOpt : c.selectTransfer}</option>
                {initiatedTransfers.map((tr) => <option key={tr.id} value={tr.id}>{tr.label}</option>)}
              </select>
            </Field>
            <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !trId.trim()} onClick={() => void transferAction('accept')}>{c.acceptTransfer}</button>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !trId.trim()} onClick={() => void transferAction('finalize')}>{c.finalizeTransfer}</button>
            </div>
          </section>

          <form className="mf-card mf-stack-sm" onSubmit={addPasskey}>
            <h2 className="mf-h2"><KeyRound size={16} /> {c.passkeyHeading}</h2>
            <div className="mf-row mf-wrap" style={{ gap: '0.5rem' }}>
              <input className="mf-input" aria-label={c.passkeyDeviceLabel} placeholder="Device label (e.g. Mac TouchID)" value={pkLabel} onChange={(e) => setPkLabel(e.target.value)} required />
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.recordPasskey}</button>
            </div>
            {passkeys.map((p) => (
              <div key={p.id} className="mf-card-subtle mf-row-between"><span>{p.label}</span><Badge tone="info">{p.status}</Badge></div>
            ))}
          </form>
        </div>
      </div>
    </div>
  );
}
