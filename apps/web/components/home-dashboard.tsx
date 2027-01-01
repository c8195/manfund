'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bell,
  Briefcase,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  GripVertical,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type DragEvent } from 'react';
import { apiGet } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import {
  DEFAULT_DASHBOARD_WIDGETS,
  createDefaultDashboardLayout,
  moveWidget,
  readDashboardLayout,
  reorderWidgets,
  toggleWidgetVisibility,
  writeDashboardLayout,
  type DashboardLayoutState,
  type DashboardWidgetId,
} from '../lib/dashboard-layout';
import { formatPayRange } from '../lib/format-locale';
import { useI18n, type Locale } from '../lib/i18n';
import { InteractiveCard, Reveal } from './motion-primitives';
import { useToast } from './toast-provider';
import { Badge, Disclosure, EmptyState, Skeleton } from './ui';

interface FeedRoleCall {
  id: string;
  projectTitle: string;
  projectFormat: string;
  craftLabel: string;
  title: string;
  duties: string;
  region: string;
  language: string;
  engagementType: string;
  payStatus: string;
  currency: string | null;
  amountMin: number | null;
  amountMax: number | null;
  payBasis: string | null;
}

interface FeedProfile {
  accountId: string;
  handle: string;
  stageName: string;
  bio: string | null;
  craftLabel: string | null;
  craftId: string;
  region: string | null;
  clearedPortfolioCount: number;
}

const DASH_COPY: Record<
  Locale,
  {
    searchAria: string;
    searchPlaceholder: string;
    searchBtn: string;
    nextStepEyebrow: string;
    readinessTitle: (done: number, total: number) => string;
    unreadLabel: (n: number) => string;
    alertsLabel: string;
    continuePrefix: string;
    exploreCta: string;
    reviewerQueue: string;
    allMilestones: (n: number) => string;
    liveRoleCalls: string;
    seeAll: string;
    communityCreators: string;
    directory: string;
    apply: string;
    you: string;
    clearedItems: (n: number) => string;
    noCallsTitle: string;
    noCallsBody: string;
    noCreatorsTitle: string;
    noCreatorsBody: string;
    customizeBtn: string;
    doneCustomizingBtn: string;
    resetLayoutBtn: string;
    layoutResetToast: string;
    widgetHiddenToast: (name: string) => string;
    undoLabel: string;
    moveUpAria: (name: string) => string;
    moveDownAria: (name: string) => string;
    hideWidgetAria: (name: string) => string;
    showWidgetAria: (name: string) => string;
    hiddenWidgetsLabel: string;
    allWidgetsHiddenTitle: string;
    allWidgetsHiddenBody: string;
    dragHint: string;
    widgetLabels: Record<DashboardWidgetId, string>;
    steps: [string, string, string, string, string, string, string, string];
  }
> = {
  en: {
    searchAria: 'Search role calls and film crew',
    searchPlaceholder: 'Search role calls or film crew (DP, editor, Telugu, Hyderabad)…',
    searchBtn: 'Search',
    nextStepEyebrow: 'Your next step',
    readinessTitle: (done, total) => `Account readiness: ${done} of ${total} complete`,
    unreadLabel: (n) => `${n} unread`,
    alertsLabel: 'Alerts',
    continuePrefix: 'Continue',
    exploreCta: 'Explore role calls & crew',
    reviewerQueue: 'Reviewer queue',
    allMilestones: (n) => `View all ${n} setup milestones`,
    liveRoleCalls: 'Live role calls',
    seeAll: 'See all →',
    communityCreators: 'Community creators',
    directory: 'Directory →',
    apply: 'Apply →',
    you: '(You)',
    clearedItems: (n) => `${n} cleared items`,
    noCallsTitle: 'No verified role calls published yet',
    noCallsBody: 'Once an independent reviewer approves a project in /reviews and the owner publishes a role call, it appears here for every account.',
    noCreatorsTitle: 'No public creator profiles yet',
    noCreatorsBody: 'Verified profiles with handles appear here for discovery across accounts.',
    customizeBtn: 'Customize widgets',
    doneCustomizingBtn: 'Done customizing',
    resetLayoutBtn: 'Reset layout',
    layoutResetToast: 'Dashboard widget layout reset',
    widgetHiddenToast: (name) => `${name} hidden`,
    undoLabel: 'Undo',
    moveUpAria: (name) => `Move ${name} up`,
    moveDownAria: (name) => `Move ${name} down`,
    hideWidgetAria: (name) => `Hide ${name}`,
    showWidgetAria: (name) => `Show ${name}`,
    hiddenWidgetsLabel: 'Hidden widgets',
    allWidgetsHiddenTitle: 'All dashboard widgets are hidden',
    allWidgetsHiddenBody: 'Re-enable a widget above or reset the layout to defaults.',
    dragHint: 'Drag widgets or use ↑/↓ buttons to reorder',
    widgetLabels: {
      'activation-checklist': 'Account readiness',
      'live-role-calls': 'Live role calls',
      'community-creators': 'Community creators',
    },
    steps: [
      'Email address verified',
      'Mobile OTP verified',
      '18+ eligibility & consent saved',
      'Reserve your unique handle',
      'Creator profile & craft saved',
      'Portfolio item submitted',
      'First project created',
      'First role call drafted',
    ],
  },
  hi: {
    searchAria: 'रोल कॉल और फ़िल्म क्रू खोजें',
    searchPlaceholder: 'रोल कॉल या फ़िल्म क्रू खोजें (DP, संपादक, तेलुगु, हैदराबाद)…',
    searchBtn: 'खोजें',
    nextStepEyebrow: 'आपका अगला चरण',
    readinessTitle: (done, total) => `खाता तैयारी: ${total} में से ${done} पूर्ण`,
    unreadLabel: (n) => `${n} अपठित`,
    alertsLabel: 'अलर्ट',
    continuePrefix: 'जारी रखें',
    exploreCta: 'रोल कॉल व क्रू देखें',
    reviewerQueue: 'समीक्षक कतार',
    allMilestones: (n) => `सभी ${n} सेटअप चरण देखें`,
    liveRoleCalls: 'लाइव रोल कॉल्स',
    seeAll: 'सभी देखें →',
    communityCreators: 'कम्युनिटी क्रिएटर्स',
    directory: 'निर्देशिका →',
    apply: 'आवेदन करें →',
    you: '(आप)',
    clearedItems: (n) => `${n} स्वीकृत आइटम`,
    noCallsTitle: 'अभी कोई सत्यापित रोल कॉल प्रकाशित नहीं है',
    noCallsBody: 'जब कोई स्वतंत्र समीक्षक /reviews में प्रोजेक्ट को मंज़ूरी देता है और स्वामी रोल कॉल प्रकाशित करता है, तो वह यहाँ दिखता है।',
    noCreatorsTitle: 'अभी कोई सार्वजनिक क्रिएटर प्रोफ़ाइल नहीं है',
    noCreatorsBody: 'हैंडल वाली सत्यापित प्रोफ़ाइल यहाँ खोज के लिए दिखाई देती हैं।',
    customizeBtn: 'विजेट व्यवस्थित करें',
    doneCustomizingBtn: 'व्यवस्थित करना पूर्ण',
    resetLayoutBtn: 'लेआउट रीसेट करें',
    layoutResetToast: 'डैशबोर्ड विजेट लेआउट रीसेट हो गया',
    widgetHiddenToast: (name) => `${name} छिपाया गया`,
    undoLabel: 'पूर्ववत करें',
    moveUpAria: (name) => `${name} ऊपर ले जाएँ`,
    moveDownAria: (name) => `${name} नीचे ले जाएँ`,
    hideWidgetAria: (name) => `${name} छिपाएँ`,
    showWidgetAria: (name) => `${name} दिखाएँ`,
    hiddenWidgetsLabel: 'छिपे हुए विजेट',
    allWidgetsHiddenTitle: 'सभी डैशबोर्ड विजेट छिपे हुए हैं',
    allWidgetsHiddenBody: 'ऊपर से कोई विजेट फिर से दिखाएँ या डिफ़ॉल्ट लेआउट रीसेट करें।',
    dragHint: 'क्रम बदलने के लिए विजेट खींचें या ↑/↓ बटन उपयोग करें',
    widgetLabels: {
      'activation-checklist': 'खाता तैयारी',
      'live-role-calls': 'लाइव रोल कॉल्स',
      'community-creators': 'कम्युनिटी क्रिएटर्स',
    },
    steps: [
      'ईमेल पता सत्यापित',
      'मोबाइल OTP सत्यापित',
      '18+ पात्रता व सहमति सहेजी गई',
      'अपना अद्वितीय हैंडल आरक्षित करें',
      'क्रिएटर प्रोफ़ाइल व कौशल सहेजा गया',
      'पोर्टफोलियो आइटम सबमिट किया गया',
      'पहला प्रोजेक्ट बनाया गया',
      'पहली रोल कॉल ड्राफ़्ट की गई',
    ],
  },
  te: {
    searchAria: 'రోల్ కాల్స్ మరియు ఫిల్మ్ క్రూ వెతకండి',
    searchPlaceholder: 'రోల్ కాల్స్ లేదా ఫిల్మ్ క్రూ వెతకండి (DP, ఎడిటర్, తెలుగు, హైదరాబాద్)…',
    searchBtn: 'వెతకండి',
    nextStepEyebrow: 'మీ తదుపరి దశ',
    readinessTitle: (done, total) => `ఖాతా సిద్ధత: ${total} లో ${done} పూర్తి`,
    unreadLabel: (n) => `${n} చదవనివి`,
    alertsLabel: 'అలర్ట్స్',
    continuePrefix: 'కొనసాగించండి',
    exploreCta: 'రోల్ కాల్స్ & క్రూ చూడండి',
    reviewerQueue: 'సమీక్ష క్యూ',
    allMilestones: (n) => `మొత్తం ${n} సెటప్ దశలు చూడండి`,
    liveRoleCalls: 'లైవ్ రోల్ కాల్స్',
    seeAll: 'అన్నీ చూడండి →',
    communityCreators: 'కమ్యూనిటీ క్రియేటర్లు',
    directory: 'డైరెక్టరీ →',
    apply: 'దరఖాస్తు →',
    you: '(మీరు)',
    clearedItems: (n) => `${n} క్లియర్ చేసిన అంశాలు`,
    noCallsTitle: 'ధృవీకరించబడిన రోల్ కాల్స్ ఇంకా ప్రచురించబడలేదు',
    noCallsBody: 'స్వతంత్ర సమీక్షకుడు /reviews లో ప్రాజెక్ట్‌ను ఆమోదించి యజమాని రోల్ కాల్ ప్రచురించిన తర్వాత అది ఇక్కడ కనిపిస్తుంది.',
    noCreatorsTitle: 'ప్రజా క్రియేటర్ ప్రొఫైల్‌లు ఇంకా లేవు',
    noCreatorsBody: 'హ్యాండిల్ ఉన్న ధృవీకరించబడిన ప్రొఫైల్‌లు అన్ని ఖాతాలకు ఇక్కడ కనిపిస్తాయి.',
    customizeBtn: 'విడ్జెట్లను అనుకూలీకరించండి',
    doneCustomizingBtn: 'అనుకూలీకరణ పూర్తి',
    resetLayoutBtn: 'లేఅవుట్ రీసెట్',
    layoutResetToast: 'డ్యాష్‌బోర్డ్ విడ్జెట్ లేఅవుట్ రీసెట్ చేయబడింది',
    widgetHiddenToast: (name) => `${name} దాచబడింది`,
    undoLabel: 'రద్దు చేయి',
    moveUpAria: (name) => `${name} పైకి జరపండి`,
    moveDownAria: (name) => `${name} కిందకు జరపండి`,
    hideWidgetAria: (name) => `${name} దాచండి`,
    showWidgetAria: (name) => `${name} చూపించండి`,
    hiddenWidgetsLabel: 'దాచిన విడ్జెట్లు',
    allWidgetsHiddenTitle: 'అన్ని డ్యాష్‌బోర్డ్ విడ్జెట్లు దాచబడ్డాయి',
    allWidgetsHiddenBody: 'పై నుండి విడ్జెట్‌ను మళ్లీ చూపించండి లేదా డిఫాల్ట్ లేఅవుట్‌కు రీసెట్ చేయండి.',
    dragHint: 'క్రమం మార్చడానికి విడ్జెట్లను లాగండి లేదా ↑/↓ బటన్లు ఉపయోగించండి',
    widgetLabels: {
      'activation-checklist': 'ఖాతా సిద్ధత',
      'live-role-calls': 'లైవ్ రోల్ కాల్స్',
      'community-creators': 'కమ్యూనిటీ క్రియేటర్లు',
    },
    steps: [
      'ఇమెయిల్ చిరునామా ధృవీకరించబడింది',
      'మొబైల్ OTP ధృవీకరించబడింది',
      '18+ అర్హత & సమ్మతి సేవ్ చేయబడింది',
      'మీ ప్రత్యేక హ్యాండిల్‌ను రిజర్వ్ చేయండి',
      'క్రియేటర్ ప్రొఫైల్ & క్రాఫ్ట్ సేవ్ చేయబడింది',
      'పోర్ట్‌ఫోలియో అంశం సమర్పించబడింది',
      'మొదటి ప్రాజెక్ట్ సృష్టించబడింది',
      'మొదటి రోల్ కాల్ డ్రాఫ్ట్ చేయబడింది',
    ],
  },
  ta: {
    searchAria: 'பணி அழைப்புகள் மற்றும் திரைப்படக் குழுவைத் தேடு',
    searchPlaceholder: 'பணி அழைப்புகள் அல்லது குழுவைத் தேடு (DP, எடிட்டர், தமிழ், சென்னை)…',
    searchBtn: 'தேடு',
    nextStepEyebrow: 'உங்கள் அடுத்த படி',
    readinessTitle: (done, total) => `கணக்கு தயார்நிலை: ${total} இல் ${done} முடிந்தது`,
    unreadLabel: (n) => `${n} படிக்காதவை`,
    alertsLabel: 'அறிவிப்புகள்',
    continuePrefix: 'தொடரவும்',
    exploreCta: 'பணி அழைப்புகள் & குழுவைப் பார்',
    reviewerQueue: 'மதிப்பாய்வு வரிசை',
    allMilestones: (n) => `அனைத்து ${n} அமைப்பு படிகளையும் பார்`,
    liveRoleCalls: 'நேரலை பணி அழைப்புகள்',
    seeAll: 'அனைத்தையும் பார் →',
    communityCreators: 'சமூகப் படைப்பாளர்கள்',
    directory: 'பட்டியல் →',
    apply: 'விண்ணப்பி →',
    you: '(நீங்கள்)',
    clearedItems: (n) => `${n} அனுமதிக்கப்பட்டவை`,
    noCallsTitle: 'சரிபார்க்கப்பட்ட பணி அழைப்புகள் இன்னும் வெளியிடப்படவில்லை',
    noCallsBody: 'சுயாதீன மதிப்பாய்வாளர் /reviews இல் திட்டத்தை அங்கீகரித்து உரிமையாளர் பணி அழைப்பை வெளியிட்டதும் இங்கே தோன்றும்.',
    noCreatorsTitle: 'பொதுப் படைப்பாளர் சுயவிவரங்கள் இன்னும் இல்லை',
    noCreatorsBody: '@பெயர் கொண்ட சரிபார்க்கப்பட்ட சுயவிவரங்கள் இங்கே தோன்றும்.',
    customizeBtn: 'விட்ஜெட்களை தனிப்பயனாக்கு',
    doneCustomizingBtn: 'முடிந்தது',
    resetLayoutBtn: 'வடிவமைப்பை மீட்டமை',
    layoutResetToast: 'டாஷ்போர்டு விட்ஜெட் வடிவமைப்பு மீட்டமைக்கப்பட்டது',
    widgetHiddenToast: (name) => `${name} மறைக்கப்பட்டது`,
    undoLabel: 'செயல்தவிர்',
    moveUpAria: (name) => `${name} மேலே நகர்த்து`,
    moveDownAria: (name) => `${name} கீழே நகர்த்து`,
    hideWidgetAria: (name) => `${name} மறை`,
    showWidgetAria: (name) => `${name} காட்டு`,
    hiddenWidgetsLabel: 'மறைக்கப்பட்ட விட்ஜெட்கள்',
    allWidgetsHiddenTitle: 'அனைத்து டாஷ்போர்டு விட்ஜெட்களும் மறைக்கப்பட்டுள்ளன',
    allWidgetsHiddenBody: 'மேலே இருந்து ஒரு விட்ஜெட்டை மீண்டும் இயக்கவும் அல்லது வடிவமைப்பை மீட்டமைக்கவும்.',
    dragHint: 'வரிசையை மாற்ற விட்ஜெட்களை இழுக்கவும் அல்லது ↑/↓ பொத்தான்களைப் பயன்படுத்தவும்',
    widgetLabels: {
      'activation-checklist': 'கணக்கு தயார்நிலை',
      'live-role-calls': 'நேரலை பணி அழைப்புகள்',
      'community-creators': 'சமூகப் படைப்பாளர்கள்',
    },
    steps: [
      'மின்னஞ்சல் சரிபார்க்கப்பட்டது',
      'கைபேசி OTP சரிபார்க்கப்பட்டது',
      '18+ தகுதி & ஒப்புதல் சேமிக்கப்பட்டது',
      'உங்கள் தனித்துவமான @பெயரைப் பதிவு செய்யுங்கள்',
      'படைப்பாளர் சுயவிவரம் & கலை சேமிக்கப்பட்டது',
      'பணித்தொகுப்பு உருப்படி சமர்ப்பிக்கப்பட்டது',
      'முதல் திட்டம் உருவாக்கப்பட்டது',
      'முதல் பணி அழைப்பு வரைவு செய்யப்பட்டது',
    ],
  },
};

export function HomeDashboard() {
  const { account, loading, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const { showToast } = useToast();
  const copy = DASH_COPY[locale] ?? DASH_COPY.en;
  const router = useRouter();
  const queryClient = useQueryClient();

  const [quickQuery, setQuickQuery] = useState('');
  const [customizing, setCustomizing] = useState(false);
  const [dragSourceId, setDragSourceId] = useState<DashboardWidgetId | null>(null);
  const [dragOverId, setDragOverId] = useState<DashboardWidgetId | null>(null);
  const [layout, setLayout] = useState<DashboardLayoutState>(() => createDefaultDashboardLayout());

  const ready = Boolean(account && account.status === 'CONTACTS_VERIFIED' && account.ageEligible);
  const accountId = account?.accountId ?? 'anon';

  useEffect(() => {
    setLayout(readDashboardLayout(accountId));
  }, [accountId]);

  const progressQuery = useQuery({
    queryKey: ['dashboard-progress', accountId],
    enabled: ready,
    queryFn: async () => {
      const [me, pr, op, notifs] = await Promise.all([
        apiGet<'profile/me', { handle?: string | null; portfolio?: unknown[] }>('profile/me'),
        apiGet<'opportunities/projects', { projects?: unknown[] }>('opportunities/projects'),
        apiGet<'opportunities/list', { opportunities?: unknown[] }>('opportunities/list'),
        apiGet<'hiring/notifications', { inbox?: Array<{ readAt: number | null }> }>('hiring/notifications'),
      ]);
      const inbox = notifs.ok ? (notifs.data.inbox ?? []) : [];
      return {
        hasHandle: Boolean(me.ok && me.data.handle),
        handle: me.ok ? (me.data.handle ?? null) : null,
        hasProfile: me.ok,
        portfolioCount: me.ok ? (me.data.portfolio?.length ?? 0) : 0,
        projectCount: pr.ok ? (pr.data.projects?.length ?? 0) : 0,
        oppCount: op.ok ? (op.data.opportunities?.length ?? 0) : 0,
        unreadAlerts: inbox.filter((n) => !n.readAt).length,
      };
    },
  });

  const feedQuery = useQuery({
    queryKey: ['community-feed', 'home-summary', accountId],
    enabled: ready,
    queryFn: async () => {
      const res = await apiGet<'opportunities/search', { items?: FeedRoleCall[]; profiles?: FeedProfile[] }>('opportunities/search');
      return {
        items: res.ok ? (res.data.items ?? []).slice(0, 6) : [],
        profiles: res.ok ? (res.data.profiles ?? []).slice(0, 6) : [],
      };
    },
  });

  useEffect(() => {
    if (!ready) return;
    return addRealtimeListener((env) => {
      if (env.event.startsWith('notification.') || env.event === 'dm.inquiry') {
        void queryClient.invalidateQueries({ queryKey: ['dashboard-progress', accountId] });
      }
    });
  }, [ready, accountId, addRealtimeListener, queryClient]);

  function onQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    const qs = quickQuery.trim() ? `?q=${encodeURIComponent(quickQuery.trim())}` : '';
    router.push(`/search${qs}`);
  }

  function updateLayout(next: DashboardLayoutState) {
    const saved = writeDashboardLayout(accountId, next);
    setLayout(saved);
  }

  function handleMove(id: DashboardWidgetId, direction: 'up' | 'down') {
    updateLayout({
      ...layout,
      order: moveWidget(layout.order, id, direction),
    });
  }

  function handleToggleVisibility(id: DashboardWidgetId) {
    const wasHidden = layout.hiddenIds.includes(id);
    const nextHidden = toggleWidgetVisibility(layout.hiddenIds, id);
    updateLayout({
      ...layout,
      hiddenIds: nextHidden,
    });
    if (!wasHidden) {
      const label = copy.widgetLabels[id];
      showToast({
        title: copy.widgetHiddenToast(label),
        tone: 'info',
        action: {
          label: copy.undoLabel,
          onClick: () => {
            const latest = readDashboardLayout(accountId);
            updateLayout({
              ...latest,
              hiddenIds: latest.hiddenIds.filter((x) => x !== id),
            });
          },
        },
      });
    }
  }

  function handleResetLayout() {
    updateLayout(createDefaultDashboardLayout());
    showToast({ title: copy.layoutResetToast, tone: 'success' });
  }

  function handleDragStart(event: DragEvent<HTMLElement>, id: DashboardWidgetId) {
    setDragSourceId(id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
    }
  }

  function handleDragOver(event: DragEvent<HTMLElement>, id: DashboardWidgetId) {
    event.preventDefault();
    if (dragOverId !== id) {
      setDragOverId(id);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>, targetId: DashboardWidgetId) {
    event.preventDefault();
    const rawId = event.dataTransfer?.getData('text/plain') || dragSourceId;
    if (rawId && DEFAULT_DASHBOARD_WIDGETS.includes(rawId as DashboardWidgetId)) {
      const fromId = rawId as DashboardWidgetId;
      if (fromId !== targetId) {
        updateLayout({
          ...layout,
          order: reorderWidgets(layout.order, fromId, targetId),
        });
      }
    }
    setDragSourceId(null);
    setDragOverId(null);
  }

  function handleDragEnd() {
    setDragSourceId(null);
    setDragOverId(null);
  }

  const searchBar = (
    <form className="mf-spotlight" data-tour="dashboard-search" onSubmit={onQuickSearch}>
      <Search size={17} style={{ color: 'var(--mf-ink-muted)', flexShrink: 0 }} aria-hidden="true" />
      <input
        aria-label={copy.searchAria}
        placeholder={copy.searchPlaceholder}
        value={quickQuery}
        onChange={(e) => setQuickQuery(e.target.value)}
      />
      <button type="submit" className="mf-btn mf-btn-inverse mf-btn-sm">{copy.searchBtn}</button>
    </form>
  );

  if (loading || !account) return searchBar;

  const prog = progressQuery.data ?? {
    hasHandle: false, handle: null, hasProfile: false,
    portfolioCount: 0, projectCount: 0, oppCount: 0, unreadAlerts: 0,
  };
  const feedItems = feedQuery.data?.items ?? [];
  const feedProfiles = feedQuery.data?.profiles ?? [];

  const steps = [
    { done: Boolean(account.emailVerifiedAt), label: copy.steps[0], href: '/signup' },
    { done: Boolean(account.phoneVerifiedAt), label: copy.steps[1], href: '/signup' },
    { done: Boolean(account.ageEligible), label: copy.steps[2], href: '/signup' },
    { done: prog.hasHandle, label: prog.handle ? `${copy.steps[3]} (@${prog.handle})` : copy.steps[3], href: '/onboarding' },
    { done: prog.hasProfile, label: copy.steps[4], href: '/profile/edit' },
    { done: prog.portfolioCount > 0, label: `${copy.steps[5]} (${prog.portfolioCount})`, href: '/portfolio' },
    { done: prog.projectCount > 0, label: `${copy.steps[6]} (${prog.projectCount})`, href: '/projects' },
    { done: prog.oppCount > 0, label: `${copy.steps[7]} (${prog.oppCount})`, href: '/opportunities' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const pct = Math.round((doneCount / steps.length) * 100);
  const nextStep = steps.find((s) => !s.done);

  const visibleWidgets = layout.order.filter((id) => !layout.hiddenIds.includes(id));

  function renderWidgetControls(id: DashboardWidgetId, index: number, total: number) {
    if (!customizing) return null;
    const label = copy.widgetLabels[id];
    return (
      <div
        className="mf-row-between"
        style={{
          padding: '0.45rem 0.65rem',
          borderRadius: 'var(--mf-radius-xs)',
          background: 'var(--mf-surface-subtle)',
          border: '1px dashed var(--mf-border-strong)',
          gap: '0.5rem',
        }}
      >
        <span className="mf-row mf-hint" style={{ gap: '0.35rem', cursor: 'grab' }}>
          <GripVertical size={14} aria-hidden="true" />
          <strong style={{ color: 'var(--mf-ink)', fontSize: '0.78rem' }}>{label}</strong>
        </span>
        <div className="mf-row" style={{ gap: '0.25rem' }}>
          <button
            type="button"
            className="mf-btn mf-btn-ghost mf-btn-sm"
            disabled={index === 0}
            aria-label={copy.moveUpAria(label)}
            onClick={() => handleMove(id, 'up')}
          >
            <ArrowUp size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="mf-btn mf-btn-ghost mf-btn-sm"
            disabled={index >= total - 1}
            aria-label={copy.moveDownAria(label)}
            onClick={() => handleMove(id, 'down')}
          >
            <ArrowDown size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="mf-btn mf-btn-ghost mf-btn-sm"
            aria-label={copy.hideWidgetAria(label)}
            onClick={() => handleToggleVisibility(id)}
          >
            <EyeOff size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  function renderWidget(id: DashboardWidgetId, index: number, total: number) {
    const isDropTarget = dragOverId === id && dragSourceId !== id;
    const wrapperStyle = {
      gridColumn: id === 'activation-checklist' ? '1 / -1' : undefined,
      outline: isDropTarget ? '2px dashed var(--mf-primary)' : undefined,
      outlineOffset: isDropTarget ? '3px' : undefined,
      borderRadius: 'var(--mf-radius)',
      opacity: dragSourceId === id ? 0.6 : 1,
    };

    const dragProps = {
      draggable: customizing,
      onDragStart: (e: DragEvent<HTMLElement>) => handleDragStart(e, id),
      onDragOver: (e: DragEvent<HTMLElement>) => handleDragOver(e, id),
      onDrop: (e: DragEvent<HTMLElement>) => handleDrop(e, id),
      onDragEnd: handleDragEnd,
      'data-widget-id': id,
    };

    if (id === 'activation-checklist') {
      return (
        <section key={id} className="mf-card mf-stack" style={wrapperStyle} {...dragProps}>
          {renderWidgetControls(id, index, total)}
          <div className="mf-row-between" style={{ gap: '0.75rem' }}>
            <div>
              <p className="mf-eyebrow">{copy.nextStepEyebrow}</p>
              <h2 className="mf-h2" style={{ margin: 0 }}>{copy.readinessTitle(doneCount, steps.length)}</h2>
            </div>
            <div className="mf-row">
              <Link href="/settings/notifications" className="mf-btn mf-btn-secondary mf-btn-sm">
                <Bell size={14} aria-hidden="true" /> {prog.unreadAlerts > 0 ? copy.unreadLabel(prog.unreadAlerts) : copy.alertsLabel}
              </Link>
              {prog.handle && (
                <Link href={`/u/${encodeURIComponent(prog.handle)}`} className="mf-btn mf-btn-secondary mf-btn-sm">
                  @{prog.handle}
                </Link>
              )}
              <Badge tone={doneCount === steps.length ? 'success' : 'info'}>{pct}%</Badge>
            </div>
          </div>

          <div
            className="mf-progress-track"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Onboarding completion ${pct}%`}
          >
            <div className="mf-progress-fill" style={{ width: `${pct}%` }} />
          </div>

          <div className="mf-row-between">
            {nextStep ? (
              <Link href={nextStep.href} className="mf-btn mf-btn-primary mf-btn-sm">
                {copy.continuePrefix}: {nextStep.label} <ArrowRight size={14} aria-hidden="true" />
              </Link>
            ) : (
              <Link href="/search" className="mf-btn mf-btn-primary mf-btn-sm">
                {copy.exploreCta} <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
            <Link href="/reviews" className="mf-btn mf-btn-ghost mf-btn-sm">{copy.reviewerQueue}</Link>
          </div>

          <Disclosure summary={copy.allMilestones(steps.length)}>
            <div className="mf-grid-2">
              {steps.map((s) => (
                <Link
                  key={s.label}
                  href={s.href}
                  className="mf-card-subtle mf-row-between"
                  style={{ textDecoration: 'none', color: 'inherit', padding: '0.65rem 0.9rem' }}
                >
                  <span className="mf-row" style={{ gap: '0.5rem' }}>
                    {s.done ? (
                      <CheckCircle2 size={16} style={{ color: 'var(--mf-primary)', flexShrink: 0 }} aria-hidden="true" />
                    ) : (
                      <Circle size={16} style={{ color: 'var(--mf-ink-muted)', flexShrink: 0 }} aria-hidden="true" />
                    )}
                    <span style={{ fontWeight: s.done ? 500 : 600, fontSize: '0.88rem' }}>{s.label}</span>
                  </span>
                  {!s.done && <ArrowRight size={14} style={{ color: 'var(--mf-primary)', flexShrink: 0 }} aria-hidden="true" />}
                </Link>
              ))}
            </div>
          </Disclosure>
        </section>
      );
    }

    if (id === 'live-role-calls') {
      return (
        <section
          key={id}
          className="mf-card mf-stack"
          aria-label={copy.liveRoleCalls}
          style={wrapperStyle}
          {...dragProps}
        >
          {renderWidgetControls(id, index, total)}
          <div className="mf-row-between">
            <h2 className="mf-h2" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
              <Briefcase size={18} style={{ color: 'var(--mf-primary)' }} aria-hidden="true" /> {copy.liveRoleCalls}
            </h2>
            <Link href="/search" className="mf-btn mf-btn-ghost mf-btn-sm">{copy.seeAll}</Link>
          </div>
          {feedQuery.isLoading ? (
            <Skeleton count={3} label={t('loading')} />
          ) : feedItems.length === 0 ? (
            <EmptyState title={copy.noCallsTitle} body={copy.noCallsBody} />
          ) : (
            <div className="mf-stack-sm">
              {feedItems.map((item) => (
                <InteractiveCard key={item.id}>
                  <Link
                    href={`/opportunities/${encodeURIComponent(item.id)}`}
                    className="mf-card-subtle mf-stack-sm"
                    style={{ display: 'flex', textDecoration: 'none', color: 'inherit', gap: '0.28rem' }}
                  >
                    <div className="mf-row-between">
                      <strong>{item.title}</strong>
                      <Badge tone={item.payStatus === 'PAID' ? 'success' : 'warning'}>{item.payStatus}</Badge>
                    </div>
                    <div className="mf-hint">{item.projectTitle} · {item.craftLabel} · {item.region}</div>
                    <div className="mf-row-between" style={{ marginTop: '0.2rem' }}>
                      <span style={{ fontWeight: 600, fontSize: '0.86rem', fontVariantNumeric: 'tabular-nums' }}>
                        {formatPayRange(item, locale)}
                      </span>
                      <span className="mf-hint" style={{ color: 'var(--mf-primary)', fontWeight: 600 }}>{copy.apply}</span>
                    </div>
                  </Link>
                </InteractiveCard>
              ))}
            </div>
          )}
        </section>
      );
    }

    return (
      <section
        key={id}
        className="mf-card mf-stack"
        aria-label={copy.communityCreators}
        style={wrapperStyle}
        {...dragProps}
      >
        {renderWidgetControls(id, index, total)}
        <div className="mf-row-between">
          <h2 className="mf-h2" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
            <Users size={18} style={{ color: 'var(--mf-primary)' }} aria-hidden="true" /> {copy.communityCreators}
          </h2>
          <Link href="/search?tab=creators" className="mf-btn mf-btn-ghost mf-btn-sm">{copy.directory}</Link>
        </div>
        {feedQuery.isLoading ? (
          <Skeleton count={3} label={t('loading')} />
        ) : feedProfiles.length === 0 ? (
          <EmptyState title={copy.noCreatorsTitle} body={copy.noCreatorsBody} />
        ) : (
          <div className="mf-stack-sm">
            {feedProfiles.map((p) => (
              <InteractiveCard key={p.accountId}>
                <Link
                  href={`/u/${encodeURIComponent(p.handle)}`}
                  className="mf-card-subtle mf-stack-sm"
                  style={{ display: 'flex', textDecoration: 'none', color: 'inherit', gap: '0.22rem' }}
                >
                  <div className="mf-row-between">
                    <strong>{p.stageName} {p.accountId === accountId ? copy.you : ''}</strong>
                    <Badge tone="info">{p.craftLabel ?? p.craftId}</Badge>
                  </div>
                  <div className="mf-hint">@{p.handle}{p.region ? ` · ${p.region}` : ''} · {copy.clearedItems(p.clearedPortfolioCount)}</div>
                  {p.bio && <div className="mf-muted" style={{ fontSize: '0.86rem' }}>{p.bio}</div>}
                </Link>
              </InteractiveCard>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="mf-stack" style={{ gap: '1.35rem', marginBottom: '1.5rem' }}>
      <Reveal delay={0.04}>{searchBar}</Reveal>

      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
        <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
          {customizing && <span className="mf-hint">{copy.dragHint}</span>}
          {layout.hiddenIds.length > 0 && (
            <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
              <span className="mf-hint">{copy.hiddenWidgetsLabel}:</span>
              {layout.hiddenIds.map((hid) => (
                <button
                  key={hid}
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  aria-label={copy.showWidgetAria(copy.widgetLabels[hid])}
                  onClick={() => handleToggleVisibility(hid)}
                >
                  <Eye size={13} aria-hidden="true" />
                  <span>{copy.widgetLabels[hid]}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mf-row" style={{ gap: '0.4rem' }}>
          <button
            type="button"
            className={`mf-btn ${customizing ? 'mf-btn-primary' : 'mf-btn-secondary'} mf-btn-sm`}
            aria-pressed={customizing}
            onClick={() => setCustomizing((prev) => !prev)}
            data-testid="customize-dashboard-btn"
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span>{customizing ? copy.doneCustomizingBtn : copy.customizeBtn}</span>
          </button>
          {(customizing ||
            layout.hiddenIds.length > 0 ||
            layout.order.join(',') !== DEFAULT_DASHBOARD_WIDGETS.join(',')) && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={handleResetLayout}
              data-testid="reset-dashboard-layout-btn"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{copy.resetLayoutBtn}</span>
            </button>
          )}
        </div>
      </div>

      {customizing && (
        <div
          className="mf-card-subtle mf-row"
          style={{
            flexWrap: 'wrap',
            gap: '0.5rem',
            padding: '0.75rem 0.9rem',
            borderRadius: 'var(--mf-radius-sm)',
          }}
        >
          {layout.order.map((wid) => {
            const visible = !layout.hiddenIds.includes(wid);
            return (
              <button
                key={wid}
                type="button"
                className={`mf-chip-btn`}
                data-selected={visible}
                aria-pressed={visible}
                onClick={() => handleToggleVisibility(wid)}
              >
                {visible ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
                <span>{copy.widgetLabels[wid]}</span>
              </button>
            );
          })}
        </div>
      )}

      {visibleWidgets.length === 0 ? (
        <EmptyState
          title={copy.allWidgetsHiddenTitle}
          body={copy.allWidgetsHiddenBody}
          action={
            <button
              type="button"
              className="mf-btn mf-btn-primary mf-btn-sm"
              onClick={handleResetLayout}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{copy.resetLayoutBtn}</span>
            </button>
          }
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))',
            alignItems: 'start',
            gap: '1.35rem',
          }}
        >
          {visibleWidgets.map((wid, idx) =>
            renderWidget(wid, idx, visibleWidgets.length),
          )}
        </div>
      )}
    </div>
  );
}
