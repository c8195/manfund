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
        capabilities: [],
        isStaff: false,
      });
    }
    return states.get(accountId);
  }

  return {
    saveStep({ accountId, step, data = {} }) {
      for (const k of Object.keys(data)) {
        if (FORBIDDEN_FIELDS.has(k)) throw new Error('PRIVILEGE_ESCALATION_DENIED');
      }
      const s = getOrCreate(accountId);
      if (step === 'craft') s.craftId = String(data.craftId || '').trim() || null;
      else if (step === 'languages') s.languages = [...new Set((data.languages || []).map(String))];
      else if (step === 'goals') s.goals = [...new Set((data.goals || []).map(String))];
      if (!s.completedSteps.includes(step)) s.completedSteps.push(step);
      return this.resume({ accountId });
    },

    skipStep({ accountId, step }) {
      if (!SKIPPABLE.has(step)) throw new Error('STEP_NOT_SKIPPABLE');
      const s = getOrCreate(accountId);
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
        capabilities: [],
        isStaff: false,
      };
    },
  };
}
