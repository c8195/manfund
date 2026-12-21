'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type Locale = 'en' | 'te' | 'hi';

type Dict = Record<string, string>;

const STRINGS: Record<Locale, Dict> = {
  en: {
    brand: 'MAN-FUND',
    sandboxBanner: 'Local synthetic sandbox · Fictional data only · HttpOnly cookie session · Live providers disabled',
    navHome: 'Home',
    navOnboarding: 'Onboarding',
    navProfile: 'Profile',
    navPortfolio: 'Portfolio',
    navSecurity: 'Security',
    navHelp: 'Help',
    navSafety: 'Safety',
    navProjects: 'Projects',
    navOpportunities: 'Role Calls',
    navSearch: 'Search',
    navAssessments: 'Assessments',
    navApplications: 'Applications',
    navVault: 'Vault',
    navAlerts: 'Alerts',
    navSignIn: 'Sign in',
    navSignUp: 'Create account',
    navSignOut: 'Sign out',
    navStudio: 'Dev hub',
    langLabel: 'Language',
    skipToContent: 'Skip to main content',
    sessionActive: 'Signed in',
    sessionPending: 'Verification pending',
  },
  te: {
    brand: 'MAN-FUND',
    sandboxBanner: 'స్థానిక సింథటిక్ సాండ్‌బాక్స్ · కల్పిత డేటా మాత్రమే · HttpOnly కుకీ సెషన్ · లైవ్ సర్వీసులు ఆపివేయబడ్డాయి',
    navHome: 'హోమ్',
    navOnboarding: 'ఆన్‌బోర్డింగ్',
    navProfile: 'ప్రొఫైల్',
    navPortfolio: 'పోర్ట్‌ఫోలియో',
    navSecurity: 'భద్రత',
    navHelp: 'సహాయం',
    navSafety: 'రక్షణ',
    navProjects: 'ప్రాజెక్ట్స్',
    navOpportunities: 'రోల్ కాల్స్',
    navSearch: 'వెతకండి',
    navAssessments: 'మూల్యాంకనాలు',
    navApplications: 'దరఖాస్తులు',
    navVault: 'వాల్ట్',
    navAlerts: 'అలర్ట్స్',
    navSignIn: 'సైన్ ఇన్',
    navSignUp: 'ఖాతా సృష్టించండి',
    navSignOut: 'సైన్ అవుట్',
    navStudio: 'డెవ్ హబ్',
    langLabel: 'భాష',
    skipToContent: 'ప్రధాన కంటెంట్‌కు వెళ్ళండి',
    sessionActive: 'సైన్ ఇన్ అయింది',
    sessionPending: 'ధృవీకరణ పెండింగ్‌లో ఉంది',
  },
  hi: {
    brand: 'MAN-FUND',
    sandboxBanner: 'स्थानीय सिंथेटिक सैंडबॉक्स · केवल काल्पनिक डेटा · HttpOnly कुकी सत्र · लाइव सेवाएँ बंद',
    navHome: 'होम',
    navOnboarding: 'ऑनबोर्डिंग',
    navProfile: 'प्रोफ़ाइल',
    navPortfolio: 'पोर्टफोलियो',
    navSecurity: 'सुरक्षा',
    navHelp: 'सहायता',
    navSafety: 'संरक्षण',
    navProjects: 'प्रोजेक्ट्स',
    navOpportunities: 'रोल कॉल्स',
    navSearch: 'खोजें',
    navAssessments: 'मूल्यांकन',
    navApplications: 'आवेदन',
    navVault: 'वॉल्ट',
    navAlerts: 'अलर्ट',
    navSignIn: 'साइन इन',
    navSignUp: 'खाता बनाएँ',
    navSignOut: 'साइन आउट',
    navStudio: 'डेव हब',
    langLabel: 'भाषा',
    skipToContent: 'मुख्य सामग्री पर जाएँ',
    sessionActive: 'साइन इन है',
    sessionPending: 'सत्यापन लंबित',
  },
};

type I18nValue = {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: string) => string;
};

const I18nContext = createContext<I18nValue>({
  locale: 'en',
  setLocale: () => {},
  t: (k) => STRINGS.en[k] ?? k,
});

function readCookieLocale(): Locale {
  if (typeof document === 'undefined') return 'en';
  const params = new URLSearchParams(window.location.search);
  const qp = params.get('lang');
  if (qp === 'te' || qp === 'hi' || qp === 'en') return qp;
  const match = /(?:^|;\s*)mf_lang=(en|te|hi)/.exec(document.cookie);
  return (match?.[1] as Locale) ?? 'en';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');

  useEffect(() => {
    const initial = readCookieLocale();
    setLocaleState(initial);
    document.documentElement.lang = initial;
  }, []);

  function setLocale(next: Locale) {
    setLocaleState(next);
    document.documentElement.lang = next;
    document.cookie = `mf_lang=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }

  return (
    <I18nContext.Provider value={{ locale, setLocale, t: (k) => STRINGS[locale][k] ?? STRINGS.en[k] ?? k }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
