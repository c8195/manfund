const SKIPPABLE = new Set(['languages', 'goals', 'credits', 'showreel', 'bio']);
const FORBIDDEN_FIELDS = new Set(['isStaff', 'role', 'capabilities', 'permissions', 'admin']);

/**
 * Multi-step onboarding wizard with skippable nonessential fields (MF-011).
 * Never grants staff capabilities from onboarding selections.
 */
export function createOnboardingWizard() {
  const states = new Map();

  function getOrCreate(accountId) {
    if (!accountId) throw new Error('ACCOUNT_REQUIRED');
    if (!states.has(accountId)) {
      states.set(accountId, {
        craftId: null,
        languages: [],
        goals: [],
        skippedSteps: [],
        completedSteps: [],
        creditsDecision: null,
        creditId: null,
        capabilities: [],
        isStaff: false,
      });
    }
    return states.get(accountId);
  }

  return {
    saveStep({ accountId, step, data = {} }) {
      if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('INVALID_STEP');
      for (const k of Object.keys(data)) {
        if (FORBIDDEN_FIELDS.has(k)) throw new Error('PRIVILEGE_ESCALATION_DENIED');
      }
      if (!['craft', 'languages', 'goals', 'credits'].includes(step)) throw new Error('INVALID_STEP');
      const s = getOrCreate(accountId);
      if (step === 'craft') s.craftId = String(data.craftId || '').trim() || null;
      else if (step === 'languages') s.languages = [...new Set((data.languages || []).map(String))];
      else if (step === 'goals') s.goals = [...new Set((data.goals || []).map(String))];
      else if (step === 'credits') {
        const decision = data.decision;
        const creditId = typeof data.creditId === 'string' && data.creditId.trim() ? data.creditId.trim() : null;
        if (decision !== 'RECORDED' || !creditId) throw new Error('CREDITS_DECISION_REQUIRED');
        s.creditsDecision = 'RECORDED';
        s.creditId = creditId;
      }
      s.skippedSteps = s.skippedSteps.filter(item => item !== step);
      if (!s.completedSteps.includes(step)) s.completedSteps.push(step);
      return this.resume({ accountId });
    },

    skipStep({ accountId, step, data = {} }) {
      if (data && (Array.isArray(data) || typeof data !== 'object')) throw new Error('INVALID_STEP');
      for (const k of Object.keys(data || {})) {
        if (FORBIDDEN_FIELDS.has(k)) throw new Error('PRIVILEGE_ESCALATION_DENIED');
      }
      if (!SKIPPABLE.has(step)) throw new Error('STEP_NOT_SKIPPABLE');
      const s = getOrCreate(accountId);
      if (step === 'credits') {
        if (data?.decision !== undefined && data.decision !== 'ADD_LATER') {
          throw new Error('INVALID_STEP');
        }
        s.creditsDecision = 'ADD_LATER';
        s.creditId = null;
      }
      s.completedSteps = s.completedSteps.filter(item => item !== step);
      if (!s.skippedSteps.includes(step)) s.skippedSteps.push(step);
      return this.resume({ accountId });
    },

    resume({ accountId }) {
      const s = getOrCreate(accountId);
      return {
        craftId: s.craftId,
        languages: [...s.languages],
        goals: [...s.goals],
        skippedSteps: [...s.skippedSteps],
        completedSteps: [...s.completedSteps],
        creditsDecision: s.creditsDecision,
        creditId: s.creditId,
        capabilities: [],
        isStaff: false,
      };
    },
  };
}
