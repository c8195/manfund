'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Edit3,
  Inbox,
  Lock,
  Mail,
  RotateCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { ArticleMarkdownAst, SanitizedHtmlAst } from '../../../components/article-markdown-ast';
import { useToast } from '../../../components/toast-provider';
import { Alert, Badge, EmptyState, ErrorBoundary, Field, Skeleton, ToggleSwitch } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';
import { sanitizeHtmlAllowlist } from '../../../../../packages/platform/markdown-safe.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface OrgShowcase {
  id: string;
  orgId: string;
  slug: string;
  title: string;
  bodyMarkdown: string;
  bodyHtml: string;
  published: boolean;
  leadFormEnabled: boolean;
  leadFormTitle: string;
  leadFormDescription: string;
  leadButtonText: string;
  createdAt: string;
  updatedAt: string;
  orgDisplayName: string | null;
  orgType: string | null;
  orgRegion: string | null;
  orgVisibility: string | null;
  isOwner: boolean;
}

type LeadStatus = 'NEW' | 'REVIEWED' | 'ARCHIVED';

interface OrgLead {
  id: string;
  orgId: string;
  showcasePageId: string | null;
  showcaseSlug: string | null;
  showcaseTitle: string | null;
  submitterId: string;
  submitterHandle: string | null;
  submitterStageName: string | null;
  message: string;
  contactConsent: boolean;
  preferredContact: 'IN_APP' | 'EMAIL';
  status: LeadStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function leadStatusTone(status: LeadStatus): 'info' | 'success' | 'neutral' {
  switch (status) {
    case 'NEW':
      return 'info';
    case 'REVIEWED':
      return 'success';
    default:
      return 'neutral';
  }
}

const ORG_DETAIL_COPY: Record<
  Locale,
  {
    allShowcases: string;
    editShowcase: string;
    cancelEdit: string;
    aboutPrefix: string;
    ownerInbox: string;
    unavailableTitle: string;
    unavailableBody: string;
    backToShowcases: string;
    unpublishedDraft: string;
    privateOrg: string;
    ownerBadge: string;
    editShowcaseHeading: string;
    titleLabel: string;
    bodyLabel: string;
    publishedLabel: string;
    leadFormEnabledLabel: string;
    formHeadingLabel: string;
    buttonLabelField: string;
    formDescLabel: string;
    saveChangesBtn: string;
    sanitizedHtmlBadge: string;
    noDescription: string;
    consentRequiredBadge: string;
    publishToAcceptWarning: string;
    signInPrompt: string;
    signInBtn: string;
    preferredChannelLabel: string;
    channelInApp: string;
    channelEmail: string;
    enquiryMessageLabel: string;
    enquiryPlaceholder: string;
    consentPrefix: string;
    consentMiddle: string;
    sendEnquiryDefault: string;
    ownerOnlyBadge: string;
    ownerInboxHint: string;
    filterAll: string;
    noEnquiries: string;
    consentVerified: string;
    markReviewedBtn: string;
    archiveBtn: string;
    reopenBtn: string;
    undoLabel: string;
    leadArchivedToast: string;
    leadRestoredToast: string;
  }
> = {
  en: {
    allShowcases: 'All showcases',
    editShowcase: 'Edit showcase',
    cancelEdit: 'Cancel edit',
    aboutPrefix: 'About',
    ownerInbox: 'Owner-only lead inbox',
    unavailableTitle: 'Showcase not available',
    unavailableBody: 'This organization showcase does not exist or is an unpublished draft.',
    backToShowcases: 'Back to showcases',
    unpublishedDraft: 'Unpublished draft',
    privateOrg: 'Private org',
    ownerBadge: 'Owner',
    editShowcaseHeading: 'Edit showcase page',
    titleLabel: 'Title',
    bodyLabel: 'Body (Markdown)',
    publishedLabel: 'Published publicly',
    leadFormEnabledLabel: 'Lead enquiry form enabled',
    formHeadingLabel: 'Form heading',
    buttonLabelField: 'Button label',
    formDescLabel: 'Form description',
    saveChangesBtn: 'Save changes',
    sanitizedHtmlBadge: 'Sanitized HTML',
    noDescription: 'No showcase description provided yet.',
    consentRequiredBadge: 'Consent required',
    publishToAcceptWarning: 'Publish this showcase to accept public enquiries from other members.',
    signInPrompt: 'Sign in to submit an enquiry with explicit contact consent.',
    signInBtn: 'Sign in to enquire',
    preferredChannelLabel: 'Preferred contact channel',
    channelInApp: 'In-app notification',
    channelEmail: 'Email',
    enquiryMessageLabel: 'Enquiry message',
    enquiryPlaceholder: 'Introduce your project, dates, and what services or crew roles you are looking for…',
    consentPrefix: 'I explicitly consent to share this enquiry and my preferred contact method (',
    consentMiddle: ') with the owner of ',
    sendEnquiryDefault: 'Send enquiry',
    ownerOnlyBadge: 'Owner only',
    ownerInboxHint: 'Only organization owners can read or triage incoming enquiries. Non-owners receive HTTP 403 if probing the inbox endpoint.',
    filterAll: 'All',
    noEnquiries: 'No enquiries match this filter.',
    consentVerified: 'Consent verified',
    markReviewedBtn: 'Mark reviewed',
    archiveBtn: 'Archive',
    reopenBtn: 'Reopen',
    undoLabel: 'Undo',
    leadArchivedToast: 'Enquiry archived',
    leadRestoredToast: 'Enquiry restored',
  },
  hi: {
    allShowcases: 'सभी शोकेस',
    editShowcase: 'शोकेस संपादित करें',
    cancelEdit: 'संपादन रद्द करें',
    aboutPrefix: 'परिचय:',
    ownerInbox: 'केवल स्वामी लीड इनबॉक्स',
    unavailableTitle: 'शोकेस उपलब्ध नहीं है',
    unavailableBody: 'यह संस्था शोकेस मौजूद नहीं है या अप्रकाशित ड्राफ़्ट है।',
    backToShowcases: 'शोकेस पर वापस जाएँ',
    unpublishedDraft: 'अप्रकाशित ड्राफ़्ट',
    privateOrg: 'निजी संस्था',
    ownerBadge: 'स्वामी',
    editShowcaseHeading: 'शोकेस पृष्ठ संपादित करें',
    titleLabel: 'शीर्षक',
    bodyLabel: 'विवरण (मार्कडाउन)',
    publishedLabel: 'सार्वजनिक रूप से प्रकाशित',
    leadFormEnabledLabel: 'लीड पूछताछ फ़ॉर्म सक्षम',
    formHeadingLabel: 'फ़ॉर्म शीर्षक',
    buttonLabelField: 'बटन लेबल',
    formDescLabel: 'फ़ॉर्म विवरण',
    saveChangesBtn: 'बदलाव सहेजें',
    sanitizedHtmlBadge: 'सैनिटाइज़्ड HTML',
    noDescription: 'अभी तक कोई शोकेस विवरण प्रदान नहीं किया गया है।',
    consentRequiredBadge: 'सहमति आवश्यक',
    publishToAcceptWarning: 'अन्य सदस्यों से सार्वजनिक पूछताछ स्वीकार करने के लिए इस शोकेस को प्रकाशित करें।',
    signInPrompt: 'स्पष्ट संपर्क सहमति के साथ पूछताछ सबमिट करने के लिए साइन इन करें।',
    signInBtn: 'पूछताछ के लिए साइन इन करें',
    preferredChannelLabel: 'पसंदीदा संपर्क माध्यम',
    channelInApp: 'इन-ऐप सूचना',
    channelEmail: 'ईमेल',
    enquiryMessageLabel: 'पूछताछ संदेश',
    enquiryPlaceholder: 'अपना प्रोजेक्ट, तिथियाँ और आवश्यक सेवाएँ या क्रू भूमिकाएँ बताएं…',
    consentPrefix: 'मैं इस पूछताछ और अपने पसंदीदा संपर्क माध्यम (',
    consentMiddle: ') को ',
    sendEnquiryDefault: 'पूछताछ भेजें',
    ownerOnlyBadge: 'केवल स्वामी',
    ownerInboxHint: 'केवल संस्था स्वामी ही आने वाली पूछताछ पढ़ या समीक्षा कर सकते हैं।',
    filterAll: 'सभी',
    noEnquiries: 'इस फ़िल्टर से कोई पूछताछ मेल नहीं खाती।',
    consentVerified: 'सहमति सत्यापित',
    markReviewedBtn: 'समीक्षित चिह्नित करें',
    archiveBtn: 'संग्रहीत करें',
    reopenBtn: 'पुनः खोलें',
    undoLabel: 'पूर्ववत करें',
    leadArchivedToast: 'पूछताछ संग्रहीत की गई',
    leadRestoredToast: 'पूछताछ पुनर्स्थापित की गई',
  },
  te: {
    allShowcases: 'అన్ని షోకేసులు',
    editShowcase: 'షోకేస్ సవరించు',
    cancelEdit: 'సవరణ రద్దు చేయి',
    aboutPrefix: 'గురించి:',
    ownerInbox: 'యజమాని-మాత్రమే లీడ్ ఇన్‌బాక్స్',
    unavailableTitle: 'షోకేస్ అందుబాటులో లేదు',
    unavailableBody: 'ఈ సంస్థ షోకేస్ ఉనికిలో లేదు లేదా అప్రచురిత డ్రాఫ్ట్‌లో ఉంది.',
    backToShowcases: 'షోకేసులకు తిరిగి వెళ్ళండి',
    unpublishedDraft: 'అప్రచురిత డ్రాఫ్ట్',
    privateOrg: 'ప్రైవేట్ సంస్థ',
    ownerBadge: 'యజమాని',
    editShowcaseHeading: 'షోకేస్ పేజీని సవరించండి',
    titleLabel: 'శీర్షిక',
    bodyLabel: 'వివరణ (మార్క్‌డౌన్)',
    publishedLabel: 'బహిరంగంగా ప్రచురించబడింది',
    leadFormEnabledLabel: 'లీడ్ విచారణ ఫారమ్ ప్రారంభించబడింది',
    formHeadingLabel: 'ఫారమ్ శీర్షిక',
    buttonLabelField: 'బటన్ లేబుల్',
    formDescLabel: 'ఫారమ్ వివరణ',
    saveChangesBtn: 'మార్పులు సేవ్ చేయండి',
    sanitizedHtmlBadge: 'శానిటైజ్డ్ HTML',
    noDescription: 'ఇంకా షోకేస్ వివరణ అందించబడలేదు.',
    consentRequiredBadge: 'సమ్మతి అవసరం',
    publishToAcceptWarning: 'ఇతర సభ్యుల నుండి బహిరంగ విచారణలను స్వీకరించడానికి ఈ షోకేస్‌ను ప్రచురించండి.',
    signInPrompt: 'స్పష్టమైన సంప్రదింపు సమ్మతితో విచారణ పంపడానికి సైన్ ఇన్ చేయండి.',
    signInBtn: 'విచారణ కోసం సైన్ ఇన్ చేయండి',
    preferredChannelLabel: 'ప్రాధాన్య సంప్రదింపు మార్గం',
    channelInApp: 'యాప్‌లో నోటిఫికేషన్',
    channelEmail: 'ఇమెయిల్',
    enquiryMessageLabel: 'విచారణ సందేశం',
    enquiryPlaceholder: 'మీ ప్రాజెక్ట్, తేదీలు మరియు కావలసిన సేవలు లేదా క్రూ పాత్రలను పరిచయం చేయండి…',
    consentPrefix: 'ఈ విచారణను మరియు నా ప్రాధాన్య సంప్రదింపు పద్ధతిని (',
    consentMiddle: ') వీరితో పంచుకోవడానికి స్పష్టంగా సమ్మతిస్తున్నాను: ',
    sendEnquiryDefault: 'విచారణ పంపండి',
    ownerOnlyBadge: 'యజమాని మాత్రమే',
    ownerInboxHint: 'సంస్థ యజమానులు మాత్రమే వచ్చే విచారణలను చదవగలరు లేదా నిర్వహించగలరు.',
    filterAll: 'అన్నీ',
    noEnquiries: 'ఈ ఫిల్టర్‌కు విచారణలు సరిపోలడం లేదు.',
    consentVerified: 'సమ్మతి ధృవీకరించబడింది',
    markReviewedBtn: 'సమీక్షించినట్లు గుర్తించండి',
    archiveBtn: 'ఆర్కైవ్ చేయండి',
    reopenBtn: 'మళ్ళీ తెరవండి',
    undoLabel: 'రద్దు చేయి',
    leadArchivedToast: 'విచారణ ఆర్కైవ్ చేయబడింది',
    leadRestoredToast: 'విచారణ పునరుద్ధరించబడింది',
  },
  ta: {
    allShowcases: 'அனைத்து காட்சிகளும்',
    editShowcase: 'காட்சியைத் திருத்து',
    cancelEdit: 'திருத்தத்தை ரத்து செய்',
    aboutPrefix: 'பற்றி:',
    ownerInbox: 'உரிமையாளர் மட்டும் இன்பாக்ஸ்',
    unavailableTitle: 'காட்சி கிடைக்கவில்லை',
    unavailableBody: 'இந்த நிறுவனக் காட்சி இல்லை அல்லது வெளியிடப்படாத வரைவாக உள்ளது.',
    backToShowcases: 'காட்சிகளுக்குத் திரும்புக',
    unpublishedDraft: 'வெளியிடப்படாத வரைவு',
    privateOrg: 'தனிப்பட்ட நிறுவனம்',
    ownerBadge: 'உரிமையாளர்',
    editShowcaseHeading: 'காட்சிப் பக்கத்தைத் திருத்து',
    titleLabel: 'தலைப்பு',
    bodyLabel: 'விவரம் (மார்க்டவுன்)',
    publishedLabel: 'பொதுவில் வெளியிடப்பட்டது',
    leadFormEnabledLabel: 'விசாரணைப் படிவம் இயக்கப்பட்டது',
    formHeadingLabel: 'படிவத் தலைப்பு',
    buttonLabelField: 'பொத்தான் பெயர்',
    formDescLabel: 'படிவ விளக்கம்',
    saveChangesBtn: 'மாற்றங்களைச் சேமி',
    sanitizedHtmlBadge: 'சுத்திகரிக்கப்பட்ட HTML',
    noDescription: 'இதுவரை காட்சி விளக்கம் எதுவும் வழங்கப்படவில்லை.',
    consentRequiredBadge: 'ஒப்புதல் தேவை',
    publishToAcceptWarning: 'மற்ற உறுப்பினர்களிடமிருந்து பொது விசாரணைகளைப் பெற இந்தக் காட்சியை வெளியிடவும்.',
    signInPrompt: 'தெளிவான தொடர்பு ஒப்புதலுடன் விசாரணையை அனுப்ப உள்நுழையவும்.',
    signInBtn: 'விசாரிக்க உள்நுழைக',
    preferredChannelLabel: 'விருப்பமான தொடர்பு வழி',
    channelInApp: 'செயலி அறிவிப்பு',
    channelEmail: 'மின்னஞ்சல்',
    enquiryMessageLabel: 'விசாரணைச் செய்தி',
    enquiryPlaceholder: 'உங்கள் திட்டம், தேதிகள் மற்றும் தேவையான சேவைகள் அல்லது குழுப் பொறுப்புகளை அறிமுகப்படுத்தவும்…',
    consentPrefix: 'இந்த விசாரணையையும் எனது விருப்பமான தொடர்பு முறையையும் (',
    consentMiddle: ') உரிமையாளருடன் பகிர வெளிப்படையாக ஒப்புக்கொள்கிறேன்: ',
    sendEnquiryDefault: 'விசாரணையை அனுப்பு',
    ownerOnlyBadge: 'உரிமையாளர் மட்டும்',
    ownerInboxHint: 'நிறுவன உரிமையாளர்கள் மட்டுமே வரும் விசாரணைகளைப் படிக்கவோ மதிப்பாய்வு செய்யவோ முடியும்.',
    filterAll: 'அனைத்தும்',
    noEnquiries: 'இந்த வடிகட்டிக்குப் பொருந்தும் விசாரணைகள் இல்லை.',
    consentVerified: 'ஒப்புதல் சரிபார்க்கப்பட்டது',
    markReviewedBtn: 'மதிப்பாய்வு செய்ததாகக் குறி',
    archiveBtn: 'காப்பகப்படுத்து',
    reopenBtn: 'மீண்டும் திற',
    undoLabel: 'செயல்தவிர்',
    leadArchivedToast: 'விசாரணை காப்பகப்படுத்தப்பட்டது',
    leadRestoredToast: 'விசாரணை மீட்டமைக்கப்பட்டது',
  },
};

function OrgShowcaseDetailContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { account, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = ORG_DETAIL_COPY[locale];
  const { showToast } = useToast();

  const rawId = typeof params?.id === 'string' ? decodeURIComponent(params.id).trim() : '';
  const orgIdParam = searchParams.get('orgId')?.trim() ?? '';
  const slugParam = searchParams.get('slug')?.trim().toLowerCase() ?? '';
  const accountKey = account?.accountId ?? 'anon';

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Lead enquiry form state
  const [preferredContact, setPreferredContact] = useState<'IN_APP' | 'EMAIL'>('IN_APP');
  const [message, setMessage] = useState('');
  const [contactConsent, setContactConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);

  // Owner inbox filter state
  const [inboxFilter, setInboxFilter] = useState<'ALL' | LeadStatus>('ALL');

  // Owner inline edit state
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editPublished, setEditPublished] = useState(false);
  const [editLeadEnabled, setEditLeadEnabled] = useState(true);
  const [editLeadTitle, setEditLeadTitle] = useState('Get in touch');
  const [editLeadDesc, setEditLeadDesc] = useState('');
  const [editLeadBtn, setEditLeadBtn] = useState('Send enquiry');

  const detailQueryString = useMemo(() => {
    if (!rawId) return '';
    if (UUID_RE.test(rawId)) {
      if (slugParam) {
        return `orgId=${encodeURIComponent(rawId)}&slug=${encodeURIComponent(slugParam)}`;
      }
      return `id=${encodeURIComponent(rawId)}`;
    }
    if (orgIdParam) {
      return `orgId=${encodeURIComponent(orgIdParam)}&slug=${encodeURIComponent(rawId.toLowerCase())}`;
    }
    return `orgSlug=${encodeURIComponent(rawId.toLowerCase())}&slug=${encodeURIComponent(rawId.toLowerCase())}`;
  }, [rawId, orgIdParam, slugParam]);

  const showcaseQuery = useQuery<OrgShowcase>({
    queryKey: ['org-showcase-detail', detailQueryString, accountKey],
    enabled: Boolean(detailQueryString),
    queryFn: async () => {
      const res = await apiFetch<{ showcase?: OrgShowcase }>(`credits/orgs/showcases/detail?${detailQueryString}`);
      if (!res.ok || !res.data.showcase) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data.showcase;
    },
  });

  const showcase = showcaseQuery.data ?? null;
  const isOwner = Boolean(account?.accountId && showcase?.isOwner);

  const inboxQuery = useQuery<OrgLead[]>({
    queryKey: ['org-lead-inbox', showcase?.orgId ?? '', accountKey, inboxFilter],
    enabled: Boolean(isOwner && showcase?.orgId),
    queryFn: async () => {
      if (!showcase?.orgId) return [];
      const qs = new URLSearchParams({ orgId: showcase.orgId });
      if (inboxFilter !== 'ALL') qs.set('status', inboxFilter);
      const res = await apiFetch<{ leads?: OrgLead[] }>(`credits/orgs/leads/inbox?${qs.toString()}`);
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data.leads ?? [];
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'org_lead.created' || env.event === 'org_lead.updated') {
        void queryClient.invalidateQueries({ queryKey: ['org-lead-inbox'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  const safeBodyHtml = useMemo(
    () => sanitizeHtmlAllowlist(showcase?.bodyHtml ?? ''),
    [showcase?.bodyHtml],
  );

  function openEditMode() {
    if (!showcase) return;
    setEditTitle(showcase.title);
    setEditBody(showcase.bodyMarkdown ?? '');
    setEditPublished(Boolean(showcase.published));
    setEditLeadEnabled(Boolean(showcase.leadFormEnabled));
    setEditLeadTitle(showcase.leadFormTitle || 'Get in touch');
    setEditLeadDesc(showcase.leadFormDescription ?? '');
    setEditLeadBtn(showcase.leadButtonText || 'Send enquiry');
    setEditing(true);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!showcase) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ showcase: OrgShowcase }>('credits/orgs/showcases/upsert', {
      method: 'POST',
      body: {
        id: showcase.id,
        orgId: showcase.orgId,
        slug: showcase.slug,
        title: editTitle.trim(),
        bodyMarkdown: editBody,
        published: editPublished,
        leadFormEnabled: editLeadEnabled,
        leadFormTitle: editLeadTitle.trim() || 'Get in touch',
        leadFormDescription: editLeadDesc.trim(),
        leadButtonText: editLeadBtn.trim() || 'Send enquiry',
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEditing(false);
    await queryClient.invalidateQueries({ queryKey: ['org-showcase-detail'] });
    await queryClient.invalidateQueries({ queryKey: ['org-showcases'] });
    setNotice({ tone: 'success', text: 'Showcase page updated.' });
  }

  async function handleSubmitLead(e: React.FormEvent) {
    e.preventDefault();
    if (!showcase) return;
    setConsentError(null);
    setNotice(null);
    if (!contactConsent) {
      setConsentError('Please confirm consent to share your enquiry with the organization owner.');
      return;
    }
    setBusy(true);
    const res = await apiFetch<{ lead?: OrgLead }>('credits/orgs/leads/submit', {
      method: 'POST',
      body: {
        showcasePageId: showcase.id,
        orgId: showcase.orgId,
        slug: showcase.slug,
        contactConsent,
        preferredContact,
        message: message.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setMessage('');
    setContactConsent(false);
    if (isOwner) {
      await queryClient.invalidateQueries({ queryKey: ['org-lead-inbox'] });
    }
    setNotice({
      tone: 'success',
      text: 'Enquiry sent to the organization owner’s private inbox.',
    });
  }

  async function handleUpdateLeadStatus(leadId: string, status: LeadStatus, priorStatus?: LeadStatus) {
    if (!showcase) return;
    const orgId = showcase.orgId;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('credits/orgs/leads/status', {
      method: 'POST',
      body: { leadId, orgId, status },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['org-lead-inbox'] });
    setNotice({ tone: 'success', text: `Enquiry marked as ${status}.` });
    if (status === 'ARCHIVED' && priorStatus && priorStatus !== 'ARCHIVED') {
      const restoreStatus: LeadStatus = priorStatus === 'REVIEWED' ? 'REVIEWED' : 'NEW';
      showToast({
        title: c.leadArchivedToast,
        tone: 'success',
        action: {
          label: c.undoLabel,
          onClick: async () => {
            const undoRes = await apiFetch('credits/orgs/leads/status', {
              method: 'POST',
              body: { leadId, orgId, status: restoreStatus },
            });
            if (!undoRes.ok) {
              setNotice({ tone: 'danger', text: formatApiError(undoRes.error, undoRes.status) });
              return;
            }
            setNotice({ tone: 'success', text: c.leadRestoredToast });
            await queryClient.invalidateQueries({ queryKey: ['org-lead-inbox'] });
          },
        },
      });
    }
  }

  if (showcaseQuery.isLoading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  if (showcaseQuery.error || !showcase) {
    return (
      <div className="mf-card mf-stack">
        <h1 className="mf-h1">{c.unavailableTitle}</h1>
        <p className="mf-muted" style={{ margin: 0 }}>
          {showcaseQuery.error?.message || c.unavailableBody}
        </p>
        <div>
          <Link href="/orgs" className="mf-btn mf-btn-secondary mf-btn-sm">
            <ArrowLeft size={14} />
            <span>{c.backToShowcases}</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
    <div className="mf-stack" data-testid="org-showcase-detail-page">
      <div className="mf-page-head">
        <div>
          <div className="mf-row" style={{ gap: '0.45rem', marginBottom: '0.4rem' }}>
            <Link href="/orgs" className="mf-btn mf-btn-ghost mf-btn-sm">
              <ArrowLeft size={14} />
              <span>{c.allShowcases}</span>
            </Link>
            {!showcase.published && <Badge tone="warning">{c.unpublishedDraft}</Badge>}
            {showcase.orgVisibility === 'PRIVATE' && <Badge tone="neutral">{c.privateOrg}</Badge>}
            {isOwner && <Badge tone="info">{c.ownerBadge}</Badge>}
          </div>
          <h1 className="mf-h1" data-testid="showcase-detail-title">{showcase.title}</h1>
          <p className="mf-lead">
            <Building2 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            {showcase.orgDisplayName || 'Organization'}
            {showcase.orgType ? ` · ${showcase.orgType}` : ''}
            {showcase.orgRegion ? ` · ${showcase.orgRegion}` : ''}
            {' · '}
            <span className="mf-mono">/{showcase.slug}</span>
          </p>
        </div>

        {isOwner && (
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm"
            data-testid="showcase-inline-edit-btn"
            onClick={() => (editing ? setEditing(false) : openEditMode())}
          >
            <Edit3 size={14} />
            <span>{editing ? c.cancelEdit : c.editShowcase}</span>
          </button>
        )}
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {editing && isOwner && (
        <form className="mf-card mf-stack-sm" onSubmit={handleSaveEdit} data-testid="showcase-inline-edit-form">
          <h2 className="mf-h2">{c.editShowcaseHeading}</h2>
          <Field htmlFor="edit-showcase-title" label={c.titleLabel}>
            <input
              id="edit-showcase-title"
              className="mf-input"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              required
              minLength={2}
              maxLength={120}
            />
          </Field>
          <Field htmlFor="edit-showcase-body" label={c.bodyLabel}>
            <textarea
              id="edit-showcase-body"
              className="mf-textarea"
              rows={6}
              value={editBody}
              onChange={(e) => setEditBody(e.target.value)}
            />
          </Field>
          <ToggleSwitch
            id="edit-showcase-published"
            checked={editPublished}
            onCheckedChange={setEditPublished}
            label={c.publishedLabel}
          />
          <ToggleSwitch
            id="edit-showcase-lead-enabled"
            checked={editLeadEnabled}
            onCheckedChange={setEditLeadEnabled}
            label={c.leadFormEnabledLabel}
          />
          {editLeadEnabled && (
            <div className="mf-grid-2">
              <Field htmlFor="edit-lead-title" label={c.formHeadingLabel}>
                <input id="edit-lead-title" className="mf-input" value={editLeadTitle} onChange={(e) => setEditLeadTitle(e.target.value)} maxLength={150} required />
              </Field>
              <Field htmlFor="edit-lead-btn" label={c.buttonLabelField}>
                <input id="edit-lead-btn" className="mf-input" value={editLeadBtn} onChange={(e) => setEditLeadBtn(e.target.value)} maxLength={40} required />
              </Field>
              <Field htmlFor="edit-lead-desc" label={c.formDescLabel}>
                <input id="edit-lead-desc" className="mf-input" value={editLeadDesc} onChange={(e) => setEditLeadDesc(e.target.value)} maxLength={500} />
              </Field>
            </div>
          )}
          <div>
            <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
              {c.saveChangesBtn}
            </button>
          </div>
        </form>
      )}

      <div className="mf-grid-2">
        {/* Left: Sanitized showcase HTML + Org details */}
        <article className="mf-card mf-stack-sm" aria-labelledby="showcase-about-heading" data-testid="showcase-content-card">
          <div className="mf-card-head">
            <h2 id="showcase-about-heading" className="mf-h2">{c.aboutPrefix} {showcase.orgDisplayName || showcase.title}</h2>
            <Badge tone="neutral">{c.sanitizedHtmlBadge}</Badge>
          </div>

          {showcase.bodyMarkdown ? (
            <ArticleMarkdownAst markdown={showcase.bodyMarkdown} testId="showcase-body-html" />
          ) : safeBodyHtml ? (
            <SanitizedHtmlAst html={safeBodyHtml} testId="showcase-body-html" />
          ) : (
            <p className="mf-muted" style={{ margin: 0 }}>{c.noDescription}</p>
          )}
        </article>

        {/* Right: Consent-Gated Lead Enquiry Form + Owner-Only Lead Inbox */}
        <div className="mf-stack">
          {showcase.leadFormEnabled && (
            <section className="mf-card mf-stack-sm" aria-labelledby="lead-form-heading" data-testid="lead-enquiry-section">
              <div className="mf-row-between">
                <h2 id="lead-form-heading" className="mf-h2">
                  <Mail size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  {showcase.leadFormTitle || 'Get in touch'}
                </h2>
                <Badge tone="info"><ShieldCheck size={12} /> {c.consentRequiredBadge}</Badge>
              </div>
              {showcase.leadFormDescription && (
                <p className="mf-muted" style={{ margin: 0 }}>{showcase.leadFormDescription}</p>
              )}

              {!showcase.published ? (
                <Alert tone="warning">
                  {c.publishToAcceptWarning}
                </Alert>
              ) : !account ? (
                <div className="mf-card-subtle mf-stack-sm">
                  <p className="mf-muted" style={{ margin: 0 }}>
                    {c.signInPrompt}
                  </p>
                  <div>
                    <Link
                      href={`/login?next=${encodeURIComponent(`/orgs/${rawId}`)}`}
                      className="mf-btn mf-btn-primary mf-btn-sm"
                    >
                      {c.signInBtn}
                    </Link>
                  </div>
                </div>
              ) : (
                <form className="mf-stack-sm" onSubmit={handleSubmitLead} data-testid="lead-enquiry-form">
                  <Field htmlFor="lead-preferred-contact" label={c.preferredChannelLabel}>
                    <select
                      id="lead-preferred-contact"
                      data-testid="lead-preferred-contact"
                      className="mf-select"
                      value={preferredContact}
                      onChange={(e) => setPreferredContact(e.target.value as 'IN_APP' | 'EMAIL')}
                    >
                      <option value="IN_APP">{c.channelInApp}</option>
                      <option value="EMAIL">{c.channelEmail}</option>
                    </select>
                  </Field>

                  <Field
                    htmlFor="lead-message"
                    label={c.enquiryMessageLabel}
                    hint={`${message.trim().length}/2000`}
                  >
                    <textarea
                      id="lead-message"
                      data-testid="lead-message-input"
                      className="mf-textarea"
                      rows={4}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder={c.enquiryPlaceholder}
                      required
                      minLength={10}
                      maxLength={2000}
                    />
                  </Field>

                  <div className="mf-card-subtle mf-stack-sm">
                    <label
                      htmlFor="lead-contact-consent"
                      style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem', cursor: 'pointer', fontSize: '0.88rem' }}
                    >
                      <input
                        id="lead-contact-consent"
                        data-testid="lead-consent-checkbox"
                        type="checkbox"
                        checked={contactConsent}
                        onChange={(e) => {
                          setContactConsent(e.target.checked);
                          if (e.target.checked) setConsentError(null);
                        }}
                        style={{ marginTop: '0.22rem', flexShrink: 0 }}
                      />
                      <span>
                        {c.consentPrefix}{preferredContact}{c.consentMiddle}
                        <strong>{showcase.orgDisplayName || showcase.title}</strong>.
                      </span>
                    </label>
                    {consentError && (
                      <span className="mf-error" role="alert" data-testid="lead-consent-error">
                        {consentError}
                      </span>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="mf-btn mf-btn-primary"
                    disabled={busy}
                    data-testid="lead-submit-btn"
                  >
                    <Send size={14} />
                    <span>{showcase.leadButtonText || c.sendEnquiryDefault}</span>
                  </button>
                </form>
              )}
            </section>
          )}

          {/* Strictly owner-only inbox: never rendered or queried for non-owners */}
          {isOwner && (
            <section className="mf-card mf-stack-sm" aria-labelledby="owner-lead-inbox-heading" data-testid="owner-lead-inbox">
              <div className="mf-row-between">
                <h2 id="owner-lead-inbox-heading" className="mf-h2">
                  <Inbox size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  {c.ownerInbox}
                </h2>
                <Badge tone="info"><Lock size={11} /> {c.ownerOnlyBadge}</Badge>
              </div>
              <p className="mf-hint" style={{ margin: 0 }}>
                {c.ownerInboxHint}
              </p>

              <div className="mf-tabs-list" role="group" aria-label="Filter inbox by status" style={{ marginBottom: 0 }}>
                {(['ALL', 'NEW', 'REVIEWED', 'ARCHIVED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    className="mf-tab-trigger"
                    data-state={inboxFilter === st ? 'active' : 'inactive'}
                    aria-pressed={inboxFilter === st}
                    data-testid={`inbox-filter-${st.toLowerCase()}`}
                    onClick={() => setInboxFilter(st)}
                  >
                    {st === 'ALL' ? c.filterAll : st}
                  </button>
                ))}
              </div>

              {inboxQuery.error && <Alert tone="danger">{inboxQuery.error.message}</Alert>}

              {inboxQuery.isLoading ? (
                <Skeleton count={3} label={t('loading')} />
              ) : (inboxQuery.data ?? []).length === 0 ? (
                <EmptyState title={t('emptyTitle')} body={c.noEnquiries} />
              ) : (
                <div className="mf-stack-sm">
                  {(inboxQuery.data ?? []).map((lead) => (
                    <article
                      key={lead.id}
                      className="mf-card-subtle mf-stack-sm"
                      data-testid={`lead-inbox-item-${lead.id}`}
                    >
                      <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
                        <div>
                          <div className="mf-row" style={{ gap: '0.4rem' }}>
                            <strong>
                              {lead.submitterHandle
                                ? `@${lead.submitterHandle}`
                                : lead.submitterStageName || 'Verified creator'}
                            </strong>
                            <Badge tone={leadStatusTone(lead.status)} data-testid={`lead-status-${lead.id}`}>
                              {lead.status}
                            </Badge>
                            <Badge tone="neutral">{lead.preferredContact}</Badge>
                          </div>
                          <div className="mf-hint" style={{ marginTop: '0.15rem' }}>
                            {c.consentVerified} · {new Date(lead.createdAt).toLocaleString()}
                            {lead.showcaseTitle ? ` · ${lead.showcaseTitle}` : ''}
                          </div>
                        </div>
                      </div>

                      <p style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                        {lead.message}
                      </p>

                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        {lead.status !== 'REVIEWED' && (
                          <button
                            type="button"
                            className="mf-btn mf-btn-primary mf-btn-sm"
                            disabled={busy}
                            data-testid={`lead-review-btn-${lead.id}`}
                            onClick={() => void handleUpdateLeadStatus(lead.id, 'REVIEWED')}
                          >
                            <CheckCircle2 size={13} />
                            <span>{c.markReviewedBtn}</span>
                          </button>
                        )}
                        {lead.status !== 'ARCHIVED' && (
                          <button
                            type="button"
                            className="mf-btn mf-btn-secondary mf-btn-sm"
                            disabled={busy}
                            data-testid={`lead-archive-btn-${lead.id}`}
                            onClick={() => void handleUpdateLeadStatus(lead.id, 'ARCHIVED', lead.status)}
                          >
                            <Archive size={13} />
                            <span>{c.archiveBtn}</span>
                          </button>
                        )}
                        {lead.status !== 'NEW' && (
                          <button
                            type="button"
                            className="mf-btn mf-btn-ghost mf-btn-sm"
                            disabled={busy}
                            data-testid={`lead-reopen-btn-${lead.id}`}
                            onClick={() => void handleUpdateLeadStatus(lead.id, 'NEW')}
                          >
                            <RotateCcw size={13} />
                            <span>{c.reopenBtn}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
    </ErrorBoundary>
  );
}

export default function OrgShowcaseDetailPage() {
  return (
    <Suspense fallback={<div className="mf-card"><Skeleton count={4} label="Loading organization showcase…" /></div>}>
      <OrgShowcaseDetailContent />
    </Suspense>
  );
}
