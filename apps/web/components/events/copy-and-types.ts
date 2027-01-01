import type { Locale } from '../../lib/i18n';

export type LiveState = 'UPCOMING' | 'LIVE_NOW' | 'ENDED' | 'CANCELLED';

export interface EventRow {
  id: string;
  title: string;
  description?: string;
  starts_at: string;
  ends_at?: string;
  capacity: number;
  is_online: boolean;
  public_area: string;
  status?: string;
  liveState?: LiveState;
}

export interface EventDetail {
  id: string;
  organizerId: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  isOnline: boolean;
  publicArea: string;
  venuePrivate: string | null;
  meetingUrl: string | null;
  ticketPriceEnabled: boolean;
  status: string;
  liveState: LiveState;
}

export interface EventSessionNode {
  id: string;
  eventId: string;
  parentSessionId: string | null;
  title: string;
  description: string;
  trackName: string;
  speakerNames: string[];
  speakerHandles: string[];
  streamUrl: string | null;
  roomOrArea: string;
  sortOrder: number;
  startsAt: string;
  endsAt: string;
  liveState: LiveState;
  children?: EventSessionNode[];
}

export interface GateRow {
  source_key: string;
  enabled: boolean;
  entitlement_status: string;
}

export interface IngestRunRow {
  id: string;
  sourceKey: string;
  status: string;
  rateBudgetRemaining: number;
  note: string;
  ranAt: string;
}

export function computeClientLiveState(startsAt?: string, endsAt?: string, status?: string, serverState?: LiveState): LiveState {
  if (serverState) return serverState;
  if (String(status ?? '').toUpperCase() === 'CANCELLED') return 'CANCELLED';
  if (!startsAt || !endsAt) return 'UPCOMING';
  const now = Date.now();
  const s = new Date(startsAt).getTime();
  const e = new Date(endsAt).getTime();
  if (Number.isNaN(s) || Number.isNaN(e)) return 'UPCOMING';
  if (now < s) return 'UPCOMING';
  if (now <= e) return 'LIVE_NOW';
  return 'ENDED';
}

export function liveStateLabel(state: LiveState): string {
  if (state === 'LIVE_NOW') return 'LIVE NOW';
  return state;
}

export function liveStateTone(state: LiveState): 'success' | 'info' | 'neutral' | 'danger' {
  switch (state) {
    case 'LIVE_NOW':
      return 'success';
    case 'UPCOMING':
      return 'info';
    case 'CANCELLED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' && !u.username && !u.password) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function toLocalDateTimeInput(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '2026-12-28T10:00';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const EVENTS_COPY: Record<Locale, {
  eyebrow: string;
  heading: string;
  lead: string;
  podcastsLink: string;
  freeRsvpBadge: string;
  eventsListHeading: string;
  emptyEvents: string;
  hostHeading: string;
  alertsHeading: string;
  gatesHeading: string;
  ingestRunsHeading: string;
  takedownHeading: string;
  online: string;
  cap: string;
  viewingSchedule: string;
  sessionsDetail: string;
  rsvpWaitlist: string;
  icsExportHeading: string;
  downloadIcs: string;
  exportIcs: string;
  organizer: string;
  confirmedJoinLink: string;
  privateUrlHidden: string;
  sessionScheduleHeading: string;
  emptySessions: string;
  joinSessionStream: string;
  streamLockedHint: string;
  editSessionHeading: string;
  addChildSessionHeading: string;
  parentSessionLabel: string;
  noParentSession: string;
  sessionTitleLabel: string;
  trackNameLabel: string;
  speakerNamesLabel: string;
  speakerHandlesLabel: string;
  startsAtLabel: string;
  endsAtLabel: string;
  roomLabel: string;
  streamUrlLabel: string;
  descriptionLabel: string;
  saveSessionBtn: string;
  addSessionBtn: string;
  titleLabel: string;
  startsLabel: string;
  endsLabel: string;
  capacityLabel: string;
  publicAreaLabel: string;
  meetingUrlLabel: string;
  publishEventBtn: string;
  alertLabelField: string;
  alertQueryField: string;
  alertRegionField: string;
  saveAlertBtn: string;
  gatesHintPrefix: string;
  gatesHintSuffix: string;
  activeBadge: string;
  noIngestRuns: string;
  gateClosed: string;
  budget: string;
  catalogSourceLabel: string;
  reasonLabel: string;
  submitTakedownBtn: string;
}> = {
  en: {
    eyebrow: 'Phase L5 + M9 · Multi-Session Free Events, Saved Alerts & Licensed Catalog Gates (MF-061–077 / MF-099 / MF-159)',
    heading: 'Free film meetups & catalog gates',
    lead: 'Paid ticketing is disabled (ADR-012). Exact venue and session stream links unlock only after a confirmed RSVP. External catalogs stay disabled pending license approval.',
    podcastsLink: 'Podcasts',
    freeRsvpBadge: 'Free RSVP only',
    eventsListHeading: 'Community free events',
    emptyEvents: 'No published free events yet.',
    hostHeading: 'Host a free event (MF-061/068)',
    alertsHeading: 'Saved search alerts (MF-159)',
    gatesHeading: 'External catalog license gates (MF-076)',
    ingestRunsHeading: 'Recent catalog ingest runs',
    takedownHeading: 'Attribution correction / takedown (MF-077)',
    online: 'Online',
    cap: 'Cap',
    viewingSchedule: 'Viewing schedule',
    sessionsDetail: 'Sessions & detail',
    rsvpWaitlist: 'RSVP / Waitlist',
    icsExportHeading: 'RFC 5545 Calendar Export',
    downloadIcs: 'Download .ics file',
    exportIcs: 'Export .ics',
    organizer: 'Organizer',
    confirmedJoinLink: 'Confirmed join link:',
    privateUrlHidden: 'Private venue & meeting/stream URLs remain hidden until RSVP is CONFIRMED (MF-065).',
    sessionScheduleHeading: 'Hierarchical session schedule',
    emptySessions: 'No child sessions added to this event yet.',
    joinSessionStream: 'Join session stream',
    streamLockedHint: 'Stream link unlocks after confirmed RSVP (MF-065).',
    editSessionHeading: 'Edit session',
    addChildSessionHeading: 'Add child session',
    parentSessionLabel: 'Parent session (optional)',
    noParentSession: 'None (top-level session)',
    sessionTitleLabel: 'Session title',
    trackNameLabel: 'Track name',
    speakerNamesLabel: 'Speaker names (comma-separated)',
    speakerHandlesLabel: 'Speaker @handles (optional)',
    startsAtLabel: 'Starts at',
    endsAtLabel: 'Ends at',
    roomLabel: 'Room or area',
    streamUrlLabel: 'Stream URL (https://, MF-065 protected)',
    descriptionLabel: 'Description (optional)',
    saveSessionBtn: 'Save session',
    addSessionBtn: 'Add session',
    titleLabel: 'Title',
    startsLabel: 'Starts',
    endsLabel: 'Ends',
    capacityLabel: 'Capacity',
    publicAreaLabel: 'Public area',
    meetingUrlLabel: 'Approved meeting link (Meet / Teams / Zoom)',
    publishEventBtn: 'Publish free event',
    alertLabelField: 'Alert label',
    alertQueryField: 'Search query',
    alertRegionField: 'Region',
    saveAlertBtn: 'Save alert',
    gatesHintPrefix: 'Commercial catalog ingestion stays fail-closed (',
    gatesHintSuffix: ') until licensed_source_gate is approved.',
    activeBadge: 'ACTIVE',
    noIngestRuns: 'No catalog ingest runs recorded yet.',
    gateClosed: 'Gate closed',
    budget: 'Budget',
    catalogSourceLabel: 'Catalog source',
    reasonLabel: 'Reason (min 10 chars)',
    submitTakedownBtn: 'Submit takedown',
  },
  hi: {
    eyebrow: 'फ़ेज़ L5 + M9 · मल्टी-सेशन मुफ़्त कार्यक्रम, सेव्ड अलर्ट व लाइसेंस कैटलॉग गेट',
    heading: 'मुफ़्त फ़िल्म मीटअप और कैटलॉग गेट',
    lead: 'पेड टिकटिंग अक्षम है (ADR-012)। सटीक स्थान और सेशन स्ट्रीम लिंक केवल कन्फ़र्म RSVP के बाद अनलॉक होते हैं। बाहरी कैटलॉग लाइसेंस अनुमोदन तक बंद रहते हैं।',
    podcastsLink: 'पॉडकास्ट',
    freeRsvpBadge: 'केवल मुफ़्त RSVP',
    eventsListHeading: 'समुदाय के मुफ़्त कार्यक्रम',
    emptyEvents: 'अभी तक कोई प्रकाशित मुफ़्त कार्यक्रम नहीं है।',
    hostHeading: 'मुफ़्त कार्यक्रम होस्ट करें (MF-061/068)',
    alertsHeading: 'सहेजे गए खोज अलर्ट (MF-159)',
    gatesHeading: 'बाहरी कैटलॉग लाइसेंस गेट (MF-076)',
    ingestRunsHeading: 'हाल के कैटलॉग इनजेस्ट रन',
    takedownHeading: 'श्रेय सुधार / टेकडाउन (MF-077)',
    online: 'ऑनलाइन',
    cap: 'क्षमता',
    viewingSchedule: 'कार्यक्रम देख रहे हैं',
    sessionsDetail: 'सेशन व विवरण',
    rsvpWaitlist: 'RSVP / प्रतीक्षा सूची',
    icsExportHeading: 'RFC 5545 कैलेंडर निर्यात',
    downloadIcs: '.ics फ़ाइल डाउनलोड करें',
    exportIcs: '.ics निर्यात करें',
    organizer: 'आयोजक',
    confirmedJoinLink: 'पुष्ट जॉइन लिंक:',
    privateUrlHidden: 'RSVP की पुष्टि होने तक निजी स्थान और मीटिंग/स्ट्रीम URL छिपे रहते हैं (MF-065)।',
    sessionScheduleHeading: 'पदानुक्रमित सेशन अनुसूची',
    emptySessions: 'इस कार्यक्रम में अभी तक कोई उप-सेशन नहीं जोड़ा गया है।',
    joinSessionStream: 'सेशन स्ट्रीम से जुड़ें',
    streamLockedHint: 'कन्फ़र्म RSVP के बाद स्ट्रीम लिंक अनलॉक होता है (MF-065)।',
    editSessionHeading: 'सेशन संपादित करें',
    addChildSessionHeading: 'उप-सेशन जोड़ें',
    parentSessionLabel: 'मूल सेशन (वैकल्पिक)',
    noParentSession: 'कोई नहीं (शीर्ष-स्तरीय सेशन)',
    sessionTitleLabel: 'सेशन शीर्षक',
    trackNameLabel: 'ट्रैक नाम',
    speakerNamesLabel: 'वक्ता नाम (अल्पविराम से अलग)',
    speakerHandlesLabel: 'वक्ता @हैंडल (वैकल्पिक)',
    startsAtLabel: 'प्रारंभ समय',
    endsAtLabel: 'समाप्ति समय',
    roomLabel: 'कक्ष या क्षेत्र',
    streamUrlLabel: 'स्ट्रीम URL (https://, MF-065 सुरक्षित)',
    descriptionLabel: 'विवरण (वैकल्पिक)',
    saveSessionBtn: 'सेशन सहेजें',
    addSessionBtn: 'सेशन जोड़ें',
    titleLabel: 'शीर्षक',
    startsLabel: 'प्रारंभ',
    endsLabel: 'समाप्ति',
    capacityLabel: 'क्षमता',
    publicAreaLabel: 'सार्वजनिक क्षेत्र',
    meetingUrlLabel: 'अनुमोदित मीटिंग लिंक (Meet / Teams / Zoom)',
    publishEventBtn: 'मुफ़्त कार्यक्रम प्रकाशित करें',
    alertLabelField: 'अलर्ट लेबल',
    alertQueryField: 'खोज क्वेरी',
    alertRegionField: 'क्षेत्र',
    saveAlertBtn: 'अलर्ट सहेजें',
    gatesHintPrefix: 'वाणिज्यिक कैटलॉग इनजेशन लाइसेंस अनुमोदन तक बंद (',
    gatesHintSuffix: ') रहता है।',
    activeBadge: 'सक्रिय',
    noIngestRuns: 'अभी तक कोई कैटलॉग इनजेस्ट रन दर्ज नहीं हुआ है।',
    gateClosed: 'गेट बंद',
    budget: 'बजट',
    catalogSourceLabel: 'कैटलॉग स्रोत',
    reasonLabel: 'कारण (न्यूनतम 10 अक्षर)',
    submitTakedownBtn: 'टेकडाउन सबमिट करें',
  },
  te: {
    eyebrow: 'దశ L5 + M9 · మల్టీ-సెషన్ ఉచిత ఈవెంట్లు, సేవ్డ్ అలర్ట్‌లు & లైసెన్స్డ్ కేటలాగ్ గేట్లు',
    heading: 'ఉచిత ఫిల్మ్ మీటప్‌లు & కేటలాగ్ గేట్లు',
    lead: 'చెల్లింపు టికెటింగ్ నిలిపివేయబడింది (ADR-012). ఖచ్చితమైన వేదిక మరియు సెషన్ స్ట్రీమ్ లింక్‌లు RSVP నిర్ధారించబడిన తర్వాతే అన్‌లాక్ అవుతాయి.',
    podcastsLink: 'పాడ్‌కాస్ట్‌లు',
    freeRsvpBadge: 'ఉచిత RSVP మాత్రమే',
    eventsListHeading: 'కమ్యూనిటీ ఉచిత ఈవెంట్లు',
    emptyEvents: 'ఇంకా ప్రచురించిన ఉచిత ఈవెంట్లు లేవు.',
    hostHeading: 'ఉచిత ఈవెంట్‌ను నిర్వహించండి (MF-061/068)',
    alertsHeading: 'సేవ్ చేసిన శోధన హెచ్చరికలు (MF-159)',
    gatesHeading: 'బాహ్య కేటలాగ్ లైసెన్స్ గేట్లు (MF-076)',
    ingestRunsHeading: 'ఇటీవలి కేటలాగ్ ఇంజెస్ట్ రన్‌లు',
    takedownHeading: 'క్రెడిట్ దిద్దుబాటు / టేక్‌డౌన్ (MF-077)',
    online: 'ఆన్‌లైన్',
    cap: 'సామర్థ్యం',
    viewingSchedule: 'షెడ్యూల్ చూస్తున్నారు',
    sessionsDetail: 'సెషన్స్ & వివరాలు',
    rsvpWaitlist: 'RSVP / వెయిట్‌లిస్ట్',
    icsExportHeading: 'RFC 5545 క్యాలెండర్ ఎగుమతి',
    downloadIcs: '.ics ఫైల్ డౌన్‌లోడ్ చేయండి',
    exportIcs: '.ics ఎగుమతి',
    organizer: 'నిర్వాహకుడు',
    confirmedJoinLink: 'నిర్ధారించిన జాయిన్ లింక్:',
    privateUrlHidden: 'RSVP నిర్ధారించబడే వరకు ప్రైవేట్ వేదిక & స్ట్రీమ్ URLలు దాచబడతాయి (MF-065).',
    sessionScheduleHeading: 'క్రమానుగత సెషన్ షెడ్యూల్',
    emptySessions: 'ఈ ఈవెంట్‌కు ఇంకా ఉప-సెషన్స్ జోడించలేదు.',
    joinSessionStream: 'సెషన్ స్ట్రీమ్‌లో చేరండి',
    streamLockedHint: 'నిర్ధారించిన RSVP తర్వాత స్ట్రీమ్ లింక్ అన్‌లాక్ అవుతుంది (MF-065).',
    editSessionHeading: 'సెషన్ సవరించండి',
    addChildSessionHeading: 'ఉప-సెషన్ జోడించండి',
    parentSessionLabel: 'మాతృ సెషన్ (ఐచ్ఛికం)',
    noParentSession: 'ఏదీ లేదు (అగ్ర-స్థాయి సెషన్)',
    sessionTitleLabel: 'సెషన్ శీర్షిక',
    trackNameLabel: 'ట్రాక్ పేరు',
    speakerNamesLabel: 'వక్తల పేర్లు (కామాతో వేరు చేయండి)',
    speakerHandlesLabel: 'వక్త @హ్యాండిల్స్ (ఐచ్ఛికం)',
    startsAtLabel: 'ప్రారంభ సమయం',
    endsAtLabel: 'ముగింపు సమయం',
    roomLabel: 'గది లేదా ప్రాంతం',
    streamUrlLabel: 'స్ట్రీమ్ URL (https://, MF-065 రక్షిత)',
    descriptionLabel: 'వివరణ (ఐచ్ఛికం)',
    saveSessionBtn: 'సెషన్ సేవ్ చేయండి',
    addSessionBtn: 'సెషన్ జోడించండి',
    titleLabel: 'శీర్షిక',
    startsLabel: 'ప్రారంభం',
    endsLabel: 'ముగింపు',
    capacityLabel: 'సామర్థ్యం',
    publicAreaLabel: 'బహిరంగ ప్రాంతం',
    meetingUrlLabel: 'ఆమోదించిన మీటింగ్ లింక్ (Meet / Teams / Zoom)',
    publishEventBtn: 'ఉచిత ఈవెంట్ ప్రచురించండి',
    alertLabelField: 'అలర్ట్ లేబుల్',
    alertQueryField: 'శోధన ప్రశ్న',
    alertRegionField: 'ప్రాంతం',
    saveAlertBtn: 'అలర్ట్ సేవ్ చేయండి',
    gatesHintPrefix: 'వాణిజ్య కేటలాగ్ ఇంజెషన్ లైసెన్స్ ఆమోదం వరకు మూసివేయబడుతుంది (',
    gatesHintSuffix: ').',
    activeBadge: 'క్రియాశీలం',
    noIngestRuns: 'ఇంకా కేటలాగ్ ఇంజెస్ట్ రన్‌లు నమోదు కాలేదు.',
    gateClosed: 'గేట్ మూసివేయబడింది',
    budget: 'బడ్జెట్',
    catalogSourceLabel: 'కేటలాగ్ మూలం',
    reasonLabel: 'కారణం (కనీసం 10 అక్షరాలు)',
    submitTakedownBtn: 'టేక్‌డౌన్ సమర్పించండి',
  },
  ta: {
    eyebrow: 'கட்டம் L5 + M9 · இலவச நிகழ்வுகள், சேமித்த எச்சரிக்கைகள் & உரிமப் பட்டியல் வாயில்கள்',
    heading: 'இலவசத் திரைப்பட சந்திப்புகள் & பட்டியல் வாயில்கள்',
    lead: 'கட்டண டிக்கெட் முடக்கப்பட்டுள்ளது (ADR-012). உறுதிசெய்யப்பட்ட RSVP-க்குப் பிறகே சரியான இடம் மற்றும் அமர்வு இணைப்புகள் திறக்கும்.',
    podcastsLink: 'பாட்காஸ்ட்கள்',
    freeRsvpBadge: 'இலவச RSVP மட்டும்',
    eventsListHeading: 'சமூக இலவச நிகழ்வுகள்',
    emptyEvents: 'இதுவரை இலவச நிகழ்வுகள் எதுவும் வெளியிடப்படவில்லை.',
    hostHeading: 'இலவச நிகழ்வை நடத்தவும் (MF-061/068)',
    alertsHeading: 'சேமிக்கப்பட்ட தேடல் எச்சரிக்கைகள் (MF-159)',
    gatesHeading: 'வெளிப்புற பட்டியல் உரிம வாயில்கள் (MF-076)',
    ingestRunsHeading: 'சமீபத்திய பட்டியல் உள்ளீட்டு ஓட்டங்கள்',
    takedownHeading: 'சான்று திருத்தம் / நீக்கம் (MF-077)',
    online: 'ஆன்லைன்',
    cap: 'இருக்கை',
    viewingSchedule: 'அட்டவணையைப் பார்க்கிறது',
    sessionsDetail: 'அமர்வுகள் & விவரம்',
    rsvpWaitlist: 'RSVP / காத்திருப்பு',
    icsExportHeading: 'RFC 5545 நாட்காட்டி ஏற்றுமதி',
    downloadIcs: '.ics கோப்பைப் பதிவிறக்கவும்',
    exportIcs: '.ics ஏற்றுமதி',
    organizer: 'ஏற்பாட்டாளர்',
    confirmedJoinLink: 'உறுதிசெய்யப்பட்ட இணைப்பு:',
    privateUrlHidden: 'RSVP உறுதிசெய்யப்படும் வரை தனிப்பட்ட இடம் மற்றும் ஸ்ட்ரீம் URLகள் மறைக்கப்பட்டிருக்கும் (MF-065).',
    sessionScheduleHeading: 'படிநிலை அமர்வு அட்டவணை',
    emptySessions: 'இந்த நிகழ்வில் இன்னும் துணை அமர்வுகள் சேர்க்கப்படவில்லை.',
    joinSessionStream: 'அமர்வு ஸ்ட்ரீமில் சேரவும்',
    streamLockedHint: 'உறுதிசெய்யப்பட்ட RSVP-க்குப் பிறகு ஸ்ட்ரீம் இணைப்பு திறக்கும் (MF-065).',
    editSessionHeading: 'அமர்வைத் திருத்து',
    addChildSessionHeading: 'துணை அமர்வைச் சேர்',
    parentSessionLabel: 'முதன்மை அமர்வு (விருப்பம்)',
    noParentSession: 'ஏதுமில்லை (மேல்நிலை அமர்வு)',
    sessionTitleLabel: 'அமர்வு தலைப்பு',
    trackNameLabel: 'பிரிவு பெயர்',
    speakerNamesLabel: 'பேச்சாளர் பெயர்கள் (காற்புள்ளியால் பிரிக்கப்பட்டவை)',
    speakerHandlesLabel: 'பேச்சாளர் @கைப்பிடிகள் (விருப்பம்)',
    startsAtLabel: 'தொடங்கும் நேரம்',
    endsAtLabel: 'முடியும் நேரம்',
    roomLabel: 'அறை அல்லது பகுதி',
    streamUrlLabel: 'ஸ்ட்ரீம் URL (https://, MF-065 பாதுகாப்பு)',
    descriptionLabel: 'விளக்கம் (விருப்பம்)',
    saveSessionBtn: 'அமர்வைச் சேமி',
    addSessionBtn: 'அமர்வைச் சேர்',
    titleLabel: 'தலைப்பு',
    startsLabel: 'தொடக்கம்',
    endsLabel: 'முடிவு',
    capacityLabel: 'இருக்கை எண்ணிக்கை',
    publicAreaLabel: 'பொதுப் பகுதி',
    meetingUrlLabel: 'அங்கீகரிக்கப்பட்ட சந்திப்பு இணைப்பு (Meet / Teams / Zoom)',
    publishEventBtn: 'இலவச நிகழ்வை வெளியிடு',
    alertLabelField: 'எச்சரிக்கை பெயர்',
    alertQueryField: 'தேடல் சொல்',
    alertRegionField: 'பகுதி',
    saveAlertBtn: 'எச்சரிக்கையைச் சேமி',
    gatesHintPrefix: 'வணிகப் பட்டியல் உள்ளீடு உரிமம் பெறும் வரை மூடப்பட்டிருக்கும் (',
    gatesHintSuffix: ').',
    activeBadge: 'செயலில்',
    noIngestRuns: 'இதுவரை பட்டியல் உள்ளீட்டு ஓட்டங்கள் எதுவும் பதிவு செய்யப்படவில்லை.',
    gateClosed: 'வாயில் மூடப்பட்டது',
    budget: 'வரவு',
    catalogSourceLabel: 'பட்டியல் மூலம்',
    reasonLabel: 'காரணம் (குறைந்தது 10 எழுத்துகள்)',
    submitTakedownBtn: 'நீக்கக் கோரிக்கையைச் சமர்ப்பி',
  },
};

export interface EventDetailPayload {
  event: EventDetail;
  sessions: EventSessionNode[];
  sessionTree: EventSessionNode[];
  rsvpStatus: string | null;
  isOrganizer: boolean;
}

