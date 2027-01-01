import { randomUUID } from 'node:crypto';
import { getCraftById } from '../profile/craft-schemas.mjs';

export const PROJECT_TYPES = ['film', 'music', 'short', 'reels', 'series'];
export const ENGAGEMENT_TYPES = ['EMPLOYEE', 'CONTRACT', 'FREELANCE', 'INTERNSHIP', 'VOLUNTEER'];
export const PAY_STATUSES = ['PAID', 'UNPAID'];
export const PAY_BASES = ['HOUR', 'DAY', 'WEEK', 'MONTH', 'PROJECT'];
export const OPPORTUNITY_STATUSES = ['DRAFT', 'REVIEW', 'PUBLISHED', 'PAUSED', 'CLOSED'];
export const EVIDENCE_STATUSES = ['PENDING', 'SUBMITTED', 'CORRECTION', 'APPROVED', 'WITHDRAWN', 'REJECTED', 'APPEAL'];

const ALLOWED_TRANSITIONS = {
  DRAFT: new Set(['REVIEW']),
  REVIEW: new Set(['DRAFT', 'PUBLISHED']),
  PUBLISHED: new Set(['PAUSED', 'CLOSED']),
  PAUSED: new Set(['PUBLISHED', 'CLOSED']),
  CLOSED: new Set([]),
};

const BASIS_LABEL = {
  HOUR: 'per hour',
  DAY: 'per day',
  WEEK: 'per week',
  MONTH: 'per month',
  PROJECT: 'per project',
};

const CURRENCY_SYMBOL = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };

/**
 * Validates structured compensation & explicit paid/unpaid/internship/volunteer labels (MF-081/082).
 */
export function validateCompensation({
  engagementType = 'FREELANCE',
  payStatus = 'PAID',
  currency = 'INR',
  amountMin = null,
  amountMax = null,
  payBasis = null,
  compensationPeriod = null,
  expensesNote = '',
} = {}) {
  const eng = String(engagementType).toUpperCase();
  const pay = String(payStatus).toUpperCase();
  if (!ENGAGEMENT_TYPES.includes(eng)) throw new Error('INVALID_ENGAGEMENT_TYPE');
  if (!PAY_STATUSES.includes(pay)) throw new Error('INVALID_PAY_STATUS');

  if (pay === 'UNPAID') {
    return {
      engagementType: eng,
      payStatus: pay,
      currency: null,
      amountMin: null,
      amountMax: null,
      payBasis: null,
      compensationPeriod: compensationPeriod ? String(compensationPeriod).trim() : null,
      expensesNote: String(expensesNote ?? '').trim(),
      explicitLabel: `UNPAID · ${eng}`,
    };
  }

  const cur = String(currency ?? 'INR').toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) throw new Error('INVALID_CURRENCY');
  const min = Number(amountMin);
  const max = Number(amountMax);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < 0) {
    throw new Error('INVALID_COMPENSATION_AMOUNT');
  }
  if (min > max) throw new Error('INVERTED_COMPENSATION_RANGE');
  const basis = String(payBasis ?? '').toUpperCase();
  if (!PAY_BASES.includes(basis)) throw new Error('PAY_BASIS_REQUIRED');

  const period = compensationPeriod ? String(compensationPeriod).trim() : '';
  if (eng === 'INTERNSHIP' && !period) {
    throw new Error('COMPENSATION_PERIOD_REQUIRED');
  }

  return {
    engagementType: eng,
    payStatus: pay,
    currency: cur,
    amountMin: min,
    amountMax: max,
    payBasis: basis,
    compensationPeriod: period || null,
    expensesNote: String(expensesNote ?? '').trim(),
    explicitLabel: `PAID · ${eng}`,
  };
}

export function formatCompensationLabel(comp, negotiatedAmount = null) {
  if (!comp || comp.payStatus === 'UNPAID') {
    return comp?.explicitLabel || 'UNPAID';
  }
  const sym = CURRENCY_SYMBOL[comp.currency] ?? `${comp.currency} `;
  const fmt = n => new Intl.NumberFormat('en-IN').format(n);
  const range = comp.amountMin === comp.amountMax
    ? `${sym}${fmt(comp.amountMin)} ${BASIS_LABEL[comp.payBasis]}`
    : `${sym}${fmt(comp.amountMin)}–${fmt(comp.amountMax)} ${BASIS_LABEL[comp.payBasis]}`;
  if (negotiatedAmount !== null && negotiatedAmount !== undefined && Number.isFinite(Number(negotiatedAmount))) {
    return `${range} (Negotiated: ${sym}${fmt(Number(negotiatedAmount))})`;
  }
  return range;
}

/**
 * In-memory B05 domain model for verified projects, episodes (series-only),
 * role-call lifecycle state machine, and draft preservation (MF-079/080/081/082/120).
 */
export function createProjectManager() {
  const projects = new Map();
  const episodes = new Map();
  const opportunities = new Map();
  const versions = [];
  const drafts = new Map();

  return {
    createProject({ ownerId, title, format, region, primaryLanguage, summary = '' }) {
      if (!ownerId) throw new Error('OWNER_REQUIRED');
      const cleanTitle = String(title ?? '').trim();
      if (!cleanTitle) throw new Error('PROJECT_TITLE_REQUIRED');
      const cleanFormat = String(format ?? '').toLowerCase();
      if (!PROJECT_TYPES.includes(cleanFormat)) throw new Error('INVALID_PROJECT_FORMAT');
      const project = {
        id: randomUUID(),
        ownerId,
        title: cleanTitle,
        format: cleanFormat,
        region: String(region ?? '').trim() || 'Hyderabad',
        primaryLanguage: String(primaryLanguage ?? '').trim().toLowerCase() || 'telugu',
        summary: String(summary ?? '').trim(),
        publisherVerified: false,
        photoIdLiveMatch: false,
        evidenceStatus: 'PENDING',
        evidenceNote: '',
        evidenceRef: null,
        requiresVault: false,
        version: 1,
      };
      projects.set(project.id, project);
      return { ...project };
    },

    setProjectVerification({ projectId, publisherVerified, photoIdLiveMatch, evidenceStatus, evidenceRef, evidenceNote = '', reviewerRole }) {
      if (reviewerRole !== 'TRUST_OFFICER' && reviewerRole !== 'ADMIN') {
        throw new Error('REVIEWER_AUTHORITY_REQUIRED');
      }
      const nextEv = String(evidenceStatus);
      if (!EVIDENCE_STATUSES.includes(nextEv)) {
        throw new Error('INVALID_EVIDENCE_STATUS');
      }
      const p = projects.get(projectId);
      if (!p) throw new Error('PROJECT_NOT_FOUND');
      p.publisherVerified = Boolean(publisherVerified);
      p.photoIdLiveMatch = Boolean(photoIdLiveMatch);
      p.evidenceStatus = nextEv;
      p.evidenceNote = String(evidenceNote ?? '').trim();
      p.evidenceRef = evidenceRef ?? p.evidenceRef;
      p.version += 1;
      return { ...p };
    },

    submitProjectVerification({ ownerId, projectId, expectedVersion, action = 'SUBMIT', note = '' }) {
      const p = projects.get(projectId);
      if (!p) throw new Error('PROJECT_NOT_FOUND');
      if (p.ownerId !== ownerId) throw new Error('FORBIDDEN');
      if (expectedVersion !== undefined && Number(expectedVersion) !== p.version) {
        throw new Error('VERSION_CONFLICT');
      }
      const act = String(action).toUpperCase();
      const cleanNote = String(note ?? '').trim();
      if (act === 'SUBMIT') {
        if (p.evidenceStatus !== 'PENDING' && p.evidenceStatus !== 'CORRECTION') {
          throw new Error('INVALID_VERIFICATION_TRANSITION');
        }
        p.evidenceStatus = 'SUBMITTED';
      } else if (act === 'APPEAL') {
        if (p.evidenceStatus !== 'REJECTED') {
          throw new Error('INVALID_VERIFICATION_TRANSITION');
        }
        if (cleanNote.length < 5) throw new Error('APPEAL_REASON_REQUIRED');
        p.evidenceStatus = 'APPEAL';
      } else {
        throw new Error('INVALID_VERIFICATION_ACTION');
      }
      p.evidenceNote = cleanNote;
      p.version += 1;
      return { ...p };
    },

    addEpisode({ ownerId, projectId, episodeNumber, title }) {
      const p = projects.get(projectId);
      if (!p) throw new Error('PROJECT_NOT_FOUND');
      if (p.ownerId !== ownerId) throw new Error('FORBIDDEN');
      if (p.format !== 'series') throw new Error('EPISODES_SERIES_ONLY');
      const epNum = Number(episodeNumber);
      if (!Number.isInteger(epNum) || epNum < 1) throw new Error('INVALID_EPISODE_NUMBER');
      const ep = { id: randomUUID(), projectId, episodeNumber: epNum, title: String(title ?? '').trim() || `Episode ${epNum}` };
      episodes.set(ep.id, ep);
      return { ...ep };
    },

    createOpportunity({
      ownerId, projectId, department, craftId, title, duties = '', language, region,
      engagementType, payStatus, currency, amountMin, amountMax, payBasis, compensationPeriod, expensesNote,
    }) {
      const p = projects.get(projectId);
      if (!p) throw new Error('PROJECT_NOT_FOUND');
      if (p.ownerId !== ownerId) throw new Error('FORBIDDEN');
      if (!getCraftById(craftId)) throw new Error('INVALID_CRAFT_ID');
      const compensation = validateCompensation({
        engagementType, payStatus, currency, amountMin, amountMax, payBasis, compensationPeriod, expensesNote,
      });
      const opp = {
        id: randomUUID(),
        projectId,
        ownerId,
        department: String(department ?? getCraftById(craftId).department),
        craftId,
        title: String(title ?? '').trim(),
        duties: String(duties ?? '').trim(),
        language: String(language ?? p.primaryLanguage).trim().toLowerCase(),
        region: String(region ?? p.region).trim(),
        ...compensation,
        status: 'DRAFT',
        version: 1,
        requiresVault: false,
      };
      if (!opp.title) throw new Error('OPPORTUNITY_TITLE_REQUIRED');
      opportunities.set(opp.id, opp);
      return { ...opp };
    },

    transitionOpportunity({ ownerId, opportunityId, nextStatus, expectedVersion }) {
      const opp = opportunities.get(opportunityId);
      if (!opp) throw new Error('OPPORTUNITY_NOT_FOUND');
      if (opp.ownerId !== ownerId) throw new Error('FORBIDDEN');
      if (expectedVersion !== undefined && Number(expectedVersion) !== opp.version) {
        throw new Error('VERSION_CONFLICT');
      }
      const target = String(nextStatus ?? '').toUpperCase();
      if (!ALLOWED_TRANSITIONS[opp.status]?.has(target)) {
        throw new Error('INVALID_TRANSITION');
      }
      if (target === 'PUBLISHED') {
        const p = projects.get(opp.projectId);
        if (!p.publisherVerified || !p.photoIdLiveMatch) {
          throw new Error('PUBLISHER_VERIFICATION_REQUIRED');
        }
        if (p.evidenceStatus !== 'APPROVED') {
          throw new Error('PROJECT_EVIDENCE_REQUIRED');
        }
      }
      opp.status = target;
      opp.version += 1;
      versions.push({ opportunityId: opp.id, version: opp.version, status: opp.status, snapshot: { ...opp } });
      return { ...opp };
    },

    saveApplicationDraft({ applicantId, opportunityId, coverNote = '' }) {
      const opp = opportunities.get(opportunityId);
      if (!opp) throw new Error('OPPORTUNITY_NOT_FOUND');
      const draft = { id: randomUUID(), applicantId, opportunityId, coverNote: String(coverNote), status: 'DRAFT' };
      drafts.set(draft.id, draft);
      return { ...draft };
    },

    getApplicationDraft({ applicantId, draftId }) {
      const d = drafts.get(draftId);
      if (!d || d.applicantId !== applicantId) throw new Error('FORBIDDEN');
      return { ...d };
    },

    submitApplicationDraft({ applicantId, draftId }) {
      const d = drafts.get(draftId);
      if (!d || d.applicantId !== applicantId) throw new Error('FORBIDDEN');
      const opp = opportunities.get(d.opportunityId);
      if (!opp || opp.status !== 'PUBLISHED') {
        throw new Error('OPPORTUNITY_NOT_OPEN');
      }
      d.status = 'SUBMITTED';
      return { ...d };
    },
  };
}
