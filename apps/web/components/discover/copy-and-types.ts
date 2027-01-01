import type { Locale } from '../../lib/i18n';

export type DiscoverTab = 'search' | 'packs' | 'collections' | 'feeds' | 'safelink';
export type SearchScopeType = 'all' | 'posts' | 'articles' | 'packs' | 'profiles' | 'opportunities';

export interface TrendEntry {
  tag: string;
  distinctAuthors: number;
  itemCount: number;
}

export interface StarterPackSummary {
  id: string;
  creatorId: string;
  creatorHandle: string | null;
  creatorStageName: string | null;
  slug: string;
  title: string;
  description: string;
  memberCount: number;
  bulkFollowCount: number;
  feedIds: string[];
  createdAt: string;
}

export interface CollectionSummary {
  id: string;
  ownerId: string;
  ownerHandle: string | null;
  ownerStageName: string | null;
  slug: string | null;
  title: string;
  description: string;
  visibility: 'public' | 'unlisted' | 'private';
  itemKind: string;
  itemCount: number;
  createdAt: string;
}

export interface FeedConfigRecord {
  id: string;
  accountId: string;
  creatorHandle: string | null;
  creatorStageName: string | null;
  name: string;
  slug: string | null;
  description: string;
  targetingBucket: string;
  chronologicalOnly: boolean;
  isPublic: boolean;
  isDefault: boolean;
  lookbackHours: number;
  recencyWeight: number;
  tagWeight: number;
  followWeight: number;
  ftsWeight: number;
  diversityWeight: number;
  includeTags: string[];
  excludeTags: string[];
  languages: string[];
  archived: boolean;
}

export interface SearchResponse {
  query: string;
  type: SearchScopeType;
  posts: Array<Record<string, unknown>>;
  articles: Array<Record<string, unknown>>;
  starterPacks: StarterPackSummary[];
  profiles: Array<Record<string, unknown>>;
  opportunities: Array<Record<string, unknown>>;
  nextCursor: string | null;
}

export interface SafeLinkRuleRecord {
  id: number;
  eventType: string;
  url: string;
  pattern: string;
  action: string;
  reason: string;
  createdAt: string;
}

export interface AccountLookupOption {
  accountId: string;
  handle: string;
  stageName: string | null;
}

export interface DraftCollectionItem {
  type: 'post' | 'article' | 'opportunity' | 'profile';
  id: string;
  label: string;
  subtitle: string;
}

export const SEARCH_OPERATORS = [
  { key: 'from:', example: 'from:handle', desc: 'Creator handle' },
  { key: 'tag:', example: 'tag:sound', desc: 'Tag or #hashtag' },
  { key: 'has:media', example: 'has:media', desc: 'Posts/articles with media' },
  { key: 'lang:', example: 'lang:en', desc: 'Language code' },
  { key: 'since:', example: 'since:2026-01-01', desc: 'Start date' },
  { key: 'until:', example: 'until:2026-12-31', desc: 'End date' },
];

export function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export const DISCOVER_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    communityFeed: string;
    tabSearch: string;
    tabPacks: string;
    tabCollections: string;
    tabFeeds: string;
    tabSafelink: string;
    searchOpsLabel: string;
    searchOpsHint: string;
    scopeLabel: string;
    scopeAll: string;
    scopePosts: string;
    scopeArticles: string;
    scopePacks: string;
    scopeProfiles: string;
    scopeOpps: string;
    searchBtn: string;
    clearBtn: string;
    searchingMsg: string;
    postsHeading: string;
    openThreadBtn: string;
    articlesHeading: string;
    packsHeading: string;
    membersSuffix: string;
    openPackBtn: string;
    creatorsHeading: string;
    roleCallsHeading: string;
    viewRoleCallsBtn: string;
    noSearchResults: string;
    loadMoreBtn: string;
    trendingTagsHeading: string;
    trendingTagsHint: string;
    loadingTrends: string;
    noTrends: string;
    authorSingular: string;
    authorPlural: string;
    allPacksTab: string;
    myPacksTab: string;
    filterPacksLabel: string;
    filterPacksPlaceholder: string;
    loadingPacks: string;
    noPacks: string;
    creatorsSuffix: string;
    bulkFollowsSuffix: string;
    openPackQrBtn: string;
    followAllBtn: string;
    createPackHeading: string;
    titleLabel: string;
    slugOptLabel: string;
    descriptionLabel: string;
    addCreatorsLabel: string;
    addCreatorsHint: string;
    addCreatorsPlaceholder: string;
    addedText: string;
    addChipText: string;
    includeFeedsLabel: string;
    savePackBtn: string;
    signInPackPrompt: string;
    signInBtn: string;
    publicColsTab: string;
    myColsTab: string;
    loadingCols: string;
    noCols: string;
    itemsSuffix: string;
    openColBtn: string;
    createColHeading: string;
    visibilityLabel: string;
    visPublicOpt: string;
    visUnlistedOpt: string;
    visPrivateOpt: string;
    itemKindLabel: string;
    kindMixed: string;
    kindPost: string;
    kindArticle: string;
    kindProfile: string;
    kindOpp: string;
    saveColBtn: string;
    preselectItemsLabel: string;
    itemTypeLabel: string;
    optCreatorHandle: string;
    optRoleCall: string;
    searchItemLabel: string;
    searchItemPlaceholder: string;
    findItemsBtn: string;
    signInColPrompt: string;
    customFeedsHeading: string;
    customFeedsHint: string;
    activeFeedLabel: string;
    defaultFeedOpt: string;
    ftsFilterLabel: string;
    ftsFilterPlaceholder: string;
    chronologicalBadge: string;
    ftsRankedBadge: string;
    runFeedBtn: string;
    runningFeedMsg: string;
    noFeedItems: string;
    openPrefix: string;
    scorePrefix: string;
    createFeedHeading: string;
    feedNameLabel: string;
    targetingBucketLabel: string;
    bucketAll: string;
    bucketNew: string;
    bucketCasual: string;
    bucketActive: string;
    bucketPower: string;
    bucketDigest: string;
    chronoOnlyLabel: string;
    publicShareLabel: string;
    lookbackLabel: string;
    ftsWeightLabel: string;
    recencyWeightLabel: string;
    followWeightLabel: string;
    tagWeightLabel: string;
    diversityWeightLabel: string;
    includeTagsLabel: string;
    excludeTagsLabel: string;
    languagesLabel: string;
    saveFeedBtn: string;
    signInFeedPrompt: string;
    safelinkCheckerHeading: string;
    safelinkCheckerHint: string;
    destUrlLabel: string;
    checkUrlBtn: string;
    verdictPrefix: string;
    shortLinkHeading: string;
    shortLinkHint: string;
    targetUrlLabel: string;
    customSlugOptLabel: string;
    linkTypeLabel: string;
    linkExternal: string;
    linkPack: string;
    linkCol: string;
    linkPost: string;
    linkArticle: string;
    createShortLinkBtn: string;
    signInLinkBtn: string;
    createdPrefix: string;
    openInterstitialBtn: string;
    hideAvatarLabel: string;
    hideAvatarHint: string;
    govRulesHeading: string;
    cursorPrefix: string;
    checkingGovRules: string;
    govRulesGrantHint: string;
    eventLabel: string;
    patternLabel: string;
    actionLabel: string;
    domainOrUrlLabel: string;
    reasonLabel: string;
    recordRuleBtn: string;
    colId: string;
    colEvent: string;
    colPattern: string;
    colAction: string;
    colTarget: string;
    colReason: string;
  }
> = {
  en: {
    eyebrow: 'Discovery · Starter Packs, Collections, Custom Feeds & SafeLink',
    heading: 'Discover creators & curated work',
    lead: 'Operator-powered search, trending craft tags, atomic starter packs, curated collections, ADR-009 FTS custom feeds, and SafeLink checks.',
    communityFeed: 'Community feed',
    tabSearch: 'Search & Trends',
    tabPacks: 'Starter Packs',
    tabCollections: 'Collections',
    tabFeeds: 'Custom Feeds',
    tabSafelink: 'SafeLink',
    searchOpsLabel: 'Search with operators',
    searchOpsHint: 'Supported: from:@handle, tag:topic, has:media, lang:en, since:YYYY-MM-DD, until:YYYY-MM-DD',
    scopeLabel: 'Scope',
    scopeAll: 'Everything',
    scopePosts: 'Posts',
    scopeArticles: 'Articles',
    scopePacks: 'Starter packs',
    scopeProfiles: 'Creators',
    scopeOpps: 'Role calls',
    searchBtn: 'Search',
    clearBtn: 'Clear',
    searchingMsg: 'Searching…',
    postsHeading: 'Posts',
    openThreadBtn: 'Open thread',
    articlesHeading: 'Articles',
    packsHeading: 'Starter packs',
    membersSuffix: 'members',
    openPackBtn: 'Open pack',
    creatorsHeading: 'Creators',
    roleCallsHeading: 'Role calls',
    viewRoleCallsBtn: 'View role calls',
    noSearchResults: 'No visible results matched that query. Try removing an operator or choosing a trending tag.',
    loadMoreBtn: 'Load more results',
    trendingTagsHeading: 'Trending tags',
    trendingTagsHint: 'Ranked by distinct non-blocked creators over the past 7 days.',
    loadingTrends: 'Loading trends…',
    noTrends: 'No trending tags yet.',
    authorSingular: 'author',
    authorPlural: 'authors',
    allPacksTab: 'All starter packs',
    myPacksTab: 'My packs',
    filterPacksLabel: 'Filter starter packs',
    filterPacksPlaceholder: 'Filter packs…',
    loadingPacks: 'Loading starter packs…',
    noPacks: 'No starter packs found yet.',
    creatorsSuffix: 'creators',
    bulkFollowsSuffix: 'bulk follows',
    openPackQrBtn: 'Open pack & QR',
    followAllBtn: 'Follow all',
    createPackHeading: 'Create starter pack',
    titleLabel: 'Title',
    slugOptLabel: 'Slug (optional)',
    descriptionLabel: 'Description',
    addCreatorsLabel: 'Add creators by @handle',
    addCreatorsHint: 'Search active creator profiles by @handle or stage name.',
    addCreatorsPlaceholder: 'Type @handle or name…',
    addedText: 'Added',
    addChipText: '+ Add',
    includeFeedsLabel: 'Include custom feeds (up to 5)',
    savePackBtn: 'Save starter pack',
    signInPackPrompt: 'Sign in to create a starter pack or follow all members.',
    signInBtn: 'Sign in',
    publicColsTab: 'Public collections',
    myColsTab: 'My collections',
    loadingCols: 'Loading collections…',
    noCols: 'No collections available yet.',
    itemsSuffix: 'items',
    openColBtn: 'Open collection',
    createColHeading: 'Create collection',
    visibilityLabel: 'Visibility',
    visPublicOpt: 'Public (listed)',
    visUnlistedOpt: 'Unlisted (direct link)',
    visPrivateOpt: 'Private (only you)',
    itemKindLabel: 'Item kind',
    kindMixed: 'Mixed',
    kindPost: 'Posts',
    kindArticle: 'Articles',
    kindProfile: 'Creators',
    kindOpp: 'Opportunities',
    saveColBtn: 'Save collection',
    preselectItemsLabel: 'Pre-select items by title or @handle',
    itemTypeLabel: 'Item type',
    optCreatorHandle: 'Creator (@handle)',
    optRoleCall: 'Role call',
    searchItemLabel: 'Search item',
    searchItemPlaceholder: 'Search by title or @handle…',
    findItemsBtn: 'Find items',
    signInColPrompt: 'Sign in to create or manage curated collections.',
    customFeedsHeading: 'Custom feeds (ADR-009 FTS-first)',
    customFeedsHint: 'Deterministic PostgreSQL FTS + recency, follow, tag, and author-diversity scoring.',
    activeFeedLabel: 'Active feed configuration',
    defaultFeedOpt: 'Default discovery feed',
    ftsFilterLabel: 'Optional FTS keyword filter',
    ftsFilterPlaceholder: 'Filter ranked posts & articles…',
    chronologicalBadge: 'Chronological',
    ftsRankedBadge: 'FTS Ranked',
    runFeedBtn: 'Run feed',
    runningFeedMsg: 'Running custom feed…',
    noFeedItems: 'No posts or articles matched this custom feed.',
    openPrefix: 'Open',
    scorePrefix: 'Score:',
    createFeedHeading: 'Create custom feed',
    feedNameLabel: 'Feed name',
    targetingBucketLabel: 'Targeting bucket',
    bucketAll: 'All members',
    bucketNew: 'New creators',
    bucketCasual: 'Casual readers',
    bucketActive: 'Active collaborators',
    bucketPower: 'Power users',
    bucketDigest: 'Digest',
    chronoOnlyLabel: 'Chronological only',
    publicShareLabel: 'Publicly shareable',
    lookbackLabel: 'Lookback (hrs)',
    ftsWeightLabel: 'FTS weight',
    recencyWeightLabel: 'Recency weight',
    followWeightLabel: 'Follow weight',
    tagWeightLabel: 'Tag weight',
    diversityWeightLabel: 'Diversity weight',
    includeTagsLabel: 'Include tags (comma-separated)',
    excludeTagsLabel: 'Exclude tags (comma-separated)',
    languagesLabel: 'Languages (comma-separated)',
    saveFeedBtn: 'Save custom feed',
    signInFeedPrompt: 'Sign in to create or customize feed configurations.',
    safelinkCheckerHeading: 'SafeLink URL checker',
    safelinkCheckerHint: 'Checks URLs against SSRF private-network guards and DB-backed SafeLink rules without exposing rule lists.',
    destUrlLabel: 'Destination URL',
    checkUrlBtn: 'Check URL safety',
    verdictPrefix: 'Verdict:',
    shortLinkHeading: 'Create /l/[slug] short link',
    shortLinkHint: 'Generates an SSRF-validated short link that always shows a SafeLink confirmation or warning interstitial.',
    targetUrlLabel: 'Target URL',
    customSlugOptLabel: 'Custom slug (optional)',
    linkTypeLabel: 'Link type',
    linkExternal: 'External URL',
    linkPack: 'Starter pack',
    linkCol: 'Collection',
    linkPost: 'Post',
    linkArticle: 'Article',
    createShortLinkBtn: 'Create short link',
    signInLinkBtn: 'Sign in to create short links',
    createdPrefix: 'Created',
    openInterstitialBtn: 'Open interstitial',
    hideAvatarLabel: 'Hide my avatar in generated OG PNG cards',
    hideAvatarHint: 'Marks your account with a self-set sensitive avatar flag for OpenGraph cards.',
    govRulesHeading: 'Governance SafeLink rule console',
    cursorPrefix: 'Cursor:',
    checkingGovRules: 'Checking governance SafeLink access…',
    govRulesGrantHint: 'SafeLink rule management requires an active governance operator grant and fresh MFA step-up.',
    eventLabel: 'Event',
    patternLabel: 'Pattern',
    actionLabel: 'Action',
    domainOrUrlLabel: 'Domain or URL',
    reasonLabel: 'Reason',
    recordRuleBtn: 'Record SafeLink rule',
    colId: 'ID',
    colEvent: 'Event',
    colPattern: 'Pattern',
    colAction: 'Action',
    colTarget: 'Target',
    colReason: 'Reason',
  },
  hi: {
    eyebrow: 'डिस्कवर · स्टार्टर पैक्स, संग्रह, कस्टम फ़ीड्स व SafeLink',
    heading: 'क्रिएटर्स व क्यूरेटेड कार्य खोजें',
    lead: 'ऑपरेटर खोज, ट्रेंडिंग शिल्प टैग, स्टार्टर पैक्स, संग्रह, ADR-009 FTS कस्टम फ़ीड्स और SafeLink जाँच।',
    communityFeed: 'कम्युनिटी फ़ीड',
    tabSearch: 'खोजें व ट्रेंड्स',
    tabPacks: 'स्टार्टर पैक्स',
    tabCollections: 'संग्रह',
    tabFeeds: 'कस्टम फ़ीड्स',
    tabSafelink: 'SafeLink',
    searchOpsLabel: 'ऑपरेटर से खोजें',
    searchOpsHint: 'समर्थित: from:@handle, tag:topic, has:media, lang:en, since:YYYY-MM-DD, until:YYYY-MM-DD',
    scopeLabel: 'दायरा',
    scopeAll: 'सभी',
    scopePosts: 'पोस्ट्स',
    scopeArticles: 'लेख',
    scopePacks: 'स्टार्टर पैक्स',
    scopeProfiles: 'क्रिएटर्स',
    scopeOpps: 'रोल कॉल्स',
    searchBtn: 'खोजें',
    clearBtn: 'साफ़ करें',
    searchingMsg: 'खोज रहे हैं…',
    postsHeading: 'पोस्ट्स',
    openThreadBtn: 'थ्रेड खोलें',
    articlesHeading: 'लेख',
    packsHeading: 'स्टार्टर पैक्स',
    membersSuffix: 'सदस्य',
    openPackBtn: 'पैक खोलें',
    creatorsHeading: 'क्रिएटर्स',
    roleCallsHeading: 'रोल कॉल्स',
    viewRoleCallsBtn: 'रोल कॉल्स देखें',
    noSearchResults: 'इस क्वेरी से कोई परिणाम नहीं मिला। कोई ऑपरेटर हटाकर या ट्रेंडिंग टैग चुनकर देखें।',
    loadMoreBtn: 'और परिणाम लोड करें',
    trendingTagsHeading: 'ट्रेंडिंग टैग्स',
    trendingTagsHint: 'पिछले 7 दिनों में अलग-अलग क्रिएटर्स के आधार पर रैंक।',
    loadingTrends: 'ट्रेंड्स लोड हो रहे हैं…',
    noTrends: 'अभी कोई ट्रेंडिंग टैग नहीं है।',
    authorSingular: 'लेखक',
    authorPlural: 'लेखक',
    allPacksTab: 'सभी स्टार्टर पैक्स',
    myPacksTab: 'मेरे पैक्स',
    filterPacksLabel: 'स्टार्टर पैक्स फ़िल्टर करें',
    filterPacksPlaceholder: 'पैक्स फ़िल्टर करें…',
    loadingPacks: 'स्टार्टर पैक्स लोड हो रहे हैं…',
    noPacks: 'अभी तक कोई स्टार्टर पैक नहीं मिला।',
    creatorsSuffix: 'क्रिएटर्स',
    bulkFollowsSuffix: 'बल्क फ़ॉलो',
    openPackQrBtn: 'पैक व QR खोलें',
    followAllBtn: 'सभी को फ़ॉलो करें',
    createPackHeading: 'स्टार्टर पैक बनाएँ',
    titleLabel: 'शीर्षक',
    slugOptLabel: 'स्लग (वैकल्पिक)',
    descriptionLabel: 'विवरण',
    addCreatorsLabel: '@हैंडल से क्रिएटर्स जोड़ें',
    addCreatorsHint: '@हैंडल या स्टेज नाम से सक्रिय क्रिएटर प्रोफ़ाइल खोजें।',
    addCreatorsPlaceholder: '@हैंडल या नाम लिखें…',
    addedText: 'जोड़ा गया',
    addChipText: '+ जोड़ें',
    includeFeedsLabel: 'कस्टम फ़ीड्स शामिल करें (अधिकतम 5)',
    savePackBtn: 'स्टार्टर पैक सहेजें',
    signInPackPrompt: 'स्टार्टर पैक बनाने या सभी को फ़ॉलो करने के लिए साइन इन करें।',
    signInBtn: 'साइन इन',
    publicColsTab: 'सार्वजनिक संग्रह',
    myColsTab: 'मेरे संग्रह',
    loadingCols: 'संग्रह लोड हो रहे हैं…',
    noCols: 'अभी कोई संग्रह उपलब्ध नहीं है।',
    itemsSuffix: 'आइटम',
    openColBtn: 'संग्रह खोलें',
    createColHeading: 'संग्रह बनाएँ',
    visibilityLabel: 'दृश्यता',
    visPublicOpt: 'सार्वजनिक (सूचीबद्ध)',
    visUnlistedOpt: 'असूचीबद्ध (सीधा लिंक)',
    visPrivateOpt: 'निजी (केवल आप)',
    itemKindLabel: 'आइटम प्रकार',
    kindMixed: 'मिश्रित',
    kindPost: 'पोस्ट्स',
    kindArticle: 'लेख',
    kindProfile: 'क्रिएटर्स',
    kindOpp: 'अवसर',
    saveColBtn: 'संग्रह सहेजें',
    preselectItemsLabel: 'शीर्षक या @हैंडल से आइटम चुनें',
    itemTypeLabel: 'आइटम प्रकार',
    optCreatorHandle: 'क्रिएटर (@हैंडल)',
    optRoleCall: 'रोल कॉल',
    searchItemLabel: 'आइटम खोजें',
    searchItemPlaceholder: 'शीर्षक या @हैंडल से खोजें…',
    findItemsBtn: 'आइटम खोजें',
    signInColPrompt: 'क्यूरेटेड संग्रह बनाने या प्रबंधित करने के लिए साइन इन करें।',
    customFeedsHeading: 'कस्टम फ़ीड्स (ADR-009 FTS-प्रथम)',
    customFeedsHint: 'नियतात्मक PostgreSQL FTS + नवीनता, फ़ॉलो, टैग और विविधता स्कोरिंग।',
    activeFeedLabel: 'सक्रिय फ़ीड कॉन्फ़िगरेशन',
    defaultFeedOpt: 'डिफ़ॉल्ट डिस्कवरी फ़ीड',
    ftsFilterLabel: 'वैकल्पिक FTS कीवर्ड फ़िल्टर',
    ftsFilterPlaceholder: 'रैंक की गई पोस्ट व लेख फ़िल्टर करें…',
    chronologicalBadge: 'कालानुक्रमिक',
    ftsRankedBadge: 'FTS रैंक्ड',
    runFeedBtn: 'फ़ीड चलाएँ',
    runningFeedMsg: 'कस्टम फ़ीड चल रहा है…',
    noFeedItems: 'इस कस्टम फ़ीड से कोई पोस्ट या लेख मेल नहीं खाया।',
    openPrefix: 'खोलें:',
    scorePrefix: 'स्कोर:',
    createFeedHeading: 'कस्टम फ़ीड बनाएँ',
    feedNameLabel: 'फ़ीड नाम',
    targetingBucketLabel: 'लक्ष्य समूह',
    bucketAll: 'सभी सदस्य',
    bucketNew: 'नए क्रिएटर्स',
    bucketCasual: 'सामान्य पाठक',
    bucketActive: 'सक्रिय सहयोगी',
    bucketPower: 'पावर उपयोगकर्ता',
    bucketDigest: 'सारांश (डाइजेस्ट)',
    chronoOnlyLabel: 'केवल कालानुक्रमिक',
    publicShareLabel: 'सार्वजनिक रूप से साझा करने योग्य',
    lookbackLabel: 'लुकबैक (घंटे)',
    ftsWeightLabel: 'FTS भार',
    recencyWeightLabel: 'नवीनता भार',
    followWeightLabel: 'फ़ॉलो भार',
    tagWeightLabel: 'टैग भार',
    diversityWeightLabel: 'विविधता भार',
    includeTagsLabel: 'टैग शामिल करें (अल्पविराम से अलग)',
    excludeTagsLabel: 'टैग हटाएँ (अल्पविराम से अलग)',
    languagesLabel: 'भाषाएँ (अल्पविराम से अलग)',
    saveFeedBtn: 'कस्टम फ़ीड सहेजें',
    signInFeedPrompt: 'फ़ीड कॉन्फ़िगरेशन बनाने या बदलने के लिए साइन इन करें।',
    safelinkCheckerHeading: 'SafeLink URL जाँचकर्ता',
    safelinkCheckerHint: 'नियम सूची उजागर किए बिना SSRF और SafeLink नियमों के विरुद्ध URL जाँचता है।',
    destUrlLabel: 'गंतव्य URL',
    checkUrlBtn: 'URL सुरक्षा जाँचें',
    verdictPrefix: 'निर्णय:',
    shortLinkHeading: '/l/[slug] शॉर्ट लिंक बनाएँ',
    shortLinkHint: 'एक SSRF-सत्यापित शॉर्ट लिंक बनाता है जो हमेशा SafeLink मध्यवर्ती पृष्ठ दिखाता है।',
    targetUrlLabel: 'लक्ष्य URL',
    customSlugOptLabel: 'कस्टम स्लग (वैकल्पिक)',
    linkTypeLabel: 'लिंक प्रकार',
    linkExternal: 'बाहरी URL',
    linkPack: 'स्टार्टर पैक',
    linkCol: 'संग्रह',
    linkPost: 'पोस्ट',
    linkArticle: 'लेख',
    createShortLinkBtn: 'शॉर्ट लिंक बनाएँ',
    signInLinkBtn: 'शॉर्ट लिंक बनाने के लिए साइन इन करें',
    createdPrefix: 'निर्मित',
    openInterstitialBtn: 'मध्यवर्ती पृष्ठ खोलें',
    hideAvatarLabel: 'निर्मित OG PNG कार्ड्स में मेरा अवतार छिपाएँ',
    hideAvatarHint: 'OpenGraph कार्ड्स के लिए आपके खाते पर संवेदनशील अवतार फ़्लैग सेट करता है।',
    govRulesHeading: 'गवर्नेंस SafeLink नियम कंसोल',
    cursorPrefix: 'कर्सर:',
    checkingGovRules: 'गवर्नेंस SafeLink पहुँच की जाँच हो रही है…',
    govRulesGrantHint: 'SafeLink नियम प्रबंधन के लिए सक्रिय गवर्नेंस अनुमति और ताज़ा MFA आवश्यक है।',
    eventLabel: 'इवेंट',
    patternLabel: 'पैटर्न',
    actionLabel: 'कार्रवाई',
    domainOrUrlLabel: 'डोमेन या URL',
    reasonLabel: 'कारण',
    recordRuleBtn: 'SafeLink नियम दर्ज करें',
    colId: 'ID',
    colEvent: 'इवेंट',
    colPattern: 'पैटर्न',
    colAction: 'कार्रवाई',
    colTarget: 'लक्ष्य',
    colReason: 'कारण',
  },
  te: {
    eyebrow: 'డిస్కవర్ · స్టార్టర్ ప్యాక్స్, సేకరణలు, కస్టమ్ ఫీడ్స్ & SafeLink',
    heading: 'క్రియేటర్లు & క్యూరేటెడ్ పనిని కనుగొనండి',
    lead: 'ఆపరేటర్ శోధన, ట్రెండింగ్ క్రాఫ్ట్ ట్యాగ్‌లు, స్టార్టర్ ప్యాక్స్, సేకరణలు మరియు SafeLink తనిఖీలు.',
    communityFeed: 'కమ్యూనిటీ ఫీడ్',
    tabSearch: 'శోధన & ట్రెండ్స్',
    tabPacks: 'స్టార్టర్ ప్యాక్స్',
    tabCollections: 'సేకరణలు',
    tabFeeds: 'కస్టమ్ ఫీడ్స్',
    tabSafelink: 'SafeLink',
    searchOpsLabel: 'ఆపరేటర్లతో వెతకండి',
    searchOpsHint: 'మద్దతు: from:@handle, tag:topic, has:media, lang:en, since:YYYY-MM-DD, until:YYYY-MM-DD',
    scopeLabel: 'పరిధి',
    scopeAll: 'అన్నీ',
    scopePosts: 'పోస్టులు',
    scopeArticles: 'వ్యాసాలు',
    scopePacks: 'స్టార్టర్ ప్యాక్స్',
    scopeProfiles: 'క్రియేటర్లు',
    scopeOpps: 'రోల్ కాల్స్',
    searchBtn: 'వెతకండి',
    clearBtn: 'క్లియర్',
    searchingMsg: 'వెతుకుతోంది…',
    postsHeading: 'పోస్టులు',
    openThreadBtn: 'థ్రెడ్ తెరవండి',
    articlesHeading: 'వ్యాసాలు',
    packsHeading: 'స్టార్టర్ ప్యాక్స్',
    membersSuffix: 'సభ్యులు',
    openPackBtn: 'ప్యాక్ తెరవండి',
    creatorsHeading: 'క్రియేటర్లు',
    roleCallsHeading: 'రోల్ కాల్స్',
    viewRoleCallsBtn: 'రోల్ కాల్స్ చూడండి',
    noSearchResults: 'ఈ ప్రశ్నకు సరిపోయే ఫలితాలు లేవు. ఆపరేటర్‌ను తీసివేసి లేదా ట్రెండింగ్ ట్యాగ్ ఎంచుకుని ప్రయత్నించండి.',
    loadMoreBtn: 'మరిన్ని ఫలితాలు లోడ్ చేయండి',
    trendingTagsHeading: 'ట్రెండింగ్ ట్యాగ్‌లు',
    trendingTagsHint: 'గత 7 రోజుల్లో విభిన్న క్రియేటర్ల ఆధారంగా ర్యాంక్ చేయబడింది.',
    loadingTrends: 'ట్రెండ్స్ లోడ్ అవుతున్నాయి…',
    noTrends: 'ఇంకా ట్రెండింగ్ ట్యాగ్‌లు లేవు.',
    authorSingular: 'రచయిత',
    authorPlural: 'రచయితలు',
    allPacksTab: 'అన్ని స్టార్టర్ ప్యాక్స్',
    myPacksTab: 'నా ప్యాక్స్',
    filterPacksLabel: 'స్టార్టర్ ప్యాక్స్ ఫిల్టర్ చేయండి',
    filterPacksPlaceholder: 'ప్యాక్స్ ఫిల్టర్ చేయండి…',
    loadingPacks: 'స్టార్టర్ ప్యాక్స్ లోడ్ అవుతున్నాయి…',
    noPacks: 'ఇంకా స్టార్టర్ ప్యాక్స్ కనుగొనబడలేదు.',
    creatorsSuffix: 'క్రియేటర్లు',
    bulkFollowsSuffix: 'బల్క్ ఫాలోలు',
    openPackQrBtn: 'ప్యాక్ & QR తెరవండి',
    followAllBtn: 'అందరినీ ఫాలో చేయండి',
    createPackHeading: 'స్టార్టర్ ప్యాక్ సృష్టించండి',
    titleLabel: 'శీర్షిక',
    slugOptLabel: 'స్లగ్ (ఐచ్ఛికం)',
    descriptionLabel: 'వివరణ',
    addCreatorsLabel: '@హ్యాండిల్ ద్వారా క్రియేటర్లను జోడించండి',
    addCreatorsHint: '@హ్యాండిల్ లేదా స్టేజ్ పేరుతో క్రియాశీల క్రియేటర్ ప్రొఫైల్‌లను వెతకండి.',
    addCreatorsPlaceholder: '@హ్యాండిల్ లేదా పేరు టైప్ చేయండి…',
    addedText: 'జోడించబడింది',
    addChipText: '+ జోడించు',
    includeFeedsLabel: 'కస్టమ్ ఫీడ్స్ చేర్చండి (గరిష్టంగా 5)',
    savePackBtn: 'స్టార్టర్ ప్యాక్ సేవ్ చేయండి',
    signInPackPrompt: 'స్టార్టర్ ప్యాక్ సృష్టించడానికి లేదా అందరినీ ఫాలో చేయడానికి సైన్ ఇన్ చేయండి.',
    signInBtn: 'సైన్ ఇన్',
    publicColsTab: 'పబ్లిక్ సేకరణలు',
    myColsTab: 'నా సేకరణలు',
    loadingCols: 'సేకరణలు లోడ్ అవుతున్నాయి…',
    noCols: 'ఇంకా సేకరణలు అందుబాటులో లేవు.',
    itemsSuffix: 'అంశాలు',
    openColBtn: 'సేకరణ తెరవండి',
    createColHeading: 'సేకరణ సృష్టించండి',
    visibilityLabel: 'దృశ్యమానత',
    visPublicOpt: 'బహిరంగం (జాబితాలో)',
    visUnlistedOpt: 'అన్‌లిస్టెడ్ (నేరుగా లింక్)',
    visPrivateOpt: 'ప్రైవేట్ (మీకు మాత్రమే)',
    itemKindLabel: 'అంశం రకం',
    kindMixed: 'మిశ్రమం',
    kindPost: 'పోస్టులు',
    kindArticle: 'వ్యాసాలు',
    kindProfile: 'క్రియేటర్లు',
    kindOpp: 'అవకాశాలు',
    saveColBtn: 'సేకరణ సేవ్ చేయండి',
    preselectItemsLabel: 'శీర్షిక లేదా @హ్యాండిల్ ద్వారా అంశాలను ఎంచుకోండి',
    itemTypeLabel: 'అంశం రకం',
    optCreatorHandle: 'క్రియేటర్ (@హ్యాండిల్)',
    optRoleCall: 'రోల్ కాల్',
    searchItemLabel: 'అంశాన్ని వెతకండి',
    searchItemPlaceholder: 'శీర్షిక లేదా @హ్యాండిల్ ద్వారా వెతకండి…',
    findItemsBtn: 'అంశాలను కనుగొనండి',
    signInColPrompt: 'క్యూరేటెడ్ సేకరణలను సృష్టించడానికి లేదా నిర్వహించడానికి సైన్ ఇన్ చేయండి.',
    customFeedsHeading: 'కస్టమ్ ఫీడ్స్ (ADR-009 FTS-మొదట)',
    customFeedsHint: 'నిర్ణయాత్మక PostgreSQL FTS + తాజాదనం, ఫాలో, ట్యాగ్ మరియు వైవిధ్య స్కోరింగ్.',
    activeFeedLabel: 'క్రియాశీల ఫీడ్ కాన్ఫిగరేషన్',
    defaultFeedOpt: 'డిఫాల్ట్ డిస్కవరీ ఫీడ్',
    ftsFilterLabel: 'ఐచ్ఛిక FTS కీవర్డ్ ఫిల్టర్',
    ftsFilterPlaceholder: 'ర్యాంక్ చేసిన పోస్టులు & వ్యాసాలను ఫిల్టర్ చేయండి…',
    chronologicalBadge: 'కాలక్రమానుసారం',
    ftsRankedBadge: 'FTS ర్యాంక్',
    runFeedBtn: 'ఫీడ్ అమలు చేయండి',
    runningFeedMsg: 'కస్టమ్ ఫీడ్ నడుస్తోంది…',
    noFeedItems: 'ఈ కస్టమ్ ఫీడ్‌కు పోస్టులు లేదా వ్యాసాలు సరిపోలలేదు.',
    openPrefix: 'తెరవండి:',
    scorePrefix: 'స్కోర్:',
    createFeedHeading: 'కస్టమ్ ఫీడ్ సృష్టించండి',
    feedNameLabel: 'ఫీడ్ పేరు',
    targetingBucketLabel: 'లక్ష్య విభాగం',
    bucketAll: 'అన్ని సభ్యులు',
    bucketNew: 'కొత్త క్రియేటర్లు',
    bucketCasual: 'సాధారణ పాఠకులు',
    bucketActive: 'క్రియాశీల సహకారులు',
    bucketPower: 'పవర్ వినియోగదారులు',
    bucketDigest: 'డైజెస్ట్',
    chronoOnlyLabel: 'కాలక్రమానుసారం మాత్రమే',
    publicShareLabel: 'బహిరంగంగా భాగస్వామ్యం చేయగలరు',
    lookbackLabel: 'లుక్‌బ్యాక్ (గంటలు)',
    ftsWeightLabel: 'FTS బరువు',
    recencyWeightLabel: 'తాజాదనం బరువు',
    followWeightLabel: 'ఫాలో బరువు',
    tagWeightLabel: 'ట్యాగ్ బరువు',
    diversityWeightLabel: 'వైవిధ్యం బరువు',
    includeTagsLabel: 'ట్యాగ్‌లు చేర్చండి (కామాతో వేరు చేయండి)',
    excludeTagsLabel: 'ట్యాగ్‌లు మినహాయించండి (కామాతో వేరు చేయండి)',
    languagesLabel: 'భాషలు (కామాతో వేరు చేయండి)',
    saveFeedBtn: 'కస్టమ్ ఫీడ్ సేవ్ చేయండి',
    signInFeedPrompt: 'ఫీడ్ కాన్ఫిగరేషన్లను సృష్టించడానికి సైన్ ఇన్ చేయండి.',
    safelinkCheckerHeading: 'SafeLink URL తనిఖీ',
    safelinkCheckerHint: 'నియమాల జాబితాను బయటపెట్టకుండా SSRF మరియు SafeLink నియమాలపై URLలను తనిఖీ చేస్తుంది.',
    destUrlLabel: 'గమ్య URL',
    checkUrlBtn: 'URL భద్రత తనిఖీ చేయండి',
    verdictPrefix: 'తీర్పు:',
    shortLinkHeading: '/l/[slug] షార్ట్ లింక్ సృష్టించండి',
    shortLinkHint: 'ఎల్లప్పుడూ SafeLink నిర్ధారణ లేదా హెచ్చరిక పేజీని చూపే SSRF-ధృవీకరించిన షార్ట్ లింక్‌ను రూపొందిస్తుంది.',
    targetUrlLabel: 'లక్ష్య URL',
    customSlugOptLabel: 'కస్టమ్ స్లగ్ (ఐచ్ఛికం)',
    linkTypeLabel: 'లింక్ రకం',
    linkExternal: 'బాహ్య URL',
    linkPack: 'స్టార్టర్ ప్యాక్',
    linkCol: 'సేకరణ',
    linkPost: 'పోస్ట్',
    linkArticle: 'వ్యాసం',
    createShortLinkBtn: 'షార్ట్ లింక్ సృష్టించండి',
    signInLinkBtn: 'షార్ట్ లింక్‌లు సృష్టించడానికి సైన్ ఇన్ చేయండి',
    createdPrefix: 'సృష్టించబడింది',
    openInterstitialBtn: 'మధ్యంతర పేజీ తెరవండి',
    hideAvatarLabel: 'రూపొందించిన OG PNG కార్డులలో నా అవతార్ దాచండి',
    hideAvatarHint: 'OpenGraph కార్డుల కోసం మీ ఖాతాలో సున్నితమైన అవతార్ ఫ్లాగ్‌ను సెట్ చేస్తుంది.',
    govRulesHeading: 'గవర్నెన్స్ SafeLink నియమ కన్సోల్',
    cursorPrefix: 'కర్సర్:',
    checkingGovRules: 'గవర్నెన్స్ SafeLink యాక్సెస్ తనిఖీ అవుతోంది…',
    govRulesGrantHint: 'SafeLink నియమాల నిర్వహణకు క్రియాశీల గవర్నెన్స్ అనుమతి మరియు తాజా MFA అవసరం.',
    eventLabel: 'ఈవెంట్',
    patternLabel: 'నమూనా',
    actionLabel: 'చర్య',
    domainOrUrlLabel: 'డొమైన్ లేదా URL',
    reasonLabel: 'కారణం',
    recordRuleBtn: 'SafeLink నియమాన్ని నమోదు చేయండి',
    colId: 'ID',
    colEvent: 'ఈవెంట్',
    colPattern: 'నమూనా',
    colAction: 'చర్య',
    colTarget: 'లక్ష్యం',
    colReason: 'కారణం',
  },
  ta: {
    eyebrow: 'கண்டறி · தொடக்கத் தொகுப்புகள், சேகரிப்புகள் & SafeLink',
    heading: 'படைப்பாளர்கள் & தேர்ந்தெடுக்கப்பட்ட படைப்புகளைக் கண்டறியவும்',
    lead: 'இயக்குநர் தேடல், பிரபல கலைக் குறிச்சொற்கள், தொடக்கத் தொகுப்புகள் மற்றும் SafeLink சரிபார்ப்புகள்.',
    communityFeed: 'சமூக ஊட்டம்',
    tabSearch: 'தேடல் & போக்குகள்',
    tabPacks: 'தொடக்கத் தொகுப்புகள்',
    tabCollections: 'சேகரிப்புகள்',
    tabFeeds: 'தனிப்பயன் ஊட்டங்கள்',
    tabSafelink: 'SafeLink',
    searchOpsLabel: 'இயக்குநர்களுடன் தேடு',
    searchOpsHint: 'ஆதரிக்கப்படுபவை: from:@handle, tag:topic, has:media, lang:en, since:YYYY-MM-DD, until:YYYY-MM-DD',
    scopeLabel: 'எல்லை',
    scopeAll: 'அனைத்தும்',
    scopePosts: 'பதிவுகள்',
    scopeArticles: 'கட்டுரைகள்',
    scopePacks: 'தொடக்கத் தொகுப்புகள்',
    scopeProfiles: 'படைப்பாளர்கள்',
    scopeOpps: 'பாத்திர அழைப்புகள்',
    searchBtn: 'தேடு',
    clearBtn: 'அழி',
    searchingMsg: 'தேடுகிறது…',
    postsHeading: 'பதிவுகள்',
    openThreadBtn: 'உரையாடலைத் திற',
    articlesHeading: 'கட்டுரைகள்',
    packsHeading: 'தொடக்கத் தொகுப்புகள்',
    membersSuffix: 'உறுப்பினர்கள்',
    openPackBtn: 'தொகுப்பைத் திற',
    creatorsHeading: 'படைப்பாளர்கள்',
    roleCallsHeading: 'பாத்திர அழைப்புகள்',
    viewRoleCallsBtn: 'பாத்திர அழைப்புகளைக் காண்க',
    noSearchResults: 'அந்தத் தேடலுக்குப் பொருந்தும் முடிவுகள் இல்லை. இயக்குநரை நீக்கி அல்லது பிரபல குறிச்சொல்லைத் தேர்ந்தெடுக்கவும்.',
    loadMoreBtn: 'மேலும் முடிவுகளை ஏற்று',
    trendingTagsHeading: 'பிரபல குறிச்சொற்கள்',
    trendingTagsHint: 'கடந்த 7 நாட்களில் தனித்துவமான படைப்பாளர்களின் அடிப்படையில் வரிசைப்படுத்தப்பட்டது.',
    loadingTrends: 'போக்குகள் ஏற்றப்படுகின்றன…',
    noTrends: 'இதுவரை பிரபல குறிச்சொற்கள் இல்லை.',
    authorSingular: 'ஆசிரியர்',
    authorPlural: 'ஆசிரியர்கள்',
    allPacksTab: 'அனைத்து தொடக்கத் தொகுப்புகளும்',
    myPacksTab: 'எனது தொகுப்புகள்',
    filterPacksLabel: 'தொடக்கத் தொகுப்புகளை வடிகட்டு',
    filterPacksPlaceholder: 'தொகுப்புகளை வடிகட்டு…',
    loadingPacks: 'தொடக்கத் தொகுப்புகள் ஏற்றப்படுகின்றன…',
    noPacks: 'இதுவரை தொடக்கத் தொகுப்புகள் எதுவும் இல்லை.',
    creatorsSuffix: 'படைப்பாளர்கள்',
    bulkFollowsSuffix: 'மொத்தப் பின்தொடர்வுகள்',
    openPackQrBtn: 'தொகுப்பு & QR திற',
    followAllBtn: 'அனைவரையும் பின்தொடர்',
    createPackHeading: 'தொடக்கத் தொகுப்பை உருவாக்கு',
    titleLabel: 'தலைப்பு',
    slugOptLabel: 'ஸ்லக் (விருப்பம்)',
    descriptionLabel: 'விளக்கம்',
    addCreatorsLabel: '@கைப்பிடி மூலம் படைப்பாளர்களைச் சேர்',
    addCreatorsHint: '@கைப்பிடி அல்லது மேடைப் பெயரால் செயலில் உள்ள படைப்பாளர்களைத் தேடுங்கள்.',
    addCreatorsPlaceholder: '@கைப்பிடி அல்லது பெயரை உள்ளிடவும்…',
    addedText: 'சேர்க்கப்பட்டது',
    addChipText: '+ சேர்',
    includeFeedsLabel: 'தனிப்பயன் ஊட்டங்களைச் சேர் (அதிகபட்சம் 5)',
    savePackBtn: 'தொடக்கத் தொகுப்பைச் சேமி',
    signInPackPrompt: 'தொடக்கத் தொகுப்பை உருவாக்க அல்லது அனைவரையும் பின்தொடர உள்நுழையவும்.',
    signInBtn: 'உள்நுழைக',
    publicColsTab: 'பொதுச் சேகரிப்புகள்',
    myColsTab: 'எனது சேகரிப்புகள்',
    loadingCols: 'சேகரிப்புகள் ஏற்றப்படுகின்றன…',
    noCols: 'இதுவரை சேகரிப்புகள் எதுவும் இல்லை.',
    itemsSuffix: 'உருப்படிகள்',
    openColBtn: 'சேகரிப்பைத் திற',
    createColHeading: 'சேகரிப்பை உருவாக்கு',
    visibilityLabel: 'பார்வைத்தன்மை',
    visPublicOpt: 'பொது (பட்டியலிடப்பட்டது)',
    visUnlistedOpt: 'பட்டியலிடாதது (நேரடி இணைப்பு)',
    visPrivateOpt: 'தனிப்பட்டது (நீங்கள் மட்டும்)',
    itemKindLabel: 'உருப்படி வகை',
    kindMixed: 'கலப்பு',
    kindPost: 'பதிவுகள்',
    kindArticle: 'கட்டுரைகள்',
    kindProfile: 'படைப்பாளர்கள்',
    kindOpp: 'வாய்ப்புகள்',
    saveColBtn: 'சேகரிப்பைச் சேமி',
    preselectItemsLabel: 'தலைப்பு அல்லது @கைப்பிடி மூலம் உருப்படிகளைத் தேர்ந்தெடு',
    itemTypeLabel: 'உருப்படி வகை',
    optCreatorHandle: 'படைப்பாளர் (@கைப்பிடி)',
    optRoleCall: 'பாத்திர அழைப்பு',
    searchItemLabel: 'உருப்படியைத் தேடு',
    searchItemPlaceholder: 'தலைப்பு அல்லது @கைப்பிடி மூலம் தேடு…',
    findItemsBtn: 'உருப்படிகளைக் கண்டறி',
    signInColPrompt: 'தேர்ந்தெடுக்கப்பட்ட சேகரிப்புகளை உருவாக்க அல்லது நிர்வகிக்க உள்நுழையவும்.',
    customFeedsHeading: 'தனிப்பயன் ஊட்டங்கள் (ADR-009 FTS-முதல்)',
    customFeedsHint: 'உறுதியான PostgreSQL FTS + புதுமை, பின்தொடர்தல், குறிச்சொல் மற்றும் பன்முகத்தன்மை மதிப்பீடு.',
    activeFeedLabel: 'செயலில் உள்ள ஊட்ட அமைப்பு',
    defaultFeedOpt: 'இயல்புநிலை கண்டறிதல் ஊட்டம்',
    ftsFilterLabel: 'விருப்ப FTS முக்கியச்சொல் வடிகட்டி',
    ftsFilterPlaceholder: 'வரிசைப்படுத்தப்பட்ட பதிவுகள் & கட்டுரைகளை வடிகட்டு…',
    chronologicalBadge: 'காலவரிசைப்படி',
    ftsRankedBadge: 'FTS வரிசை',
    runFeedBtn: 'ஊட்டத்தை இயக்கு',
    runningFeedMsg: 'தனிப்பயன் ஊட்டம் இயங்குகிறது…',
    noFeedItems: 'இந்தத் தனிப்பயன் ஊட்டத்திற்குப் பதிவுகள் அல்லது கட்டுரைகள் பொருந்தவில்லை.',
    openPrefix: 'திற:',
    scorePrefix: 'மதிப்பெண்:',
    createFeedHeading: 'தனிப்பயன் ஊட்டத்தை உருவாக்கு',
    feedNameLabel: 'ஊட்டப் பெயர்',
    targetingBucketLabel: 'இலக்குப் பிரிவு',
    bucketAll: 'அனைத்து உறுப்பினர்களும்',
    bucketNew: 'புதிய படைப்பாளர்கள்',
    bucketCasual: 'சாதாரண வாசகர்கள்',
    bucketActive: 'செயலில் உள்ள ஒத்துழைப்பாளர்கள்',
    bucketPower: 'தீவிரப் பயனர்கள்',
    bucketDigest: 'சுருக்கம்',
    chronoOnlyLabel: 'காலவரிசை மட்டும்',
    publicShareLabel: 'பொதுவில் பகிரக்கூடியது',
    lookbackLabel: 'பின்னோக்கு (மணிநேரம்)',
    ftsWeightLabel: 'FTS எடை',
    recencyWeightLabel: 'புதுமை எடை',
    followWeightLabel: 'பின்தொடர் எடை',
    tagWeightLabel: 'குறிச்சொல் எடை',
    diversityWeightLabel: 'பன்முக எடை',
    includeTagsLabel: 'குறிச்சொற்களைச் சேர் (காற்புள்ளியால்)',
    excludeTagsLabel: 'குறிச்சொற்களைத் தவிர்க்கவும் (காற்புள்ளியால்)',
    languagesLabel: 'மொழிகள் (காற்புள்ளியால்)',
    saveFeedBtn: 'தனிப்பயன் ஊட்டத்தைச் சேமி',
    signInFeedPrompt: 'ஊட்ட அமைப்புகளை உருவாக்க அல்லது மாற்ற உள்நுழையவும்.',
    safelinkCheckerHeading: 'SafeLink URL சரிபார்ப்பான்',
    safelinkCheckerHint: 'விதிப் பட்டியலை வெளிப்படுத்தாமல் SSRF மற்றும் SafeLink விதிகளுக்கு எதிராக URLகளைச் சரிபார்க்கிறது.',
    destUrlLabel: 'இலக்கு URL',
    checkUrlBtn: 'URL பாதுகாப்பைச் சரிபார்',
    verdictPrefix: 'தீர்ப்பு:',
    shortLinkHeading: '/l/[slug] குறுகிய இணைப்பை உருவாக்கு',
    shortLinkHint: 'எப்போதும் SafeLink உறுதிப்படுத்தல் அல்லது எச்சரிக்கைப் பக்கத்தைக் காட்டும் குறுகிய இணைப்பை உருவாக்குகிறது.',
    targetUrlLabel: 'இலக்கு URL',
    customSlugOptLabel: 'தனிப்பயன் ஸ்லக் (விருப்பம்)',
    linkTypeLabel: 'இணைப்பு வகை',
    linkExternal: 'வெளிப்புற URL',
    linkPack: 'தொடக்கத் தொகுப்பு',
    linkCol: 'சேகரிப்பு',
    linkPost: 'பதிவு',
    linkArticle: 'கட்டுரை',
    createShortLinkBtn: 'குறுகிய இணைப்பை உருவாக்கு',
    signInLinkBtn: 'குறுகிய இணைப்புகளை உருவாக்க உள்நுழையவும்',
    createdPrefix: 'உருவாக்கப்பட்டது',
    openInterstitialBtn: 'இடைநிலைப் பக்கத்தைத் திற',
    hideAvatarLabel: 'உருவாக்கப்பட்ட OG PNG அட்டைகளில் எனது அவதாரை மறை',
    hideAvatarHint: 'OpenGraph அட்டைகளுக்கு உங்கள் கணக்கில் உணர்திறன் அவதார் கொடியை அமைக்கிறது.',
    govRulesHeading: 'ஆளுமை SafeLink விதிப் பலகம்',
    cursorPrefix: 'கர்சர்:',
    checkingGovRules: 'ஆளுமை SafeLink அணுகலைச் சரிபார்க்கிறது…',
    govRulesGrantHint: 'SafeLink விதி நிர்வாகத்திற்கு செயலில் உள்ள ஆளுமை அனுமதி மற்றும் புதிய MFA தேவை.',
    eventLabel: 'நிகழ்வு',
    patternLabel: 'வடிவம்',
    actionLabel: 'செயல்',
    domainOrUrlLabel: 'டொமைன் அல்லது URL',
    reasonLabel: 'காரணம்',
    recordRuleBtn: 'SafeLink விதியைப் பதிவு செய்',
    colId: 'ID',
    colEvent: 'நிகழ்வு',
    colPattern: 'வடிவம்',
    colAction: 'செயல்',
    colTarget: 'இலக்கு',
    colReason: 'காரணம்',
  },
};

