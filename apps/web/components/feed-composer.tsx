'use client';

import {
  AtSign,
  BarChart3,
  FileImage,
  Film,
  Link2,
  Lock,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { BlurHashPreview } from './blurhash-preview';
import { MediaUploader, type UploadedMediaResult } from './media-uploader';
import { Alert, Badge, Disclosure, Field, ToggleSwitch } from './ui';
import { UnsavedChangesBanner } from './unsaved-changes-banner';
import type { FeedPost, FeedThreadgate } from './feed-post-card';
import { apiFetch, formatApiError } from '../lib/api';
import { useI18n, type Locale } from '../lib/i18n';
import { useUnsavedChangesGuard } from '../lib/use-unsaved-changes';

interface PortfolioOption {
  id: string;
  title: string;
  scanStatus: string;
}

interface MediaOption {
  mediaId: string;
  filename: string;
  mediaKind: 'image' | 'document' | 'video_preview';
  mimeType: string;
  scanStatus: string;
  processingStatus: string;
  altText: string;
  blurhash: string | null;
  dominantColor: string | null;
  focalX: number;
  focalY: number;
  previewUrl: string | null;
}

interface LookupAccount {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

export interface DraftAttachment {
  key: string;
  attachmentKind: 'IMAGE' | 'LINK_CARD';
  portfolioItemId?: string;
  mediaId?: string;
  label?: string;
  url?: string;
  altText: string;
  blurhash?: string | null;
  dominantColor?: string | null;
  focalX?: number;
  focalY?: number;
  mediaKind?: string;
  scanStatus?: string;
  previewUrl?: string | null;
}

export interface DraftPoll {
  enabled: boolean;
  question: string;
  pollType: 'single' | 'multi' | 'scale' | 'text';
  options: string[];
  scaleMin: number;
  scaleMax: number;
  maxChoices: number;
  allowSkip: boolean;
  closesInHours: number;
}

export interface ComposerPostDraft {
  key: string;
  postKind: 'UPDATE' | 'QUESTION' | 'REVIEW' | 'NEWS_SUBMISSION' | 'THREAD';
  title: string;
  body: string;
  sourceAttribution: string;
  attachments: DraftAttachment[];
  poll: DraftPoll;
}

function makeEmptyPoll(): DraftPoll {
  return {
    enabled: false,
    question: '',
    pollType: 'single',
    options: ['Option A', 'Option B'],
    scaleMin: 1,
    scaleMax: 5,
    maxChoices: 2,
    allowSkip: true,
    closesInHours: 0,
  };
}

function makeEmptyDraft(index: number): ComposerPostDraft {
  return {
    key: `draft-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    postKind: index > 0 ? 'THREAD' : 'UPDATE',
    title: '',
    body: '',
    sourceAttribution: '',
    attachments: [],
    poll: makeEmptyPoll(),
  };
}

const COMPOSER_COPY: Record<
  Locale,
  {
    addPost: string;
    publish: string;
    postReply: string;
    publishing: string;
    writeReplyTitle: string;
    quotePostTitle: string;
    composeTitle: string;
    postThreadSuffix: string;
    quotingPrefix: string;
    postOfTotal: string;
    replyBodyLabel: string;
    postLabel: string;
    kindUpdate: string;
    kindThread: string;
    kindQuestion: string;
    kindReview: string;
    kindNews: string;
    sourceAttrLabel: string;
    postTextSuffix: string;
    messageLabel: string;
    replyPlaceholder: string;
    composePlaceholder: string;
    mentionBtn: string;
    removePollBtn: string;
    addPollBtn: string;
    galleryPromoted: string;
    lookupCreatorLabel: string;
    lookupCreatorPlaceholder: string;
    disclosureMediaPrefix: string;
    richMediaTitle: string;
    hideUploader: string;
    uploadRichMedia: string;
    noClearedMedia: string;
    attachMediaLibraryLabel: string;
    attachMediaBtn: string;
    uploadPngLabel: string;
    imageAltPlaceholder: string;
    uploadingBtn: string;
    choosePngBtn: string;
    attachPortfolioLabel: string;
    attachBtn: string;
    addLinkLabel: string;
    linkDescLabel: string;
    linkDescPlaceholder: string;
    addLinkBtn: string;
    altTextLabel: string;
    altTextPlaceholder: string;
    nonFinancialPoll: string;
    pollSingle: string;
    pollMulti: string;
    pollScale: string;
    pollText: string;
    pollQuestionLabel: string;
    pollQuestionPlaceholder: string;
    optionPrefix: string;
    addOptionBtn: string;
    maxChoicesLabel: string;
    scaleMinLabel: string;
    scaleMaxLabel: string;
    allowSkipLabel: string;
    durationLabel: string;
    noExpiry: string;
    hours24: string;
    days3: string;
    days7: string;
    disclosureThreadgate: string;
    visibilityLabel: string;
    visPublic: string;
    visFollowers: string;
    visUnlisted: string;
    visDirect: string;
    visPrivate: string;
    visDraft: string;
    languageLabel: string;
    cwLabel: string;
    cwPlaceholder: string;
    threadgateHeading: string;
    whoCanReplyLabel: string;
    replyEveryone: string;
    replyFollowers: string;
    replyMentioned: string;
    replyNone: string;
    quoteApprovalLabel: string;
    quoteAuto: string;
    quoteManual: string;
    quoteNone: string;
    allowQuotesLabel: string;
  }
> = {
  en: {
    addPost: 'Add post to thread',
    publish: 'Publish',
    postReply: 'Post reply',
    publishing: 'Publishing…',
    writeReplyTitle: 'Write a reply',
    quotePostTitle: 'Quote post',
    composeTitle: 'Compose post or thread',
    postThreadSuffix: '-post thread',
    quotingPrefix: 'Quoting',
    postOfTotal: 'Post {i} of {n}',
    replyBodyLabel: 'Reply body',
    postLabel: 'Post',
    kindUpdate: 'Filmmaker update',
    kindThread: 'Thread entry',
    kindQuestion: 'Craft Q&A',
    kindReview: 'Film review',
    kindNews: 'News submission',
    sourceAttrLabel: 'Source attribution URL',
    postTextSuffix: 'text',
    messageLabel: 'Message',
    replyPlaceholder: 'Write your reply… use @handle to mention a creator or #tag to categorize',
    composePlaceholder: 'Share an update, thread, poll, or gallery… use #hashtags and @handle mentions',
    mentionBtn: 'Mention @handle',
    removePollBtn: 'Remove poll',
    addPollBtn: 'Add poll',
    galleryPromoted: 'Gallery promoted ({n} items)',
    lookupCreatorLabel: 'Lookup creator by @handle',
    lookupCreatorPlaceholder: 'Type a creator handle (e.g. priya)',
    disclosureMediaPrefix: 'Media gallery & link cards',
    richMediaTitle: 'Rich media library (images, PDF/docs, preview clips)',
    hideUploader: 'Hide uploader',
    uploadRichMedia: 'Upload rich media',
    noClearedMedia: 'No cleared media items in your library yet. Upload above or visit Media Library.',
    attachMediaLibraryLabel: 'Attach from Media Library',
    attachMediaBtn: 'Attach media',
    uploadPngLabel: 'Upload PNG still (<= 40 KiB)',
    imageAltPlaceholder: 'Image title / ALT caption',
    uploadingBtn: 'Uploading…',
    choosePngBtn: 'Choose PNG',
    attachPortfolioLabel: 'Or attach existing portfolio item',
    attachBtn: 'Attach',
    addLinkLabel: 'Add HTTPS link card',
    linkDescLabel: 'Link description',
    linkDescPlaceholder: 'Optional summary',
    addLinkBtn: 'Add link',
    altTextLabel: 'ALT text description',
    altTextPlaceholder: 'Describe this image or link for screen readers',
    nonFinancialPoll: 'Non-financial poll',
    pollSingle: 'Single choice',
    pollMulti: 'Multiple choice',
    pollScale: 'Numeric scale (max span 20)',
    pollText: 'Short answer',
    pollQuestionLabel: 'Poll question',
    pollQuestionPlaceholder: 'Ask your crew or audience (5–240 characters)…',
    optionPrefix: 'Option',
    addOptionBtn: 'Add option',
    maxChoicesLabel: 'Max choices',
    scaleMinLabel: 'Scale minimum',
    scaleMaxLabel: 'Scale maximum (span <= 20)',
    allowSkipLabel: 'Allow respondents to skip',
    durationLabel: 'Duration',
    noExpiry: 'No expiry',
    hours24: '24 hours',
    days3: '3 days',
    days7: '7 days',
    disclosureThreadgate: 'Threadgate, visibility & content warning settings',
    visibilityLabel: 'Visibility',
    visPublic: 'Public',
    visFollowers: 'Followers only',
    visUnlisted: 'Unlisted (link only)',
    visDirect: 'Direct (@mentioned only)',
    visPrivate: 'Private (only me)',
    visDraft: 'Draft',
    languageLabel: 'Language',
    cwLabel: 'Content warning (optional)',
    cwPlaceholder: 'Spoilers, strobe lights, sensitive craft topic…',
    threadgateHeading: 'Threadgate & quote consent (FEP-044f)',
    whoCanReplyLabel: 'Who can reply',
    replyEveryone: 'Everyone',
    replyFollowers: 'Followers only',
    replyMentioned: 'Mentioned accounts only',
    replyNone: 'Nobody (author self-thread only)',
    quoteApprovalLabel: 'Quote approval',
    quoteAuto: 'Automatic (detach anytime)',
    quoteManual: 'Manual approval required',
    quoteNone: 'Disabled',
    allowQuotesLabel: 'Allow others to quote this post',
  },
  hi: {
    addPost: 'थ्रेड में पोस्ट जोड़ें',
    publish: 'प्रकाशित करें',
    postReply: 'उत्तर पोस्ट करें',
    publishing: 'प्रकाशित हो रहा है…',
    writeReplyTitle: 'उत्तर लिखें',
    quotePostTitle: 'पोस्ट उद्धृत करें',
    composeTitle: 'पोस्ट या थ्रेड लिखें',
    postThreadSuffix: '-पोस्ट थ्रेड',
    quotingPrefix: 'उद्धरण:',
    postOfTotal: 'पोस्ट {i} / {n}',
    replyBodyLabel: 'उत्तर सामग्री',
    postLabel: 'पोस्ट',
    kindUpdate: 'फ़िल्मकार अपडेट',
    kindThread: 'थ्रेड प्रविष्टि',
    kindQuestion: 'शिल्प प्रश्नोत्तर',
    kindReview: 'फ़िल्म समीक्षा',
    kindNews: 'समाचार प्रस्तुति',
    sourceAttrLabel: 'स्रोत श्रेय URL',
    postTextSuffix: 'पाठ',
    messageLabel: 'संदेश',
    replyPlaceholder: 'अपना उत्तर लिखें… क्रिएटर को टैग करने के लिए @हैंडल या #टैग उपयोग करें',
    composePlaceholder: 'अपडेट, थ्रेड, पोल या गैलरी साझा करें… #हैशटैग और @हैंडल उपयोग करें',
    mentionBtn: '@हैंडल उल्लेख',
    removePollBtn: 'पोल हटाएँ',
    addPollBtn: 'पोल जोड़ें',
    galleryPromoted: 'गैलरी प्रचारित ({n} आइटम)',
    lookupCreatorLabel: '@हैंडल से क्रिएटर खोजें',
    lookupCreatorPlaceholder: 'क्रिएटर हैंडल लिखें (जैसे priya)',
    disclosureMediaPrefix: 'मीडिया गैलरी व लिंक कार्ड',
    richMediaTitle: 'रिच मीडिया लाइब्रेरी (छवियाँ, PDF/दस्तावेज़, पूर्वावलोकन क्लिप)',
    hideUploader: 'अपलोडर छिपाएँ',
    uploadRichMedia: 'रिच मीडिया अपलोड करें',
    noClearedMedia: 'आपकी लाइब्रेरी में अभी कोई स्वीकृत मीडिया नहीं है। ऊपर अपलोड करें या मीडिया लाइब्रेरी देखें।',
    attachMediaLibraryLabel: 'मीडिया लाइब्रेरी से जोड़ें',
    attachMediaBtn: 'मीडिया जोड़ें',
    uploadPngLabel: 'PNG स्टिल अपलोड करें (<= 40 KiB)',
    imageAltPlaceholder: 'छवि शीर्षक / ALT विवरण',
    uploadingBtn: 'अपलोड हो रहा है…',
    choosePngBtn: 'PNG चुनें',
    attachPortfolioLabel: 'या मौजूदा पोर्टफोलियो आइटम जोड़ें',
    attachBtn: 'जोड़ें',
    addLinkLabel: 'HTTPS लिंक कार्ड जोड़ें',
    linkDescLabel: 'लिंक विवरण',
    linkDescPlaceholder: 'वैकल्पिक सारांश',
    addLinkBtn: 'लिंक जोड़ें',
    altTextLabel: 'ALT पाठ विवरण',
    altTextPlaceholder: 'स्क्रीन रीडर के लिए इस छवि या लिंक का वर्णन करें',
    nonFinancialPoll: 'गैर-वित्तीय पोल',
    pollSingle: 'एकल विकल्प',
    pollMulti: 'बहुविकल्पीय',
    pollScale: 'संख्यात्मक पैमाना (अधिकतम अंतर 20)',
    pollText: 'संक्षिप्त उत्तर',
    pollQuestionLabel: 'पोल प्रश्न',
    pollQuestionPlaceholder: 'अपने क्रू या दर्शकों से पूछें (5–240 अक्षर)…',
    optionPrefix: 'विकल्प',
    addOptionBtn: 'विकल्प जोड़ें',
    maxChoicesLabel: 'अधिकतम विकल्प',
    scaleMinLabel: 'न्यूनतम पैमाना',
    scaleMaxLabel: 'अधिकतम पैमाना (अंतर <= 20)',
    allowSkipLabel: 'उत्तरदाताओं को छोड़ने की अनुमति दें',
    durationLabel: 'अवधि',
    noExpiry: 'कोई समाप्ति नहीं',
    hours24: '24 घंटे',
    days3: '3 दिन',
    days7: '7 दिन',
    disclosureThreadgate: 'थ्रेडगेट, दृश्यता व सामग्री चेतावनी सेटिंग्स',
    visibilityLabel: 'दृश्यता',
    visPublic: 'सार्वजनिक',
    visFollowers: 'केवल फ़ॉलोअर्स',
    visUnlisted: 'असूचीबद्ध (केवल लिंक)',
    visDirect: 'प्रत्यक्ष (केवल @उल्लिखित)',
    visPrivate: 'निजी (केवल मैं)',
    visDraft: 'ड्राफ़्ट',
    languageLabel: 'भाषा',
    cwLabel: 'सामग्री चेतावनी (वैकल्पिक)',
    cwPlaceholder: 'स्पॉइलर, स्ट्रोब लाइट, संवेदनशील विषय…',
    threadgateHeading: 'थ्रेडगेट व उद्धरण सहमति (FEP-044f)',
    whoCanReplyLabel: 'कौन उत्तर दे सकता है',
    replyEveryone: 'हर कोई',
    replyFollowers: 'केवल फ़ॉलोअर्स',
    replyMentioned: 'केवल उल्लिखित खाते',
    replyNone: 'कोई नहीं (केवल लेखक स्व-थ्रेड)',
    quoteApprovalLabel: 'उद्धरण अनुमोदन',
    quoteAuto: 'स्वचालित (कभी भी अलग करें)',
    quoteManual: 'मैन्युअल अनुमोदन आवश्यक',
    quoteNone: 'अक्षम',
    allowQuotesLabel: 'दूसरों को इस पोस्ट को उद्धृत करने दें',
  },
  te: {
    addPost: 'థ్రెడ్‌కు పోస్ట్ జోడించు',
    publish: 'ప్రచురించు',
    postReply: 'ప్రత్యుత్తరం పోస్ట్ చేయి',
    publishing: 'ప్రచురిస్తోంది…',
    writeReplyTitle: 'ప్రత్యుత్తరం రాయండి',
    quotePostTitle: 'పోస్ట్ ఉదహరించండి',
    composeTitle: 'పోస్ట్ లేదా థ్రెడ్ రాయండి',
    postThreadSuffix: '-పోస్ట్ థ్రెడ్',
    quotingPrefix: 'ఉదహరణ:',
    postOfTotal: 'పోస్ట్ {i} / {n}',
    replyBodyLabel: 'ప్రత్యుత్తర పాఠ్యం',
    postLabel: 'పోస్ట్',
    kindUpdate: 'ఫిల్మ్‌మేకర్ అప్‌డేట్',
    kindThread: 'థ్రెడ్ అంశం',
    kindQuestion: 'క్రాఫ్ట్ ప్రశ్న-సమాధానం',
    kindReview: 'సినిమా సమీక్ష',
    kindNews: 'వార్తా సమర్పణ',
    sourceAttrLabel: 'మూల క్రెడిట్ URL',
    postTextSuffix: 'పాఠ్యం',
    messageLabel: 'సందేశం',
    replyPlaceholder: 'మీ ప్రత్యుత్తరం రాయండి… క్రియేటర్‌ను పేర్కొనడానికి @హ్యాండిల్ లేదా #ట్యాగ్ ఉపయోగించండి',
    composePlaceholder: 'అప్‌డేట్, థ్రెడ్, పోల్ లేదా గ్యాలరీ పంచుకోండి… #హ్యాష్‌ట్యాగ్‌లు మరియు @హ్యాండిల్స్ ఉపయోగించండి',
    mentionBtn: '@హ్యాండిల్ పేర్కొనండి',
    removePollBtn: 'పోల్ తీసివేయండి',
    addPollBtn: 'పోల్ జోడించండి',
    galleryPromoted: 'గ్యాలరీ ప్రమోట్ చేయబడింది ({n} అంశాలు)',
    lookupCreatorLabel: '@హ్యాండిల్ ద్వారా క్రియేటర్‌ను వెతకండి',
    lookupCreatorPlaceholder: 'క్రియేటర్ హ్యాండిల్ టైప్ చేయండి (ఉదా. priya)',
    disclosureMediaPrefix: 'మీడియా గ్యాలరీ & లింక్ కార్డులు',
    richMediaTitle: 'రిచ్ మీడియా లైబ్రరీ (చిత్రాలు, PDF/డాక్స్, ప్రివ్యూ క్లిప్స్)',
    hideUploader: 'అప్‌లోడర్ దాచండి',
    uploadRichMedia: 'రిచ్ మీడియా అప్‌లోడ్ చేయండి',
    noClearedMedia: 'మీ లైబ్రరీలో ఇంకా ఆమోదించిన మీడియా లేదు. పైన అప్‌లోడ్ చేయండి లేదా మీడియా లైబ్రరీని చూడండి.',
    attachMediaLibraryLabel: 'మీడియా లైబ్రరీ నుండి జోడించండి',
    attachMediaBtn: 'మీడియా జోడించండి',
    uploadPngLabel: 'PNG స్టిల్ అప్‌లోడ్ చేయండి (<= 40 KiB)',
    imageAltPlaceholder: 'చిత్ర శీర్షిక / ALT వివరణ',
    uploadingBtn: 'అప్‌లోడ్ అవుతోంది…',
    choosePngBtn: 'PNG ఎంచుకోండి',
    attachPortfolioLabel: 'లేదా ఉన్న పోర్ట్‌ఫోలియో అంశాన్ని జోడించండి',
    attachBtn: 'జోడించండి',
    addLinkLabel: 'HTTPS లింక్ కార్డ్ జోడించండి',
    linkDescLabel: 'లింక్ వివరణ',
    linkDescPlaceholder: 'ఐచ్ఛిక సారాంశం',
    addLinkBtn: 'లింక్ జోడించండి',
    altTextLabel: 'ALT పాఠ్య వివరణ',
    altTextPlaceholder: 'స్క్రీన్ రీడర్ల కోసం ఈ చిత్రం లేదా లింక్‌ను వివరించండి',
    nonFinancialPoll: 'ఆర్థికేతర పోల్',
    pollSingle: 'ఒక ఎంపిక',
    pollMulti: 'బహుళ ఎంపికలు',
    pollScale: 'సంఖ్యా స్కేల్ (గరిష్ట పరిధి 20)',
    pollText: 'చిన్న సమాధానం',
    pollQuestionLabel: 'పోల్ ప్రశ్న',
    pollQuestionPlaceholder: 'మీ క్రూ లేదా ప్రేక్షకులను అడగండి (5–240 అక్షరాలు)…',
    optionPrefix: 'ఎంపిక',
    addOptionBtn: 'ఎంపిక జోడించండి',
    maxChoicesLabel: 'గరిష్ట ఎంపికలు',
    scaleMinLabel: 'కనిష్ట స్కేల్',
    scaleMaxLabel: 'గరిష్ట స్కేల్ (పరిధి <= 20)',
    allowSkipLabel: 'సమాధానదారులు దాటవేయడానికి అనుమతించండి',
    durationLabel: 'వ్యవధి',
    noExpiry: 'గడువు లేదు',
    hours24: '24 గంటలు',
    days3: '3 రోజులు',
    days7: '7 రోజులు',
    disclosureThreadgate: 'థ్రెడ్‌గేట్, దృశ్యమానత & కంటెంట్ హెచ్చరిక సెట్టింగ్‌లు',
    visibilityLabel: 'దృశ్యమానత',
    visPublic: 'బహిరంగం',
    visFollowers: 'అనుచరులకు మాత్రమే',
    visUnlisted: 'అన్‌లిస్టెడ్ (లింక్ మాత్రమే)',
    visDirect: 'ప్రత్యక్షం (@పేర్కొన్న వారికి మాత్రమే)',
    visPrivate: 'ప్రైవేట్ (నేను మాత్రమే)',
    visDraft: 'డ్రాఫ్ట్',
    languageLabel: 'భాష',
    cwLabel: 'కంటెంట్ హెచ్చరిక (ఐచ్ఛికం)',
    cwPlaceholder: 'స్పాయిలర్లు, స్ట్రోబ్ లైట్లు, సున్నిత అంశం…',
    threadgateHeading: 'థ్రెడ్‌గేట్ & కోట్ సమ్మతి (FEP-044f)',
    whoCanReplyLabel: 'ఎవరు ప్రత్యుత్తరం ఇవ్వగలరు',
    replyEveryone: 'అందరూ',
    replyFollowers: 'అనుచరులు మాత్రమే',
    replyMentioned: 'పేర్కొన్న ఖాతాలు మాత్రమే',
    replyNone: 'ఎవరూ కాదు (రచయిత స్వీయ-థ్రెడ్ మాత్రమే)',
    quoteApprovalLabel: 'కోట్ ఆమోదం',
    quoteAuto: 'స్వయంచాలకం (ఎప్పుడైనా వేరు చేయండి)',
    quoteManual: 'మాన్యువల్ ఆమోదం అవసరం',
    quoteNone: 'నిలిపివేయబడింది',
    allowQuotesLabel: 'ఇతరులు ఈ పోస్ట్‌ను కోట్ చేయడానికి అనుమతించండి',
  },
  ta: {
    addPost: 'உரையாடலில் பதிவைச் சேர்',
    publish: 'வெளியிடு',
    postReply: 'பதிலை இடு',
    publishing: 'வெளியிடுகிறது…',
    writeReplyTitle: 'பதில் எழுது',
    quotePostTitle: 'பதிவை மேற்கோளிடு',
    composeTitle: 'பதிவு அல்லது தொடர் எழுது',
    postThreadSuffix: '-பதிவுத் தொடர்',
    quotingPrefix: 'மேற்கோள்:',
    postOfTotal: 'பதிவு {i} / {n}',
    replyBodyLabel: 'பதில் உள்ளடக்கம்',
    postLabel: 'பதிவு',
    kindUpdate: 'திரைப்படக் கலைஞர் புதுப்பிப்பு',
    kindThread: 'தொடர் பதிவு',
    kindQuestion: 'கலை கேள்வி-பதில்',
    kindReview: 'திரைப்பட விமர்சனம்',
    kindNews: 'செய்தி சமர்ப்பிப்பு',
    sourceAttrLabel: 'மூலச் சான்று URL',
    postTextSuffix: 'உரை',
    messageLabel: 'செய்தி',
    replyPlaceholder: 'உங்கள் பதிலை எழுதுங்கள்… படைப்பாளரைக் குறிப்பிட @கைப்பிடி அல்லது #குறிச்சொல் பயன்படுத்தவும்',
    composePlaceholder: 'புதுப்பிப்பு, தொடர், வாக்கெடுப்பு அல்லது தொகுப்பைப் பகிருங்கள்… #குறிச்சொற்கள் மற்றும் @கைப்பிடிகளைப் பயன்படுத்தவும்',
    mentionBtn: '@கைப்பிடி குறிப்பிடு',
    removePollBtn: 'வாக்கெடுப்பை நீக்கு',
    addPollBtn: 'வாக்கெடுப்பைச் சேர்',
    galleryPromoted: 'தொகுப்பு மேம்படுத்தப்பட்டது ({n} உருப்படிகள்)',
    lookupCreatorLabel: '@கைப்பிடி மூலம் படைப்பாளரைத் தேடு',
    lookupCreatorPlaceholder: 'படைப்பாளர் கைப்பிடியை உள்ளிடவும் (எ.கா. priya)',
    disclosureMediaPrefix: 'ஊடகத் தொகுப்பு & இணைப்பு அட்டைகள்',
    richMediaTitle: 'ஊடக நூலகம் (படங்கள், PDF/ஆவணங்கள், முன்னோட்டக் காணொளிகள்)',
    hideUploader: 'பதிவேற்றியை மறை',
    uploadRichMedia: 'ஊடகம் பதிவேற்று',
    noClearedMedia: 'உங்கள் நூலகத்தில் அனுமதிக்கப்பட்ட ஊடகம் எதுவுமில்லை. மேலே பதிவேற்றவும் அல்லது ஊடக நூலகத்தைப் பார்க்கவும்.',
    attachMediaLibraryLabel: 'ஊடக நூலகத்திலிருந்து இணைக்கவும்',
    attachMediaBtn: 'ஊடகத்தை இணை',
    uploadPngLabel: 'PNG படத்தைப் பதிவேற்றவும் (<= 40 KiB)',
    imageAltPlaceholder: 'படத் தலைப்பு / ALT விளக்கம்',
    uploadingBtn: 'பதிவேற்றுகிறது…',
    choosePngBtn: 'PNG தேர்வு செய்',
    attachPortfolioLabel: 'அல்லது உள்ள படைப்புத் தொகுப்பை இணைக்கவும்',
    attachBtn: 'இணை',
    addLinkLabel: 'HTTPS இணைப்பு அட்டை சேர்',
    linkDescLabel: 'இணைப்பு விளக்கம்',
    linkDescPlaceholder: 'விருப்பச் சுருக்கம்',
    addLinkBtn: 'இணைப்பைச் சேர்',
    altTextLabel: 'ALT உரை விளக்கம்',
    altTextPlaceholder: 'திரை வாசிப்பான்களுக்காக இந்தப் படம் அல்லது இணைப்பை விவரிக்கவும்',
    nonFinancialPoll: 'நிதி சாரா வாக்கெடுப்பு',
    pollSingle: 'ஒற்றைத் தேர்வு',
    pollMulti: 'பல தேர்வு',
    pollScale: 'எண் அளவுகோல் (அதிகபட்ச இடைவெளி 20)',
    pollText: 'சுருக்கமான பதில்',
    pollQuestionLabel: 'வாக்கெடுப்பு கேள்வி',
    pollQuestionPlaceholder: 'உங்கள் குழு அல்லது பார்வையாளர்களிடம் கேளுங்கள் (5–240 எழுத்துகள்)…',
    optionPrefix: 'விருப்பம்',
    addOptionBtn: 'விருப்பத்தைச் சேர்',
    maxChoicesLabel: 'அதிகபட்ச தேர்வுகள்',
    scaleMinLabel: 'குறைந்த அளவுகோல்',
    scaleMaxLabel: 'அதிக அளவுகோல் (இடைவெளி <= 20)',
    allowSkipLabel: 'பதிலளிப்பவர்கள் தவிர்க்க அனுமதி',
    durationLabel: 'கால அளவு',
    noExpiry: 'காலாவதி இல்லை',
    hours24: '24 மணி நேரம்',
    days3: '3 நாட்கள்',
    days7: '7 நாட்கள்',
    disclosureThreadgate: 'தொடர் கட்டுப்பாடு, பார்வைத்தன்மை & எச்சரிக்கை அமைப்புகள்',
    visibilityLabel: 'பார்வைத்தன்மை',
    visPublic: 'பொது',
    visFollowers: 'பின்தொடர்பவர்களுக்கு மட்டும்',
    visUnlisted: 'பட்டியலிடாதது (இணைப்பு மட்டும்)',
    visDirect: 'நேரடி (@குறிப்பிட்டவர்களுக்கு மட்டும்)',
    visPrivate: 'தனிப்பட்டது (நான் மட்டும்)',
    visDraft: 'வரைவு',
    languageLabel: 'மொழி',
    cwLabel: 'உள்ளடக்க எச்சரிக்கை (விருப்பம்)',
    cwPlaceholder: 'கதைத் திருப்பங்கள், ஒளி எச்சரிக்கை, உணர்திறன் தலைப்பு…',
    threadgateHeading: 'தொடர் & மேற்கோள் ஒப்புதல் (FEP-044f)',
    whoCanReplyLabel: 'யார் பதிலளிக்கலாம்',
    replyEveryone: 'எல்லோரும்',
    replyFollowers: 'பின்தொடர்பவர்கள் மட்டும்',
    replyMentioned: 'குறிப்பிடப்பட்ட கணக்குகள் மட்டும்',
    replyNone: 'யாருமில்லை (ஆசிரியர் தொடர் மட்டும்)',
    quoteApprovalLabel: 'மேற்கோள் ஒப்புதல்',
    quoteAuto: 'தானியங்கி (எப்போது வேண்டுமானாலும் பிரிக்கலாம்)',
    quoteManual: 'கைமுறை ஒப்புதல் தேவை',
    quoteNone: 'முடக்கப்பட்டது',
    allowQuotesLabel: 'மற்றவர்கள் இந்தப் பதிவை மேற்கோளிட அனுமதி',
  },
};

export function FeedComposer({
  replyToPostId,
  quotedPost,
  compact = false,
  submitLabel,
  onCreated,
  onCancel,
}: {
  replyToPostId?: string;
  quotedPost?: FeedPost | null;
  compact?: boolean;
  submitLabel?: string;
  onCreated: (createdPosts: FeedPost[]) => void;
  onCancel?: () => void;
}) {
  const { locale, t } = useI18n();
  const c = COMPOSER_COPY[locale];
  const [drafts, setDrafts] = useState<ComposerPostDraft[]>(() => [makeEmptyDraft(0)]);
  const [visibility, setVisibility] = useState<'PUBLIC' | 'UNLISTED' | 'FOLLOWERS' | 'DIRECT' | 'PRIVATE' | 'DRAFT'>('PUBLIC');
  const [contentWarning, setContentWarning] = useState('');
  const [language, setLanguage] = useState('en');
  const [replyScope, setReplyScope] = useState<FeedThreadgate['replyScope']>('EVERYONE');
  const [allowQuotes, setAllowQuotes] = useState(true);
  const [quoteApprovalMode, setQuoteApprovalMode] = useState<FeedThreadgate['quoteApprovalMode']>('AUTO');

  const [portfolioItems, setPortfolioItems] = useState<PortfolioOption[]>([]);
  const [mediaItems, setMediaItems] = useState<MediaOption[]>([]);
  const [selectedPortfolioByDraft, setSelectedPortfolioByDraft] = useState<Record<string, string>>({});
  const [selectedMediaByDraft, setSelectedMediaByDraft] = useState<Record<string, string>>({});
  const [showMediaUploaderByDraft, setShowMediaUploaderByDraft] = useState<Record<string, boolean>>({});
  const [linkUrlByDraft, setLinkUrlByDraft] = useState<Record<string, string>>({});
  const [linkAltByDraft, setLinkAltByDraft] = useState<Record<string, string>>({});
  const [uploadTitleByDraft, setUploadTitleByDraft] = useState<Record<string, string>>({});

  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionResults, setMentionResults] = useState<LookupAccount[]>([]);
  const [activeMentionDraftKey, setActiveMentionDraftKey] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [error, setError] = useState<{ status?: number; text: string } | null>(null);

  const isDirty =
    drafts.some(
      (d) =>
        d.title.trim().length > 0 ||
        d.body.trim().length > 0 ||
        d.sourceAttribution.trim().length > 0 ||
        d.attachments.length > 0 ||
        (d.poll.enabled && d.poll.question.trim().length > 0),
    ) || contentWarning.trim().length > 0;

  useUnsavedChangesGuard(isDirty);

  const loadPortfolio = useCallback(async () => {
    const [meRes, mediaRes] = await Promise.all([
      apiFetch<{ portfolio?: PortfolioOption[] }>('profile/me', { method: 'GET' }),
      apiFetch<{ items?: MediaOption[] }>('media/list?limit=50', { method: 'GET' }),
    ]);
    if (meRes.ok && Array.isArray(meRes.data.portfolio)) {
      setPortfolioItems(meRes.data.portfolio);
    }
    if (mediaRes.ok && Array.isArray(mediaRes.data.items)) {
      setMediaItems(mediaRes.data.items);
    }
  }, []);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  useEffect(() => {
    const q = mentionQuery.trim().replace(/^@/, '');
    if (!q || !activeMentionDraftKey) {
      setMentionResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(`superset/accounts/lookup?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        setMentionResults(res.data.accounts ?? []);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [mentionQuery, activeMentionDraftKey]);

  function updateDraft(key: string, updater: (prev: ComposerPostDraft) => ComposerPostDraft) {
    setDrafts((prev) => prev.map((d) => (d.key === key ? updater(d) : d)));
  }

  async function handlePngUpload(draftKey: string, file: File | null) {
    if (!file) return;
    if (file.type !== 'image/png' || file.size === 0 || file.size > 40960) {
      setError({ text: 'Only PNG images up to 40 KiB are allowed in this synthetic sandbox.' });
      return;
    }
    const title = (uploadTitleByDraft[draftKey] || file.name.replace(/\.png$/i, '') || 'Feed still').trim();
    setUploadingKey(draftKey);
    setError(null);
    const form = new FormData();
    form.set('title', title);
    form.set('rightsDeclared', 'true');
    form.set('file', file);

    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-mf-csrf': '1' },
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) {
        setError({ status: res.status, text: formatApiError(json.error, res.status) });
        return;
      }
      const meRes = await apiFetch<{ portfolio?: PortfolioOption[] }>('profile/me', { method: 'GET' });
      const refreshed = meRes.ok && Array.isArray(meRes.data.portfolio) ? meRes.data.portfolio : [];
      if (refreshed.length > 0) setPortfolioItems(refreshed);
      const itemId = json.id || refreshed[0]?.id;
      if (itemId) {
        updateDraft(draftKey, (d) => {
          if (d.attachments.length >= 12) return d;
          return {
            ...d,
            attachments: [
              ...d.attachments,
              {
                key: `att-${Date.now()}-${d.attachments.length}`,
                attachmentKind: 'IMAGE',
                portfolioItemId: itemId,
                label: title,
                altText: title,
              },
            ],
          };
        });
      }
    } catch {
      setError({ text: 'Upload failed. Confirm you are signed in and have completed your profile.' });
    } finally {
      setUploadingKey(null);
    }
  }

  function addMediaAttachment(draftKey: string, overrideItem?: MediaOption) {
    const attachable = mediaItems.filter(
      (m) => m.scanStatus === 'CLEARED' || m.scanStatus === 'PENDING_SCAN',
    );
    const pickedId = overrideItem?.mediaId || selectedMediaByDraft[draftKey] || attachable[0]?.mediaId;
    if (!pickedId) return;
    const item = overrideItem ?? mediaItems.find((m) => m.mediaId === pickedId);
    if (!item) return;
    updateDraft(draftKey, (d) => {
      if (d.attachments.length >= 12) return d;
      return {
        ...d,
        attachments: [
          ...d.attachments,
          {
            key: `att-${Date.now()}-${d.attachments.length}`,
            attachmentKind: 'IMAGE',
            mediaId: item.mediaId,
            label: item.filename || 'Rich media',
            altText: item.altText || item.filename || '',
            blurhash: item.blurhash,
            dominantColor: item.dominantColor,
            focalX: item.focalX,
            focalY: item.focalY,
            mediaKind: item.mediaKind,
            scanStatus: item.scanStatus,
            previewUrl: item.previewUrl,
          },
        ],
      };
    });
  }

  function handleRichMediaUploaded(draftKey: string, result: UploadedMediaResult) {
    const newOption: MediaOption = {
      mediaId: result.mediaId,
      filename: result.filename,
      mediaKind: result.mediaKind,
      mimeType: result.mimeType,
      scanStatus: result.scanStatus,
      processingStatus: result.processingStatus,
      altText: result.altText,
      blurhash: null,
      dominantColor: null,
      focalX: result.focalX,
      focalY: result.focalY,
      previewUrl: null,
    };
    setMediaItems((prev) => [newOption, ...prev.filter((m) => m.mediaId !== result.mediaId)]);
    setSelectedMediaByDraft((p) => ({ ...p, [draftKey]: result.mediaId }));
    addMediaAttachment(draftKey, newOption);
    setShowMediaUploaderByDraft((p) => ({ ...p, [draftKey]: false }));
    void loadPortfolio();
  }

  function addPortfolioAttachment(draftKey: string) {
    const pickedId = selectedPortfolioByDraft[draftKey] || portfolioItems[0]?.id;
    if (!pickedId) return;
    const item = portfolioItems.find((p) => p.id === pickedId);
    updateDraft(draftKey, (d) => {
      if (d.attachments.length >= 12) return d;
      return {
        ...d,
        attachments: [
          ...d.attachments,
          {
            key: `att-${Date.now()}-${d.attachments.length}`,
            attachmentKind: 'IMAGE',
            portfolioItemId: pickedId,
            label: item?.title ?? 'Portfolio image',
            altText: item?.title ?? '',
          },
        ],
      };
    });
  }

  function addLinkAttachment(draftKey: string) {
    const rawUrl = (linkUrlByDraft[draftKey] || '').trim();
    if (!rawUrl.startsWith('https://')) {
      setError({ text: 'Link cards must start with https://' });
      return;
    }
    const alt = (linkAltByDraft[draftKey] || '').trim();
    setError(null);
    updateDraft(draftKey, (d) => {
      if (d.attachments.length >= 12) return d;
      return {
        ...d,
        attachments: [
          ...d.attachments,
          {
            key: `att-${Date.now()}-${d.attachments.length}`,
            attachmentKind: 'LINK_CARD',
            url: rawUrl,
            altText: alt,
          },
        ],
      };
    });
    setLinkUrlByDraft((prev) => ({ ...prev, [draftKey]: '' }));
    setLinkAltByDraft((prev) => ({ ...prev, [draftKey]: '' }));
  }

  function buildPollPayload(poll: DraftPoll) {
    if (!poll.enabled) return undefined;
    const question = poll.question.trim();
    if (question.length < 5 || question.length > 240) {
      throw new Error('Poll question must be between 5 and 240 characters.');
    }
    const closesAt = poll.closesInHours > 0
      ? new Date(Date.now() + poll.closesInHours * 3600_000).toISOString()
      : undefined;

    if (poll.pollType === 'single' || poll.pollType === 'multi') {
      const options = poll.options.map((o) => o.trim()).filter(Boolean);
      if (options.length < 2 || options.length > 15) {
        throw new Error('Choice polls require 2 to 15 non-empty options.');
      }
      return {
        question,
        pollType: poll.pollType,
        options,
        maxChoices: poll.pollType === 'multi' ? Math.min(options.length, Math.max(1, poll.maxChoices)) : undefined,
        allowSkip: poll.allowSkip,
        closesAt,
        isFinancialOffering: false,
      };
    }

    if (poll.pollType === 'scale') {
      if (!Number.isInteger(poll.scaleMin) || !Number.isInteger(poll.scaleMax) || poll.scaleMax <= poll.scaleMin || poll.scaleMax - poll.scaleMin > 20) {
        throw new Error('Scale polls require integer min/max with max > min and span <= 20.');
      }
      return {
        question,
        pollType: 'scale' as const,
        scaleMin: poll.scaleMin,
        scaleMax: poll.scaleMax,
        allowSkip: poll.allowSkip,
        closesAt,
        isFinancialOffering: false,
      };
    }

    return {
      question,
      pollType: 'text' as const,
      allowSkip: poll.allowSkip,
      closesAt,
      isFinancialOffering: false,
    };
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    let serializedPosts;
    try {
      serializedPosts = drafts.map((d) => {
        const trimmed = d.body.trim();
        if (trimmed.length < 3) {
          throw new Error('Each post in a thread must be at least 3 characters.');
        }
        let cleanSourceAttribution: string | undefined;
        if (d.postKind === 'NEWS_SUBMISSION') {
          const rawSource = d.sourceAttribution.trim();
          if (!rawSource) {
            throw new Error('News submissions require a source attribution URL.');
          }
          let parsedSource: URL;
          try {
            parsedSource = new URL(rawSource);
          } catch {
            throw new Error('Source attribution must be a valid https:// URL.');
          }
          if (parsedSource.protocol !== 'https:' || parsedSource.username || parsedSource.password) {
            throw new Error('Source attribution must be a valid https:// URL (http:, javascript:, data:, and embedded credentials are not allowed).');
          }
          cleanSourceAttribution = parsedSource.toString();
        } else if (d.sourceAttribution.trim()) {
          cleanSourceAttribution = d.sourceAttribution.trim();
        }
        return {
          postKind: drafts.length > 1 && d.postKind === 'UPDATE' ? 'THREAD' : d.postKind,
          title: d.title.trim() || undefined,
          body: trimmed,
          sourceAttribution: cleanSourceAttribution,
          attachments: d.attachments.map((att, idx) => ({
            attachmentKind: att.attachmentKind,
            ...(att.portfolioItemId ? { portfolioItemId: att.portfolioItemId } : {}),
            ...(att.mediaId ? { mediaId: att.mediaId } : {}),
            ...(att.url ? { url: att.url } : {}),
            altText: att.altText.trim(),
            sortOrder: idx,
          })),
          poll: buildPollPayload(d.poll),
        };
      });
    } catch (err) {
      setError({ text: err instanceof Error ? err.message : 'Check post fields and try again.' });
      return;
    }

    const threadgate = !replyToPostId
      ? {
          replyScope,
          allowQuotes,
          quoteApprovalMode: allowQuotes ? quoteApprovalMode : 'NONE',
        }
      : undefined;

    const payload =
      serializedPosts.length === 1
        ? {
            ...serializedPosts[0],
            ...(replyToPostId ? { replyToPostId } : {}),
            ...(quotedPost ? { quotedPostId: quotedPost.id } : {}),
            visibility,
            contentWarning: contentWarning.trim(),
            language: language.trim() || 'en',
            ...(threadgate ? { threadgate } : {}),
          }
        : {
            posts: serializedPosts,
            ...(replyToPostId ? { replyToPostId } : {}),
            ...(quotedPost ? { quotedPostId: quotedPost.id } : {}),
            visibility,
            contentWarning: contentWarning.trim(),
            language: language.trim() || 'en',
            ...(threadgate ? { threadgate } : {}),
          };

    setBusy(true);
    const res = await apiFetch<{ post?: Record<string, unknown>; posts?: Array<Record<string, unknown>> }>(
      'community/feed/posts/create',
      { method: 'POST', body: payload },
    );
    setBusy(false);

    if (!res.ok) {
      setError({ status: res.status, text: formatApiError(res.error, res.status) });
      return;
    }

    setDrafts([makeEmptyDraft(0)]);
    setContentWarning('');
    const createdRaw = Array.isArray(res.data.posts)
      ? res.data.posts
      : res.data.post
        ? [res.data.post]
        : [];
    onCreated(createdRaw as unknown as FeedPost[]);
  }

  return (
    <form className="mf-card mf-stack" onSubmit={(e) => void handleSubmit(e)} data-testid="feed-composer">
      <div className="mf-row-between">
        <h2 className="mf-h2" style={{ margin: 0 }}>
          {replyToPostId ? c.writeReplyTitle : quotedPost ? c.quotePostTitle : c.composeTitle}
        </h2>
        {drafts.length > 1 && <Badge tone="info">{drafts.length}{c.postThreadSuffix}</Badge>}
      </div>

      {quotedPost && (
        <div className="mf-quote-card">
          <div className="mf-row" style={{ gap: '0.35rem', fontSize: '0.82rem' }}>
            <strong>{c.quotingPrefix} {quotedPost.authorStageName || `@${quotedPost.authorHandle || 'creator'}`}</strong>
            {quotedPost.authorHandle && <span className="mf-muted">@{quotedPost.authorHandle}</span>}
          </div>
          <p style={{ margin: 0, fontSize: '0.86rem' }}>{quotedPost.body}</p>
        </div>
      )}

      {error && (
        <Alert tone="danger">
          {error.status === 403 && <strong>403 · </strong>}
          {error.text}
        </Alert>
      )}

      <UnsavedChangesBanner
        isDirty={isDirty}
        onDiscard={() => {
          setDrafts([makeEmptyDraft(0)]);
          setContentWarning('');
        }}
      />

      {drafts.map((draft, idx) => (
        <div key={draft.key} className="mf-composer-step" data-testid={`composer-post-${idx}`}>
          <div className="mf-row-between">
            <strong>
              {drafts.length > 1
                ? c.postOfTotal.replace('{i}', String(idx + 1)).replace('{n}', String(drafts.length))
                : replyToPostId
                  ? c.replyBodyLabel
                  : c.postLabel}
            </strong>
            <div className="mf-row" style={{ gap: '0.4rem' }}>
              {!compact && (
                <select
                  aria-label={`Post kind for item ${idx + 1}`}
                  className="mf-select"
                  style={{ width: 'auto', minHeight: 32, padding: '0.25rem 0.65rem', fontSize: '0.82rem' }}
                  value={draft.postKind}
                  onChange={(e) =>
                    updateDraft(draft.key, (d) => ({
                      ...d,
                      postKind: e.target.value as ComposerPostDraft['postKind'],
                    }))
                  }
                >
                  <option value="UPDATE">{c.kindUpdate}</option>
                  <option value="THREAD">{c.kindThread}</option>
                  <option value="QUESTION">{c.kindQuestion}</option>
                  <option value="REVIEW">{c.kindReview}</option>
                  <option value="NEWS_SUBMISSION">{c.kindNews}</option>
                </select>
              )}
              {drafts.length > 1 && (
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost mf-btn-sm"
                  aria-label={`Remove post ${idx + 1}`}
                  onClick={() => setDrafts((prev) => prev.filter((p) => p.key !== draft.key))}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>

          {draft.postKind === 'NEWS_SUBMISSION' && (
            <Field htmlFor={`source-${draft.key}`} label={c.sourceAttrLabel}>
              <input
                id={`source-${draft.key}`}
                className="mf-input"
                placeholder="https://example.invalid/article"
                value={draft.sourceAttribution}
                onChange={(e) => updateDraft(draft.key, (d) => ({ ...d, sourceAttribution: e.target.value }))}
                required
              />
            </Field>
          )}

          <Field
            htmlFor={`body-${draft.key}`}
            label={drafts.length > 1 ? `${c.postLabel} ${idx + 1} ${c.postTextSuffix}` : c.messageLabel}
            badge={<span className="mf-hint">{draft.body.trim().length} / 4000</span>}
          >
            <textarea
              id={`body-${draft.key}`}
              className="mf-textarea"
              maxLength={4000}
              placeholder={replyToPostId ? c.replyPlaceholder : c.composePlaceholder}
              value={draft.body}
              onChange={(e) => updateDraft(draft.key, (d) => ({ ...d, body: e.target.value }))}
              required
            />
          </Field>

          <div className="mf-row" style={{ gap: '0.4rem' }}>
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={() => {
                setActiveMentionDraftKey((prev) => (prev === draft.key ? null : draft.key));
                setMentionQuery('');
              }}
            >
              <AtSign size={14} />
              <span>{c.mentionBtn}</span>
            </button>
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={() =>
                updateDraft(draft.key, (d) => ({
                  ...d,
                  poll: { ...d.poll, enabled: !d.poll.enabled },
                }))
              }
            >
              <BarChart3 size={14} />
              <span>{draft.poll.enabled ? c.removePollBtn : c.addPollBtn}</span>
            </button>
            {draft.attachments.length > 4 && (
              <Badge tone="info">{c.galleryPromoted.replace('{n}', String(draft.attachments.length))}</Badge>
            )}
          </div>

          {activeMentionDraftKey === draft.key && (
            <div className="mf-card-subtle mf-stack-sm">
              <Field htmlFor={`mention-${draft.key}`} label={c.lookupCreatorLabel}>
                <input
                  id={`mention-${draft.key}`}
                  className="mf-input"
                  placeholder={c.lookupCreatorPlaceholder}
                  value={mentionQuery}
                  onChange={(e) => setMentionQuery(e.target.value)}
                />
              </Field>
              {mentionResults.length > 0 && (
                <div className="mf-row" style={{ gap: '0.35rem' }}>
                  {mentionResults.slice(0, 6).map((acc) => (
                    <button
                      key={acc.accountId}
                      type="button"
                      className="mf-chip-btn"
                      onClick={() => {
                        if (!acc.handle) return;
                        updateDraft(draft.key, (d) => ({
                          ...d,
                          body: `${d.body}${d.body && !d.body.endsWith(' ') ? ' ' : ''}@${acc.handle} `,
                        }));
                        setActiveMentionDraftKey(null);
                        setMentionQuery('');
                      }}
                    >
                      @{acc.handle || acc.stageName || 'creator'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Attachments (>4 gallery & link cards) */}
          {!compact && (
            <Disclosure summary={`${c.disclosureMediaPrefix} (${draft.attachments.length}/12)`} defaultOpen={draft.attachments.length > 0}>
              <div className="mf-stack-sm">
                <div className="mf-card-subtle mf-stack-sm">
                  <div className="mf-row-between">
                    <strong style={{ fontSize: '0.86rem' }}>
                      <Film size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
                      {c.richMediaTitle}
                    </strong>
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      onClick={() =>
                        setShowMediaUploaderByDraft((p) => ({ ...p, [draft.key]: !p[draft.key] }))
                      }
                    >
                      <UploadCloud size={14} />
                      <span>{showMediaUploaderByDraft[draft.key] ? c.hideUploader : c.uploadRichMedia}</span>
                    </button>
                  </div>

                  {(() => {
                    const attachableMedia = mediaItems.filter(
                      (m) => m.scanStatus === 'CLEARED' || m.scanStatus === 'PENDING_SCAN',
                    );
                    if (attachableMedia.length === 0) {
                      return (
                        <p className="mf-hint" style={{ margin: 0 }}>
                          {c.noClearedMedia}
                        </p>
                      );
                    }
                    return (
                      <div className="mf-row" style={{ gap: '0.5rem', alignItems: 'flex-end' }}>
                        <div style={{ flex: 1, minWidth: 180 }}>
                          <Field htmlFor={`media-pick-${draft.key}`} label={c.attachMediaLibraryLabel}>
                            <select
                              id={`media-pick-${draft.key}`}
                              className="mf-select"
                              value={selectedMediaByDraft[draft.key] ?? attachableMedia[0]?.mediaId ?? ''}
                              onChange={(e) =>
                                setSelectedMediaByDraft((p) => ({ ...p, [draft.key]: e.target.value }))
                              }
                            >
                              {attachableMedia.map((item) => (
                                <option key={item.mediaId} value={item.mediaId}>
                                  {item.filename} · {item.mediaKind} ({item.scanStatus})
                                </option>
                              ))}
                            </select>
                          </Field>
                        </div>
                        <button
                          type="button"
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          disabled={draft.attachments.length >= 12}
                          onClick={() => addMediaAttachment(draft.key)}
                        >
                          <FileImage size={14} />
                          <span>{c.attachMediaBtn}</span>
                        </button>
                      </div>
                    );
                  })()}

                  {showMediaUploaderByDraft[draft.key] && (
                    <MediaUploader
                      targetScope="feed"
                      compact
                      onUploaded={(result) => handleRichMediaUploaded(draft.key, result)}
                    />
                  )}
                </div>

                <div className="mf-row" style={{ gap: '0.5rem', alignItems: 'flex-end' }}>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <Field htmlFor={`upload-title-${draft.key}`} label={c.uploadPngLabel}>
                      <input
                        id={`upload-title-${draft.key}`}
                        className="mf-input"
                        placeholder={c.imageAltPlaceholder}
                        value={uploadTitleByDraft[draft.key] ?? ''}
                        onChange={(e) => setUploadTitleByDraft((p) => ({ ...p, [draft.key]: e.target.value }))}
                      />
                    </Field>
                  </div>
                  <label className="mf-btn mf-btn-secondary mf-btn-sm" style={{ cursor: 'pointer' }}>
                    <UploadCloud size={14} />
                    <span>{uploadingKey === draft.key ? c.uploadingBtn : c.choosePngBtn}</span>
                    <input
                      type="file"
                      accept="image/png"
                      style={{ display: 'none' }}
                      disabled={uploadingKey === draft.key || draft.attachments.length >= 12}
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        void handlePngUpload(draft.key, f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {portfolioItems.length > 0 && (
                  <div className="mf-row" style={{ gap: '0.5rem', alignItems: 'flex-end' }}>
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <Field htmlFor={`portfolio-pick-${draft.key}`} label={c.attachPortfolioLabel}>
                        <select
                          id={`portfolio-pick-${draft.key}`}
                          className="mf-select"
                          value={selectedPortfolioByDraft[draft.key] ?? portfolioItems[0]?.id ?? ''}
                          onChange={(e) => setSelectedPortfolioByDraft((p) => ({ ...p, [draft.key]: e.target.value }))}
                        >
                          {portfolioItems.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title} ({item.scanStatus})
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      disabled={draft.attachments.length >= 12}
                      onClick={() => addPortfolioAttachment(draft.key)}
                    >
                      <FileImage size={14} />
                      <span>{c.attachBtn}</span>
                    </button>
                  </div>
                )}

                <div className="mf-row" style={{ gap: '0.5rem', alignItems: 'flex-end' }}>
                  <div style={{ flex: 1, minWidth: 170 }}>
                    <Field htmlFor={`link-url-${draft.key}`} label={c.addLinkLabel}>
                      <input
                        id={`link-url-${draft.key}`}
                        className="mf-input"
                        placeholder="https://example.com/press-kit"
                        value={linkUrlByDraft[draft.key] ?? ''}
                        onChange={(e) => setLinkUrlByDraft((p) => ({ ...p, [draft.key]: e.target.value }))}
                      />
                    </Field>
                  </div>
                  <div style={{ flex: 1, minWidth: 140 }}>
                    <Field htmlFor={`link-alt-${draft.key}`} label={c.linkDescLabel}>
                      <input
                        id={`link-alt-${draft.key}`}
                        className="mf-input"
                        placeholder={c.linkDescPlaceholder}
                        value={linkAltByDraft[draft.key] ?? ''}
                        onChange={(e) => setLinkAltByDraft((p) => ({ ...p, [draft.key]: e.target.value }))}
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    disabled={draft.attachments.length >= 12}
                    onClick={() => addLinkAttachment(draft.key)}
                  >
                    <Link2 size={14} />
                    <span>{c.addLinkBtn}</span>
                  </button>
                </div>

                {draft.attachments.map((att, attIdx) => (
                  <div key={att.key} className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem 0.8rem' }}>
                    <div className="mf-row-between">
                      <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                        #{attIdx + 1} · {att.attachmentKind === 'IMAGE' ? att.label || 'Image' : att.url}
                      </span>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        aria-label={`Remove attachment ${attIdx + 1}`}
                        onClick={() =>
                          updateDraft(draft.key, (d) => ({
                            ...d,
                            attachments: d.attachments.filter((a) => a.key !== att.key),
                          }))
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    {att.mediaId && (
                      <BlurHashPreview
                        blurhash={att.blurhash}
                        dominantColor={att.dominantColor}
                        previewUrl={
                          att.scanStatus === 'CLEARED'
                            ? att.previewUrl || `/api/proxy/media/preview?mediaId=${encodeURIComponent(att.mediaId)}`
                            : null
                        }
                        alt={att.altText || att.label || 'Media preview'}
                        focalX={att.focalX ?? 0}
                        focalY={att.focalY ?? 0}
                        mediaKind={att.mediaKind}
                        scanStatus={att.scanStatus}
                        minHeight={90}
                        maxHeight={140}
                      />
                    )}
                    <Field htmlFor={`alt-${att.key}`} label={c.altTextLabel}>
                      <input
                        id={`alt-${att.key}`}
                        className="mf-input"
                        maxLength={2000}
                        placeholder={c.altTextPlaceholder}
                        value={att.altText}
                        onChange={(e) =>
                          updateDraft(draft.key, (d) => ({
                            ...d,
                            attachments: d.attachments.map((a) =>
                              a.key === att.key ? { ...a, altText: e.target.value } : a,
                            ),
                          }))
                        }
                      />
                    </Field>
                  </div>
                ))}
              </div>
            </Disclosure>
          )}

          {/* Inline Poll Builder */}
          {draft.poll.enabled && (
            <div className="mf-poll-box" data-testid={`poll-builder-${idx}`}>
              <div className="mf-row-between">
                <strong>{c.nonFinancialPoll}</strong>
                <select
                  aria-label="Poll format"
                  className="mf-select"
                  style={{ width: 'auto', minHeight: 32, padding: '0.2rem 0.6rem', fontSize: '0.82rem' }}
                  value={draft.poll.pollType}
                  onChange={(e) =>
                    updateDraft(draft.key, (d) => ({
                      ...d,
                      poll: { ...d.poll, pollType: e.target.value as DraftPoll['pollType'] },
                    }))
                  }
                >
                  <option value="single">{c.pollSingle}</option>
                  <option value="multi">{c.pollMulti}</option>
                  <option value="scale">{c.pollScale}</option>
                  <option value="text">{c.pollText}</option>
                </select>
              </div>

              <Field htmlFor={`poll-q-${draft.key}`} label={c.pollQuestionLabel}>
                <input
                  id={`poll-q-${draft.key}`}
                  className="mf-input"
                  maxLength={240}
                  placeholder={c.pollQuestionPlaceholder}
                  value={draft.poll.question}
                  onChange={(e) =>
                    updateDraft(draft.key, (d) => ({ ...d, poll: { ...d.poll, question: e.target.value } }))
                  }
                />
              </Field>

              {(draft.poll.pollType === 'single' || draft.poll.pollType === 'multi') && (
                <div className="mf-stack-sm">
                  {draft.poll.options.map((opt, optIdx) => (
                    <div key={optIdx} className="mf-row" style={{ gap: '0.4rem' }}>
                      <label htmlFor={`poll-opt-${draft.key}-${optIdx}`} className="mf-hint" style={{ position: 'absolute', left: -9999 }}>
                        {c.optionPrefix} {optIdx + 1}
                      </label>
                      <input
                        id={`poll-opt-${draft.key}-${optIdx}`}
                        className="mf-input"
                        style={{ flex: 1 }}
                        placeholder={`${c.optionPrefix} ${optIdx + 1}`}
                        value={opt}
                        onChange={(e) =>
                          updateDraft(draft.key, (d) => ({
                            ...d,
                            poll: {
                              ...d.poll,
                              options: d.poll.options.map((o, i) => (i === optIdx ? e.target.value : o)),
                            },
                          }))
                        }
                      />
                      {draft.poll.options.length > 2 && (
                        <button
                          type="button"
                          className="mf-btn mf-btn-ghost mf-btn-sm"
                          aria-label={`Remove option ${optIdx + 1}`}
                          onClick={() =>
                            updateDraft(draft.key, (d) => ({
                              ...d,
                              poll: {
                                ...d.poll,
                                options: d.poll.options.filter((_, i) => i !== optIdx),
                              },
                            }))
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="mf-row" style={{ gap: '0.5rem' }}>
                    {draft.poll.options.length < 15 && (
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        onClick={() =>
                          updateDraft(draft.key, (d) => ({
                            ...d,
                            poll: { ...d.poll, options: [...d.poll.options, `${c.optionPrefix} ${d.poll.options.length + 1}`] },
                          }))
                        }
                      >
                        <Plus size={13} />
                        <span>{c.addOptionBtn}</span>
                      </button>
                    )}
                    {draft.poll.pollType === 'multi' && (
                      <Field htmlFor={`max-choices-${draft.key}`} label={c.maxChoicesLabel}>
                        <input
                          id={`max-choices-${draft.key}`}
                          type="number"
                          min={1}
                          max={draft.poll.options.length}
                          className="mf-input"
                          style={{ width: 90, minHeight: 34 }}
                          value={draft.poll.maxChoices}
                          onChange={(e) =>
                            updateDraft(draft.key, (d) => ({
                              ...d,
                              poll: { ...d.poll, maxChoices: Math.max(1, Number(e.target.value) || 1) },
                            }))
                          }
                        />
                      </Field>
                    )}
                  </div>
                </div>
              )}

              {draft.poll.pollType === 'scale' && (
                <div className="mf-grid-2">
                  <Field htmlFor={`scale-min-${draft.key}`} label={c.scaleMinLabel}>
                    <input
                      id={`scale-min-${draft.key}`}
                      type="number"
                      className="mf-input"
                      value={draft.poll.scaleMin}
                      onChange={(e) =>
                        updateDraft(draft.key, (d) => ({
                          ...d,
                          poll: { ...d.poll, scaleMin: Number(e.target.value) || 0 },
                        }))
                      }
                    />
                  </Field>
                  <Field htmlFor={`scale-max-${draft.key}`} label={c.scaleMaxLabel}>
                    <input
                      id={`scale-max-${draft.key}`}
                      type="number"
                      className="mf-input"
                      value={draft.poll.scaleMax}
                      onChange={(e) =>
                        updateDraft(draft.key, (d) => ({
                          ...d,
                          poll: { ...d.poll, scaleMax: Number(e.target.value) || 1 },
                        }))
                      }
                    />
                  </Field>
                </div>
              )}

              <div className="mf-row-between">
                <ToggleSwitch
                  id={`poll-skip-${draft.key}`}
                  checked={draft.poll.allowSkip}
                  onCheckedChange={(v) =>
                    updateDraft(draft.key, (d) => ({ ...d, poll: { ...d.poll, allowSkip: v } }))
                  }
                  label={c.allowSkipLabel}
                />
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  <label htmlFor={`poll-dur-${draft.key}`} className="mf-hint">{c.durationLabel}</label>
                  <select
                    id={`poll-dur-${draft.key}`}
                    className="mf-select"
                    style={{ width: 'auto', minHeight: 32, padding: '0.2rem 0.6rem', fontSize: '0.82rem' }}
                    value={draft.poll.closesInHours}
                    onChange={(e) =>
                      updateDraft(draft.key, (d) => ({
                        ...d,
                        poll: { ...d.poll, closesInHours: Number(e.target.value) || 0 },
                      }))
                    }
                  >
                    <option value={0}>{c.noExpiry}</option>
                    <option value={24}>{c.hours24}</option>
                    <option value={72}>{c.days3}</option>
                    <option value={168}>{c.days7}</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      ))}

      {!compact && (
        <Disclosure summary={c.disclosureThreadgate}>
          <div className="mf-stack-sm">
            <div className="mf-grid-2">
              <Field htmlFor="composer-visibility" label={c.visibilityLabel}>
                <select
                  id="composer-visibility"
                  className="mf-select"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as typeof visibility)}
                >
                  <option value="PUBLIC">{c.visPublic}</option>
                  <option value="FOLLOWERS">{c.visFollowers}</option>
                  <option value="UNLISTED">{c.visUnlisted}</option>
                  <option value="DIRECT">{c.visDirect}</option>
                  <option value="PRIVATE">{c.visPrivate}</option>
                  <option value="DRAFT">{c.visDraft}</option>
                </select>
              </Field>
              <Field htmlFor="composer-lang" label={c.languageLabel}>
                <select
                  id="composer-lang"
                  className="mf-select"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="en">English (en)</option>
                  <option value="te">Telugu (te)</option>
                  <option value="hi">Hindi (hi)</option>
                  <option value="ta">Tamil (ta)</option>
                  <option value="ml">Malayalam (ml)</option>
                </select>
              </Field>
            </div>

            <Field htmlFor="composer-cw" label={c.cwLabel}>
              <div className="mf-row" style={{ gap: '0.4rem' }}>
                <ShieldAlert size={16} color="var(--mf-accent)" />
                <input
                  id="composer-cw"
                  className="mf-input"
                  style={{ flex: 1 }}
                  maxLength={240}
                  placeholder={c.cwPlaceholder}
                  value={contentWarning}
                  onChange={(e) => setContentWarning(e.target.value)}
                />
              </div>
            </Field>

            {!replyToPostId && (
              <div className="mf-card-subtle mf-stack-sm">
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  <Lock size={15} />
                  <strong>{c.threadgateHeading}</strong>
                </div>
                <div className="mf-grid-2">
                  <Field htmlFor="composer-reply-scope" label={c.whoCanReplyLabel}>
                    <select
                      id="composer-reply-scope"
                      className="mf-select"
                      value={replyScope}
                      onChange={(e) => setReplyScope(e.target.value as FeedThreadgate['replyScope'])}
                    >
                      <option value="EVERYONE">{c.replyEveryone}</option>
                      <option value="FOLLOWERS">{c.replyFollowers}</option>
                      <option value="MENTIONED">{c.replyMentioned}</option>
                      <option value="NONE">{c.replyNone}</option>
                    </select>
                  </Field>
                  <Field htmlFor="composer-quote-mode" label={c.quoteApprovalLabel}>
                    <select
                      id="composer-quote-mode"
                      className="mf-select"
                      disabled={!allowQuotes}
                      value={allowQuotes ? quoteApprovalMode : 'NONE'}
                      onChange={(e) => setQuoteApprovalMode(e.target.value as FeedThreadgate['quoteApprovalMode'])}
                    >
                      <option value="AUTO">{c.quoteAuto}</option>
                      <option value="MANUAL">{c.quoteManual}</option>
                      <option value="NONE">{c.quoteNone}</option>
                    </select>
                  </Field>
                </div>
                <ToggleSwitch
                  id="composer-allow-quotes"
                  checked={allowQuotes}
                  onCheckedChange={(v) => {
                    setAllowQuotes(v);
                    if (!v) setQuoteApprovalMode('NONE');
                    else if (quoteApprovalMode === 'NONE') setQuoteApprovalMode('AUTO');
                  }}
                  label={c.allowQuotesLabel}
                />
              </div>
            )}
          </div>
        </Disclosure>
      )}

      <div className="mf-row-between">
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          {!compact && drafts.length < 10 && (
            <button
              type="button"
              className="mf-btn mf-btn-secondary mf-btn-sm"
              onClick={() => setDrafts((prev) => [...prev, makeEmptyDraft(prev.length)])}
            >
              <Plus size={14} />
              <span>{c.addPost}</span>
            </button>
          )}
          {onCancel && (
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={onCancel}>
              {t('cancel')}
            </button>
          )}
        </div>
        <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
          <Send size={15} />
          <span>
            {busy
              ? c.publishing
              : submitLabel || (drafts.length > 1 ? `${c.publish} ${drafts.length}${c.postThreadSuffix}` : replyToPostId ? c.postReply : c.publish)}
          </span>
        </button>
      </div>
    </form>
  );
}
