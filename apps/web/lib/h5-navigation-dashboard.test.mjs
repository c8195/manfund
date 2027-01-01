import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PALETTE_COMMANDS,
  filterCommands,
  isEditableTarget,
} from './commands.ts';
import {
  TOUR_RESTART_EVENT,
  TOUR_STEPS,
  TOUR_STORAGE_PREFIX,
  createDefaultTourState,
  getTourStorageKey,
  readTourState,
  restartTourState,
  writeTourState,
} from './onboarding-tour.ts';
import {
  DASHBOARD_LAYOUT_STORAGE_PREFIX,
  DEFAULT_DASHBOARD_WIDGETS,
  getDashboardLayoutStorageKey,
  moveWidget,
  readDashboardLayout,
  reorderWidgets,
  toggleWidgetVisibility,
  writeDashboardLayout,
} from './dashboard-layout.ts';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

// --- commands.ts tests ---

test('PALETTE_COMMANDS covers core routes, search, theme, locale, shortcuts, and tour restart across all 4 locales', () => {
  assert.ok(PALETTE_COMMANDS.length >= 15);
  const ids = new Set();
  for (const cmd of PALETTE_COMMANDS) {
    assert.ok(!ids.has(cmd.id), `duplicate command id ${cmd.id}`);
    ids.add(cmd.id);
    for (const loc of ['en', 'hi', 'te', 'ta']) {
      assert.ok(cmd.labels[loc] && cmd.labels[loc].trim().length > 0, `missing label ${loc} for ${cmd.id}`);
      assert.ok(cmd.descriptions[loc] && cmd.descriptions[loc].trim().length > 0, `missing desc ${loc} for ${cmd.id}`);
    }
  }

  assert.ok(PALETTE_COMMANDS.some((c) => c.action.kind === 'navigate' && c.action.href === '/search?tab=creators'));
  assert.ok(PALETTE_COMMANDS.some((c) => c.action.kind === 'theme-cycle'));
  assert.ok(PALETTE_COMMANDS.some((c) => c.action.kind === 'locale' && c.action.locale === 'ta'));
  assert.ok(PALETTE_COMMANDS.some((c) => c.action.kind === 'restart-tour'));
  assert.ok(PALETTE_COMMANDS.some((c) => c.action.kind === 'shortcuts'));
});

test('filterCommands filters by readiness and multi-token localized/keyword queries', () => {
  const guestCommands = filterCommands(PALETTE_COMMANDS, '', false);
  const readyCommands = filterCommands(PALETTE_COMMANDS, '', true);
  assert.ok(readyCommands.length > guestCommands.length);
  assert.equal(guestCommands.some((c) => c.id === 'nav-vault'), false);
  assert.equal(readyCommands.some((c) => c.id === 'nav-vault'), true);

  const searchCreators = filterCommands(PALETTE_COMMANDS, 'creators directory', true);
  assert.ok(searchCreators.some((c) => c.id === 'search-creators'));

  const darkCmds = filterCommands(PALETTE_COMMANDS, 'dark', false);
  assert.ok(darkCmds.some((c) => c.id === 'theme-dark'));
  assert.ok(darkCmds.some((c) => c.id === 'theme-cycle'));

  // Localized query support (Hindi / Telugu / Tamil)
  const hiTheme = filterCommands(PALETTE_COMMANDS, 'डार्क', false);
  assert.ok(hiTheme.some((c) => c.id === 'theme-dark'));

  const teLang = filterCommands(PALETTE_COMMANDS, 'తెలుగు', false);
  assert.ok(teLang.some((c) => c.id === 'locale-te'));

  const empty = filterCommands(PALETTE_COMMANDS, 'xyznonexistenttoken123', true);
  assert.deepEqual(empty, []);
});

test('isEditableTarget detects input, textarea, select, contentEditable, and textbox roles safely', () => {
  assert.equal(isEditableTarget(null), false);
  assert.equal(isEditableTarget(undefined), false);
  assert.equal(isEditableTarget({ tagName: 'DIV' }), false);
  assert.equal(isEditableTarget({ tagName: 'BUTTON' }), false);

  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableTarget({ tagName: 'textarea' }), true);
  assert.equal(isEditableTarget({ tagName: 'Select' }), true);
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(
    isEditableTarget({
      tagName: 'DIV',
      getAttribute: (name) => (name === 'contenteditable' ? 'true' : null),
    }),
    true,
  );
  assert.equal(
    isEditableTarget({
      tagName: 'DIV',
      getAttribute: (name) => (name === 'contenteditable' ? '' : null),
    }),
    true,
  );
  assert.equal(
    isEditableTarget({
      tagName: 'DIV',
      getAttribute: (name) => (name === 'role' ? 'textbox' : null),
    }),
    true,
  );
  assert.equal(
    isEditableTarget({
      tagName: 'DIV',
      getAttribute: (name) => (name === 'role' ? 'searchbox' : null),
    }),
    true,
  );
});

// --- onboarding-tour.ts tests ---

test('TOUR_STEPS has complete 4-locale copy and storage helpers isolate per account', () => {
  assert.equal(TOUR_RESTART_EVENT, 'mf-restart-tour');
  assert.equal(TOUR_STORAGE_PREFIX, 'mf_onboarding_tour:');
  assert.ok(TOUR_STEPS.length >= 4);

  for (const step of TOUR_STEPS) {
    for (const loc of ['en', 'hi', 'te', 'ta']) {
      assert.ok(step.titles[loc].trim().length > 0);
      assert.ok(step.bodies[loc].trim().length > 0);
      assert.ok(step.ctaLabels[loc].trim().length > 0);
    }
  }

  assert.equal(getTourStorageKey('acct-1'), 'mf_onboarding_tour:acct-1');
  assert.equal(getTourStorageKey(''), 'mf_onboarding_tour:anon');

  const storage = createMemoryStorage();
  const initial = readTourState('acct-1', storage);
  assert.deepEqual(initial, createDefaultTourState(true));

  const updated = writeTourState(
    'acct-1',
    {
      currentStepIndex: 99,
      dismissed: true,
      active: false,
      completedChecklistIds: ['profile', 'profile', 'search'],
      updatedAt: 12345,
    },
    storage,
  );
  assert.equal(updated.currentStepIndex, TOUR_STEPS.length - 1);
  assert.equal(updated.dismissed, true);
  assert.equal(updated.active, false);
  assert.deepEqual(updated.completedChecklistIds, ['profile', 'search']);

  // Other account remains isolated
  const acct2 = readTourState('acct-2', storage);
  assert.equal(acct2.dismissed, false);
  assert.equal(acct2.currentStepIndex, 0);

  // Restart resets step & active flag while preserving checklist IDs
  const restarted = restartTourState('acct-1', storage);
  assert.equal(restarted.active, true);
  assert.equal(restarted.dismissed, false);
  assert.equal(restarted.currentStepIndex, 0);
  assert.equal(restarted.completedAt, null);
  assert.deepEqual(restarted.completedChecklistIds, ['profile', 'search']);

  // Corrupt storage falls back cleanly
  storage.setItem(getTourStorageKey('acct-bad'), '{broken-json');
  assert.equal(readTourState('acct-bad', storage).active, true);
});

// --- dashboard-layout.ts tests ---

test('dashboard-layout helpers move, reorder, toggle visibility, and persist per accountId', () => {
  assert.equal(DASHBOARD_LAYOUT_STORAGE_PREFIX, 'mf_dashboard_layout:');
  assert.deepEqual(DEFAULT_DASHBOARD_WIDGETS, [
    'activation-checklist',
    'live-role-calls',
    'community-creators',
  ]);
  assert.equal(getDashboardLayoutStorageKey('acc-42'), 'mf_dashboard_layout:acc-42');

  // moveWidget up/down with boundary clamping
  assert.deepEqual(moveWidget(DEFAULT_DASHBOARD_WIDGETS, 'activation-checklist', 'up'), [
    'activation-checklist',
    'live-role-calls',
    'community-creators',
  ]);
  assert.deepEqual(moveWidget(DEFAULT_DASHBOARD_WIDGETS, 'activation-checklist', 'down'), [
    'live-role-calls',
    'activation-checklist',
    'community-creators',
  ]);
  assert.deepEqual(moveWidget(DEFAULT_DASHBOARD_WIDGETS, 'community-creators', 'up'), [
    'activation-checklist',
    'community-creators',
    'live-role-calls',
  ]);
  assert.deepEqual(moveWidget(DEFAULT_DASHBOARD_WIDGETS, 'community-creators', 'down'), [
    'activation-checklist',
    'live-role-calls',
    'community-creators',
  ]);

  // reorderWidgets drag-and-drop
  assert.deepEqual(
    reorderWidgets(DEFAULT_DASHBOARD_WIDGETS, 'community-creators', 'activation-checklist'),
    ['community-creators', 'activation-checklist', 'live-role-calls'],
  );
  assert.deepEqual(
    reorderWidgets(DEFAULT_DASHBOARD_WIDGETS, 'activation-checklist', 'community-creators'),
    ['live-role-calls', 'community-creators', 'activation-checklist'],
  );
  assert.deepEqual(
    reorderWidgets(DEFAULT_DASHBOARD_WIDGETS, 'live-role-calls', 'live-role-calls'),
    ['activation-checklist', 'live-role-calls', 'community-creators'],
  );

  // toggleWidgetVisibility
  const hidden1 = toggleWidgetVisibility([], 'live-role-calls');
  assert.deepEqual(hidden1, ['live-role-calls']);
  const hidden2 = toggleWidgetVisibility(hidden1, 'live-role-calls');
  assert.deepEqual(hidden2, []);

  // Persistence & normalization per accountId
  const storage = createMemoryStorage();
  writeDashboardLayout(
    'acc-A',
    {
      order: ['community-creators', 'activation-checklist', 'live-role-calls'],
      hiddenIds: ['live-role-calls'],
    },
    storage,
  );
  const loadedA = readDashboardLayout('acc-A', storage);
  assert.deepEqual(loadedA, {
    order: ['community-creators', 'activation-checklist', 'live-role-calls'],
    hiddenIds: ['live-role-calls'],
  });
  const loadedB = readDashboardLayout('acc-B', storage);
  assert.deepEqual(loadedB, {
    order: ['activation-checklist', 'live-role-calls', 'community-creators'],
    hiddenIds: [],
  });

  // Invalid/partial data normalizes safely
  storage.setItem(
    getDashboardLayoutStorageKey('acc-corrupt'),
    JSON.stringify({ order: ['live-role-calls', 'unknown-widget'], hiddenIds: ['bad-id', 'community-creators'] }),
  );
  assert.deepEqual(readDashboardLayout('acc-corrupt', storage), {
    order: ['live-role-calls', 'activation-checklist', 'community-creators'],
    hiddenIds: ['community-creators'],
  });
});
