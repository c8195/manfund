const catalog = {
  en: {
    'form.applicantName': 'Applicant name',
    'form.craft': 'Craft',
    'error.invalidDate': 'Enter a valid date.',
    'status.ready': 'Ready',
    'status.unavailable': 'Unavailable',
  },
  te: {
    'form.applicantName': 'దరఖాస్తుదారు పేరు',
    'form.craft': 'విభాగం',
    'error.invalidDate': 'సరైన తేదీని నమోదు చేయండి.',
    'status.ready': 'సిద్ధంగా ఉంది',
    'status.unavailable': 'అందుబాటులో లేదు',
  },
  hi: {
    'form.applicantName': 'आवेदक का नाम',
    'form.craft': 'कौशल विभाग',
    'error.invalidDate': 'सही तिथि दर्ज करें।',
    'status.ready': 'तैयार',
    'status.unavailable': 'उपलब्ध नहीं',
  },
  ta: {
    'form.applicantName': 'விண்ணப்பதாரர் பெயர்',
    'form.craft': 'கலைப் பிரிவு',
    'error.invalidDate': 'சரியான தேதியை உள்ளிடவும்.',
    'status.ready': 'தயார்',
    'status.unavailable': 'கிடைக்கவில்லை',
  },
};

export const supportedUiLocales = ['en', 'te', 'hi', 'ta'];

export function translate(uiLocale, key) {
  const locale = supportedUiLocales.includes(uiLocale) ? uiLocale : 'en';
  return catalog[locale][key] ?? catalog.en[key] ?? key;
}

export function formatUtcDate(isoDate, uiLocale) {
  const localeMap = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN', ta: 'ta-IN' };
  const tag = localeMap[uiLocale] ?? 'en-IN';
  return new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(isoDate));
}

export class CraftTaxonomy {
  constructor(revision = 1) {
    this.revision = revision;
    this.nodes = new Map();
  }
  upsertNode(id, labels, aliases = []) {
    this.nodes.set(id, { id, labels: { ...labels }, aliases: [...aliases], revision: this.revision });
  }
  renameLabel(id, uiLocale, newLabel) {
    const node = this.nodes.get(id);
    if (!node) throw new Error('Unknown taxonomy node: ' + id);
    this.revision += 1;
    node.labels[uiLocale] = newLabel;
    node.revision = this.revision;
    return node;
  }
  getLabel(id, uiLocale) {
    const node = this.nodes.get(id);
    if (!node) return id;
    return node.labels[uiLocale] ?? node.labels.en ?? id;
  }
  createSubmission({ uiLocale, profileLanguages, dialogueLanguages, craftIds, applicantName }) {
    return {
      uiLocale,
      profileLanguages: [...new Set(profileLanguages)],
      dialogueLanguages: [...new Set(dialogueLanguages)],
      craftIds: [...craftIds],
      catalogueRevision: this.revision,
      applicantName: String(applicantName).normalize('NFC'),
    };
  }
}
