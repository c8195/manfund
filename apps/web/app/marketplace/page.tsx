'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Flag, MapPin, MessageSquare, Package, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, Badge, EmptyState, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

interface ListingRow {
  id: string;
  owner_id?: string;
  resource_type: string;
  title: string;
  description: string;
  region: string;
  privacy_safe_area: string;
  status?: string;
  inventory_state: string;
  off_platform_disclaimer: string;
}

interface EnquiryRow {
  id: string;
  listing_id: string;
  requester_id: string;
  owner_id: string;
  message: string;
  is_in_kind_sponsorship: boolean;
  contact_consent_email: boolean;
  contact_consent_phone: boolean;
  status: string;
  response_note: string | null;
}

const MARKETPLACE_COPY: Record<Locale, {
  eyebrow: string;
  lead: string;
  offPlatformBadge: string;
  filterRegionPlaceholder: string;
  allTypes: string;
  searchBtn: string;
  publishedHeading: string;
  noPublishedTitle: string;
  noPublishedBody: string;
  holdBtn: string;
  enquireBtn: string;
  disputeBtn: string;
  fileDisputeHeading: string;
  disputePlaceholder: string;
  submitDispute: string;
  cancel: string;
  manageHeading: string;
  submitReview: string;
  publish: string;
  toggleReserved: string;
  toggleAvailable: string;
  closeListing: string;
  listDraftHeading: string;
  typeLabel: string;
  regionLabel: string;
  titleLabel: string;
  areaLabel: string;
  areaPlaceholder: string;
  descriptionLabel: string;
  saveDraftBtn: string;
  holdHeading: string;
  selectListingOpt: string;
  startLabel: string;
  endLabel: string;
  ttlLabel: string;
  placeHoldBtn: string;
  enquiryHeading: string;
  enquiryPlaceholder: string;
  inKindLabel: string;
  shareEmailLabel: string;
  sharePhoneLabel: string;
  sendEnquiryBtn: string;
  inboxHeading: string;
  responseNotePlaceholder: string;
  inKindProposal: string;
  enquiryKind: string;
  accept: string;
  reject: string;
  close: string;
}> = {
  en: {
    eyebrow: 'Phase L2 · Introductions-Only Marketplace (MF-101 – MF-118)',
    lead: 'No mandatory published prices, no checkout, and no payment custody. Holds block overlapping dates safely; contact reveal is consent-gated.',
    offPlatformBadge: 'Off-platform terms only',
    filterRegionPlaceholder: 'Filter by region (e.g. Hyderabad)',
    allTypes: 'All types',
    searchBtn: 'Search',
    publishedHeading: 'Published resources',
    noPublishedTitle: 'No published resource listings yet',
    noPublishedBody: 'No published resource listings match your current filters. Adjust filters or list a resource draft.',
    holdBtn: 'Hold',
    enquireBtn: 'Enquire',
    disputeBtn: 'Dispute',
    fileDisputeHeading: 'File dispute on listing',
    disputePlaceholder: 'Describe issue (min 10 chars)',
    submitDispute: 'Submit dispute',
    cancel: 'Cancel',
    manageHeading: 'Manage my listings',
    submitReview: 'Submit for review',
    publish: 'Publish',
    toggleReserved: 'Toggle RESERVED',
    toggleAvailable: 'Toggle AVAILABLE',
    closeListing: 'Close',
    listDraftHeading: 'List a resource (draft)',
    typeLabel: 'Type',
    regionLabel: 'Region',
    titleLabel: 'Title',
    areaLabel: 'Privacy-safe area (never exact street address)',
    areaPlaceholder: 'e.g. Jubilee Hills',
    descriptionLabel: 'Description',
    saveDraftBtn: 'Save listing draft',
    holdHeading: 'Place tentative hold (MF-106/107)',
    selectListingOpt: 'Select published listing',
    startLabel: 'Start',
    endLabel: 'End',
    ttlLabel: 'Hold expiry (hours, max 168)',
    placeHoldBtn: 'Place overlap-guarded hold',
    enquiryHeading: 'Send structured enquiry (MF-108–110 / MF-116)',
    enquiryPlaceholder: 'Describe shoot dates & needs (min 10 chars)',
    inKindLabel: 'In-kind sponsorship proposal (MF-116)',
    shareEmailLabel: 'Share my email if accepted',
    sharePhoneLabel: 'Share my phone if accepted',
    sendEnquiryBtn: 'Send enquiry',
    inboxHeading: 'Enquiries inbox',
    responseNotePlaceholder: 'Optional response note',
    inKindProposal: 'In-kind proposal',
    enquiryKind: 'Enquiry',
    accept: 'Accept',
    reject: 'Reject',
    close: 'Close',
  },
  hi: {
    eyebrow: 'चरण L2 · केवल परिचय मार्केटप्लेस (MF-101 – MF-118)',
    lead: 'कोई अनिवार्य मूल्य, चेकआउट या भुगतान अभिरक्षा नहीं। होल्ड ओवरलैपिंग तिथियों को रोकते हैं; संपर्क साझा करना सहमति-आधारित है।',
    offPlatformBadge: 'केवल ऑफ-प्लेटफ़ॉर्म शर्तें',
    filterRegionPlaceholder: 'क्षेत्र से फ़िल्टर करें (जैसे हैदराबाद)',
    allTypes: 'सभी प्रकार',
    searchBtn: 'खोजें',
    publishedHeading: 'प्रकाशित संसाधन',
    noPublishedTitle: 'कोई प्रकाशित संसाधन सूची नहीं',
    noPublishedBody: 'आपके वर्तमान फ़िल्टर से कोई सूची मेल नहीं खाती। फ़िल्टर बदलें या नया ड्राफ्ट बनाएं।',
    holdBtn: 'होल्ड',
    enquireBtn: 'पूछताछ',
    disputeBtn: 'विवाद',
    fileDisputeHeading: 'सूची पर विवाद दर्ज करें',
    disputePlaceholder: 'समस्या का वर्णन करें (न्यूनतम 10 अक्षर)',
    submitDispute: 'विवाद सबमिट करें',
    cancel: 'रद्द करें',
    manageHeading: 'मेरी सूचियाँ प्रबंधित करें',
    submitReview: 'समीक्षा के लिए भेजें',
    publish: 'प्रकाशित करें',
    toggleReserved: 'RESERVED में बदलें',
    toggleAvailable: 'AVAILABLE में बदलें',
    closeListing: 'बंद करें',
    listDraftHeading: 'संसाधन सूचीबद्ध करें (ड्राफ्ट)',
    typeLabel: 'प्रकार',
    regionLabel: 'क्षेत्र',
    titleLabel: 'शीर्षक',
    areaLabel: 'गोपनीयता-सुरक्षित क्षेत्र (सटीक पता नहीं)',
    areaPlaceholder: 'जैसे जुबली हिल्स',
    descriptionLabel: 'विवरण',
    saveDraftBtn: 'सूची ड्राफ्ट सहेजें',
    holdHeading: 'अस्थायी होल्ड लगाएं (MF-106/107)',
    selectListingOpt: 'प्रकाशित सूची चुनें',
    startLabel: 'प्रारंभ',
    endLabel: 'समाप्ति',
    ttlLabel: 'होल्ड अवधि (घंटे, अधिकतम 168)',
    placeHoldBtn: 'ओवरलैप-सुरक्षित होल्ड लगाएं',
    enquiryHeading: 'संरचित पूछताछ भेजें (MF-108–110 / MF-116)',
    enquiryPlaceholder: 'शूट तिथियों और आवश्यकताओं का वर्णन करें (न्यूनतम 10 अक्षर)',
    inKindLabel: 'वस्तु-विनिमय प्रायोजन प्रस्ताव (MF-116)',
    shareEmailLabel: 'स्वीकृत होने पर मेरा ईमेल साझा करें',
    sharePhoneLabel: 'स्वीकृत होने पर मेरा फ़ोन साझा करें',
    sendEnquiryBtn: 'पूछताछ भेजें',
    inboxHeading: 'पूछताछ इनबॉक्स',
    responseNotePlaceholder: 'वैकल्पिक उत्तर नोट',
    inKindProposal: 'वस्तु-विनिमय प्रस्ताव',
    enquiryKind: 'पूछताछ',
    accept: 'स्वीकार करें',
    reject: 'अस्वीकार करें',
    close: 'बंद करें',
  },
  te: {
    eyebrow: 'దశ L2 · పరిచయాల మార్కెట్‌ప్లేస్ (MF-101 – MF-118)',
    lead: 'తప్పనిసరి ధరలు, చెక్‌అవుట్ లేదా చెల్లింపు కస్టడీ లేవు. హోల్డ్‌లు అతివ్యాప్తి తేదీలను నిరోధిస్తాయి; సంప్రదింపు వివరాలు సమ్మతితో మాత్రమే కనిపిస్తాయి.',
    offPlatformBadge: 'ఆఫ్-ప్లాట్‌ఫామ్ నిబంధనలు మాత్రమే',
    filterRegionPlaceholder: 'ప్రాంతం ద్వారా ఫిల్టర్ చేయండి (ఉదా. హైదరాబాద్)',
    allTypes: 'అన్ని రకాలు',
    searchBtn: 'వెతకండి',
    publishedHeading: 'ప్రచురించిన వనరులు',
    noPublishedTitle: 'ప్రచురించిన వనరుల జాబితాలు లేవు',
    noPublishedBody: 'ప్రస్తుత ఫిల్టర్‌లకు సరిపోయే జాబితాలు లేవు. ఫిల్టర్‌లను మార్చండి లేదా డ్రాఫ్ట్ జోడించండి.',
    holdBtn: 'హోల్డ్',
    enquireBtn: 'విచారణ',
    disputeBtn: 'వివాదం',
    fileDisputeHeading: 'జాబితాపై వివాదం నమోదు చేయండి',
    disputePlaceholder: 'సమస్యను వివరించండి (కనీసం 10 అక్షరాలు)',
    submitDispute: 'వివాదం సమర్పించండి',
    cancel: 'రద్దు చేయండి',
    manageHeading: 'నా జాబితాలను నిర్వహించండి',
    submitReview: 'సమీక్షకు పంపండి',
    publish: 'ప్రచురించండి',
    toggleReserved: 'RESERVED కు మార్చండి',
    toggleAvailable: 'AVAILABLE కు మార్చండి',
    closeListing: 'మూసివేయండి',
    listDraftHeading: 'వనరును జాబితా చేయండి (డ్రాఫ్ట్)',
    typeLabel: 'రకం',
    regionLabel: 'ప్రాంతం',
    titleLabel: 'శీర్షిక',
    areaLabel: 'గోప్యతా-సురక్షిత ప్రాంతం (ఖచ్చితమైన చిరునామా కాదు)',
    areaPlaceholder: 'ఉదా. జూబ్లీ హిల్స్',
    descriptionLabel: 'వివరణ',
    saveDraftBtn: 'జాబితా డ్రాఫ్ట్ సేవ్ చేయండి',
    holdHeading: 'తాత్కాలిక హోల్డ్ పెట్టండి (MF-106/107)',
    selectListingOpt: 'ప్రచురించిన జాబితాను ఎంచుకోండి',
    startLabel: 'ప్రారంభం',
    endLabel: 'ముగింపు',
    ttlLabel: 'హోల్డ్ గడువు (గంటలు, గరిష్టం 168)',
    placeHoldBtn: 'హోల్డ్ పెట్టండి',
    enquiryHeading: 'నిర్మాణాత్మక విచారణ పంపండి (MF-108–110 / MF-116)',
    enquiryPlaceholder: 'షూట్ తేదీలు & అవసరాలను వివరించండి (కనీసం 10 అక్షరాలు)',
    inKindLabel: 'ఇన్-కైండ్ స్పాన్సర్‌షిప్ ప్రతిపాదన (MF-116)',
    shareEmailLabel: 'అంగీకరించబడితే నా ఇమెయిల్ పంచుకోండి',
    sharePhoneLabel: 'అంగీకరించబడితే నా ఫోన్ పంచుకోండి',
    sendEnquiryBtn: 'విచారణ పంపండి',
    inboxHeading: 'విచారణల ఇన్‌బాక్స్',
    responseNotePlaceholder: 'ఐచ్ఛిక ప్రతిస్పందన గమనిక',
    inKindProposal: 'ఇన్-కైండ్ ప్రతిపాదన',
    enquiryKind: 'విచారణ',
    accept: 'అంగీకరించండి',
    reject: 'తిరస్కరించండి',
    close: 'మూసివేయండి',
  },
  ta: {
    eyebrow: 'நிலை L2 · அறிமுக சந்தை (MF-101 – MF-118)',
    lead: 'கட்டாய விலைகள், செக்அவுட் அல்லது பணப் பாதுகாப்பு இல்லை. ஹோல்டுகள் ஒன்றுடன் ஒன்று சேரும் தேதிகளைத் தடுக்கின்றன; தொடர்பு விவரம் சம்மதத்துடன் மட்டுமே.',
    offPlatformBadge: 'தளத்திற்கு வெளியிலான விதிமுறைகள் மட்டுமே',
    filterRegionPlaceholder: 'பகுதி வாரியாக வடிகட்டவும் (எ.கா. ஹைதராபாத்)',
    allTypes: 'அனைத்து வகைகள்',
    searchBtn: 'தேடு',
    publishedHeading: 'வெளியிடப்பட்ட வளங்கள்',
    noPublishedTitle: 'வெளியிடப்பட்ட வள பட்டியல்கள் இல்லை',
    noPublishedBody: 'தற்போதைய வடிகட்டிகளுக்கு பொருந்தும் பட்டியல்கள் இல்லை. வடிகட்டிகளை மாற்றவும் அல்லது வரைவு சேர்க்கவும்.',
    holdBtn: 'ஹோல்ட்',
    enquireBtn: 'விசாரணை',
    disputeBtn: 'சர்ச்சை',
    fileDisputeHeading: 'பட்டியலில் சர்ச்சையைப் பதிவு செய்',
    disputePlaceholder: 'சிக்கலை விவரிக்கவும் (குறைந்தது 10 எழுத்துகள்)',
    submitDispute: 'சர்ச்சையை சமர்ப்பி',
    cancel: 'ரத்து செய்',
    manageHeading: 'எனது பட்டியல்களை நிர்வகி',
    submitReview: 'மதிப்பாய்வுக்கு அனுப்பு',
    publish: 'வெளியிடு',
    toggleReserved: 'RESERVED என மாற்று',
    toggleAvailable: 'AVAILABLE என மாற்று',
    closeListing: 'மூடு',
    listDraftHeading: 'ஒரு வளத்தைப் பட்டியலிடு (வரைவு)',
    typeLabel: 'வகை',
    regionLabel: 'பகுதி',
    titleLabel: 'தலைப்பு',
    areaLabel: 'தனியுரிமை-பாதுகாப்பான பகுதி (துல்லியமான முகவரி அல்ல)',
    areaPlaceholder: 'எ.கா. ஜூப்ளி ஹில்ஸ்',
    descriptionLabel: 'விளக்கம்',
    saveDraftBtn: 'பட்டியல் வரைவை சேமி',
    holdHeading: 'தற்காலிக ஹோல்ட் வைக்கவும் (MF-106/107)',
    selectListingOpt: 'வெளியிடப்பட்ட பட்டியலைத் தேர்ந்தெடுக்கவும்',
    startLabel: 'தொடக்கம்',
    endLabel: 'முடிவு',
    ttlLabel: 'ஹோல்ட் காலாவதி (மணிநேரம், அதிகபட்சம் 168)',
    placeHoldBtn: 'ஹோல்ட் வைக்கவும்',
    enquiryHeading: 'கட்டமைக்கப்பட்ட விசாரணையை அனுப்பு (MF-108–110 / MF-116)',
    enquiryPlaceholder: 'படப்பிடிப்பு தேதிகள் & தேவைகளை விவரிக்கவும் (குறைந்தது 10 எழுத்துகள்)',
    inKindLabel: 'பொருள் வழி ஸ்பான்சர்ஷிப் முன்மொழிவு (MF-116)',
    shareEmailLabel: 'ஏற்றுக்கொள்ளப்பட்டால் என் மின்னஞ்சலைப் பகிரவும்',
    sharePhoneLabel: 'ஏற்றுக்கொள்ளப்பட்டால் என் தொலைபேசியைப் பகிரவும்',
    sendEnquiryBtn: 'விசாரணையை அனுப்பு',
    inboxHeading: 'விசாரணை இன்பாக்ஸ்',
    responseNotePlaceholder: 'விருப்ப பதில் குறிப்பு',
    inKindProposal: 'பொருள் வழி முன்மொழிவு',
    enquiryKind: 'விசாரணை',
    accept: 'ஏற்றுக்கொள்',
    reject: 'நிராகரி',
    close: 'மூடு',
  },
};

export default function MarketplacePage() {
  const { account } = useAuth();
  const { locale, t } = useI18n();
  const c = MARKETPLACE_COPY[locale] ?? MARKETPLACE_COPY.en;
  const qc = useQueryClient();

  const [regionFilter, setRegionFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [title, setTitle] = useState('');
  const [resourceType, setResourceType] = useState('EQUIPMENT');
  const [region, setRegion] = useState('Hyderabad');
  const [area, setArea] = useState('');
  const [description, setDescription] = useState('');

  const [holdListingId, setHoldListingId] = useState('');
  const [holdStart, setHoldStart] = useState('2026-12-26T09:00');
  const [holdEnd, setHoldEnd] = useState('2026-12-27T18:00');
  const [holdTtl, setHoldTtl] = useState(24);

  const [enqListingId, setEnqListingId] = useState('');
  const [enqMsg, setEnqMsg] = useState('');
  const [enqInKind, setEnqInKind] = useState(false);
  const [enqConsentEmail, setEnqConsentEmail] = useState(false);
  const [enqConsentPhone, setEnqConsentPhone] = useState(false);
  const [respNote, setRespNote] = useState('');

  const [dispListingId, setDispListingId] = useState('');
  const [dispReason, setDispReason] = useState('');

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const accountKey = account?.accountId ?? 'anon';
  const publicQueryKey = ['marketplace-public', accountKey, regionFilter.trim(), typeFilter] as const;
  const privateQueryKey = ['marketplace-private', accountKey] as const;

  const publicQuery = useQuery({
    queryKey: publicQueryKey,
    queryFn: async () => {
      const res = await apiGet<'marketplace/search', { listings: ListingRow[] }>('marketplace/search', {
        region: regionFilter.trim() || undefined,
        type: typeFilter || undefined,
      });
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.listings ?? [];
    },
  });

  const privateQuery = useQuery({
    queryKey: privateQueryKey,
    enabled: Boolean(account),
    queryFn: async () => {
      const [mineRes, enqRes] = await Promise.all([
        apiGet<'marketplace/listings', { listings: ListingRow[] }>('marketplace/listings'),
        apiGet<'marketplace/enquiries', { enquiries: EnquiryRow[] }>('marketplace/enquiries'),
      ]);
      return {
        myListings: mineRes.ok ? (mineRes.data.listings ?? []) : [],
        enquiries: enqRes.ok ? (enqRes.data.enquiries ?? []) : [],
      };
    },
  });

  const publicListings = publicQuery.data ?? [];
  const myListings = privateQuery.data?.myListings ?? [];
  const enquiries = privateQuery.data?.enquiries ?? [];

  useEffect(() => {
    if (!enqListingId && publicListings[0]?.id) setEnqListingId(publicListings[0].id);
    if (!holdListingId && publicListings[0]?.id) setHoldListingId(publicListings[0].id);
  }, [publicListings, enqListingId, holdListingId]);

  async function reloadAll() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['marketplace-public'] }),
      qc.invalidateQueries({ queryKey: privateQueryKey }),
    ]);
  }

  async function createDraft(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('marketplace/listings', {
      resourceType,
      title,
      region,
      privacySafeArea: area,
      description,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setTitle('');
    setArea('');
    setDescription('');
    await reloadAll();
    setNotice({ tone: 'success', text: 'Draft saved. No mandatory prices and no on-platform payments.' });
  }

  async function transition(listingId: string, nextStatus: string, inventoryState?: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('marketplace/listings/transition', {
      listingId,
      nextStatus,
      inventoryState,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await reloadAll();
    setNotice({ tone: 'success', text: `Listing updated to ${nextStatus}${inventoryState ? ` / ${inventoryState}` : ''}.` });
  }

  async function placeHold(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('marketplace/holds', {
      listingId: holdListingId,
      startIso: new Date(holdStart).toISOString(),
      endIso: new Date(holdEnd).toISOString(),
      ttlHours: Number(holdTtl) || 24,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Tentative hold placed (overlap-guarded by PostgreSQL tstzrange).' });
  }

  async function sendEnquiry(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('marketplace/enquiries', {
      listingId: enqListingId,
      message: enqMsg.trim(),
      isInKindSponsorship: enqInKind,
      contactConsentEmail: enqConsentEmail,
      contactConsentPhone: enqConsentPhone,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEnqMsg('');
    await reloadAll();
    setNotice({ tone: 'success', text: 'Structured enquiry sent (does NOT reserve inventory automatically).' });
  }

  async function respondEnquiry(enquiryId: string, status: 'ACCEPTED' | 'REJECTED' | 'CLOSED') {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('marketplace/enquiries/respond', {
      enquiryId,
      status,
      responseNote: respNote.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setRespNote('');
    await reloadAll();
    setNotice({ tone: 'success', text: `Enquiry marked ${status}.` });
  }

  async function fileDispute(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('marketplace/disputes', {
      listingId: dispListingId,
      reason: dispReason.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setDispReason('');
    setDispListingId('');
    setNotice({ tone: 'success', text: 'Listing dispute filed for review.' });
  }

  return (
    <div className="mf-stack" style={{ minWidth: 0 }}>
      <div className="mf-page-head">
        <div style={{ minWidth: 0 }}>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{t('marketplaceTitle')}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <Badge tone="warning"><ShieldAlert size={12} /> {c.offPlatformBadge}</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-row mf-wrap" style={{ gap: '0.5rem' }}>
        <input
          className="mf-input"
          style={{ flex: 1, minWidth: 180 }}
          aria-label={c.regionLabel}
          placeholder={c.filterRegionPlaceholder}
          value={regionFilter}
          onChange={(e) => setRegionFilter(e.target.value)}
        />
        <select
          className="mf-select"
          style={{ width: 180, minWidth: 0 }}
          aria-label={c.typeLabel}
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="">{c.allTypes}</option>
          {['LOCATION', 'EQUIPMENT', 'VEHICLE', 'PROP', 'SERVICE'].map((typeOpt) => (
            <option key={typeOpt} value={typeOpt}>{typeOpt}</option>
          ))}
        </select>
        <button type="button" className="mf-btn mf-btn-secondary" onClick={() => void publicQuery.refetch()}>
          {c.searchBtn}
        </button>
      </div>

      <div className="mf-grid-2">
        <div className="mf-stack" style={{ minWidth: 0 }}>
          <h2 className="mf-h2">{c.publishedHeading} ({publicListings.length})</h2>
          {publicQuery.isLoading ? (
            <div className="mf-card">
              <Skeleton count={3} label={t('loading')} />
            </div>
          ) : publicListings.length === 0 ? (
            <EmptyState title={c.noPublishedTitle} body={c.noPublishedBody} />
          ) : (
            publicListings.map((l) => (
              <div key={l.id} className="mf-card mf-stack-sm">
                <div className="mf-row-between mf-wrap" style={{ gap: '0.4rem' }}>
                  <strong>{l.title}</strong>
                  <Badge tone={l.inventory_state === 'AVAILABLE' ? 'success' : 'warning'}>{l.inventory_state}</Badge>
                </div>
                <div className="mf-muted">
                  <Package size={13} /> {l.resource_type} · <MapPin size={13} /> {l.region}{l.privacy_safe_area ? ` (${l.privacy_safe_area})` : ''}
                </div>
                {l.description && <p style={{ margin: 0 }}>{l.description}</p>}
                <p className="mf-hint" style={{ margin: 0 }}>{l.off_platform_disclaimer}</p>
                {account && (
                  <div className="mf-row mf-wrap" style={{ gap: '0.4rem' }}>
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setHoldListingId(l.id)}>
                      <CalendarClock size={13} /> {c.holdBtn}
                    </button>
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setEnqListingId(l.id)}>
                      <MessageSquare size={13} /> {c.enquireBtn}
                    </button>
                    <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setDispListingId(l.id)}>
                      <Flag size={13} /> {c.disputeBtn}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}

          {dispListingId && (
            <form className="mf-card mf-stack-sm" onSubmit={fileDispute}>
              <strong>{c.fileDisputeHeading} {dispListingId.slice(0, 8)}…</strong>
              <input
                className="mf-input"
                aria-label={c.fileDisputeHeading}
                placeholder={c.disputePlaceholder}
                value={dispReason}
                onChange={(e) => setDispReason(e.target.value)}
                required
                minLength={10}
              />
              <div className="mf-row mf-wrap">
                <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.submitDispute}</button>
                <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setDispListingId('')}>{c.cancel}</button>
              </div>
            </form>
          )}

          {account && myListings.length > 0 && (
            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2">{c.manageHeading} ({myListings.length})</h2>
              {myListings.filter((m) => m.owner_id === account.accountId).map((m) => (
                <div key={m.id} className="mf-card-subtle mf-stack-sm">
                  <div className="mf-row-between mf-wrap" style={{ gap: '0.4rem' }}>
                    <strong>{m.title}</strong>
                    <Badge tone="info">{m.status} · {m.inventory_state}</Badge>
                  </div>
                  <div className="mf-row mf-wrap" style={{ gap: '0.35rem' }}>
                    {m.status === 'DRAFT' && (
                      <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void transition(m.id, 'REVIEW')}>
                        {c.submitReview}
                      </button>
                    )}
                    {m.status === 'REVIEW' && (
                      <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void transition(m.id, 'PUBLISHED')}>
                        {c.publish}
                      </button>
                    )}
                    {m.status === 'PUBLISHED' && (
                      <>
                        <button
                          type="button"
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          disabled={busy}
                          onClick={() => void transition(m.id, 'PUBLISHED', m.inventory_state === 'AVAILABLE' ? 'RESERVED' : 'AVAILABLE')}
                        >
                          {m.inventory_state === 'AVAILABLE' ? c.toggleReserved : c.toggleAvailable}
                        </button>
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void transition(m.id, 'CLOSED')}>
                          {c.closeListing}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>

        {account && (
          <div className="mf-stack" style={{ minWidth: 0 }}>
            <form className="mf-card mf-stack-sm" onSubmit={createDraft}>
              <h2 className="mf-h2">{c.listDraftHeading}</h2>
              <div className="mf-grid-2">
                <Field htmlFor="mk-type" label={c.typeLabel}>
                  <select id="mk-type" className="mf-select" value={resourceType} onChange={(e) => setResourceType(e.target.value)}>
                    {['LOCATION', 'EQUIPMENT', 'VEHICLE', 'PROP', 'SERVICE'].map((typeOpt) => (
                      <option key={typeOpt} value={typeOpt}>{typeOpt}</option>
                    ))}
                  </select>
                </Field>
                <Field htmlFor="mk-region" label={c.regionLabel}>
                  <input id="mk-region" className="mf-input" value={region} onChange={(e) => setRegion(e.target.value)} required />
                </Field>
              </div>
              <Field htmlFor="mk-title" label={c.titleLabel}>
                <input id="mk-title" className="mf-input" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </Field>
              <Field htmlFor="mk-area" label={c.areaLabel}>
                <input id="mk-area" className="mf-input" value={area} onChange={(e) => setArea(e.target.value)} placeholder={c.areaPlaceholder} />
              </Field>
              <Field htmlFor="mk-desc" label={c.descriptionLabel}>
                <textarea id="mk-desc" className="mf-textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>{c.saveDraftBtn}</button>
            </form>

            <form className="mf-card mf-stack-sm" onSubmit={placeHold}>
              <h2 className="mf-h2">{c.holdHeading}</h2>
              <select className="mf-select" aria-label={c.holdHeading} value={holdListingId} onChange={(e) => setHoldListingId(e.target.value)} required>
                <option value="">{c.selectListingOpt}</option>
                {publicListings.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
              </select>
              <div className="mf-grid-2">
                <Field htmlFor="h-start" label={c.startLabel}>
                  <input id="h-start" type="datetime-local" className="mf-input" value={holdStart} onChange={(e) => setHoldStart(e.target.value)} required />
                </Field>
                <Field htmlFor="h-end" label={c.endLabel}>
                  <input id="h-end" type="datetime-local" className="mf-input" value={holdEnd} onChange={(e) => setHoldEnd(e.target.value)} required />
                </Field>
              </div>
              <Field htmlFor="h-ttl" label={c.ttlLabel}>
                <input id="h-ttl" type="number" min={1} max={168} className="mf-input" value={holdTtl} onChange={(e) => setHoldTtl(Number(e.target.value))} />
              </Field>
              <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !holdListingId}>{c.placeHoldBtn}</button>
            </form>

            <form className="mf-card mf-stack-sm" onSubmit={sendEnquiry}>
              <h2 className="mf-h2">{c.enquiryHeading}</h2>
              <select className="mf-select" aria-label={c.enquiryHeading} value={enqListingId} onChange={(e) => setEnqListingId(e.target.value)} required>
                <option value="">{c.selectListingOpt}</option>
                {publicListings.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
              </select>
              <textarea
                className="mf-textarea"
                aria-label={c.enquiryHeading}
                placeholder={c.enquiryPlaceholder}
                value={enqMsg}
                onChange={(e) => setEnqMsg(e.target.value)}
                required
                minLength={10}
              />
              <ToggleSwitch id="enq-ik" checked={enqInKind} onCheckedChange={setEnqInKind} label={c.inKindLabel} />
              <ToggleSwitch id="enq-em" checked={enqConsentEmail} onCheckedChange={setEnqConsentEmail} label={c.shareEmailLabel} />
              <ToggleSwitch id="enq-ph" checked={enqConsentPhone} onCheckedChange={setEnqConsentPhone} label={c.sharePhoneLabel} />
              <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !enqListingId}>{c.sendEnquiryBtn}</button>
            </form>

            {enquiries.length > 0 && (
              <section className="mf-card mf-stack-sm">
                <h2 className="mf-h2">{c.inboxHeading} ({enquiries.length})</h2>
                <input
                  className="mf-input"
                  aria-label={c.responseNotePlaceholder}
                  placeholder={c.responseNotePlaceholder}
                  value={respNote}
                  onChange={(e) => setRespNote(e.target.value)}
                />
                {enquiries.map((eq) => (
                  <div key={eq.id} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between mf-wrap">
                      <strong>{eq.is_in_kind_sponsorship ? c.inKindProposal : c.enquiryKind}</strong>
                      <Badge tone={eq.status === 'ACCEPTED' ? 'success' : 'info'}>{eq.status}</Badge>
                    </div>
                    <p style={{ margin: 0 }}>{eq.message}</p>
                    {eq.owner_id === account.accountId && eq.status === 'OPEN' && (
                      <div className="mf-row mf-wrap" style={{ gap: '0.35rem' }}>
                        <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void respondEnquiry(eq.id, 'ACCEPTED')}>{c.accept}</button>
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void respondEnquiry(eq.id, 'REJECTED')}>{c.reject}</button>
                        <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" disabled={busy} onClick={() => void respondEnquiry(eq.id, 'CLOSED')}>{c.close}</button>
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
