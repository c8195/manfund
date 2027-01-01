import type { Locale } from '../../lib/i18n';

export interface FilterKeywordItem {
  id?: string;
  keyword: string;
  wholeWord: boolean;
}

export interface CustomFilterV2 {
  id: string;
  title: string;
  phrase: string;
  action: 'warn' | 'blur' | 'hide';
  contexts: string[];
  expiresAt: string | null;
  keywords: FilterKeywordItem[];
  statusIds: string[];
  createdAt: string;
}

export interface LabelerCatalogItem {
  id: string;
  slug: string;
  displayName: string;
  description: string;
  defaultAction: string;
}

export interface LabelerSubscriptionItem {
  labelerId: string;
  slug: string | null;
  labelerName: string;
  enabled: boolean;
  createdAt: string;
}

export interface ModListMember {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

export interface ModListItem {
  id: string;
  title: string;
  purpose: 'mute' | 'block' | 'curate';
  memberAccountIds: string[];
  members: ModListMember[];
  createdAt: string;
}

export interface ThreadMuteItem {
  rootPostId: string;
  mutedAt: string;
  postTitle: string | null;
  postSnippet: string | null;
}

export interface WarningItem {
  id: string;
  accountId: string;
  accountHandle: string | null;
  issuerHandle: string | null;
  severity: string;
  reason: string;
  reversible: boolean;
  status: string;
  classifierLabel: string | null;
  expiresAt: string | null;
  appealedAt: string | null;
  appealReason: string | null;
  appealDecision: string | null;
  appealReviewNote: string | null;
  createdAt: string;
}

export interface DomainBlockItem {
  domain: string;
  publicDomain: string;
  severity: string;
  reason: string;
  rejectMedia: boolean;
  rejectReports: boolean;
  obfuscate: boolean;
  publicComment: string;
}

export interface LookupAccount {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

export const CANONICAL_CONTEXTS = [
  { id: 'home', label: 'Home' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'public', label: 'Public' },
  { id: 'thread', label: 'Thread' },
  { id: 'account', label: 'Account' },
] as const;

export const EXPIRY_PRESETS = [
  { value: '', label: 'Never expires' },
  { value: '1800', label: '30 minutes' },
  { value: '3600', label: '1 hour' },
  { value: '86400', label: '24 hours' },
  { value: '604800', label: '7 days' },
] as const;

export const MOD_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    tabFilters: string;
    tabLabelers: string;
    tabLists: string;
    tabWarnings: string;
    tabDomains: string;
  }
> = {
  en: {
    eyebrow: 'M8 · User Moderation & Safety Controls',
    heading: 'Moderation, filters & labelers',
    lead: 'Configure CustomFilter v2 keyword/context rules, subscribe to up to 20 local labelers, manage mute/block lists by @handle, review reversible warnings, and inspect domain blocks.',
    tabFilters: 'Filters v2',
    tabLabelers: 'Labelers',
    tabLists: 'Mod Lists & Mutes',
    tabWarnings: 'Warnings & Appeals',
    tabDomains: 'Domain Blocks',
  },
  hi: {
    eyebrow: 'M8 · उपयोगकर्ता मॉडरेशन व सुरक्षा नियंत्रण',
    heading: 'मॉडरेशन, फ़िल्टर व लेबलर',
    lead: 'CustomFilter v2 नियम बनाएँ, 20 तक स्थानीय लेबलर से जुड़ें, @हैंडल से म्यूट/ब्लॉक सूचियाँ प्रबंधित करें और चेतावनियों की समीक्षा करें।',
    tabFilters: 'फ़िल्टर v2',
    tabLabelers: 'लेबलर',
    tabLists: 'मॉड सूचियाँ व म्यूट',
    tabWarnings: 'चेतावनी व अपील',
    tabDomains: 'डोमेन ब्लॉक',
  },
  te: {
    eyebrow: 'M8 · వినియోగదారు మోడరేషన్ & భద్రతా నియంత్రణలు',
    heading: 'మోడరేషన్, ఫిల్టర్లు & లేబలర్లు',
    lead: 'CustomFilter v2 నియమాలను కాన్ఫిగర్ చేయండి, 20 వరకు లేబలర్లకు సభ్యత్వం పొందండి మరియు హెచ్చరికలను సమీక్షించండి.',
    tabFilters: 'ఫిల్టర్లు v2',
    tabLabelers: 'లేబలర్లు',
    tabLists: 'మోడ్ జాబితాలు & మ్యూట్‌లు',
    tabWarnings: 'హెచ్చరికలు & అప్పీల్స్',
    tabDomains: 'డొమైన్ బ్లాక్‌లు',
  },
  ta: {
    eyebrow: 'M8 · பயனர் நெறிப்படுத்தல் & பாதுகாப்புக் கட்டுப்பாடுகள்',
    heading: 'நெறிப்படுத்தல், வடிகட்டிகள் & லேபலர்கள்',
    lead: 'CustomFilter v2 விதிகளை அமைத்து, 20 லேபலர்கள் வரை குழுசேர்ந்து, எச்சரிக்கைகள் மற்றும் டொமைன் தடைகளை நிர்வகிக்கவும்.',
    tabFilters: 'வடிகட்டிகள் v2',
    tabLabelers: 'லேபலர்கள்',
    tabLists: 'நெறிப் பட்டியல்கள் & அமைதிகள்',
    tabWarnings: 'எச்சரிக்கைகள் & மேல்முறையீடுகள்',
    tabDomains: 'டொமைன் தடைகள்',
  },
};

