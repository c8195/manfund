import type { Locale } from '../../lib/i18n';

export interface BotAccountRow {
  id: string;
  accountId: string;
  ownerId: string;
  botHandle: string;
  displayName: string;
  description: string;
  scopes: string[];
  disabledAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface SlashCommandRow {
  id: string;
  ownerId: string;
  channelId: string | null;
  subcommunityId: string | null;
  triggerWord: string;
  displayName: string;
  description: string;
  autoComplete: boolean;
  autoCompleteHint: string;
  targetUrl: string;
  enabled: boolean;
  createdAt: string;
}

export interface SlashExecutionRow {
  id: string;
  commandId: string;
  callerId: string;
  channelId: string | null;
  commandText: string;
  signatureHeader: string;
  httpStatus: number | null;
  blockedSsrf: boolean;
  responseType: string;
  responseText: string;
  createdAt: string;
}

export interface OAuthAppRow {
  id: string;
  ownerId: string;
  clientId: string;
  displayName: string;
  description: string;
  homepageUrl: string | null;
  redirectUris: string[];
  scopes: string[];
  isTrusted: boolean;
  isPublic: boolean;
  requirePkce: boolean;
  enabled: boolean;
  createdAt: string;
}

export interface OAuthConsentGrantRow {
  id: string;
  clientAppId: string;
  clientId: string;
  displayName: string;
  homepageUrl: string | null;
  grantedScopes: string[];
  revokedAt: string | null;
  active: boolean;
  updatedAt: string;
}

export interface ChannelOption {
  id: string;
  slug: string;
  displayName: string;
  channelType: string;
  isMember: boolean;
}

export interface SpaceOption {
  id: string;
  slug: string;
  displayName: string;
}

export interface PkceLaunchParams {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}

export const BOT_SCOPE_OPTIONS = [
  { id: 'post:write', label: 'post:write (feed & channel posts)' },
  { id: 'channel:write', label: 'channel:write (channels)' },
  { id: 'channel:read', label: 'channel:read' },
  { id: 'feed:write', label: 'feed:write' },
  { id: 'command:execute', label: 'command:execute' },
] as const;

export const OAUTH_SCOPE_OPTIONS = [
  'read',
  'write',
  'profile',
  'community:read',
  'community:write',
] as const;

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function generatePkceBundle(): Promise<PkceLaunchParams> {
  const verifierBytes = new Uint8Array(32);
  window.crypto.getRandomValues(verifierBytes);
  const codeVerifier = toBase64Url(verifierBytes);
  const stateBytes = new Uint8Array(12);
  window.crypto.getRandomValues(stateBytes);
  const state = toBase64Url(stateBytes);

  const encoded = new TextEncoder().encode(codeVerifier);
  const digest = await window.crypto.subtle.digest('SHA-256', encoded);
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge, state };
}

export const BOTS_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    tabBots: string;
    tabCommands: string;
    tabOauth: string;
    signInPrompt: string;
    oneTimeTokenTitle: string;
    oneTimeTokenHint: string;
    copyBtn: string;
    dismissBtn: string;
    createBotHeading: string;
    botHandleLabel: string;
    botHandleHint: string;
    displayNameLabel: string;
    descriptionOptLabel: string;
    botScopesLegend: string;
    creatingBtn: string;
    createBotBtn: string;
    yourBotsHeading: string;
    loadingBots: string;
    noBots: string;
    botBadge: string;
    activeBadge: string;
    disabledBadge: string;
    disableBtn: string;
    enableBtn: string;
    rotateTokenBtn: string;
    oneTimeCmdTitle: string;
    cmdTokenLabel: string;
    hmacSecretLabel: string;
    editCmdHeading: string;
    createCmdHeading: string;
    cancelEditBtn: string;
    triggerWordLabel: string;
    triggerWordHint: string;
    targetUrlLabel: string;
    targetUrlHint: string;
    channelScopeLabel: string;
    allChannelsOpt: string;
    spaceOptLabel: string;
    anySpaceOpt: string;
    descriptionLabel: string;
    autocompleteHintLabel: string;
    showAutocompleteLabel: string;
    commandEnabledLabel: string;
    updateCmdBtn: string;
    saveCmdBtn: string;
    testExecHeading: string;
    testExecHint: string;
    commandLabel: string;
    noCommandsOpt: string;
    channelContextLabel: string;
    defaultNoneOpt: string;
    cmdArgsLabel: string;
    executeBtn: string;
    ssrfBlockedBadge: string;
    executedBadge: string;
    execFailed: string;
    commandsListHeading: string;
    noCommandsYet: string;
    enabledBadge: string;
    recentExecHeading: string;
    noExecYet: string;
    registerOauthHeading: string;
    registerOauthHint: string;
    appNameLabel: string;
    homepageUrlLabel: string;
    redirectUrisLabel: string;
    redirectUrisHint: string;
    allowedScopesLegend: string;
    registerPkceBtn: string;
    yourOauthHeading: string;
    loadingOauth: string;
    noOauthApps: string;
    redirectsPrefix: string;
    launchPkceBtn: string;
    grantsHeading: string;
    noGrants: string;
    scopesPrefix: string;
    revokedBadge: string;
    revokeBtn: string;
  }
> = {
  en: {
    eyebrow: 'Integrations · Bots, Slash Commands & OAuth2 PKCE (S256)',
    heading: 'Bots, Commands & OAuth2',
    lead: 'Create scoped bot accounts, wire SSRF-guarded HMAC-SHA256 slash commands, and register public PKCE S256 OAuth2 client apps.',
    tabBots: 'Bots',
    tabCommands: 'Slash Commands',
    tabOauth: 'OAuth2 PKCE Apps',
    signInPrompt: 'Sign in and complete onboarding to manage bots, slash commands, and OAuth2 PKCE apps.',
    oneTimeTokenTitle: 'One-time bot token for',
    oneTimeTokenHint: 'Copy this token now. It is hashed before storage and cannot be displayed again.',
    copyBtn: 'Copy',
    dismissBtn: 'Dismiss',
    createBotHeading: 'Create a bot account',
    botHandleLabel: 'Bot handle',
    botHandleHint: '3–30 chars: lowercase letters, numbers, dashes, or underscores.',
    displayNameLabel: 'Display name',
    descriptionOptLabel: 'Description (optional)',
    botScopesLegend: 'Bot scopes',
    creatingBtn: 'Creating…',
    createBotBtn: 'Create bot',
    yourBotsHeading: 'Your bot accounts',
    loadingBots: 'Loading bots…',
    noBots: 'No bots created yet.',
    botBadge: 'Bot',
    activeBadge: 'Active',
    disabledBadge: 'Disabled',
    disableBtn: 'Disable',
    enableBtn: 'Enable',
    rotateTokenBtn: 'Rotate token',
    oneTimeCmdTitle: 'One-time credentials for',
    cmdTokenLabel: 'Command token:',
    hmacSecretLabel: 'HMAC-SHA256 signing secret:',
    editCmdHeading: 'Edit slash command',
    createCmdHeading: 'Create slash command',
    cancelEditBtn: 'Cancel edit',
    triggerWordLabel: 'Trigger word',
    triggerWordHint: '2–32 lowercase chars (without /)',
    targetUrlLabel: 'Target webhook URL',
    targetUrlHint: 'HTTPS URL (SSRF-guarded; loopback HTTP allowed in sandbox test mode).',
    channelScopeLabel: 'Channel scope',
    allChannelsOpt: 'All accessible channels',
    spaceOptLabel: 'Subcommunity space (optional)',
    anySpaceOpt: 'Any space',
    descriptionLabel: 'Description',
    autocompleteHintLabel: 'Autocomplete hint',
    showAutocompleteLabel: 'Show in channel slash autocomplete',
    commandEnabledLabel: 'Command enabled',
    updateCmdBtn: 'Update command',
    saveCmdBtn: 'Save command',
    testExecHeading: 'Test Execute (HMAC-SHA256 + SSRF Guard)',
    testExecHint: 'Sends a signed POST payload (`x-manfund-signature-256`) to the command webhook.',
    commandLabel: 'Command',
    noCommandsOpt: 'No commands yet',
    channelContextLabel: 'Channel context (optional)',
    defaultNoneOpt: 'Default / none',
    cmdArgsLabel: 'Command arguments',
    executeBtn: 'Execute',
    ssrfBlockedBadge: 'SSRF Blocked',
    executedBadge: 'Executed',
    execFailed: 'Execution failed',
    commandsListHeading: 'Commands',
    noCommandsYet: 'No slash commands registered yet.',
    enabledBadge: 'Enabled',
    recentExecHeading: 'Recent executions',
    noExecYet: 'No command executions recorded yet.',
    registerOauthHeading: 'Register OAuth2 PKCE (S256) App',
    registerOauthHint: 'Public PKCE with S256 challenge and explicit user consent are strictly enforced. Trusted consent bypass is disabled.',
    appNameLabel: 'Application name',
    homepageUrlLabel: 'Homepage URL (optional)',
    redirectUrisLabel: 'Redirect URIs',
    redirectUrisHint: 'Comma or newline separated. https://, manfund://, or http://127.0.0.1 / localhost only.',
    allowedScopesLegend: 'Allowed scopes',
    registerPkceBtn: 'Register PKCE app',
    yourOauthHeading: 'Your OAuth2 PKCE apps',
    loadingOauth: 'Loading OAuth2 apps…',
    noOauthApps: 'No OAuth2 apps registered yet.',
    redirectsPrefix: 'Redirects:',
    launchPkceBtn: 'Launch PKCE S256 Consent',
    grantsHeading: 'Your OAuth2 consent grants',
    noGrants: 'You have not approved any OAuth2 apps yet.',
    scopesPrefix: 'Scopes:',
    revokedBadge: 'Revoked',
    revokeBtn: 'Revoke',
  },
  hi: {
    eyebrow: 'एकीकरण · बॉट्स, स्लैश कमांड्स व OAuth2 PKCE (S256)',
    heading: 'बॉट्स, कमांड्स व OAuth2',
    lead: 'सीमित बॉट खाते बनाएँ, SSRF-सुरक्षित HMAC-SHA256 स्लैश कमांड जोड़ें और PKCE S256 OAuth2 ऐप्स पंजीकृत करें।',
    tabBots: 'बॉट्स',
    tabCommands: 'स्लैश कमांड्स',
    tabOauth: 'OAuth2 PKCE ऐप्स',
    signInPrompt: 'बॉट्स, स्लैश कमांड्स और OAuth2 PKCE ऐप्स प्रबंधित करने के लिए साइन इन करें और ऑनबोर्डिंग पूरी करें।',
    oneTimeTokenTitle: 'एक-बार का बॉट टोकन:',
    oneTimeTokenHint: 'इस टोकन को अभी कॉपी करें। इसे हैश करके सहेजा जाता है और दोबारा नहीं दिखाया जा सकता।',
    copyBtn: 'कॉपी करें',
    dismissBtn: 'खारिज करें',
    createBotHeading: 'बॉट खाता बनाएँ',
    botHandleLabel: 'बॉट हैंडल',
    botHandleHint: '3–30 अक्षर: छोटे अक्षर, अंक, डैश या अंडरस्कोर।',
    displayNameLabel: 'प्रदर्शित नाम',
    descriptionOptLabel: 'विवरण (वैकल्पिक)',
    botScopesLegend: 'बॉट अनुमतियाँ (स्कोप)',
    creatingBtn: 'बना रहे हैं…',
    createBotBtn: 'बॉट बनाएँ',
    yourBotsHeading: 'आपके बॉट खाते',
    loadingBots: 'बॉट लोड हो रहे हैं…',
    noBots: 'अभी तक कोई बॉट नहीं बनाया गया।',
    botBadge: 'बॉट',
    activeBadge: 'सक्रिय',
    disabledBadge: 'अक्षम',
    disableBtn: 'अक्षम करें',
    enableBtn: 'सक्रिय करें',
    rotateTokenBtn: 'टोकन बदलें',
    oneTimeCmdTitle: 'एक-बार के क्रेडेंशियल:',
    cmdTokenLabel: 'कमांड टोकन:',
    hmacSecretLabel: 'HMAC-SHA256 साइनिंग सीक्रेट:',
    editCmdHeading: 'स्लैश कमांड संपादित करें',
    createCmdHeading: 'स्लैश कमांड बनाएँ',
    cancelEditBtn: 'संपादन रद्द करें',
    triggerWordLabel: 'ट्रिगर शब्द',
    triggerWordHint: '2–32 छोटे अक्षर (/ के बिना)',
    targetUrlLabel: 'लक्ष्य वेबहुक URL',
    targetUrlHint: 'HTTPS URL (SSRF-सुरक्षित; सैंडबॉक्स परीक्षण में लूपबैक HTTP अनुमत)।',
    channelScopeLabel: 'चैनल दायरा',
    allChannelsOpt: 'सभी सुलभ चैनल',
    spaceOptLabel: 'सबकम्युनिटी स्पेस (वैकल्पिक)',
    anySpaceOpt: 'कोई भी स्पेस',
    descriptionLabel: 'विवरण',
    autocompleteHintLabel: 'ऑटोकम्प्लीट संकेत',
    showAutocompleteLabel: 'चैनल स्लैश ऑटोकम्प्लीट में दिखाएँ',
    commandEnabledLabel: 'कमांड सक्षम',
    updateCmdBtn: 'कमांड अपडेट करें',
    saveCmdBtn: 'कमांड सहेजें',
    testExecHeading: 'परीक्षण निष्पादन (HMAC-SHA256 + SSRF सुरक्षा)',
    testExecHint: 'कमांड वेबहुक को हस्ताक्षरित POST पेलोड (`x-manfund-signature-256`) भेजता है।',
    commandLabel: 'कमांड',
    noCommandsOpt: 'अभी कोई कमांड नहीं',
    channelContextLabel: 'चैनल संदर्भ (वैकल्पिक)',
    defaultNoneOpt: 'डिफ़ॉल्ट / कोई नहीं',
    cmdArgsLabel: 'कमांड तर्क',
    executeBtn: 'चलाएँ',
    ssrfBlockedBadge: 'SSRF अवरुद्ध',
    executedBadge: 'निष्पादित',
    execFailed: 'निष्पादन विफल',
    commandsListHeading: 'कमांड्स',
    noCommandsYet: 'अभी तक कोई स्लैश कमांड पंजीकृत नहीं है।',
    enabledBadge: 'सक्रिय',
    recentExecHeading: 'हाल के निष्पादन',
    noExecYet: 'अभी तक कोई कमांड निष्पादन दर्ज नहीं हुआ।',
    registerOauthHeading: 'OAuth2 PKCE (S256) ऐप पंजीकृत करें',
    registerOauthHint: 'S256 चुनौती के साथ सार्वजनिक PKCE और स्पष्ट उपयोगकर्ता सहमति अनिवार्य है।',
    appNameLabel: 'एप्लिकेशन नाम',
    homepageUrlLabel: 'होमपेज URL (वैकल्पिक)',
    redirectUrisLabel: 'रीडायरेक्ट URIs',
    redirectUrisHint: 'अल्पविराम या नई पंक्ति से अलग। केवल https://, manfund://, या localhost।',
    allowedScopesLegend: 'अनुमत स्कोप',
    registerPkceBtn: 'PKCE ऐप पंजीकृत करें',
    yourOauthHeading: 'आपके OAuth2 PKCE ऐप्स',
    loadingOauth: 'OAuth2 ऐप्स लोड हो रहे हैं…',
    noOauthApps: 'अभी तक कोई OAuth2 ऐप पंजीकृत नहीं है।',
    redirectsPrefix: 'रीडायरेक्ट:',
    launchPkceBtn: 'PKCE S256 सहमति खोलें',
    grantsHeading: 'आपकी OAuth2 सहमति अनुमतियाँ',
    noGrants: 'आपने अभी तक किसी OAuth2 ऐप को स्वीकृत नहीं किया है।',
    scopesPrefix: 'स्कोप:',
    revokedBadge: 'रद्द',
    revokeBtn: 'रद्द करें',
  },
  te: {
    eyebrow: 'ఇంటిగ్రేషన్స్ · బాట్స్, స్లాష్ కమాండ్స్ & OAuth2 PKCE (S256)',
    heading: 'బాట్స్, కమాండ్స్ & OAuth2',
    lead: 'పరిమిత బాట్ ఖాతాలు సృష్టించండి, SSRF-రక్షిత HMAC-SHA256 స్లాష్ కమాండ్‌లు మరియు PKCE S256 OAuth2 యాప్‌లను నమోదు చేయండి.',
    tabBots: 'బాట్స్',
    tabCommands: 'స్లాష్ కమాండ్స్',
    tabOauth: 'OAuth2 PKCE యాప్స్',
    signInPrompt: 'బాట్స్, స్లాష్ కమాండ్స్ మరియు OAuth2 PKCE యాప్‌లను నిర్వహించడానికి సైన్ ఇన్ చేసి ఆన్‌బోర్డింగ్ పూర్తి చేయండి.',
    oneTimeTokenTitle: 'ఒక్కసారి మాత్రమే బాట్ టోకెన్:',
    oneTimeTokenHint: 'ఈ టోకెన్‌ను ఇప్పుడే కాపీ చేయండి. నిల్వ చేసే ముందు హ్యాష్ చేయబడుతుంది మరియు మళ్ళీ చూపబడదు.',
    copyBtn: 'కాపీ',
    dismissBtn: 'మూసివేయి',
    createBotHeading: 'బాట్ ఖాతా సృష్టించండి',
    botHandleLabel: 'బాట్ హ్యాండిల్',
    botHandleHint: '3–30 అక్షరాలు: చిన్న అక్షరాలు, సంఖ్యలు, డాష్‌లు లేదా అండర్‌స్కోర్లు.',
    displayNameLabel: 'ప్రదర్శన పేరు',
    descriptionOptLabel: 'వివరణ (ఐచ్ఛికం)',
    botScopesLegend: 'బాట్ స్కోప్‌లు',
    creatingBtn: 'సృష్టిస్తోంది…',
    createBotBtn: 'బాట్ సృష్టించండి',
    yourBotsHeading: 'మీ బాట్ ఖాతాలు',
    loadingBots: 'బాట్స్ లోడ్ అవుతున్నాయి…',
    noBots: 'ఇంకా బాట్స్ సృష్టించబడలేదు.',
    botBadge: 'బాట్',
    activeBadge: 'క్రియాశీలం',
    disabledBadge: 'నిలిపివేయబడింది',
    disableBtn: 'నిలిపివేయి',
    enableBtn: 'ప్రారంభించు',
    rotateTokenBtn: 'టోకెన్ మార్చండి',
    oneTimeCmdTitle: 'ఒక్కసారి మాత్రమే ఆధారాలు:',
    cmdTokenLabel: 'కమాండ్ టోకెన్:',
    hmacSecretLabel: 'HMAC-SHA256 సైనింగ్ సీక్రెట్:',
    editCmdHeading: 'స్లాష్ కమాండ్ సవరించండి',
    createCmdHeading: 'స్లాష్ కమాండ్ సృష్టించండి',
    cancelEditBtn: 'సవరణ రద్దు చేయండి',
    triggerWordLabel: 'ట్రిగ్గర్ పదం',
    triggerWordHint: '2–32 చిన్న అక్షరాలు (/ లేకుండా)',
    targetUrlLabel: 'లక్ష్య వెబ్‌హుక్ URL',
    targetUrlHint: 'HTTPS URL (SSRF-రక్షిత; సాండ్‌బాక్స్ పరీక్షలో లూప్‌బ్యాక్ HTTP అనుమతించబడుతుంది).',
    channelScopeLabel: 'ఛానెల్ పరిధి',
    allChannelsOpt: 'అన్ని ప్రాప్యత గల ఛానెల్స్',
    spaceOptLabel: 'సబ్‌కమ్యూనిటీ స్పేస్ (ఐచ్ఛికం)',
    anySpaceOpt: 'ఏదైనా స్పేస్',
    descriptionLabel: 'వివరణ',
    autocompleteHintLabel: 'ఆటోకంప్లీట్ సూచన',
    showAutocompleteLabel: 'ఛానెల్ స్లాష్ ఆటోకంప్లీట్‌లో చూపండి',
    commandEnabledLabel: 'కమాండ్ ప్రారంభించబడింది',
    updateCmdBtn: 'కమాండ్ నవీకరించండి',
    saveCmdBtn: 'కమాండ్ సేవ్ చేయండి',
    testExecHeading: 'పరీక్ష అమలు (HMAC-SHA256 + SSRF రక్షణ)',
    testExecHint: 'కమాండ్ వెబ్‌హుక్‌కు సంతకం చేసిన POST పేలోడ్ (`x-manfund-signature-256`) పంపుతుంది.',
    commandLabel: 'కమాండ్',
    noCommandsOpt: 'ఇంకా కమాండ్‌లు లేవు',
    channelContextLabel: 'ఛానెల్ సందర్భం (ఐచ్ఛికం)',
    defaultNoneOpt: 'డిఫాల్ట్ / ఏదీ లేదు',
    cmdArgsLabel: 'కమాండ్ ఆర్గ్యుమెంట్లు',
    executeBtn: 'అమలు చేయండి',
    ssrfBlockedBadge: 'SSRF నిరోధించబడింది',
    executedBadge: 'అమలు చేయబడింది',
    execFailed: 'అమలు విఫలమైంది',
    commandsListHeading: 'కమాండ్స్',
    noCommandsYet: 'ఇంకా స్లాష్ కమాండ్‌లు నమోదు కాలేదు.',
    enabledBadge: 'ప్రారంభించబడింది',
    recentExecHeading: 'ఇటీవలి అమలులు',
    noExecYet: 'ఇంకా కమాండ్ అమలులు నమోదు కాలేదు.',
    registerOauthHeading: 'OAuth2 PKCE (S256) యాప్ నమోదు చేయండి',
    registerOauthHint: 'S256 ఛాలెంజ్‌తో పబ్లిక్ PKCE మరియు స్పష్టమైన వినియోగదారు సమ్మతి తప్పనిసరి.',
    appNameLabel: 'అప్లికేషన్ పేరు',
    homepageUrlLabel: 'హోమ్‌పేజీ URL (ఐచ్ఛికం)',
    redirectUrisLabel: 'రీడైరెక్ట్ URIలు',
    redirectUrisHint: 'కామా లేదా కొత్త లైన్‌తో వేరు చేయబడింది. https://, manfund://, లేదా localhost మాత్రమే.',
    allowedScopesLegend: 'అనుమతించబడిన స్కోప్‌లు',
    registerPkceBtn: 'PKCE యాప్ నమోదు చేయండి',
    yourOauthHeading: 'మీ OAuth2 PKCE యాప్‌లు',
    loadingOauth: 'OAuth2 యాప్‌లు లోడ్ అవుతున్నాయి…',
    noOauthApps: 'ఇంకా OAuth2 యాప్‌లు నమోదు కాలేదు.',
    redirectsPrefix: 'రీడైరెక్ట్‌లు:',
    launchPkceBtn: 'PKCE S256 సమ్మతిని ప్రారంభించండి',
    grantsHeading: 'మీ OAuth2 సమ్మతి మంజూరులు',
    noGrants: 'మీరు ఇంకా ఏ OAuth2 యాప్‌ను ఆమోదించలేదు.',
    scopesPrefix: 'స్కోప్‌లు:',
    revokedBadge: 'రద్దు చేయబడింది',
    revokeBtn: 'రద్దు చేయండి',
  },
  ta: {
    eyebrow: 'ஒருங்கிணைப்புகள் · பாட்கள், சாய்வுக் கட்டளைகள் & OAuth2 PKCE (S256)',
    heading: 'பாட்கள், கட்டளைகள் & OAuth2',
    lead: 'வரையறுக்கப்பட்ட பாட் கணக்குகளை உருவாக்கி, SSRF-பாதுகாக்கப்பட்ட கட்டளைகள் மற்றும் OAuth2 செயலிகளைப் பதிவு செய்யவும்.',
    tabBots: 'பாட்கள்',
    tabCommands: 'சாய்வுக் கட்டளைகள்',
    tabOauth: 'OAuth2 PKCE செயலிகள்',
    signInPrompt: 'பாட்கள், கட்டளைகள் மற்றும் OAuth2 PKCE செயலிகளை நிர்வகிக்க உள்நுழைந்து ஆன்போர்டிங்கை முடிக்கவும்.',
    oneTimeTokenTitle: 'ஒருமுறை பாட் டோக்கன்:',
    oneTimeTokenHint: 'இந்த டோக்கனை இப்போதே நகலெடுக்கவும். இது மீண்டும் காட்டப்படாது.',
    copyBtn: 'நகலெடு',
    dismissBtn: 'நிராகரி',
    createBotHeading: 'பாட் கணக்கை உருவாக்கு',
    botHandleLabel: 'பாட் கைப்பிடி',
    botHandleHint: '3–30 எழுத்துகள்: சிறிய எழுத்துகள், எண்கள், கோடுகள் அல்லது அடிக்கோடுகள்.',
    displayNameLabel: 'காட்சிப் பெயர்',
    descriptionOptLabel: 'விளக்கம் (விருப்பம்)',
    botScopesLegend: 'பாட் வரம்புகள்',
    creatingBtn: 'உருவாக்குகிறது…',
    createBotBtn: 'பாட் உருவாக்கு',
    yourBotsHeading: 'உங்கள் பாட் கணக்குகள்',
    loadingBots: 'பாட்கள் ஏற்றப்படுகின்றன…',
    noBots: 'இதுவரை பாட்கள் எதுவும் உருவாக்கப்படவில்லை.',
    botBadge: 'பாட்',
    activeBadge: 'செயலில்',
    disabledBadge: 'முடக்கப்பட்டது',
    disableBtn: 'முடக்கு',
    enableBtn: 'இயக்கு',
    rotateTokenBtn: 'டோக்கனை மாற்று',
    oneTimeCmdTitle: 'ஒருமுறை சான்றுகள்:',
    cmdTokenLabel: 'கட்டளை டோக்கன்:',
    hmacSecretLabel: 'HMAC-SHA256 கையொப்ப ரகசியம்:',
    editCmdHeading: 'சாய்வுக் கட்டளையைத் திருத்து',
    createCmdHeading: 'சாய்வுக் கட்டளையை உருவாக்கு',
    cancelEditBtn: 'திருத்தத்தை ரத்து செய்',
    triggerWordLabel: 'தூண்டுதல் சொல்',
    triggerWordHint: '2–32 சிறிய எழுத்துகள் (/ இன்றி)',
    targetUrlLabel: 'இலக்கு வெப்ஹுக் URL',
    targetUrlHint: 'HTTPS URL (SSRF-பாதுகாப்பு; சாண்ட்பாக்ஸ் சோதனையில் லூப்பேக் HTTP அனுமதிக்கப்படும்).',
    channelScopeLabel: 'சேனல் எல்லை',
    allChannelsOpt: 'அணுகக்கூடிய அனைத்து சேனல்களும்',
    spaceOptLabel: 'சமூக இடம் (விருப்பம்)',
    anySpaceOpt: 'எந்த இடமும்',
    descriptionLabel: 'விளக்கம்',
    autocompleteHintLabel: 'தானியங்கி நிரப்பு குறிப்பு',
    showAutocompleteLabel: 'சேனல் சாய்வு தானியங்கி நிரப்பில் காட்டு',
    commandEnabledLabel: 'கட்டளை இயக்கப்பட்டது',
    updateCmdBtn: 'கட்டளையைப் புதுப்பி',
    saveCmdBtn: 'கட்டளையைச் சேமி',
    testExecHeading: 'சோதனை இயக்கம் (HMAC-SHA256 + SSRF பாதுகாப்பு)',
    testExecHint: 'கட்டளை வெப்ஹுக்கிற்கு கையொப்பமிட்ட POST தரவை (`x-manfund-signature-256`) அனுப்புகிறது.',
    commandLabel: 'கட்டளை',
    noCommandsOpt: 'கட்டளைகள் இல்லை',
    channelContextLabel: 'சேனல் சூழல் (விருப்பம்)',
    defaultNoneOpt: 'இயல்புநிலை / ஏதுமில்லை',
    cmdArgsLabel: 'கட்டளை அளவுருக்கள்',
    executeBtn: 'இயக்கு',
    ssrfBlockedBadge: 'SSRF தடுக்கப்பட்டது',
    executedBadge: 'இயக்கப்பட்டது',
    execFailed: 'இயக்கம் தோல்வி',
    commandsListHeading: 'கட்டளைகள்',
    noCommandsYet: 'இதுவரை சாய்வுக் கட்டளைகள் எதுவும் பதிவு செய்யப்படவில்லை.',
    enabledBadge: 'இயக்கப்பட்டது',
    recentExecHeading: 'சமீபத்திய இயக்கங்கள்',
    noExecYet: 'இதுவரை கட்டளை இயக்கங்கள் எதுவும் பதிவு செய்யப்படவில்லை.',
    registerOauthHeading: 'OAuth2 PKCE (S256) செயலியைப் பதிவு செய்',
    registerOauthHint: 'S256 சவாலுடன் பொது PKCE மற்றும் வெளிப்படையான பயனர் ஒப்புதல் கட்டாயமாகும்.',
    appNameLabel: 'செயலி பெயர்',
    homepageUrlLabel: 'முகப்புப்பக்க URL (விருப்பம்)',
    redirectUrisLabel: 'திசைதிருப்பு URIகள்',
    redirectUrisHint: 'காற்புள்ளி அல்லது புதிய வரியால் பிரிக்கப்பட்டது. https://, manfund://, அல்லது localhost மட்டும்.',
    allowedScopesLegend: 'அனுமதிக்கப்பட்ட வரம்புகள்',
    registerPkceBtn: 'PKCE செயலியைப் பதிவு செய்',
    yourOauthHeading: 'உங்கள் OAuth2 PKCE செயலிகள்',
    loadingOauth: 'OAuth2 செயலிகள் ஏற்றப்படுகின்றன…',
    noOauthApps: 'இதுவரை OAuth2 செயலிகள் எதுவும் பதிவு செய்யப்படவில்லை.',
    redirectsPrefix: 'திசைதிருப்புதல்கள்:',
    launchPkceBtn: 'PKCE S256 ஒப்புதலைத் தொடங்கு',
    grantsHeading: 'உங்கள் OAuth2 ஒப்புதல் அனுமதிகள்',
    noGrants: 'நீங்கள் இன்னும் எந்த OAuth2 செயலியையும் அங்கீகரிக்கவில்லை.',
    scopesPrefix: 'வரம்புகள்:',
    revokedBadge: 'ரத்து செய்யப்பட்டது',
    revokeBtn: 'ரத்து செய்',
  },
};

