import type { Locale } from './i18n-catalog.ts';

export type CommandCategory = 'navigation' | 'search' | 'appearance' | 'locale' | 'help';

export type CommandAction =
  | { kind: 'navigate'; href: string }
  | { kind: 'theme-cycle' }
  | { kind: 'theme-set'; mode: 'system' | 'light' | 'dark' }
  | { kind: 'locale'; locale: Locale }
  | { kind: 'restart-tour' }
  | { kind: 'shortcuts' };

export interface PaletteCommand {
  id: string;
  category: CommandCategory;
  labels: Record<Locale, string>;
  descriptions: Record<Locale, string>;
  keywords: readonly string[];
  requiresReady?: boolean;
  shortcut?: string;
  action: CommandAction;
}

export interface EditableTargetLike {
  tagName?: string | null;
  isContentEditable?: boolean | null;
  getAttribute?: ((name: string) => string | null) | null;
}

export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  {
    id: 'nav-home',
    category: 'navigation',
    labels: {
      en: 'Go to Home',
      hi: 'होम पर जाएँ',
      te: 'హోమ్‌కు వెళ్లండి',
      ta: 'முகப்புக்குச் செல்',
    },
    descriptions: {
      en: 'Open the studio workspace and dashboard',
      hi: 'स्टूडियो कार्यक्षेत्र और डैशबोर्ड खोलें',
      te: 'స్టూడియో వర్క్‌స్పేస్ మరియు డ్యాష్‌బోర్డ్ తెరవండి',
      ta: 'ஸ்டுடியோ பணியிடம் மற்றும் டாஷ்போர்டைத் திற',
    },
    keywords: ['home', 'dashboard', 'workspace', 'start'],
    action: { kind: 'navigate', href: '/' },
  },
  {
    id: 'nav-search',
    category: 'search',
    labels: {
      en: 'Search Role Calls & Crew',
      hi: 'रोल कॉल व क्रू खोजें',
      te: 'రోల్ కాల్స్ & క్రూ వెతకండి',
      ta: 'பணி அழைப்புகள் & குழுவைத் தேடு',
    },
    descriptions: {
      en: 'Filter verified film role calls and craft profiles',
      hi: 'सत्यापित फ़िल्म रोल कॉल और क्रू प्रोफ़ाइल फ़िल्टर करें',
      te: 'ధృవీకరించబడిన రోల్ కాల్స్ మరియు ప్రొఫైల్‌లను ఫిల్టర్ చేయండి',
      ta: 'சரிபார்க்கப்பட்ட பணி அழைப்புகள் மற்றும் சுயவிவரங்களை வடிகட்டு',
    },
    keywords: ['search', 'find', 'filter', 'role calls', 'opportunities', 'crew'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/search' },
  },
  {
    id: 'search-creators',
    category: 'search',
    labels: {
      en: 'Search Directory: Creators',
      hi: 'निर्देशिका खोजें: क्रिएटर्स',
      te: 'డైరెక్టరీ వెతకండి: క్రియేటర్లు',
      ta: 'பட்டியல் தேடல்: படைப்பாளர்கள்',
    },
    descriptions: {
      en: 'Jump straight to creator & craft directory search',
      hi: 'सीधे क्रिएटर और शिल्प निर्देशिका खोज पर जाएँ',
      te: 'నేరుగా క్రియేటర్ డైరెక్టరీ శోధనకు వెళ్లండి',
      ta: 'படைப்பாளர் பட்டியல் தேடலுக்கு நேரடியாகச் செல்',
    },
    keywords: ['search', 'creators', 'directory', 'crew', 'handles', 'filter'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/search?tab=creators' },
  },
  {
    id: 'search-discover',
    category: 'search',
    labels: {
      en: 'Explore Discovery & Feeds',
      hi: 'डिस्कवर और फ़ीड देखें',
      te: 'డిస్కవర్ & ఫీడ్‌లు చూడండి',
      ta: 'கண்டுபிடிப்பு & ஊட்டங்களைப் பார்',
    },
    descriptions: {
      en: 'Browse starter packs, collections, and trends',
      hi: 'स्टार्टर पैक, संग्रह और रुझान देखें',
      te: 'స్టార్టర్ ప్యాక్స్, కలెక్షన్లు మరియు ట్రెండ్స్ చూడండి',
      ta: 'தொடக்கத் தொகுப்புகள் மற்றும் போக்குகளைப் பார்',
    },
    keywords: ['discover', 'trends', 'starter packs', 'collections', 'feeds'],
    action: { kind: 'navigate', href: '/discover' },
  },
  {
    id: 'nav-projects',
    category: 'navigation',
    labels: {
      en: 'Go to Projects',
      hi: 'प्रोजेक्ट्स पर जाएँ',
      te: 'ప్రాజెక్ట్‌లకు వెళ్లండి',
      ta: 'திட்டங்களுக்குச் செல்',
    },
    descriptions: {
      en: 'Manage film projects and verification evidence',
      hi: 'फ़िल्म प्रोजेक्ट्स और सत्यापन साक्ष्य प्रबंधित करें',
      te: 'సినిమా ప్రాజెక్ట్‌లు మరియు ధృవీకరణ ఆధారాలను నిర్వహించండి',
      ta: 'திரைப்படத் திட்டங்கள் மற்றும் சரிபார்ப்பு ஆதாரங்களை நிர்வகி',
    },
    keywords: ['projects', 'productions', 'film'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/projects' },
  },
  {
    id: 'nav-opportunities',
    category: 'navigation',
    labels: {
      en: 'Go to Role Calls',
      hi: 'रोल कॉल्स पर जाएँ',
      te: 'రోల్ కాల్స్‌కు వెళ్లండి',
      ta: 'பணி அழைப்புகளுக்குச் செல்',
    },
    descriptions: {
      en: 'Publish or manage open crew role calls',
      hi: 'खुली क्रू रोल कॉल्स प्रकाशित या प्रबंधित करें',
      te: 'ఓపెన్ క్రూ రోల్ కాల్స్ ప్రచురించండి లేదా నిర్వహించండి',
      ta: 'திறந்த பணி அழைப்புகளை வெளியிடு அல்லது நிர்வகி',
    },
    keywords: ['role calls', 'opportunities', 'jobs', 'casting'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/opportunities' },
  },
  {
    id: 'nav-applications',
    category: 'navigation',
    labels: {
      en: 'Go to Applications & Offers',
      hi: 'आवेदन व ऑफ़र पर जाएँ',
      te: 'దరఖాస్తులు & ఆఫర్లకు వెళ్లండి',
      ta: 'விண்ணப்பங்கள் & சலுகைகளுக்குச் செல்',
    },
    descriptions: {
      en: 'Review applications, interviews, and engagements',
      hi: 'आवेदन, साक्षात्कार और अनुबंध देखें',
      te: 'దరఖాస్తులు, ఇంటర్వ్యూలు మరియు ఎంగేజ్‌మెంట్స్ చూడండి',
      ta: 'விண்ணப்பங்கள், நேர்காணல்கள் மற்றும் ஒப்பந்தங்களைப் பார்',
    },
    keywords: ['applications', 'offers', 'interviews', 'engagements'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/applications' },
  },
  {
    id: 'nav-channels',
    category: 'navigation',
    labels: {
      en: 'Go to Channels',
      hi: 'चैनल्स पर जाएँ',
      te: 'ఛానెళ్లకు వెళ్లండి',
      ta: 'சேனல்களுக்குச் செல்',
    },
    descriptions: {
      en: 'Open production channels and direct messages',
      hi: 'प्रोडक्शन चैनल्स और डायरेक्ट संदेश खोलें',
      te: 'ప్రొడక్షన్ ఛానెళ్లు మరియు డైరెక్ట్ మెసేజ్‌లు తెరవండి',
      ta: 'தயாரிப்பு சேனல்கள் மற்றும் நேரடி செய்திகளைத் திற',
    },
    keywords: ['channels', 'chat', 'messages', 'dm'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/channels' },
  },
  {
    id: 'nav-community',
    category: 'navigation',
    labels: {
      en: 'Go to Community Feed',
      hi: 'कम्युनिटी फ़ीड पर जाएँ',
      te: 'కమ్యూనిటీ ఫీడ్‌కు వెళ్లండి',
      ta: 'சமூக ஊட்டத்திற்குச் செல்',
    },
    descriptions: {
      en: 'Browse posts, polls, and community threads',
      hi: 'पोस्ट, पोल और कम्युनिटी थ्रेड देखें',
      te: 'పోస్ట్‌లు, పోల్స్ మరియు కమ్యూనిటీ థ్రెడ్‌లు చూడండి',
      ta: 'பதிவுகள், வாக்கெடுப்புகள் மற்றும் சமூக உரையாடல்களைப் பார்',
    },
    keywords: ['community', 'feed', 'posts', 'polls'],
    action: { kind: 'navigate', href: '/community' },
  },
  {
    id: 'nav-articles',
    category: 'navigation',
    labels: {
      en: 'Go to Articles',
      hi: 'लेखों पर जाएँ',
      te: 'వ్యాసాలకు వెళ్లండి',
      ta: 'கட்டுரைகளுக்குச் செல்',
    },
    descriptions: {
      en: 'Read and write long-form film craft articles',
      hi: 'फ़िल्म शिल्प पर विस्तृत लेख पढ़ें और लिखें',
      te: 'సినిమా క్రాఫ్ట్ వ్యాసాలు చదవండి మరియు రాయండి',
      ta: 'திரைப்படக் கலை கட்டுரைகளைப் படி மற்றும் எழுது',
    },
    keywords: ['articles', 'blog', 'writing', 'drafts'],
    action: { kind: 'navigate', href: '/articles' },
  },
  {
    id: 'nav-portfolio',
    category: 'navigation',
    labels: {
      en: 'Go to Portfolio',
      hi: 'पोर्टफोलियो पर जाएँ',
      te: 'పోర్ట్‌ఫోలియోకు వెళ్లండి',
      ta: 'பணித்தொகுப்புக்குச் செல்',
    },
    descriptions: {
      en: 'Manage portfolio uploads and quarantine status',
      hi: 'पोर्टफोलियो अपलोड और क्वारंटाइन स्थिति प्रबंधित करें',
      te: 'పోర్ట్‌ఫోలియో అప్‌లోడ్‌లు మరియు క్వారంటైన్ స్థితి నిర్వహించండి',
      ta: 'பணித்தொகுப்பு பதிவேற்றங்கள் மற்றும் தனிமைப்படுத்தல் நிலையை நிர்வகி',
    },
    keywords: ['portfolio', 'reel', 'uploads', 'samples'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/portfolio' },
  },
  {
    id: 'nav-vault',
    category: 'navigation',
    labels: {
      en: 'Go to Studio Vault',
      hi: 'स्टूडियो वॉल्ट पर जाएँ',
      te: 'స్టూడియో వాల్ట్‌కు వెళ్లండి',
      ta: 'ஸ்டுடியோ வால்ட்டுக்குச் செல்',
    },
    descriptions: {
      en: 'Open confidential Vault documents and grants',
      hi: 'गोपनीय वॉल्ट दस्तावेज़ और अनुमतियाँ खोलें',
      te: 'రహస్య వాల్ట్ డాక్యుమెంట్లు మరియు గ్రాంట్లు తెరవండి',
      ta: 'ரகசிய வால்ட் ஆவணங்கள் மற்றும் அனுமதிகளைத் திற',
    },
    keywords: ['vault', 'confidential', 'docs', 'grants'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/vault' },
  },
  {
    id: 'nav-profile-edit',
    category: 'navigation',
    labels: {
      en: 'Edit Creator Profile',
      hi: 'क्रिएटर प्रोफ़ाइल संपादित करें',
      te: 'క్రియేటర్ ప్రొఫైల్ సవరించండి',
      ta: 'படைப்பாளர் சுயவிவரத்தைத் திருத்து',
    },
    descriptions: {
      en: 'Update craft details, availability, and credentials',
      hi: 'शिल्प विवरण, उपलब्धता और प्रमाणपत्र अपडेट करें',
      te: 'క్రాఫ్ట్ వివరాలు, అందుబాటు మరియు క్రెడెన్షియల్స్ అప్‌డేట్ చేయండి',
      ta: 'கலை விவரங்கள், கிடைக்கும் நிலை மற்றும் சான்றுகளைப் புதுப்பி',
    },
    keywords: ['profile', 'edit', 'craft', 'handle', 'availability'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/profile/edit' },
  },
  {
    id: 'nav-notifications',
    category: 'navigation',
    labels: {
      en: 'Notification Settings & Inbox',
      hi: 'सूचना सेटिंग्स व इनबॉक्स',
      te: 'నోటిఫికేషన్ సెట్టింగ్స్ & ఇన్‌బాక్స్',
      ta: 'அறிவிப்பு அமைப்புகள் & இன்பாக்ஸ்',
    },
    descriptions: {
      en: 'View alerts, policy v2 filters, and Web Push',
      hi: 'अलर्ट, नीति v2 फ़िल्टर और वेब पुश देखें',
      te: 'అలర్ట్స్, పాలసీ v2 ఫిల్టర్లు మరియు వెబ్ పుష్ చూడండి',
      ta: 'எச்சரிக்கைகள், கொள்கை v2 வடிகட்டிகள் மற்றும் வெப் புஷ் பார்',
    },
    keywords: ['notifications', 'alerts', 'inbox', 'push'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/settings/notifications' },
  },
  {
    id: 'nav-security',
    category: 'navigation',
    labels: {
      en: 'Security & Sessions',
      hi: 'सुरक्षा व सत्र',
      te: 'భద్రత & సెషన్లు',
      ta: 'பாதுகாப்பு & அமர்வுகள்',
    },
    descriptions: {
      en: 'Manage active sessions, passkeys, and MFA',
      hi: 'सक्रिय सत्र, पासकी और MFA प्रबंधित करें',
      te: 'యాక్టివ్ సెషన్లు, పాస్‌కీలు మరియు MFA నిర్వహించండి',
      ta: 'செயலில் உள்ள அமர்வுகள், பாஸ்கீகள் மற்றும் MFA நிர்வகி',
    },
    keywords: ['security', 'sessions', 'mfa', 'passkeys'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/settings/security' },
  },
  {
    id: 'nav-sandbox',
    category: 'navigation',
    labels: {
      en: 'Gated Features Sandbox',
      hi: 'गेटेड फ़ीचर्स सैंडबॉक्स',
      te: 'గేటెడ్ ఫీచర్ల శాండ్‌బాక్స్',
      ta: 'கட்டுப்படுத்தப்பட்ட அம்சங்கள் சாண்ட்பாக்ஸ்',
    },
    descriptions: {
      en: 'Inspect local simulations while live gates remain closed',
      hi: 'लाइव गेट बंद रहते हुए स्थानीय सिमुलेशन देखें',
      te: 'లైవ్ గేట్లు మూసి ఉన్నప్పుడు స్థానిక అనుకరణలను చూడండి',
      ta: 'நேரலை வாயில்கள் மூடியிருக்க உள்ளூர் உருவகப்படுத்துதல்களைப் பார்',
    },
    keywords: ['sandbox', 'mock', 'gated', 'adr-012', 'pilot'],
    requiresReady: true,
    action: { kind: 'navigate', href: '/sandbox' },
  },
  {
    id: 'nav-help',
    category: 'help',
    labels: {
      en: 'Help & Support',
      hi: 'सहायता व समर्थन',
      te: 'సహాయం & మద్దతు',
      ta: 'உதவி & ஆதரவு',
    },
    descriptions: {
      en: 'Open sanitized support requests or restart onboarding',
      hi: 'सैनिटाइज़्ड सहायता अनुरोध खोलें या टूर पुनः शुरू करें',
      te: 'సహాయ అభ్యర్థనలు తెరవండి లేదా టూర్ మళ్లీ ప్రారంభించండి',
      ta: 'பாதுகாப்பான உதவி கோரிக்கையைத் திற அல்லது சுற்றுலாவை மீண்டும் தொடங்கு',
    },
    keywords: ['help', 'support', 'case'],
    action: { kind: 'navigate', href: '/help' },
  },
  {
    id: 'theme-cycle',
    category: 'appearance',
    labels: {
      en: 'Toggle Theme (System / Light / Dark)',
      hi: 'थीम बदलें (सिस्टम / लाइट / डार्क)',
      te: 'థీమ్ మార్చండి (సిస్టమ్ / లైట్ / డార్క్)',
      ta: 'தீம் மாற்று (கணினி / ஒளி / இருள்)',
    },
    descriptions: {
      en: 'Cycle color theme preference',
      hi: 'रंग थीम प्राथमिकता बदलें',
      te: 'రంగు థీమ్ ప్రాధాన్యతను మార్చండి',
      ta: 'வண்ணத் தீம் விருப்பத்தை சுழற்று',
    },
    keywords: ['theme', 'dark', 'light', 'system', 'mode', 'appearance'],
    action: { kind: 'theme-cycle' },
  },
  {
    id: 'theme-light',
    category: 'appearance',
    labels: {
      en: 'Use Light Theme',
      hi: 'लाइट थीम चुनें',
      te: 'లైట్ థీమ్ ఉపయోగించండి',
      ta: 'ஒளி தீம் பயன்படுத்து',
    },
    descriptions: {
      en: 'Set appearance to Light mode',
      hi: 'दिखावट को लाइट मोड पर सेट करें',
      te: 'రూపాన్ని లైట్ మోడ్‌కు సెట్ చేయండి',
      ta: 'தோற்றத்தை ஒளி பயன்முறைக்கு அமை',
    },
    keywords: ['theme', 'light', 'bright'],
    action: { kind: 'theme-set', mode: 'light' },
  },
  {
    id: 'theme-dark',
    category: 'appearance',
    labels: {
      en: 'Use Dark Theme',
      hi: 'डार्क थीम चुनें',
      te: 'డార్క్ థీమ్ ఉపయోగించండి',
      ta: 'இருள் தீம் பயன்படுத்து',
    },
    descriptions: {
      en: 'Set appearance to Dark mode',
      hi: 'दिखावट को डार्क मोड पर सेट करें',
      te: 'రూపాన్ని డార్క్ మోడ్‌కు సెట్ చేయండి',
      ta: 'தோற்றத்தை இருள் பயன்முறைக்கு அமை',
    },
    keywords: ['theme', 'dark', 'night'],
    action: { kind: 'theme-set', mode: 'dark' },
  },
  {
    id: 'locale-en',
    category: 'locale',
    labels: {
      en: 'Switch Language: English',
      hi: 'भाषा बदलें: English',
      te: 'భాష మార్చండి: English',
      ta: 'மொழி மாற்று: English',
    },
    descriptions: {
      en: 'Display interface in English',
      hi: 'इंटरफ़ेस अंग्रेज़ी में दिखाएँ',
      te: 'ఇంటర్‌ఫేస్‌ను ఇంగ్లీష్‌లో చూపండి',
      ta: 'இடைமுகத்தை ஆங்கிலத்தில் காட்டு',
    },
    keywords: ['language', 'locale', 'english', 'en'],
    action: { kind: 'locale', locale: 'en' },
  },
  {
    id: 'locale-hi',
    category: 'locale',
    labels: {
      en: 'Switch Language: हिन्दी (Hindi)',
      hi: 'भाषा बदलें: हिन्दी',
      te: 'భాష మార్చండి: हिन्दी (Hindi)',
      ta: 'மொழி மாற்று: हिन्दी (Hindi)',
    },
    descriptions: {
      en: 'Display interface in Hindi',
      hi: 'इंटरफ़ेस हिन्दी में दिखाएँ',
      te: 'ఇంటర్‌ఫేస్‌ను హిందీలో చూపండి',
      ta: 'இடைமுகத்தை இந்தியில் காட்டு',
    },
    keywords: ['language', 'locale', 'hindi', 'hi', 'हिन्दी'],
    action: { kind: 'locale', locale: 'hi' },
  },
  {
    id: 'locale-te',
    category: 'locale',
    labels: {
      en: 'Switch Language: తెలుగు (Telugu)',
      hi: 'भाषा बदलें: తెలుగు (Telugu)',
      te: 'భాష మార్చండి: తెలుగు',
      ta: 'மொழி மாற்று: తెలుగు (Telugu)',
    },
    descriptions: {
      en: 'Display interface in Telugu',
      hi: 'इंटरफ़ेस तेलुगु में दिखाएँ',
      te: 'ఇంటర్‌ఫేస్‌ను తెలుగులో చూపండి',
      ta: 'இடைமுகத்தைத் தெலுங்கில் காட்டு',
    },
    keywords: ['language', 'locale', 'telugu', 'te', 'తెలుగు'],
    action: { kind: 'locale', locale: 'te' },
  },
  {
    id: 'locale-ta',
    category: 'locale',
    labels: {
      en: 'Switch Language: தமிழ் (Tamil)',
      hi: 'भाषा बदलें: தமிழ் (Tamil)',
      te: 'భాష మార్చండి: தமிழ் (Tamil)',
      ta: 'மொழி மாற்று: தமிழ்',
    },
    descriptions: {
      en: 'Display interface in Tamil',
      hi: 'इंटरफ़ेस तमिल में दिखाएँ',
      te: 'ఇంటర్‌ఫేస్‌ను తమిళంలో చూపండి',
      ta: 'இடைமுகத்தைத் தமிழில் காட்டு',
    },
    keywords: ['language', 'locale', 'tamil', 'ta', 'தமிழ்'],
    action: { kind: 'locale', locale: 'ta' },
  },
  {
    id: 'help-restart-tour',
    category: 'help',
    labels: {
      en: 'Restart Onboarding Tour & Checklist',
      hi: 'ऑनबोर्डिंग टूर व चेकलिस्ट पुनः शुरू करें',
      te: 'ఆన్‌బోర్డింగ్ టూర్ & చెక్‌లిస్ట్ మళ్లీ ప్రారంభించండి',
      ta: 'வழிகாட்டி சுற்றுலா & சரிபார்ப்பு பட்டியலை மீண்டும் தொடங்கு',
    },
    descriptions: {
      en: 'Replay interactive spotlight steps and setup checklist',
      hi: 'इंटरैक्टिव स्पॉटलाइट चरण और सेटअप चेकलिस्ट फिर से चलाएँ',
      te: 'ఇంటరాక్టివ్ స్పాట్‌లైట్ దశలు మరియు సెటప్ చెక్‌లిస్ట్ మళ్లీ చూడండి',
      ta: 'ஊடாடும் வழிகாட்டி படிகள் மற்றும் அமைப்பு பட்டியலை மீண்டும் இயக்கு',
    },
    keywords: ['tour', 'onboarding', 'checklist', 'coachmark', 'walkthrough', 'restart'],
    requiresReady: true,
    action: { kind: 'restart-tour' },
  },
  {
    id: 'help-shortcuts',
    category: 'help',
    labels: {
      en: 'Show Keyboard Shortcuts',
      hi: 'कीबोर्ड शॉर्टकट दिखाएँ',
      te: 'కీబోర్డ్ షార్ట్‌కట్‌లు చూపండి',
      ta: 'விசைப்பலகை குறுக்குவழிகளைக் காட்டு',
    },
    descriptions: {
      en: 'Open the keyboard shortcuts reference overlay',
      hi: 'कीबोर्ड शॉर्टकट संदर्भ ओवरले खोलें',
      te: 'కీబోర్డ్ షార్ట్‌కట్ సూచన ఓవర్‌లే తెరవండి',
      ta: 'விசைப்பலகை குறுக்குவழி குறிப்பைத் திற',
    },
    keywords: ['shortcuts', 'keyboard', 'keys', 'hotkeys', '?'],
    shortcut: '?',
    action: { kind: 'shortcuts' },
  },
];

export function filterCommands(
  commands: readonly PaletteCommand[],
  query: string,
  isReady: boolean,
): PaletteCommand[] {
  const eligible = commands.filter((cmd) => !cmd.requiresReady || isReady);
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return eligible;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return eligible.filter((cmd) => {
    const haystack = [
      cmd.id,
      cmd.category,
      ...Object.values(cmd.labels),
      ...Object.values(cmd.descriptions),
      ...cmd.keywords,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EDITABLE_ROLES = new Set(['textbox', 'searchbox']);

export function isEditableTarget(
  target: EditableTargetLike | EventTarget | null | undefined,
): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as EditableTargetLike;

  if (el.isContentEditable === true) return true;

  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }

  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable');
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') {
      return true;
    }
    const role = el.getAttribute('role');
    if (role && EDITABLE_ROLES.has(role.toLowerCase())) {
      return true;
    }
  }

  return false;
}
