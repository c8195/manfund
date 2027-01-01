import type { Locale } from '../../lib/i18n';

export interface ChannelsCopy {
  eyebrowMessages: string;
  eyebrowChannels: string;
  headingMessages: string;
  headingChannels: string;
  customEmoji: string;
  channelsTab: string;
  chatTab: string;
  inspectorTab: string;
  newChannelBtn: string;
  newDmBtn: string;
  filterPlaceholder: string;
  filterAriaLabel: string;
  signInMsg: string;
  newCategoryLabel: string;
  categoryNameLabel: string;
  categoryNamePlaceholder: string;
  addBtn: string;
  channelsSection: string;
  noJoinedChannels: string;
  dmsSection: string;
  noDmsYet: string;
  discoverableSection: string;
  joinBadge: string;
  presenceStatusLabel: string;
  presenceOnline: string;
  presenceAway: string;
  presenceDnd: string;
  presenceOffline: string;
  customPresenceLabel: string;
  presencePlaceholder: string;
  selectChannelPrompt: string;
  createFirstChannelBtn: string;
  archivedBadge: string;
  pinnedBtn: string;
  markReadBtn: string;
  addBookmarkBtn: string;
  bmEmojiLabel: string;
  bmTitleLabel: string;
  bmTitlePlaceholder: string;
  bmUrlLabel: string;
  privateRequiresApproval: string;
  joinPublicPrompt: string;
  joinPendingBadge: string;
  withdrawRequestBtn: string;
  requestToJoinBtn: string;
  joinPrefix: string;
  noPinnedMsgs: string;
  noMsgsYet: string;
  isTyping: string;
  areTyping: string;
  msgPriorityLabel: string;
  prioStandard: string;
  prioImportant: string;
  prioUrgent: string;
  burnOnReadBtn: string;
  burnSecondsLabel: string;
  scheduleBtn: string;
  insertEmojiLabel: string;
  scheduledTimeLabel: string;
  recurrenceLabel: string;
  recOnce: string;
  recDaily: string;
  recWeekly: string;
  recMonthly: string;
  slashHint: string;
  dismissSlashLabel: string;
  messagePrefix: string;
  burnPlaceholderPrefix: string;
  burnPlaceholderSuffix: string;
  sendBtn: string;
  botBadge: string;
  pinnedBadge: string;
  editedLabel: string;
  burnedMsg: string;
  auditedBadge: string;
  wipingInPrefix: string;
  wipeNowBtn: string;
  burnOnReadPrefix: string;
  burnCountdownSuffix: string;
  revealSecretBtn: string;
  editMessageLabel: string;
  saveEditBtn: string;
  reactBtn: string;
  acknowledgedBtn: string;
  acknowledgeBtn: string;
  replyBtn: string;
  historyBtn: string;
  unpinBtn: string;
  pinBtn: string;
  updatePriorityLabel: string;
  remindMeBtn: string;
  addCustomEmojiBtn: string;
  reminderTimeLabel: string;
  reminderNoteLabel: string;
  reminderNotePlaceholder: string;
  threadTab: string;
  membersTab: string;
  infoTab: string;
  selectReplyPrompt: string;
  threadRootLabel: string;
  repliesLabel: string;
  typingInThread: string;
  replyInThreadLabel: string;
  replyInThreadPlaceholder: string;
  joinToViewMembers: string;
  inviteByHandleTitle: string;
  inviteSearchLabel: string;
  inviteSearchPlaceholder: string;
  inviteBtn: string;
  removeBtn: string;
  leaveChannelBtn: string;
  channelSettingsTitle: string;
  editChNameLabel: string;
  editChPurposeLabel: string;
  editChPurposePlaceholder: string;
  discoverableToggleLabel: string;
  saveChannelInfoBtn: string;
  pendingRequestsTitle: string;
  approveBtn: string;
  declineBtn: string;
  scheduledPostsTitle: string;
  noScheduledPosts: string;
  remindersTitle: string;
  noActiveReminders: string;
  doneBtn: string;
  savedDraftsTitle: string;
  noActiveDrafts: string;
  revisionHistoryTitle: string;
  noRevisionsYet: string;
  restorePrefix: string;
  createChannelTitle: string;
  createChannelDesc: string;
  displayNameLabel: string;
  displayNamePlaceholder: string;
  urlSlugLabel: string;
  urlSlugHint: string;
  visibilityLabel: string;
  visPublicOpt: string;
  visPrivateOpt: string;
  discoverableHint: string;
  purposeOptLabel: string;
  purposePlaceholder: string;
  createChannelBtn: string;
  createDmTitle: string;
  createDmDesc: string;
  dmLookupLabel: string;
  dmLookupPlaceholder: string;
  noMatchingHandles: string;
  selectedBadge: string;
  addBadge: string;
  groupDmTitleLabel: string;
  startGroupDmPrefix: string;
  openDmBtn: string;
  emojiModalTitle: string;
  emojiModalDesc: string;
  shortcodeLabel: string;
  shortcodeHint: string;
  glyphOptLabel: string;
  pngIconLabel: string;
  saveEmojiBtn: string;
  undoLabel: string;
  postPinnedToast: string;
  postUnpinnedToast: string;
  pinRestoredToast: string;
  emptyRevisionLabel: string;
}

export const CHANNELS_COPY: Record<Locale, ChannelsCopy> = {
  en: {
    eyebrowMessages: 'Milestone M3 · Direct & Group Messages',
    eyebrowChannels: 'Milestone M3 · Workspace Channels',
    headingMessages: 'Direct & Group Messaging',
    headingChannels: 'Channels & Collaboration',
    customEmoji: 'Custom Emoji',
    channelsTab: 'Channels',
    chatTab: 'Chat',
    inspectorTab: 'Inspector',
    newChannelBtn: 'Channel',
    newDmBtn: 'New DM',
    filterPlaceholder: 'Filter channels & DMs…',
    filterAriaLabel: 'Filter channels and messages',
    signInMsg: 'Sign in to open Channels & Direct Messages.',
    newCategoryLabel: 'New sidebar category',
    categoryNameLabel: 'Category display name',
    categoryNamePlaceholder: 'Category name',
    addBtn: 'Add',
    channelsSection: 'Channels',
    noJoinedChannels: 'No joined channels match.',
    dmsSection: 'Direct & Group Messages',
    noDmsYet: 'No DMs yet. Click New DM to start one.',
    discoverableSection: 'Discoverable Private',
    joinBadge: 'Join',
    presenceStatusLabel: 'Your presence status',
    presenceOnline: 'Online',
    presenceAway: 'Away',
    presenceDnd: 'Do not disturb',
    presenceOffline: 'Appear offline',
    customPresenceLabel: 'Custom presence message',
    presencePlaceholder: 'Set status text…',
    selectChannelPrompt: 'Select a channel or start a DM from the left sidebar.',
    createFirstChannelBtn: 'Create first channel',
    archivedBadge: 'Archived',
    pinnedBtn: 'Pinned',
    markReadBtn: 'Mark read',
    addBookmarkBtn: '+ Bookmark',
    bmEmojiLabel: 'Bookmark emoji',
    bmTitleLabel: 'Bookmark title',
    bmTitlePlaceholder: 'Title',
    bmUrlLabel: 'Bookmark HTTPS URL',
    privateRequiresApproval: 'This private channel requires membership approval.',
    joinPublicPrompt: 'Join this public channel to view messages and post.',
    joinPendingBadge: 'Join request pending',
    withdrawRequestBtn: 'Withdraw request',
    requestToJoinBtn: 'Request to join',
    joinPrefix: 'Join #',
    noPinnedMsgs: 'No pinned messages in this channel.',
    noMsgsYet: 'No messages yet. Say hello below.',
    isTyping: 'is typing…',
    areTyping: 'are typing…',
    msgPriorityLabel: 'Message priority',
    prioStandard: 'Standard',
    prioImportant: 'Important',
    prioUrgent: 'Urgent',
    burnOnReadBtn: 'Burn on Read',
    burnSecondsLabel: 'Burn countdown seconds',
    scheduleBtn: 'Schedule',
    insertEmojiLabel: 'Insert emoji into message',
    scheduledTimeLabel: 'Scheduled send time',
    recurrenceLabel: 'Recurrence rule',
    recOnce: 'One-time',
    recDaily: 'Daily',
    recWeekly: 'Weekly',
    recMonthly: 'Monthly',
    slashHint: 'Slash commands — click to insert',
    dismissSlashLabel: 'Dismiss slash command result',
    messagePrefix: 'Message',
    burnPlaceholderPrefix: 'Write a burn-on-read secret (',
    burnPlaceholderSuffix: 's post-reveal wipe)…',
    sendBtn: 'Send',
    botBadge: 'Bot',
    pinnedBadge: 'Pinned',
    editedLabel: 'edited',
    burnedMsg: '[BURNED] — Message wiped',
    auditedBadge: 'Audited',
    wipingInPrefix: 'Wiping in',
    wipeNowBtn: 'Wipe now',
    burnOnReadPrefix: 'Burn on read ·',
    burnCountdownSuffix: 's countdown',
    revealSecretBtn: 'Reveal secret',
    editMessageLabel: 'Edit message',
    saveEditBtn: 'Save edit',
    reactBtn: 'React',
    acknowledgedBtn: 'Acknowledged',
    acknowledgeBtn: 'Acknowledge',
    replyBtn: 'Reply',
    historyBtn: 'History',
    unpinBtn: 'Unpin',
    pinBtn: 'Pin',
    updatePriorityLabel: 'Update message priority',
    remindMeBtn: 'Remind me',
    addCustomEmojiBtn: '+ Custom emoji',
    reminderTimeLabel: 'Reminder time',
    reminderNoteLabel: 'Reminder note',
    reminderNotePlaceholder: 'Optional note',
    threadTab: 'Thread',
    membersTab: 'Members',
    infoTab: 'Info',
    selectReplyPrompt: 'Select “Reply” on any post to view or reply in a thread.',
    threadRootLabel: 'Thread root',
    repliesLabel: 'Replies',
    typingInThread: 'typing in thread…',
    replyInThreadLabel: 'Reply in thread',
    replyInThreadPlaceholder: 'Reply in thread…',
    joinToViewMembers: 'Join a channel to view members.',
    inviteByHandleTitle: 'Invite by @handle',
    inviteSearchLabel: 'Search member handle to invite',
    inviteSearchPlaceholder: 'Search @handle or stage name…',
    inviteBtn: 'Invite',
    removeBtn: 'Remove',
    leaveChannelBtn: 'Leave channel',
    channelSettingsTitle: 'Channel settings',
    editChNameLabel: 'Edit channel name',
    editChPurposeLabel: 'Edit channel purpose',
    editChPurposePlaceholder: 'Purpose',
    discoverableToggleLabel: 'Discoverable for join requests',
    saveChannelInfoBtn: 'Save channel info',
    pendingRequestsTitle: 'Pending join requests',
    approveBtn: 'Approve',
    declineBtn: 'Decline',
    scheduledPostsTitle: 'Scheduled posts',
    noScheduledPosts: 'No scheduled posts in this channel.',
    remindersTitle: 'Reminders',
    noActiveReminders: 'No active reminders.',
    doneBtn: 'Done',
    savedDraftsTitle: 'Saved drafts',
    noActiveDrafts: 'No active drafts.',
    revisionHistoryTitle: 'Revision history',
    noRevisionsYet: 'No prior revisions recorded yet.',
    restorePrefix: 'Restore',
    createChannelTitle: 'Create channel',
    createChannelDesc: 'Start a public studio channel or an invite-only private room.',
    displayNameLabel: 'Display name',
    displayNamePlaceholder: 'e.g. Sound Department',
    urlSlugLabel: 'URL slug',
    urlSlugHint: 'Lowercase letters, numbers, dashes, or underscores.',
    visibilityLabel: 'Visibility',
    visPublicOpt: 'Public channel',
    visPrivateOpt: 'Private channel',
    discoverableHint: 'Allows non-members to see the channel name and request access.',
    purposeOptLabel: 'Purpose (optional)',
    purposePlaceholder: 'Daily production notes and dailies review',
    createChannelBtn: 'Create channel',
    createDmTitle: 'New Direct or Group Message',
    createDmDesc: 'Search collaborators by @handle or stage name (2–8 participants).',
    dmLookupLabel: 'Find collaborators by @handle or name',
    dmLookupPlaceholder: 'Type a handle or stage name…',
    noMatchingHandles: 'No matching handles found.',
    selectedBadge: 'Selected',
    addBadge: 'Add',
    groupDmTitleLabel: 'Group DM title (optional)',
    startGroupDmPrefix: 'Start Group DM',
    openDmBtn: 'Open Direct Message',
    emojiModalTitle: 'Create Custom Emoji',
    emojiModalDesc: 'Add a workspace shortcode with a Unicode glyph or small PNG icon.',
    shortcodeLabel: 'Shortcode',
    shortcodeHint: '2–48 lowercase characters (a–z, 0–9, _, +, -)',
    glyphOptLabel: 'Glyph (optional)',
    pngIconLabel: 'PNG icon (optional, max 40 KiB)',
    saveEmojiBtn: 'Save emoji',
    undoLabel: 'Undo',
    postPinnedToast: 'Message pinned',
    postUnpinnedToast: 'Message unpinned',
    pinRestoredToast: 'Pin state restored',
    emptyRevisionLabel: 'Empty',
  },
  hi: {
    eyebrowMessages: 'M3 · सीधे व समूह संदेश',
    eyebrowChannels: 'M3 · कार्यक्षेत्र चैनल',
    headingMessages: 'सीधे व समूह संदेश',
    headingChannels: 'चैनल व सहयोग',
    customEmoji: 'कस्टम इमोजी',
    channelsTab: 'चैनल',
    chatTab: 'चैट',
    inspectorTab: 'इंस्पेक्टर',
    newChannelBtn: 'चैनल',
    newDmBtn: 'नया DM',
    filterPlaceholder: 'चैनल व DM फ़िल्टर करें…',
    filterAriaLabel: 'चैनल और संदेश फ़िल्टर करें',
    signInMsg: 'चैनल और सीधे संदेश खोलने के लिए साइन इन करें।',
    newCategoryLabel: 'नई साइडबार श्रेणी',
    categoryNameLabel: 'श्रेणी प्रदर्शित नाम',
    categoryNamePlaceholder: 'श्रेणी का नाम',
    addBtn: 'जोड़ें',
    channelsSection: 'चैनल',
    noJoinedChannels: 'कोई जुड़ा हुआ चैनल मेल नहीं खाता।',
    dmsSection: 'सीधे व समूह संदेश',
    noDmsYet: 'अभी कोई DM नहीं। नया DM शुरू करने के लिए क्लिक करें।',
    discoverableSection: 'खोजने योग्य निजी चैनल',
    joinBadge: 'जुड़ें',
    presenceStatusLabel: 'आपकी उपस्थिति स्थिति',
    presenceOnline: 'ऑनलाइन',
    presenceAway: 'दूर',
    presenceDnd: 'परेशान न करें',
    presenceOffline: 'ऑफ़लाइन दिखें',
    customPresenceLabel: 'कस्टम उपस्थिति संदेश',
    presencePlaceholder: 'स्थिति पाठ लिखें…',
    selectChannelPrompt: 'बाईं साइडबार से कोई चैनल चुनें या DM शुरू करें।',
    createFirstChannelBtn: 'पहला चैनल बनाएँ',
    archivedBadge: 'संग्रहीत',
    pinnedBtn: 'पिन किए गए',
    markReadBtn: 'पठित चिह्नित करें',
    addBookmarkBtn: '+ बुकमार्क',
    bmEmojiLabel: 'बुकमार्क इमोजी',
    bmTitleLabel: 'बुकमार्क शीर्षक',
    bmTitlePlaceholder: 'शीर्षक',
    bmUrlLabel: 'बुकमार्क HTTPS URL',
    privateRequiresApproval: 'इस निजी चैनल के लिए सदस्यता अनुमोदन आवश्यक है।',
    joinPublicPrompt: 'संदेश देखने और पोस्ट करने के लिए इस सार्वजनिक चैनल से जुड़ें।',
    joinPendingBadge: 'जॉइन अनुरोध लंबित',
    withdrawRequestBtn: 'अनुरोध वापस लें',
    requestToJoinBtn: 'जुड़ने का अनुरोध करें',
    joinPrefix: 'जुड़ें #',
    noPinnedMsgs: 'इस चैनल में कोई पिन किया गया संदेश नहीं है।',
    noMsgsYet: 'अभी कोई संदेश नहीं। नीचे नमस्ते कहें।',
    isTyping: 'लिख रहे हैं…',
    areTyping: 'लिख रहे हैं…',
    msgPriorityLabel: 'संदेश प्राथमिकता',
    prioStandard: 'सामान्य',
    prioImportant: 'महत्वपूर्ण',
    prioUrgent: 'अति आवश्यक',
    burnOnReadBtn: 'बर्न ऑन रीड',
    burnSecondsLabel: 'बर्न काउंटडाउन सेकंड',
    scheduleBtn: 'शेड्यूल करें',
    insertEmojiLabel: 'संदेश में इमोजी डालें',
    scheduledTimeLabel: 'शेड्यूल समय',
    recurrenceLabel: 'पुनरावृत्ति नियम',
    recOnce: 'एक बार',
    recDaily: 'दैनिक',
    recWeekly: 'साप्ताहिक',
    recMonthly: 'मासिक',
    slashHint: 'स्लैश कमांड्स — डालने के लिए क्लिक करें',
    dismissSlashLabel: 'स्लैश कमांड परिणाम हटाएँ',
    messagePrefix: 'संदेश भेजें:',
    burnPlaceholderPrefix: 'बर्न-ऑन-रीड गोपनीय संदेश लिखें (',
    burnPlaceholderSuffix: ' सेकंड में मिटेगा)…',
    sendBtn: 'भेजें',
    botBadge: 'बॉट',
    pinnedBadge: 'पिन किया गया',
    editedLabel: 'संपादित',
    burnedMsg: '[नष्ट] — संदेश मिटा दिया गया',
    auditedBadge: 'ऑडिटेड',
    wipingInPrefix: 'मिट रहा है:',
    wipeNowBtn: 'अभी मिटाएँ',
    burnOnReadPrefix: 'बर्न ऑन रीड ·',
    burnCountdownSuffix: ' सेकंड काउंटडाउन',
    revealSecretBtn: 'गोपनीय संदेश देखें',
    editMessageLabel: 'संदेश संपादित करें',
    saveEditBtn: 'संपादन सहेजें',
    reactBtn: 'प्रतिक्रिया',
    acknowledgedBtn: 'स्वीकृत',
    acknowledgeBtn: 'स्वीकार करें',
    replyBtn: 'उत्तर दें',
    historyBtn: 'इतिहास',
    unpinBtn: 'अनपिन करें',
    pinBtn: 'पिन करें',
    updatePriorityLabel: 'संदेश प्राथमिकता बदलें',
    remindMeBtn: 'मुझे याद दिलाएँ',
    addCustomEmojiBtn: '+ कस्टम इमोजी',
    reminderTimeLabel: 'रिमाइंडर समय',
    reminderNoteLabel: 'रिमाइंडर नोट',
    reminderNotePlaceholder: 'वैकल्पिक नोट',
    threadTab: 'थ्रेड',
    membersTab: 'सदस्य',
    infoTab: 'जानकारी',
    selectReplyPrompt: 'थ्रेड देखने या उत्तर देने के लिए किसी पोस्ट पर “उत्तर दें” चुनें।',
    threadRootLabel: 'थ्रेड मूल',
    repliesLabel: 'उत्तर',
    typingInThread: 'थ्रेड में लिख रहे हैं…',
    replyInThreadLabel: 'थ्रेड में उत्तर दें',
    replyInThreadPlaceholder: 'थ्रेड में उत्तर दें…',
    joinToViewMembers: 'सदस्य देखने के लिए चैनल से जुड़ें।',
    inviteByHandleTitle: '@हैंडल से आमंत्रित करें',
    inviteSearchLabel: 'आमंत्रित करने के लिए सदस्य हैंडल खोजें',
    inviteSearchPlaceholder: '@हैंडल या स्टेज नाम खोजें…',
    inviteBtn: 'आमंत्रित करें',
    removeBtn: 'हटाएँ',
    leaveChannelBtn: 'चैनल छोड़ें',
    channelSettingsTitle: 'चैनल सेटिंग्स',
    editChNameLabel: 'चैनल नाम संपादित करें',
    editChPurposeLabel: 'चैनल उद्देश्य संपादित करें',
    editChPurposePlaceholder: 'उद्देश्य',
    discoverableToggleLabel: 'जॉइन अनुरोधों के लिए खोजने योग्य',
    saveChannelInfoBtn: 'चैनल जानकारी सहेजें',
    pendingRequestsTitle: 'लंबित जॉइन अनुरोध',
    approveBtn: 'स्वीकृत करें',
    declineBtn: 'अस्वीकार करें',
    scheduledPostsTitle: 'शेड्यूल पोस्ट्स',
    noScheduledPosts: 'इस चैनल में कोई शेड्यूल पोस्ट नहीं है।',
    remindersTitle: 'रिमाइंडर',
    noActiveReminders: 'कोई सक्रिय रिमाइंडर नहीं है।',
    doneBtn: 'पूर्ण',
    savedDraftsTitle: 'सहेजे गए ड्राफ़्ट',
    noActiveDrafts: 'कोई सक्रिय ड्राफ़्ट नहीं है।',
    revisionHistoryTitle: 'संशोधन इतिहास',
    noRevisionsYet: 'अभी तक कोई पिछला संशोधन दर्ज नहीं है।',
    restorePrefix: 'बहाल करें',
    createChannelTitle: 'चैनल बनाएँ',
    createChannelDesc: 'एक सार्वजनिक स्टूडियो चैनल या केवल-आमंत्रण निजी कक्ष शुरू करें।',
    displayNameLabel: 'प्रदर्शित नाम',
    displayNamePlaceholder: 'जैसे साउंड विभाग',
    urlSlugLabel: 'URL स्लग',
    urlSlugHint: 'छोटे अक्षर, अंक, डैश या अंडरस्कोर।',
    visibilityLabel: 'दृश्यता',
    visPublicOpt: 'सार्वजनिक चैनल',
    visPrivateOpt: 'निजी चैनल',
    discoverableHint: 'गैर-सदस्यों को चैनल का नाम देखने और पहुँच का अनुरोध करने देता है।',
    purposeOptLabel: 'उद्देश्य (वैकल्पिक)',
    purposePlaceholder: 'दैनिक प्रोडक्शन नोट्स और डेलीज़ समीक्षा',
    createChannelBtn: 'चैनल बनाएँ',
    createDmTitle: 'नया सीधा या समूह संदेश',
    createDmDesc: '@हैंडल या स्टेज नाम से सहयोगी खोजें (2–8 प्रतिभागी)।',
    dmLookupLabel: '@हैंडल या नाम से सहयोगी खोजें',
    dmLookupPlaceholder: 'हैंडल या स्टेज नाम लिखें…',
    noMatchingHandles: 'कोई मिलता-जुलता हैंडल नहीं मिला।',
    selectedBadge: 'चयनित',
    addBadge: 'जोड़ें',
    groupDmTitleLabel: 'समूह DM शीर्षक (वैकल्पिक)',
    startGroupDmPrefix: 'समूह DM शुरू करें',
    openDmBtn: 'सीधा संदेश खोलें',
    emojiModalTitle: 'कस्टम इमोजी बनाएँ',
    emojiModalDesc: 'यूनिकोड ग्लिफ़ या छोटे PNG आइकन के साथ कार्यक्षेत्र शॉर्टकोड जोड़ें।',
    shortcodeLabel: 'शॉर्टकोड',
    shortcodeHint: '2–48 छोटे अक्षर (a–z, 0–9, _, +, -)',
    glyphOptLabel: 'ग्लिफ़ (वैकल्पिक)',
    pngIconLabel: 'PNG आइकन (वैकल्पिक, अधिकतम 40 KiB)',
    saveEmojiBtn: 'इमोजी सहेजें',
    undoLabel: 'पूर्ववत करें',
    postPinnedToast: 'संदेश पिन किया गया',
    postUnpinnedToast: 'संदेश अनपिन किया गया',
    pinRestoredToast: 'पिन स्थिति बहाल की गई',
    emptyRevisionLabel: 'रिक्त',
  },
  te: {
    eyebrowMessages: 'M3 · డైరెక్ట్ & గ్రూప్ సందేశాలు',
    eyebrowChannels: 'M3 · వర్క్‌స్పేస్ ఛానెల్స్',
    headingMessages: 'డైరెక్ట్ & గ్రూప్ మెసేజింగ్',
    headingChannels: 'ఛానెల్స్ & సహకారం',
    customEmoji: 'కస్టమ్ ఎమోజీ',
    channelsTab: 'ఛానెల్స్',
    chatTab: 'చాట్',
    inspectorTab: 'ఇన్‌స్పెక్టర్',
    newChannelBtn: 'ఛానెల్',
    newDmBtn: 'కొత్త DM',
    filterPlaceholder: 'ఛానెల్స్ & DMలను ఫిల్టర్ చేయండి…',
    filterAriaLabel: 'ఛానెల్స్ మరియు సందేశాలను ఫిల్టర్ చేయండి',
    signInMsg: 'ఛానెల్స్ మరియు సందేశాలను తెరవడానికి సైన్ ఇన్ చేయండి.',
    newCategoryLabel: 'కొత్త సైడ్‌బార్ వర్గం',
    categoryNameLabel: 'వర్గం ప్రదర్శన పేరు',
    categoryNamePlaceholder: 'వర్గం పేరు',
    addBtn: 'జోడించు',
    channelsSection: 'ఛానెల్స్',
    noJoinedChannels: 'చేరిన ఛానెల్స్ ఏవీ సరిపోలలేదు.',
    dmsSection: 'డైరెక్ట్ & గ్రూప్ సందేశాలు',
    noDmsYet: 'ఇంకా DMలు లేవు. ప్రారంభించడానికి కొత్త DM క్లిక్ చేయండి.',
    discoverableSection: 'కనుగొనగల ప్రైవేట్ ఛానెల్స్',
    joinBadge: 'చేరండి',
    presenceStatusLabel: 'మీ ఉనికి స్థితి',
    presenceOnline: 'ఆన్‌లైన్',
    presenceAway: 'దూరంగా',
    presenceDnd: 'అంతరాయం కలిగించవద్దు',
    presenceOffline: 'ఆఫ్‌లైన్‌గా కనిపించు',
    customPresenceLabel: 'కస్టమ్ ఉనికి సందేశం',
    presencePlaceholder: 'స్థితి పాఠ్యం సెట్ చేయండి…',
    selectChannelPrompt: 'ఎడమ సైడ్‌బార్ నుండి ఛానెల్ ఎంచుకోండి లేదా DM ప్రారంభించండి.',
    createFirstChannelBtn: 'మొదటి ఛానెల్ సృష్టించండి',
    archivedBadge: 'ఆర్కైవ్ చేయబడింది',
    pinnedBtn: 'పిన్ చేసినవి',
    markReadBtn: 'చదివినట్లు గుర్తించు',
    addBookmarkBtn: '+ బుక్‌మార్క్',
    bmEmojiLabel: 'బుక్‌మార్క్ ఎమోజీ',
    bmTitleLabel: 'బుక్‌మార్క్ శీర్షిక',
    bmTitlePlaceholder: 'శీర్షిక',
    bmUrlLabel: 'బుక్‌మార్క్ HTTPS URL',
    privateRequiresApproval: 'ఈ ప్రైవేట్ ఛానెల్‌కు సభ్యత్వ ఆమోదం అవసరం.',
    joinPublicPrompt: 'సందేశాలను చూడటానికి మరియు పోస్ట్ చేయడానికి ఈ పబ్లిక్ ఛానెల్‌లో చేరండి.',
    joinPendingBadge: 'చేరే అభ్యర్థన పెండింగ్‌లో ఉంది',
    withdrawRequestBtn: 'అభ్యర్థన ఉపసంహరించుకోండి',
    requestToJoinBtn: 'చేరడానికి అభ్యర్థించండి',
    joinPrefix: 'చేరండి #',
    noPinnedMsgs: 'ఈ ఛానెల్‌లో పిన్ చేసిన సందేశాలు లేవు.',
    noMsgsYet: 'ఇంకా సందేశాలు లేవు. క్రింద హలో చెప్పండి.',
    isTyping: 'టైప్ చేస్తున్నారు…',
    areTyping: 'టైప్ చేస్తున్నారు…',
    msgPriorityLabel: 'సందేశ ప్రాధాన్యత',
    prioStandard: 'సాధారణం',
    prioImportant: 'ముఖ్యమైనది',
    prioUrgent: 'అత్యవసరం',
    burnOnReadBtn: 'బర్న్ ఆన్ రీడ్',
    burnSecondsLabel: 'బర్న్ కౌంట్‌డౌన్ సెకన్లు',
    scheduleBtn: 'షెడ్యూల్',
    insertEmojiLabel: 'సందేశంలో ఎమోజీ చొప్పించండి',
    scheduledTimeLabel: 'షెడ్యూల్ సమయం',
    recurrenceLabel: 'పునరావృత నియమం',
    recOnce: 'ఒకసారి',
    recDaily: 'రోజువారీ',
    recWeekly: 'వారానికోసారి',
    recMonthly: 'నెలవారీ',
    slashHint: 'స్లాష్ కమాండ్‌లు — చొప్పించడానికి క్లిక్ చేయండి',
    dismissSlashLabel: 'స్లాష్ కమాండ్ ఫలితాన్ని మూసివేయి',
    messagePrefix: 'సందేశం',
    burnPlaceholderPrefix: 'చదివిన వెంటనే తొలగించే రహస్య సందేశం రాయండి (',
    burnPlaceholderSuffix: ' సెకన్లలో తుడిచివేయబడుతుంది)…',
    sendBtn: 'పంపు',
    botBadge: 'బాట్',
    pinnedBadge: 'పిన్ చేయబడింది',
    editedLabel: 'సవరించబడింది',
    burnedMsg: '[తుడిచివేయబడింది] — సందేశం తొలగించబడింది',
    auditedBadge: 'ఆడిట్ చేయబడింది',
    wipingInPrefix: 'తుడిచివేయబడుతోంది:',
    wipeNowBtn: 'ఇప్పుడే తుడిచివేయి',
    burnOnReadPrefix: 'బర్న్ ఆన్ రీడ్ ·',
    burnCountdownSuffix: ' సెకన్ల కౌంట్‌డౌన్',
    revealSecretBtn: 'రహస్యాన్ని చూపించు',
    editMessageLabel: 'సందేశాన్ని సవరించండి',
    saveEditBtn: 'సవరణ సేవ్ చేయండి',
    reactBtn: 'స్పందించండి',
    acknowledgedBtn: 'ఆమోదించబడింది',
    acknowledgeBtn: 'ఆమోదించండి',
    replyBtn: 'ప్రత్యుత్తరం',
    historyBtn: 'చరిత్ర',
    unpinBtn: 'అన్‌పిన్',
    pinBtn: 'పిన్',
    updatePriorityLabel: 'సందేశ ప్రాధాన్యత మార్చండి',
    remindMeBtn: 'గుర్తు చేయి',
    addCustomEmojiBtn: '+ కస్టమ్ ఎమోజీ',
    reminderTimeLabel: 'రిమైండర్ సమయం',
    reminderNoteLabel: 'రిమైండర్ గమనిక',
    reminderNotePlaceholder: 'ఐచ్ఛిక గమనిక',
    threadTab: 'థ్రెడ్',
    membersTab: 'సభ్యులు',
    infoTab: 'సమాచారం',
    selectReplyPrompt: 'థ్రెడ్ చూడటానికి లేదా ప్రత్యుత్తరం ఇవ్వడానికి ఏదైనా పోస్ట్‌పై “ప్రత్యుత్తరం” ఎంచుకోండి.',
    threadRootLabel: 'థ్రెడ్ మూలం',
    repliesLabel: 'ప్రత్యుత్తరాలు',
    typingInThread: 'థ్రెడ్‌లో టైప్ చేస్తున్నారు…',
    replyInThreadLabel: 'థ్రెడ్‌లో ప్రత్యుత్తరం ఇవ్వండి',
    replyInThreadPlaceholder: 'థ్రెడ్‌లో ప్రత్యుత్తరం…',
    joinToViewMembers: 'సభ్యులను చూడటానికి ఛానెల్‌లో చేరండి.',
    inviteByHandleTitle: '@హ్యాండిల్ ద్వారా ఆహ్వానించండి',
    inviteSearchLabel: 'ఆహ్వానించడానికి సభ్యుని హ్యాండిల్ వెతకండి',
    inviteSearchPlaceholder: '@హ్యాండిల్ లేదా స్టేజ్ పేరు వెతకండి…',
    inviteBtn: 'ఆహ్వానించండి',
    removeBtn: 'తొలగించు',
    leaveChannelBtn: 'ఛానెల్ నుండి నిష్క్రమించు',
    channelSettingsTitle: 'ఛానెల్ సెట్టింగ్‌లు',
    editChNameLabel: 'ఛానెల్ పేరు సవరించండి',
    editChPurposeLabel: 'ఛానెల్ ఉద్దేశ్యం సవరించండి',
    editChPurposePlaceholder: 'ఉద్దేశ్యం',
    discoverableToggleLabel: 'చేరే అభ్యర్థనల కోసం కనుగొనదగినది',
    saveChannelInfoBtn: 'ఛానెల్ సమాచారం సేవ్ చేయండి',
    pendingRequestsTitle: 'పెండింగ్ చేరిక అభ్యర్థనలు',
    approveBtn: 'ఆమోదించు',
    declineBtn: 'తిరస్కరించు',
    scheduledPostsTitle: 'షెడ్యూల్ చేసిన పోస్టులు',
    noScheduledPosts: 'ఈ ఛానెల్‌లో షెడ్యూల్ చేసిన పోస్టులు లేవు.',
    remindersTitle: 'రిమైండర్లు',
    noActiveReminders: 'క్రియాశీల రిమైండర్లు లేవు.',
    doneBtn: 'పూర్తయింది',
    savedDraftsTitle: 'సేవ్ చేసిన డ్రాఫ్ట్‌లు',
    noActiveDrafts: 'క్రియాశీల డ్రాఫ్ట్‌లు లేవు.',
    revisionHistoryTitle: 'సవరణ చరిత్ర',
    noRevisionsYet: 'ఇంకా మునుపటి సవరణలు నమోదు కాలేదు.',
    restorePrefix: 'పునరుద్ధరించు',
    createChannelTitle: 'ఛానెల్ సృష్టించండి',
    createChannelDesc: 'పబ్లిక్ స్టూడియో ఛానెల్ లేదా ఆహ్వానం-మాత్రమే ప్రైవేట్ గదిని ప్రారంభించండి.',
    displayNameLabel: 'ప్రదర్శన పేరు',
    displayNamePlaceholder: 'ఉదా. సౌండ్ విభాగం',
    urlSlugLabel: 'URL స్లగ్',
    urlSlugHint: 'చిన్న అక్షరాలు, సంఖ్యలు, డాష్‌లు లేదా అండర్‌స్కోర్లు.',
    visibilityLabel: 'దృశ్యమానత',
    visPublicOpt: 'పబ్లిక్ ఛానెల్',
    visPrivateOpt: 'ప్రైవేట్ ఛానెల్',
    discoverableHint: 'సభ్యులు కానివారు ఛానెల్ పేరును చూసి యాక్సెస్ కోసం అభ్యర్థించవచ్చు.',
    purposeOptLabel: 'ఉద్దేశ్యం (ఐచ్ఛికం)',
    purposePlaceholder: 'రోజువారీ ప్రొడక్షన్ గమనికలు మరియు డెయిలీస్ సమీక్ష',
    createChannelBtn: 'ఛానెల్ సృష్టించండి',
    createDmTitle: 'కొత్త డైరెక్ట్ లేదా గ్రూప్ సందేశం',
    createDmDesc: '@హ్యాండిల్ లేదా స్టేజ్ పేరుతో సహకారులను వెతకండి (2–8 మంది).',
    dmLookupLabel: '@హ్యాండిల్ లేదా పేరుతో సహకారులను కనుగొనండి',
    dmLookupPlaceholder: 'హ్యాండిల్ లేదా స్టేజ్ పేరు టైప్ చేయండి…',
    noMatchingHandles: 'సరిపోయే హ్యాండిల్స్ కనుగొనబడలేదు.',
    selectedBadge: 'ఎంచుకోబడింది',
    addBadge: 'జోడించు',
    groupDmTitleLabel: 'గ్రూప్ DM శీర్షిక (ఐచ్ఛికం)',
    startGroupDmPrefix: 'గ్రూప్ DM ప్రారంభించు',
    openDmBtn: 'డైరెక్ట్ సందేశం తెరవండి',
    emojiModalTitle: 'కస్టమ్ ఎమోజీ సృష్టించండి',
    emojiModalDesc: 'యూనికోడ్ గ్లిఫ్ లేదా చిన్న PNG చిహ్నంతో వర్క్‌స్పేస్ షార్ట్‌కోడ్ జోడించండి.',
    shortcodeLabel: 'షార్ట్‌కోడ్',
    shortcodeHint: '2–48 చిన్న అక్షరాలు (a–z, 0–9, _, +, -)',
    glyphOptLabel: 'గ్లిఫ్ (ఐచ్ఛికం)',
    pngIconLabel: 'PNG చిహ్నం (ఐచ్ఛికం, గరిష్టంగా 40 KiB)',
    saveEmojiBtn: 'ఎమోజీ సేవ్ చేయండి',
    undoLabel: 'రద్దు చేయి',
    postPinnedToast: 'సందేశం పిన్ చేయబడింది',
    postUnpinnedToast: 'సందేశం అన్‌పిన్ చేయబడింది',
    pinRestoredToast: 'పిన్ స్థితి పునరుద్ధరించబడింది',
    emptyRevisionLabel: 'ఖాళీ',
  },
  ta: {
    eyebrowMessages: 'M3 · நேரடி & குழு செய்திகள்',
    eyebrowChannels: 'M3 · பணியிட சேனல்கள்',
    headingMessages: 'நேரடி & குழு செய்தியிடல்',
    headingChannels: 'சேனல்கள் & ஒத்துழைப்பு',
    customEmoji: 'தனிப்பயன் எமோஜி',
    channelsTab: 'சேனல்கள்',
    chatTab: 'அரட்டை',
    inspectorTab: 'ஆய்வாளர்',
    newChannelBtn: 'சேனல்',
    newDmBtn: 'புதிய DM',
    filterPlaceholder: 'சேனல்கள் & DMகளை வடிகட்டு…',
    filterAriaLabel: 'சேனல்கள் மற்றும் செய்திகளை வடிகட்டு',
    signInMsg: 'சேனல்கள் மற்றும் நேரடி செய்திகளைத் திறக்க உள்நுழைக.',
    newCategoryLabel: 'புதிய பக்கப்பட்டி வகை',
    categoryNameLabel: 'வகை காட்சிப் பெயர்',
    categoryNamePlaceholder: 'வகைப் பெயர்',
    addBtn: 'சேர்',
    channelsSection: 'சேனல்கள்',
    noJoinedChannels: 'இணைந்த சேனல்கள் எதுவும் பொருந்தவில்லை.',
    dmsSection: 'நேரடி & குழு செய்திகள்',
    noDmsYet: 'இதுவரை DMகள் இல்லை. தொடங்க புதிய DM-ஐக் கிளிக் செய்க.',
    discoverableSection: 'கண்டறியக்கூடிய தனிப்பட்ட சேனல்கள்',
    joinBadge: 'சேர்',
    presenceStatusLabel: 'உங்கள் இருப்பு நிலை',
    presenceOnline: 'ஆன்லைன்',
    presenceAway: 'விலகியிருத்தல்',
    presenceDnd: 'தொந்தரவு செய்யாதே',
    presenceOffline: 'ஆஃப்லைனாகத் தோன்று',
    customPresenceLabel: 'தனிப்பயன் இருப்புச் செய்தி',
    presencePlaceholder: 'நிலை உரையை அமைக்கவும்…',
    selectChannelPrompt: 'இடது பக்கப்பட்டியிலிருந்து சேனலைத் தேர்ந்தெடுக்கவும் அல்லது DM தொடங்கவும்.',
    createFirstChannelBtn: 'முதல் சேனலை உருவாக்கு',
    archivedBadge: 'காப்பகப்படுத்தப்பட்டது',
    pinnedBtn: 'பின் செய்தவை',
    markReadBtn: 'படித்ததாகக் குறி',
    addBookmarkBtn: '+ புக்மார்க்',
    bmEmojiLabel: 'புக்மார்க் எமோஜி',
    bmTitleLabel: 'புக்மார்க் தலைப்பு',
    bmTitlePlaceholder: 'தலைப்பு',
    bmUrlLabel: 'புக்மார்க் HTTPS URL',
    privateRequiresApproval: 'இந்தத் தனிப்பட்ட சேனலுக்கு உறுப்பினர் ஒப்புதல் தேவை.',
    joinPublicPrompt: 'செய்திகளைப் பார்க்கவும் பதிவிடவும் இந்தப் பொது சேனலில் சேரவும்.',
    joinPendingBadge: 'சேரும் கோரிக்கை நிலுவையில் உள்ளது',
    withdrawRequestBtn: 'கோரிக்கையைத் திரும்பப் பெறு',
    requestToJoinBtn: 'சேரக் கோரிக்கை விடு',
    joinPrefix: 'சேர் #',
    noPinnedMsgs: 'இந்த சேனலில் பின் செய்த செய்திகள் இல்லை.',
    noMsgsYet: 'இதுவரை செய்திகள் இல்லை. கீழே வணக்கம் சொல்லுங்கள்.',
    isTyping: 'தட்டச்சு செய்கிறார்…',
    areTyping: 'தட்டச்சு செய்கிறார்கள்…',
    msgPriorityLabel: 'செய்தி முன்னுரிமை',
    prioStandard: 'சாதாரணம்',
    prioImportant: 'முக்கியம்',
    prioUrgent: 'அவசரம்',
    burnOnReadBtn: 'படித்ததும் அழி',
    burnSecondsLabel: 'அழிவு கவுண்டவுன் வினாடிகள்',
    scheduleBtn: 'திட்டமிடு',
    insertEmojiLabel: 'செய்தியில் எமோஜியைச் சேர்',
    scheduledTimeLabel: 'திட்டமிட்ட அனுப்பும் நேரம்',
    recurrenceLabel: 'மீண்டும் நிகழும் விதி',
    recOnce: 'ஒருமுறை',
    recDaily: 'தினசரி',
    recWeekly: 'வாராந்திரம்',
    recMonthly: 'மாதாந்திரம்',
    slashHint: 'சாய்வுக் கட்டளைகள் — சேர்க்க கிளிக் செய்க',
    dismissSlashLabel: 'சாய்வுக் கட்டளை முடிவை மறை',
    messagePrefix: 'செய்தி',
    burnPlaceholderPrefix: 'படித்ததும் அழியும் ரகசியச் செய்தியை எழுதுக (',
    burnPlaceholderSuffix: ' வினாடிகளில் அழியும்)…',
    sendBtn: 'அனுப்பு',
    botBadge: 'பாட்',
    pinnedBadge: 'பின் செய்யப்பட்டது',
    editedLabel: 'திருத்தப்பட்டது',
    burnedMsg: '[அழிக்கப்பட்டது] — செய்தி நீக்கப்பட்டது',
    auditedBadge: 'தணிக்கை செய்யப்பட்டது',
    wipingInPrefix: 'அழிகிறது:',
    wipeNowBtn: 'இப்போதே அழி',
    burnOnReadPrefix: 'படித்ததும் அழி ·',
    burnCountdownSuffix: ' வினாடி கவுண்டவுன்',
    revealSecretBtn: 'ரகசியத்தைக் காட்டு',
    editMessageLabel: 'செய்தியைத் திருத்து',
    saveEditBtn: 'திருத்தத்தைச் சேமி',
    reactBtn: 'எதிர்வினை',
    acknowledgedBtn: 'ஒப்புக்கொள்ளப்பட்டது',
    acknowledgeBtn: 'ஒப்புக்கொள்',
    replyBtn: 'பதில்',
    historyBtn: 'வரலாறு',
    unpinBtn: 'பின் நீக்கு',
    pinBtn: 'பின் செய்',
    updatePriorityLabel: 'செய்தி முன்னுரிமையை மாற்று',
    remindMeBtn: 'நினைவூட்டு',
    addCustomEmojiBtn: '+ தனிப்பயன் எமோஜி',
    reminderTimeLabel: 'நினைவூட்டல் நேரம்',
    reminderNoteLabel: 'நினைவூட்டல் குறிப்பு',
    reminderNotePlaceholder: 'விருப்பக் குறிப்பு',
    threadTab: 'உரையாடல்',
    membersTab: 'உறுப்பினர்கள்',
    infoTab: 'தகவல்',
    selectReplyPrompt: 'உரையாடலைப் பார்க்க அல்லது பதிலளிக்க எந்தப் பதிவிலும் “பதில்” என்பதைத் தேர்ந்தெடுக்கவும்.',
    threadRootLabel: 'உரையாடல் மூலம்',
    repliesLabel: 'பதில்கள்',
    typingInThread: 'உரையாடலில் தட்டச்சு செய்கிறார்…',
    replyInThreadLabel: 'உரையாடலில் பதிலளி',
    replyInThreadPlaceholder: 'உரையாடலில் பதிலளி…',
    joinToViewMembers: 'உறுப்பினர்களைப் பார்க்க சேனலில் சேரவும்.',
    inviteByHandleTitle: '@கைப்பிடி மூலம் அழை',
    inviteSearchLabel: 'அழைக்க உறுப்பினர் கைப்பிடியைத் தேடு',
    inviteSearchPlaceholder: '@கைப்பிடி அல்லது மேடைப் பெயரைத் தேடு…',
    inviteBtn: 'அழை',
    removeBtn: 'நீக்கு',
    leaveChannelBtn: 'சேனலை விட்டு வெளியேறு',
    channelSettingsTitle: 'சேனல் அமைப்புகள்',
    editChNameLabel: 'சேனல் பெயரைத் திருத்து',
    editChPurposeLabel: 'சேனல் நோக்கத்தைத் திருத்து',
    editChPurposePlaceholder: 'நோக்கம்',
    discoverableToggleLabel: 'சேரும் கோரிக்கைகளுக்குக் கண்டறியக்கூடியது',
    saveChannelInfoBtn: 'சேனல் தகவலைச் சேமி',
    pendingRequestsTitle: 'நிலுவையில் உள்ள சேரும் கோரிக்கைகள்',
    approveBtn: 'அனுமதி',
    declineBtn: 'நிராகரி',
    scheduledPostsTitle: 'திட்டமிட்ட பதிவுகள்',
    noScheduledPosts: 'இந்த சேனலில் திட்டமிட்ட பதிவுகள் இல்லை.',
    remindersTitle: 'நினைவூட்டல்கள்',
    noActiveReminders: 'செயலில் உள்ள நினைவூட்டல்கள் இல்லை.',
    doneBtn: 'முடிந்தது',
    savedDraftsTitle: 'சேமித்த வரைவுகள்',
    noActiveDrafts: 'செயலில் உள்ள வரைவுகள் இல்லை.',
    revisionHistoryTitle: 'திருத்த வரலாறு',
    noRevisionsYet: 'இதுவரை முந்தைய திருத்தங்கள் எதுவும் பதிவு செய்யப்படவில்லை.',
    restorePrefix: 'மீட்டமை',
    createChannelTitle: 'சேனலை உருவாக்கு',
    createChannelDesc: 'பொது ஸ்டுடியோ சேனல் அல்லது அழைப்பு-மட்டும் தனிப்பட்ட அறையைத் தொடங்கவும்.',
    displayNameLabel: 'காட்சிப் பெயர்',
    displayNamePlaceholder: 'எ.கா. ஒலித் துறை',
    urlSlugLabel: 'URL ஸ்லக்',
    urlSlugHint: 'சிறிய எழுத்துகள், எண்கள், கோடுகள் அல்லது அடிக்கோடுகள்.',
    visibilityLabel: 'பார்வைத்தன்மை',
    visPublicOpt: 'பொது சேனல்',
    visPrivateOpt: 'தனிப்பட்ட சேனல்',
    discoverableHint: 'உறுப்பினர் அல்லாதவர்கள் சேனல் பெயரைப் பார்த்து அணுகலைக் கோர அனுமதிக்கிறது.',
    purposeOptLabel: 'நோக்கம் (விருப்பம்)',
    purposePlaceholder: 'தினசரி தயாரிப்புக் குறிப்புகள் மற்றும் ஆய்வு',
    createChannelBtn: 'சேனலை உருவாக்கு',
    createDmTitle: 'புதிய நேரடி அல்லது குழு செய்தி',
    createDmDesc: '@கைப்பிடி அல்லது மேடைப் பெயரால் ஒத்துழைப்பாளர்களைத் தேடுங்கள் (2–8 பங்கேற்பாளர்கள்).',
    dmLookupLabel: '@கைப்பிடி அல்லது பெயரால் ஒத்துழைப்பாளர்களைக் கண்டறியவும்',
    dmLookupPlaceholder: 'கைப்பிடி அல்லது மேடைப் பெயரை உள்ளிடவும்…',
    noMatchingHandles: 'பொருந்தும் கைப்பிடிகள் எதுவும் கிடைக்கவில்லை.',
    selectedBadge: 'தேர்ந்தெடுக்கப்பட்டது',
    addBadge: 'சேர்',
    groupDmTitleLabel: 'குழு DM தலைப்பு (விருப்பம்)',
    startGroupDmPrefix: 'குழு DM தொடங்கு',
    openDmBtn: 'நேரடி செய்தியைத் திற',
    emojiModalTitle: 'தனிப்பயன் எமோஜியை உருவாக்கு',
    emojiModalDesc: 'யூனிகோட் சின்னம் அல்லது சிறிய PNG படத்துடன் பணியிட குறுக்குவழியைச் சேர்க்கவும்.',
    shortcodeLabel: 'குறுக்குவழி',
    shortcodeHint: '2–48 சிறிய எழுத்துகள் (a–z, 0–9, _, +, -)',
    glyphOptLabel: 'சின்னம் (விருப்பம்)',
    pngIconLabel: 'PNG படம் (விருப்பம், அதிகபட்சம் 40 KiB)',
    saveEmojiBtn: 'எமோஜியைச் சேமி',
    undoLabel: 'செயல்தவிர்',
    postPinnedToast: 'செய்தி பின் செய்யப்பட்டது',
    postUnpinnedToast: 'செய்தி பின் நீக்கப்பட்டது',
    pinRestoredToast: 'பின் நிலை மீட்டமைக்கப்பட்டது',
    emptyRevisionLabel: 'காலி',
  },
};
