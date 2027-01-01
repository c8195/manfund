import type { Locale } from './i18n-catalog.ts';

export const TOUR_RESTART_EVENT = 'mf-restart-tour';
export const TOUR_STORAGE_PREFIX = 'mf_onboarding_tour:';

export interface TourStep {
  id: string;
  order: number;
  targetSelector: string;
  href: string;
  titles: Record<Locale, string>;
  bodies: Record<Locale, string>;
  ctaLabels: Record<Locale, string>;
}

export interface TourState {
  active: boolean;
  currentStepIndex: number;
  dismissed: boolean;
  completedAt: number | null;
  completedChecklistIds: string[];
  checklistCollapsed: boolean;
  updatedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'welcome-search',
    order: 1,
    targetSelector: '.mf-spotlight, [data-tour="dashboard-search"]',
    href: '/search',
    titles: {
      en: 'Search role calls & film crew',
      hi: 'रोल कॉल व फ़िल्म क्रू खोजें',
      te: 'రోల్ కాల్స్ & ఫిల్మ్ క్రూ వెతకండి',
      ta: 'பணி அழைப்புகள் & திரைப்படக் குழுவைத் தேடுங்கள்',
    },
    bodies: {
      en: 'Use the spotlight bar on Home or /search to filter verified role calls and creator craft profiles by department, language, and city.',
      hi: 'सत्यापित रोल कॉल और क्रू प्रोफ़ाइल को विभाग, भाषा और शहर के अनुसार फ़िल्टर करने के लिए स्पॉटलाइट बार या /search का उपयोग करें।',
      te: 'ధృవీకరించబడిన రోల్ కాల్స్ మరియు క్రియేటర్ ప్రొఫైల్‌లను విభాగం, భాష మరియు నగరం ఆధారంగా ఫిల్టర్ చేయడానికి స్పాట్‌లైట్ బార్ లేదా /search ఉపయోగించండి.',
      ta: 'சரிபார்க்கப்பட்ட பணி அழைப்புகள் மற்றும் படைப்பாளர் சுயவிவரங்களைத் துறை, மொழி மற்றும் நகரம் வாரியாக வடிகட்ட /search ஐப் பயன்படுத்தவும்.',
    },
    ctaLabels: {
      en: 'Open Search',
      hi: 'खोज खोलें',
      te: 'శోధన తెరవండి',
      ta: 'தேடலைத் திற',
    },
  },
  {
    id: 'profile-craft',
    order: 2,
    targetSelector: 'a[href="/profile/edit"], [data-tour="profile-link"]',
    href: '/profile/edit',
    titles: {
      en: 'Complete your craft profile',
      hi: 'अपना शिल्प प्रोफ़ाइल पूरा करें',
      te: 'మీ క్రాఫ్ట్ ప్రొఫైల్ పూర్తి చేయండి',
      ta: 'உங்கள் கலைச் சுயவிவரத்தை நிறைவு செய்யுங்கள்',
    },
    bodies: {
      en: 'Keep your stage name, department skills, availability city, and self-reported credentials up to date so productions can verify your fit.',
      hi: 'अपना स्टेज नाम, विभाग कौशल, शहर उपलब्धता और प्रमाणपत्र अपडेट रखें ताकि प्रोडक्शन आपकी उपयुक्तता सत्यापित कर सकें।',
      te: 'ప్రొడక్షన్లు మీ అర్హతను నిర్ధారించుకునేలా మీ స్టేజ్ పేరు, విభాగ నైపుణ్యాలు, అందుబాటు నగరం మరియు క్రెడెన్షియల్స్ అప్‌డేట్‌గా ఉంచండి.',
      ta: 'தயாரிப்புக் குழுக்கள் உங்கள் தகுதியை உறுதிப்படுத்த உங்கள் கலைப் பெயர், துறைத் திறன்கள் மற்றும் கிடைக்கும் நகரத்தைப் புதுப்பித்து வையுங்கள்.',
    },
    ctaLabels: {
      en: 'Edit Profile',
      hi: 'प्रोफ़ाइल संपादित करें',
      te: 'ప్రొఫైల్ సవరించండి',
      ta: 'சுயவிவரத்தைத் திருத்து',
    },
  },
  {
    id: 'portfolio-quarantine',
    order: 3,
    targetSelector: 'a[href="/portfolio"], [data-tour="portfolio-link"]',
    href: '/portfolio',
    titles: {
      en: 'Submit portfolio work safely',
      hi: 'पोर्टफोलियो कार्य सुरक्षित रूप से जमा करें',
      te: 'పోర్ట్‌ఫోలియో వర్క్ సురక్షితంగా సమర్పించండి',
      ta: 'பணித்தொகுப்பு படைப்புகளைப் பாதுகாப்பாகச் சமர்ப்பியுங்கள்',
    },
    bodies: {
      en: 'Portfolio uploads stay private in quarantine until safety checks and independent presentation review clear them for public discovery.',
      hi: 'पोर्टफोलियो अपलोड सुरक्षा जाँच और स्वतंत्र समीक्षा के बाद ही सार्वजनिक खोज के लिए उपलब्ध होते हैं।',
      te: 'పోర్ట్‌ఫోలియో అప్‌లోడ్‌లు భద్రతా తనిఖీలు మరియు స్వతంత్ర సమీక్ష పూర్తయ్యే వరకు ప్రైవేట్ క్వారంటైన్‌లో ఉంటాయి.',
      ta: 'பாதுகாப்புச் சோதனைகள் மற்றும் சுயாதீன மதிப்பாய்வு முடியும் வரை பணித்தொகுப்பு பதிவேற்றங்கள் தனிப்பட்ட தனிமைப்படுத்தலில் இருக்கும்.',
    },
    ctaLabels: {
      en: 'Open Portfolio',
      hi: 'पोर्टफोलियो खोलें',
      te: 'పోర్ట్‌ఫోలియో తెరవండి',
      ta: 'பணித்தொகுப்பைத் திற',
    },
  },
  {
    id: 'projects-role-calls',
    order: 4,
    targetSelector: 'a[href="/opportunities"], [data-tour="opportunities-link"]',
    href: '/opportunities',
    titles: {
      en: 'Projects, role calls & Studio Vault',
      hi: 'प्रोजेक्ट्स, रोल कॉल व स्टूडियो वॉल्ट',
      te: 'ప్రాజెక్ట్‌లు, రోల్ కాల్స్ & స్టూడియో వాల్ట్',
      ta: 'திட்டங்கள், பணி அழைப்புகள் & ஸ்டுடியோ வால்ட்',
    },
    bodies: {
      en: 'Create a project, pass independent review, publish role calls, and move shortlisted hires into protected Studio Vault onboarding.',
      hi: 'प्रोजेक्ट बनाएँ, स्वतंत्र समीक्षा पास करें, रोल कॉल प्रकाशित करें और चयनित क्रू को सुरक्षित स्टूडियो वॉल्ट ऑनबोर्डिंग में जोड़ें।',
      te: 'ప్రాజెక్ట్ సృష్టించి, స్వతంత్ర సమీక్ష పూర్తి చేసి, రోల్ కాల్స్ ప్రచురించి, ఎంపికైన క్రూను స్టూడియో వాల్ట్ ఆన్‌బోర్డింగ్‌లోకి తీసుకెళ్లండి.',
      ta: 'திட்டத்தை உருவாக்கி, சுயாதீன மதிப்பாய்வில் தேர்ச்சி பெற்று, பணி அழைப்புகளை வெளியிட்டு, தேர்ந்தெடுக்கப்பட்டவர்களை ஸ்டுடியோ வால்ட்டிற்கு அழைத்துச் செல்லுங்கள்.',
    },
    ctaLabels: {
      en: 'View Role Calls',
      hi: 'रोल कॉल्स देखें',
      te: 'రోల్ కాల్స్ చూడండి',
      ta: 'பணி அழைப்புகளைப் பார்',
    },
  },
  {
    id: 'palette-shortcuts',
    order: 5,
    targetSelector: '.mf-header-actions, [data-tour="header-actions"]',
    href: '/help',
    titles: {
      en: 'Fast navigation with Ctrl+K & ?',
      hi: 'Ctrl+K व ? के साथ तेज़ नेविगेशन',
      te: 'Ctrl+K & ? తో వేగవంతమైన నావిగేషన్',
      ta: 'Ctrl+K & ? உடன் விரைவான வழிசெலுத்தல்',
    },
    bodies: {
      en: 'Press Ctrl+K (or Cmd+K) anywhere to jump between routes, switch theme or language, and press ? for keyboard shortcuts. You can replay this tour anytime from /help.',
      hi: 'कहीं भी Ctrl+K (या Cmd+K) दबाकर रूट बदलें, थीम या भाषा चुनें, और शॉर्टकट के लिए ? दबाएँ। आप /help से इस टूर को कभी भी फिर से चला सकते हैं।',
      te: 'ఎక్కడైనా Ctrl+K (లేదా Cmd+K) నొక్కి మార్గాలు, థీమ్ లేదా భాష మార్చండి మరియు షార్ట్‌కట్ల కోసం ? నొక్కండి. /help నుండి ఎప్పుడైనా ఈ టూర్‌ను మళ్లీ చూడవచ్చు.',
      ta: 'எங்கிருந்தும் Ctrl+K (அல்லது Cmd+K) அழுத்திப் பக்கங்கள், தீம் அல்லது மொழியை மாற்றலாம்; குறுக்குவழிகளுக்கு ? அழுத்தவும். /help இலிருந்து எப்போது வேண்டுமானாலும் இந்தச் சுற்றுலாவை மீண்டும் இயக்கலாம்.',
    },
    ctaLabels: {
      en: 'Visit Help',
      hi: 'सहायता देखें',
      te: 'సహాయం చూడండి',
      ta: 'உதவியைப் பார்',
    },
  },
];

export function getTourStorageKey(accountId: string): string {
  const normalized = typeof accountId === 'string' && accountId.trim() ? accountId.trim() : 'anon';
  return `${TOUR_STORAGE_PREFIX}${normalized}`;
}

export function createDefaultTourState(active = true): TourState {
  return {
    active,
    currentStepIndex: 0,
    dismissed: false,
    completedAt: null,
    completedChecklistIds: [],
    checklistCollapsed: true,
    updatedAt: 0,
  };
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeTourState(raw: unknown): TourState {
  const base = createDefaultTourState(true);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const maxIndex = Math.max(0, TOUR_STEPS.length - 1);
  const rawIndex = typeof obj.currentStepIndex === 'number' && Number.isFinite(obj.currentStepIndex)
    ? Math.trunc(obj.currentStepIndex)
    : 0;
  const currentStepIndex = Math.max(0, Math.min(maxIndex, rawIndex));

  const completedChecklistIds = Array.isArray(obj.completedChecklistIds)
    ? Array.from(
        new Set(
          obj.completedChecklistIds
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim()),
        ),
      )
    : [];

  return {
    active: typeof obj.active === 'boolean' ? obj.active : base.active,
    currentStepIndex,
    dismissed: typeof obj.dismissed === 'boolean' ? obj.dismissed : false,
    completedAt: typeof obj.completedAt === 'number' && Number.isFinite(obj.completedAt)
      ? obj.completedAt
      : null,
    completedChecklistIds,
    checklistCollapsed: typeof obj.checklistCollapsed === 'boolean' ? obj.checklistCollapsed : true,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
  };
}

export function readTourState(accountId: string, storage?: StorageLike | null): TourState {
  const targetStorage = storage === undefined ? getDefaultStorage() : storage;
  if (!targetStorage) return createDefaultTourState(true);
  try {
    const raw = targetStorage.getItem(getTourStorageKey(accountId));
    if (!raw) return createDefaultTourState(true);
    return normalizeTourState(JSON.parse(raw));
  } catch {
    return createDefaultTourState(true);
  }
}

export function writeTourState(
  accountId: string,
  state: Partial<TourState>,
  storage?: StorageLike | null,
): TourState {
  const targetStorage = storage === undefined ? getDefaultStorage() : storage;
  const current = readTourState(accountId, targetStorage);
  const next = normalizeTourState({
    ...current,
    ...state,
    updatedAt: state.updatedAt ?? Date.now(),
  });
  if (targetStorage) {
    try {
      targetStorage.setItem(getTourStorageKey(accountId), JSON.stringify(next));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }
  return next;
}

export function restartTourState(accountId: string, storage?: StorageLike | null): TourState {
  return writeTourState(
    accountId,
    {
      active: true,
      currentStepIndex: 0,
      dismissed: false,
      completedAt: null,
      checklistCollapsed: false,
    },
    storage,
  );
}
