'use client';

import { ArrowRight, CheckCircle2, Mail, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SocialAuthButtons } from '../../components/social-auth';
import { Alert, Badge, Field, Skeleton, Stepper, ToggleSwitch } from '../../components/ui';
import { apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

const SIGNUP_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    lead: string;
    alreadyAccount: string;
    steps: [string, string, string, string, string];
    ssoHeading: string;
    step1Title: string;
    step1Sub: string;
    subjectLabel: string;
    subjectHint: string;
    emailLabel: string;
    emailHint: string;
    creating: string;
    createBtn: string;
    step2Title: string;
    pendingFor: string;
    changeEmail: string;
    newEmailLabel: string;
    newEmailHint: string;
    updateEmail: string;
    emailTokenLabel: string;
    emailTokenHint: string;
    verifyEmail: string;
    resendToken: string;
    step3Title: string;
    step3Sub: string;
    emailVerified: string;
    phoneLabel: string;
    phoneHint: string;
    resendOtp: string;
    sendOtp: string;
    otpCodeLabel: string;
    otpCodeHintDefault: string;
    verifyOtp: string;
    step4Title: string;
    step4Sub: string;
    contactsVerified: string;
    ageLabel: string;
    ageHint: string;
    adultConfirm: string;
    acceptTerms: string;
    termsHint: string;
    acceptPrivacy: string;
    privacyHint: string;
    optMarketing: string;
    marketingHint: string;
    saveConsent: string;
    readyTitle: string;
    startOnboarding: string;
    goProfile: string;
  }
> = {
  en: {
    eyebrow: 'Step-by-step setup',
    title: 'Create & verify your account',
    lead: 'Complete each step in order to unlock onboarding and your film crew profile.',
    alreadyAccount: 'Already have an account?',
    steps: ['Account', 'Email', 'Mobile OTP', '18+ Consent', 'Ready'],
    ssoHeading: 'Sign up with Google or Keycloak',
    step1Title: 'Step 1 · Register synthetic identity',
    step1Sub: 'Bound to unique `(issuer, subject, audience)` — matching emails never merge portfolios.',
    subjectLabel: 'Synthetic OIDC subject',
    subjectHint: 'Unique ID, e.g. creator-demo-1',
    emailLabel: 'Synthetic email',
    emailHint: 'Must end with @example.invalid',
    creating: 'Creating…',
    createBtn: 'Create account & issue email token',
    step2Title: 'Step 2 · Verify your email',
    pendingFor: 'Pending verification for',
    changeEmail: 'Change email',
    newEmailLabel: 'New synthetic email',
    newEmailHint: 'Revokes all pending email challenges immediately.',
    updateEmail: 'Update email',
    emailTokenLabel: 'Single-use email challenge token',
    emailTokenHint: 'Auto-filled after signup. If you reloaded the page, select Resend token.',
    verifyEmail: 'Verify email',
    resendToken: 'Resend token',
    step3Title: 'Step 3 · Mobile OTP verification',
    step3Sub: 'Registration-scoped OTP (3 retry cap, resend invalidates previous codes, phone never disclosed).',
    emailVerified: 'Email verified',
    phoneLabel: 'Synthetic mobile number',
    phoneHint: 'Format: +910000000000 to +910000009999',
    resendOtp: 'Resend OTP',
    sendOtp: 'Send OTP',
    otpCodeLabel: '6-digit OTP code',
    otpCodeHintDefault: 'Request an OTP above to simulate delivery.',
    verifyOtp: 'Verify OTP',
    step4Title: 'Step 4 · Adult eligibility & consent',
    step4Sub: 'Mandatory terms and privacy notices are recorded separately from optional marketing.',
    contactsVerified: 'Contacts verified',
    ageLabel: 'Age (years)',
    ageHint: 'Pilot is strictly limited to adults aged 18+.',
    adultConfirm: 'I confirm I am 18 years or older',
    acceptTerms: 'Accept Terms of Service (v2026-12-v1)',
    termsHint: 'Required to create a creator profile.',
    acceptPrivacy: 'Accept Privacy Notice (v2026-12-v1)',
    privacyHint: 'Required. Private fields stay behind RLS.',
    optMarketing: 'Optional marketing updates',
    marketingHint: 'You can decline this and still use every feature.',
    saveConsent: 'Save eligibility & consent',
    readyTitle: 'Account verified & ready',
    startOnboarding: 'Start onboarding',
    goProfile: 'Go to profile editor',
  },
  hi: {
    eyebrow: 'चरण-दर-चरण सेटअप',
    title: 'अपना खाता बनाएँ व सत्यापित करें',
    lead: 'ऑनबोर्डिंग और फ़िल्म क्रू प्रोफ़ाइल अनलॉक करने के लिए प्रत्येक चरण क्रम से पूरा करें।',
    alreadyAccount: 'क्या पहले से खाता है?',
    steps: ['खाता', 'ईमेल', 'मोबाइल OTP', '18+ सहमति', 'तैयार'],
    ssoHeading: 'Google या Keycloak से साइन अप करें',
    step1Title: 'चरण 1 · सिंथेटिक पहचान पंजीकृत करें',
    step1Sub: 'अद्वितीय `(issuer, subject, audience)` से बंधा — समान ईमेल कभी पोर्टफोलियो मर्ज नहीं करते।',
    subjectLabel: 'सिंथेटिक OIDC विषय',
    subjectHint: 'अद्वितीय ID, जैसे creator-demo-1',
    emailLabel: 'सिंथेटिक ईमेल',
    emailHint: '@example.invalid पर समाप्त होना चाहिए',
    creating: 'बनाया जा रहा है…',
    createBtn: 'खाता बनाएँ व ईमेल टोकन जारी करें',
    step2Title: 'चरण 2 · अपना ईमेल सत्यापित करें',
    pendingFor: 'सत्यापन लंबित:',
    changeEmail: 'ईमेल बदलें',
    newEmailLabel: 'नया सिंथेटिक ईमेल',
    newEmailHint: 'सभी लंबित ईमेल चुनौतियाँ तुरंत रद्द करता है।',
    updateEmail: 'ईमेल अपडेट करें',
    emailTokenLabel: 'एकल-उपयोग ईमेल चुनौती टोकन',
    emailTokenHint: 'साइनअप के बाद स्वतः भरा जाता है। रीलोड करने पर टोकन पुनः भेजें चुनें।',
    verifyEmail: 'ईमेल सत्यापित करें',
    resendToken: 'टोकन पुनः भेजें',
    step3Title: 'चरण 3 · मोबाइल OTP सत्यापन',
    step3Sub: 'पंजीकरण-सीमित OTP (3 प्रयास सीमा, पुनः भेजने पर पिछले कोड अमान्य)।',
    emailVerified: 'ईमेल सत्यापित',
    phoneLabel: 'सिंथेटिक मोबाइल नंबर',
    phoneHint: 'प्रारूप: +910000000000 से +910000009999',
    resendOtp: 'OTP पुनः भेजें',
    sendOtp: 'OTP भेजें',
    otpCodeLabel: '6-अंकीय OTP कोड',
    otpCodeHintDefault: 'डिलीवरी सिमुलेट करने के लिए ऊपर OTP अनुरोध करें।',
    verifyOtp: 'OTP सत्यापित करें',
    step4Title: 'चरण 4 · वयस्क पात्रता व सहमति',
    step4Sub: 'अनिवार्य शर्तें और गोपनीयता सूचनाएँ वैकल्पिक मार्केटिंग से अलग दर्ज होती हैं।',
    contactsVerified: 'संपर्क सत्यापित',
    ageLabel: 'आयु (वर्ष)',
    ageHint: 'पायलट केवल 18+ वयस्कों के लिए है।',
    adultConfirm: 'मैं पुष्टि करता/करती हूँ कि मेरी आयु 18 वर्ष या अधिक है',
    acceptTerms: 'सेवा की शर्तें स्वीकार करें (v2026-12-v1)',
    termsHint: 'क्रिएटर प्रोफ़ाइल बनाने के लिए आवश्यक।',
    acceptPrivacy: 'गोपनीयता सूचना स्वीकार करें (v2026-12-v1)',
    privacyHint: 'आवश्यक। निजी फ़ील्ड RLS के पीछे रहते हैं।',
    optMarketing: 'वैकल्पिक मार्केटिंग अपडेट',
    marketingHint: 'आप इसे अस्वीकार कर भी सभी सुविधाएँ उपयोग कर सकते हैं।',
    saveConsent: 'पात्रता व सहमति सहेजें',
    readyTitle: 'खाता सत्यापित व तैयार',
    startOnboarding: 'ऑनबोर्डिंग शुरू करें',
    goProfile: 'प्रोफ़ाइल संपादक पर जाएँ',
  },
  te: {
    eyebrow: 'దశలవారీ సెటప్',
    title: 'మీ ఖాతాను సృష్టించండి & ధృవీకరించండి',
    lead: 'ఆన్‌బోర్డింగ్ మరియు ఫిల్మ్ క్రూ ప్రొఫైల్‌ను అన్‌లాక్ చేయడానికి ప్రతి దశను వరుసగా పూర్తి చేయండి.',
    alreadyAccount: 'ఇప్పటికే ఖాతా ఉందా?',
    steps: ['ఖాతా', 'ఇమెయిల్', 'మొబైల్ OTP', '18+ సమ్మతి', 'సిద్ధం'],
    ssoHeading: 'Google లేదా Keycloak తో సైన్ అప్ చేయండి',
    step1Title: 'దశ 1 · సింథటిక్ గుర్తింపును నమోదు చేయండి',
    step1Sub: 'ప్రత్యేక `(issuer, subject, audience)` కు కట్టుబడి ఉంటుంది — ఒకే ఇమెయిల్‌లు పోర్ట్‌ఫోలియోలను కలపవు.',
    subjectLabel: 'సింథటిక్ OIDC సబ్జెక్ట్',
    subjectHint: 'ప్రత్యేక ID, ఉదా. creator-demo-1',
    emailLabel: 'సింథటిక్ ఇమెయిల్',
    emailHint: '@example.invalid తో ముగియాలి',
    creating: 'సృష్టిస్తోంది…',
    createBtn: 'ఖాతా సృష్టించి ఇమెయిల్ టోకెన్ జారీ చేయండి',
    step2Title: 'దశ 2 · మీ ఇమెయిల్‌ను ధృవీకరించండి',
    pendingFor: 'ధృవీకరణ పెండింగ్‌లో ఉంది:',
    changeEmail: 'ఇమెయిల్ మార్చండి',
    newEmailLabel: 'కొత్త సింథటిక్ ఇమెయిల్',
    newEmailHint: 'పెండింగ్‌లో ఉన్న అన్ని ఇమెయిల్ సవాళ్లను తక్షణమే రద్దు చేస్తుంది.',
    updateEmail: 'ఇమెయిల్ అప్‌డేట్ చేయండి',
    emailTokenLabel: 'సింగిల్-యూజ్ ఇమెయిల్ ఛాలెంజ్ టోకెన్',
    emailTokenHint: 'సైన్అప్ తర్వాత ఆటో-ఫిల్ అవుతుంది. పేజీని రీలోడ్ చేస్తే టోకెన్ మళ్ళీ పంపండి ఎంచుకోండి.',
    verifyEmail: 'ఇమెయిల్ ధృవీకరించండి',
    resendToken: 'టోకెన్ మళ్ళీ పంపండి',
    step3Title: 'దశ 3 · మొబైల్ OTP ధృవీకరణ',
    step3Sub: 'నమోదు-పరిమిత OTP (3 ప్రయత్నాల పరిమితి, మళ్ళీ పంపితే మునుపటి కోడ్‌లు రద్దవుతాయి).',
    emailVerified: 'ఇమెయిల్ ధృవీకరించబడింది',
    phoneLabel: 'సింథటిక్ మొబైల్ నంబర్',
    phoneHint: 'ఫార్మాట్: +910000000000 నుండి +910000009999',
    resendOtp: 'OTP మళ్ళీ పంపండి',
    sendOtp: 'OTP పంపండి',
    otpCodeLabel: '6-అంకెల OTP కోడ్',
    otpCodeHintDefault: 'డెలివరీని అనుకరించడానికి పైన OTP అభ్యర్థించండి.',
    verifyOtp: 'OTP ధృవీకరించండి',
    step4Title: 'దశ 4 · వయోజన అర్హత & సమ్మతి',
    step4Sub: 'తప్పనిసరి నిబంధనలు మరియు గోప్యతా నోటీసులు ఐచ్ఛిక మార్కెటింగ్ నుండి విడిగా నమోదు చేయబడతాయి.',
    contactsVerified: 'సంప్రదింపులు ధృవీకరించబడ్డాయి',
    ageLabel: 'వయస్సు (సంవత్సరాలు)',
    ageHint: 'పైలట్ 18+ వయోజనులకు మాత్రమే పరిమితం.',
    adultConfirm: 'నాకు 18 సంవత్సరాలు లేదా అంతకంటే ఎక్కువ వయస్సు ఉందని నిర్ధారిస్తున్నాను',
    acceptTerms: 'సేవా నిబంధనలను అంగీకరించండి (v2026-12-v1)',
    termsHint: 'క్రియేటర్ ప్రొఫైల్ సృష్టించడానికి అవసరం.',
    acceptPrivacy: 'గోప్యతా నోటీసును అంగీకరించండి (v2026-12-v1)',
    privacyHint: 'అవసరం. ప్రైవేట్ ఫీల్డ్‌లు RLS వెనుక ఉంటాయి.',
    optMarketing: 'ఐచ్ఛిక మార్కెటింగ్ అప్‌డేట్‌లు',
    marketingHint: 'మీరు దీనిని తిరస్కరించి కూడా అన్ని ఫీచర్లను ఉపయోగించవచ్చు.',
    saveConsent: 'అర్హత & సమ్మతిని సేవ్ చేయండి',
    readyTitle: 'ఖాతా ధృవీకరించబడింది & సిద్ధం',
    startOnboarding: 'ఆన్‌బోర్డింగ్ ప్రారంభించండి',
    goProfile: 'ప్రొఫైల్ ఎడిటర్‌కు వెళ్ళండి',
  },
  ta: {
    eyebrow: 'படிப்படியான அமைப்பு',
    title: 'உங்கள் கணக்கை உருவாக்கிச் சரிபார்க்கவும்',
    lead: 'தொடக்க வழிகாட்டி மற்றும் திரைப்படக் குழு சுயவிவரத்தைத் திறக்க ஒவ்வொரு படியையும் வரிசையாக முடிக்கவும்.',
    alreadyAccount: 'ஏற்கனவே கணக்கு உள்ளதா?',
    steps: ['கணக்கு', 'மின்னஞ்சல்', 'கைபேசி OTP', '18+ ஒப்புதல்', 'தயார்'],
    ssoHeading: 'Google அல்லது Keycloak மூலம் பதிவு செய்க',
    step1Title: 'படி 1 · செயற்கை அடையாளத்தைப் பதிவு செய்க',
    step1Sub: 'தனித்துவமான `(issuer, subject, audience)` உடன் இணைக்கப்பட்டது — ஒத்த மின்னஞ்சல்கள் பணித்தொகுப்புகளை இணைக்காது.',
    subjectLabel: 'செயற்கை OIDC subject',
    subjectHint: 'தனித்துவ ID, எ.கா. creator-demo-1',
    emailLabel: 'செயற்கை மின்னஞ்சல்',
    emailHint: '@example.invalid இல் முடிய வேண்டும்',
    creating: 'உருவாக்கப்படுகிறது…',
    createBtn: 'கணக்கு உருவாக்கி மின்னஞ்சல் டோக்கன் வழங்கு',
    step2Title: 'படி 2 · உங்கள் மின்னஞ்சலைச் சரிபார்க்கவும்',
    pendingFor: 'சரிபார்ப்பு நிலுவையில்:',
    changeEmail: 'மின்னஞ்சலை மாற்று',
    newEmailLabel: 'புதிய செயற்கை மின்னஞ்சல்',
    newEmailHint: 'நிலுவையில் உள்ள அனைத்து மின்னஞ்சல் சவால்களையும் உடனடியாக ரத்து செய்கிறது.',
    updateEmail: 'மின்னஞ்சலைப் புதுப்பி',
    emailTokenLabel: 'ஒருமுறை மின்னஞ்சல் சவால் டோக்கன்',
    emailTokenHint: 'பதிவு செய்தபின் தானாக நிரப்பப்படும். பக்கத்தை மீண்டும் ஏற்றினால் டோக்கனை மீண்டும் அனுப்பு என்பதைத் தேர்ந்தெடுக்கவும்.',
    verifyEmail: 'மின்னஞ்சலைச் சரிபார்',
    resendToken: 'டோக்கனை மீண்டும் அனுப்பு',
    step3Title: 'படி 3 · கைபேசி OTP சரிபார்ப்பு',
    step3Sub: 'பதிவு-வரம்பு OTP (3 முயற்சி வரம்பு, மீண்டும் அனுப்பினால் முந்தைய குறியீடுகள் செல்லாது).',
    emailVerified: 'மின்னஞ்சல் சரிபார்க்கப்பட்டது',
    phoneLabel: 'செயற்கை கைபேசி எண்',
    phoneHint: 'வடிவம்: +910000000000 முதல் +910000009999 வரை',
    resendOtp: 'OTP மீண்டும் அனுப்பு',
    sendOtp: 'OTP அனுப்பு',
    otpCodeLabel: '6-இலக்க OTP குறியீடு',
    otpCodeHintDefault: 'விநியோகத்தை உருவகப்படுத்த மேலே OTP கோரவும்.',
    verifyOtp: 'OTP சரிபார்',
    step4Title: 'படி 4 · வயது தகுதி & ஒப்புதல்',
    step4Sub: 'கட்டாய விதிமுறைகளும் தனியுரிமை அறிவிப்புகளும் விருப்ப சந்தைப்படுத்தலில் இருந்து தனியாகப் பதிவு செய்யப்படுகின்றன.',
    contactsVerified: 'தொடர்புகள் சரிபார்க்கப்பட்டன',
    ageLabel: 'வயது (ஆண்டுகள்)',
    ageHint: 'பைலட் 18+ பெரியவர்களுக்கு மட்டுமே.',
    adultConfirm: 'எனக்கு 18 வயது அல்லது அதற்கு மேல் என்பதை உறுதிப்படுத்துகிறேன்',
    acceptTerms: 'சேவை விதிமுறைகளை ஏற்கவும் (v2026-12-v1)',
    termsHint: 'படைப்பாளர் சுயவிவரத்தை உருவாக்கத் தேவை.',
    acceptPrivacy: 'தனியுரிமை அறிவிப்பை ஏற்கவும் (v2026-12-v1)',
    privacyHint: 'தேவை. தனிப்பட்ட புலங்கள் RLS பின்னால் இருக்கும்.',
    optMarketing: 'விருப்ப சந்தைப்படுத்தல் புதுப்பிப்புகள்',
    marketingHint: 'இதை மறுத்தாலும் அனைத்து அம்சங்களையும் பயன்படுத்தலாம்.',
    saveConsent: 'தகுதி & ஒப்புதலைச் சேமி',
    readyTitle: 'கணக்கு சரிபார்க்கப்பட்டுத் தயாராக உள்ளது',
    startOnboarding: 'தொடக்க வழிகாட்டியைத் தொடங்கு',
    goProfile: 'சுயவிவரத் திருத்திக்குச் செல்',
  },
};

export default function SignupPage() {
  const router = useRouter();
  const { account, loading, refresh } = useAuth();
  const { locale, t } = useI18n();
  const copy = SIGNUP_COPY[locale] ?? SIGNUP_COPY.en;
  const [subject, setSubject] = useState('creator-demo-1');
  const [email, setEmail] = useState('creator@example.invalid');
  const [newEmail, setNewEmail] = useState('');
  const [showChangeEmail, setShowChangeEmail] = useState(false);

  const [emailToken, setEmailToken] = useState('');
  const [phone, setPhone] = useState('+910000000042');
  const [otpCode, setOtpCode] = useState('');
  const [otpExpiresAt, setOtpExpiresAt] = useState<number | null>(null);

  const [ageYears, setAgeYears] = useState(25);
  const [isAdultConfirmed, setIsAdultConfirmed] = useState(true);
  const [termsGranted, setTermsGranted] = useState(true);
  const [privacyGranted, setPrivacyGranted] = useState(true);
  const [marketingGranted, setMarketingGranted] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [verificationUnavailable, setVerificationUnavailable] = useState<{
    channel: 'email' | 'phone';
    message: string;
  } | null>(null);

  const currentStep = !account
    ? 0
    : account.status === 'INCOMPLETE_EMAIL_REQUIRED'
      ? 1
      : account.status === 'INCOMPLETE_PHONE_REQUIRED'
        ? 2
        : !account.ageEligible
          ? 3
          : 4;

  useEffect(() => {
    if (account?.email && !newEmail) {
      setNewEmail(account.email);
    }
  }, [account?.email, newEmail]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(subject.trim())) {
      setNotice({ tone: 'danger', text: 'Subject ID must be 1–100 letters, numbers, underscores, or hyphens.' });
      return;
    }
    if (!/@example\.invalid$/i.test(email.trim())) {
      setNotice({ tone: 'danger', text: 'Local sandbox only accepts synthetic @example.invalid email addresses.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiPost<
      'auth/register',
      { challenge?: { token?: string }; account?: { accountId: string } }
    >('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic',
      subject: subject.trim(),
      email: email.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEmailToken(res.data.challenge?.token ?? '');
    await refresh();
    router.replace('/signup?step=email');
    setNotice({ tone: 'success', text: 'Account created! Verify your email token below.' });
  }

  async function handleVerifyEmail() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('auth/email/verify', { token: emailToken.trim() });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEmailToken('');
    setVerificationUnavailable(null);
    await refresh();
    router.replace('/signup?step=otp');
    setNotice({ tone: 'success', text: 'Email verified. Request a mobile OTP code next.' });
  }

  async function handleChangeEmail() {
    const trimmedEmail = newEmail.trim();
    const isSyntheticAccount = Boolean(account?.email && /@example\.invalid$/i.test(account.email));
    if (isSyntheticAccount && !/@example\.invalid$/i.test(trimmedEmail)) {
      setNotice({ tone: 'danger', text: 'Use a synthetic @example.invalid email address in local sandbox mode.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setNotice({ tone: 'danger', text: 'Enter a valid email address.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    setVerificationUnavailable(null);
    const res = await apiPost<'auth/email/change', { challenge?: { token?: string; delivery?: string } }>('auth/email/change', {
      newEmail: trimmedEmail,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 503 || res.error === 'VERIFICATION_UNAVAILABLE') {
        setVerificationUnavailable({
          channel: 'email',
          message: 'Email verification delivery is currently unavailable. Your entered address is preserved — please retry later or contact support.',
        });
        return;
      }
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.challenge?.token) {
      setEmailToken(res.data.challenge.token);
      setNotice({ tone: 'info', text: 'Email updated and old challenges revoked. Verify the new challenge token.' });
    } else {
      setEmailToken('');
      setNotice({ tone: 'info', text: 'Verification link sent to your updated email address.' });
    }
    setShowChangeEmail(false);
    await refresh();
  }

  async function handleResendEmailToken() {
    if (!account?.email) return;
    setBusy(true);
    setNotice(null);
    setVerificationUnavailable(null);
    const res = await apiPost<'auth/email/change', { challenge?: { token?: string; delivery?: string } }>('auth/email/change', {
      newEmail: account.email,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 503 || res.error === 'VERIFICATION_UNAVAILABLE') {
        setVerificationUnavailable({
          channel: 'email',
          message: 'Email verification delivery is currently unavailable. No account changes were made — please retry later or contact support.',
        });
        return;
      }
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.challenge?.token) {
      setEmailToken(res.data.challenge.token);
      setNotice({ tone: 'info', text: 'Fresh single-use verification token issued. Select Verify email to continue.' });
    } else {
      setNotice({ tone: 'info', text: 'A fresh verification message was sent to your email address.' });
    }
    await refresh();
  }

  async function handleIssueOtp() {
    const trimmedPhone = phone.trim();
    const isValidSynthetic = /^\+91000000[0-9]{4}$/.test(trimmedPhone);
    const isValidE164 = /^\+[1-9][0-9]{7,14}$/.test(trimmedPhone);
    if (!isValidSynthetic && !isValidE164) {
      setNotice({ tone: 'danger', text: 'Enter a valid international phone number in E.164 format (for example, +919876543210).' });
      return;
    }
    setBusy(true);
    setNotice(null);
    setVerificationUnavailable(null);
    const res = await apiPost<'auth/otp/issue', { code?: string; expiresAt?: number; delivery?: string }>('auth/otp/issue', {
      phone: trimmedPhone,
      purpose: 'REGISTRATION',
    });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 503 || res.error === 'VERIFICATION_UNAVAILABLE') {
        setVerificationUnavailable({
          channel: 'phone',
          message: 'Phone verification delivery is currently unavailable. Your phone number is preserved — no verification code was issued and your account stage did not change.',
        });
        return;
      }
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setOtpExpiresAt(res.data.expiresAt ?? null);
    if (res.data.code) {
      setOtpCode(res.data.code);
      setNotice({ tone: 'info', text: 'Simulated OTP issued locally (previous codes invalidated). Select Verify OTP.' });
    } else {
      setOtpCode('');
      setNotice({ tone: 'info', text: 'Verification code sent to your phone number (previous codes invalidated).' });
    }
  }

  async function handleVerifyOtp() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('auth/otp/verify', {
      phone: phone.trim(),
      purpose: 'REGISTRATION',
      code: otpCode.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setOtpCode('');
    setVerificationUnavailable(null);
    await refresh();
    router.replace('/signup?step=consent');
    setNotice({ tone: 'success', text: 'Mobile OTP verified. Complete the 18+ age gate and consent choices below.' });
  }

  async function handleConsent() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'auth/consent', { ageEligible?: boolean }>('auth/consent', {
      isAdultConfirmed,
      ageYears: Number(ageYears),
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: termsGranted },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: privacyGranted },
        { purpose: 'marketing', noticeVersion: '2026-12-v1', granted: marketingGranted },
      ],
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setVerificationUnavailable(null);
    await refresh();
    if (res.data.ageEligible) {
      setNotice({ tone: 'success', text: 'Verification complete! Taking you to onboarding…' });
      router.replace('/onboarding');
    } else {
      setNotice({ tone: 'warning', text: 'This pilot is strictly for adults aged 18 and over. Profile creation remains blocked.' });
    }
  }

  if (loading) {
    return (
      <div className="mf-card" style={{ maxWidth: 820, margin: '0 auto' }}>
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{copy.eyebrow}</p>
          <h1 className="mf-h1">{copy.title}</h1>
          <p className="mf-lead">{copy.lead}</p>
        </div>
        {!account && <Link href="/login" className="mf-btn mf-btn-secondary mf-btn-sm">{copy.alreadyAccount}</Link>}
      </div>

      <Stepper steps={copy.steps} currentIndex={currentStep} />

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {verificationUnavailable && (
        <section
          className="mf-card mf-stack-sm"
          role="alert"
          data-testid="verification-unavailable-state"
          style={{ borderColor: 'var(--mf-warning, #b45309)', marginBottom: '1rem' }}
        >
          <div className="mf-card-head">
            <h2 className="mf-h2" style={{ margin: 0 }}>Verification unavailable</h2>
            <Badge tone="warning">{verificationUnavailable.channel === 'phone' ? 'SMS' : 'Email'}</Badge>
          </div>
          <p className="mf-muted" style={{ margin: 0 }}>{verificationUnavailable.message}</p>
          <div className="mf-row mf-wrap" style={{ gap: '0.5rem' }}>
            <button
              type="button"
              className="mf-btn mf-btn-secondary mf-btn-sm"
              disabled={busy}
              onClick={() => {
                if (verificationUnavailable.channel === 'phone') void handleIssueOtp();
                else void handleResendEmailToken();
              }}
            >
              Retry
            </button>
            <Link href="/help" className="mf-btn mf-btn-ghost mf-btn-sm">
              Contact support
            </Link>
          </div>
        </section>
      )}

      {currentStep === 0 && (
        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <div className="mf-card-head">
              <h2 className="mf-h2" style={{ margin: 0 }}>{copy.ssoHeading}</h2>
              <Badge tone="info">OIDC PKCE</Badge>
            </div>
            <SocialAuthButtons mode="signup" />
          </section>

          <form className="mf-card mf-stack" onSubmit={handleRegister}>
            <div className="mf-card-head">
              <div>
                <h2 className="mf-h2">{copy.step1Title}</h2>
                <p className="mf-muted" style={{ margin: 0 }}>{copy.step1Sub}</p>
              </div>
              <Badge tone="info">Local Sandbox</Badge>
            </div>
            <div className="mf-grid-2">
              <Field htmlFor="reg-subject" label={copy.subjectLabel} hint={copy.subjectHint}>
                <input id="reg-subject" className="mf-input" value={subject} onChange={(e) => setSubject(e.target.value)} required />
              </Field>
              <Field htmlFor="reg-email" label={copy.emailLabel} hint={copy.emailHint}>
                <input id="reg-email" type="email" className="mf-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </Field>
            </div>
            <div className="mf-row">
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
                {busy ? copy.creating : copy.createBtn}
                <ArrowRight size={16} />
              </button>
            </div>
          </form>
        </div>
      )}

      {account && currentStep === 1 && (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <Mail size={20} color="var(--mf-primary)" />
              <div>
                <h2 className="mf-h2">{copy.step2Title}</h2>
                <p className="mf-muted" style={{ margin: 0 }}>{copy.pendingFor} <strong>{account.email}</strong></p>
              </div>
            </div>
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setShowChangeEmail((v) => !v)}>
              <RefreshCw size={14} /> {copy.changeEmail}
            </button>
          </div>

          {showChangeEmail && (
            <div className="mf-card-subtle mf-stack-sm">
              <Field htmlFor="change-email" label={copy.newEmailLabel} hint={copy.newEmailHint}>
                <div className="mf-row">
                  <input id="change-email" type="email" className="mf-input" style={{ flex: 1 }} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                  <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleChangeEmail}>
                    {copy.updateEmail}
                  </button>
                </div>
              </Field>
            </div>
          )}

          <Field htmlFor="email-token" label={copy.emailTokenLabel} hint={copy.emailTokenHint}>
            <input id="email-token" type="password" className="mf-input mf-mono" value={emailToken} onChange={(e) => setEmailToken(e.target.value)} />
          </Field>
          <div className="mf-row">
            <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !emailToken.trim()} onClick={handleVerifyEmail}>
              {copy.verifyEmail}
            </button>
            <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleResendEmailToken}>
              <RefreshCw size={14} /> {copy.resendToken}
            </button>
          </div>
        </div>
      )}

      {account && currentStep === 2 && (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <Smartphone size={20} color="var(--mf-primary)" />
              <div>
                <h2 className="mf-h2">{copy.step3Title}</h2>
                <p className="mf-muted" style={{ margin: 0 }}>{copy.step3Sub}</p>
              </div>
            </div>
            <Badge tone="success">{copy.emailVerified}</Badge>
          </div>

          <Field htmlFor="otp-phone" label={copy.phoneLabel} hint={copy.phoneHint}>
            <div className="mf-row">
              <input id="otp-phone" className="mf-input mf-mono" style={{ flex: 1 }} value={phone} onChange={(e) => setPhone(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleIssueOtp}>
                {otpExpiresAt ? copy.resendOtp : copy.sendOtp}
              </button>
            </div>
          </Field>

          <Field htmlFor="otp-code" label={copy.otpCodeLabel} hint={otpExpiresAt ? `Expires at ${new Date(otpExpiresAt).toLocaleTimeString()}` : copy.otpCodeHintDefault}>
            <div className="mf-row">
              <input id="otp-code" className="mf-input mf-mono" style={{ maxWidth: 200 }} value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="000000" />
              <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !otpCode.trim()} onClick={handleVerifyOtp}>
                {copy.verifyOtp}
              </button>
            </div>
          </Field>
        </div>
      )}

      {account && currentStep === 3 && (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <ShieldCheck size={20} color="var(--mf-primary)" />
              <div>
                <h2 className="mf-h2">{copy.step4Title}</h2>
                <p className="mf-muted" style={{ margin: 0 }}>{copy.step4Sub}</p>
              </div>
            </div>
            <Badge tone="success">{copy.contactsVerified}</Badge>
          </div>

          <div className="mf-grid-2">
            <Field htmlFor="age-years" label={copy.ageLabel} hint={copy.ageHint}>
              <input id="age-years" type="number" min={13} max={120} className="mf-input" value={ageYears} onChange={(e) => setAgeYears(Number(e.target.value))} />
            </Field>
          </div>

          <div className="mf-card-subtle mf-stack">
            <ToggleSwitch
              id="consent-adult"
              checked={isAdultConfirmed}
              onCheckedChange={setIsAdultConfirmed}
              label={copy.adultConfirm}
            />
            <ToggleSwitch
              id="consent-terms"
              checked={termsGranted}
              onCheckedChange={setTermsGranted}
              label={copy.acceptTerms}
              hint={copy.termsHint}
            />
            <ToggleSwitch
              id="consent-privacy"
              checked={privacyGranted}
              onCheckedChange={setPrivacyGranted}
              label={copy.acceptPrivacy}
              hint={copy.privacyHint}
            />
            <ToggleSwitch
              id="consent-marketing"
              checked={marketingGranted}
              onCheckedChange={setMarketingGranted}
              label={copy.optMarketing}
              hint={copy.marketingHint}
            />
          </div>

          <div className="mf-row">
            <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !termsGranted || !privacyGranted} onClick={handleConsent}>
              {copy.saveConsent}
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {account && currentStep === 4 && (
        <div className="mf-card mf-stack" style={{ textAlign: 'center', alignItems: 'center', padding: '2.25rem 1.5rem' }}>
          <CheckCircle2 size={44} color="var(--mf-primary)" />
          <h2 className="mf-h2">{copy.readyTitle}</h2>
          <p className="mf-lead">
            <strong>{account.email}</strong> passed email verification, mobile OTP, and 18+ consent. Continue to choose your film craft and reserve your unique handle.
          </p>
          <div className="mf-row" style={{ justifyContent: 'center' }}>
            <Link href="/onboarding" className="mf-btn mf-btn-primary">
              {copy.startOnboarding}
              <ArrowRight size={16} />
            </Link>
            <Link href="/profile/edit" className="mf-btn mf-btn-secondary">
              {copy.goProfile}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
