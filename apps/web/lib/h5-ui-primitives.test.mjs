import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  nextThemeMode,
  parseThemeMode,
  resolveTheme,
} from './theme.ts';
import {
  DEFAULT_ACTION_TOAST_DURATION_MS,
  DEFAULT_TOAST_DURATION_MS,
  MAX_VISIBLE_TOASTS,
  clearToasts,
  dismissToast,
  enqueueToast,
  resolveToastDuration,
} from './toast-queue.ts';
import {
  formatLocaleCurrency,
  formatLocaleDate,
  formatLocaleDateTime,
  formatLocaleNumber,
  formatPayRange,
} from './format-locale.ts';

// --- theme.ts tests ---

test('theme helpers parse, resolve, and cycle modes consistently', () => {
  assert.equal(THEME_STORAGE_KEY, 'mf_theme');

  assert.equal(parseThemeMode('light'), 'light');
  assert.equal(parseThemeMode(' DARK '), 'dark');
  assert.equal(parseThemeMode('system'), 'system');
  assert.equal(parseThemeMode('sepia'), 'system');
  assert.equal(parseThemeMode(null), 'system');
  assert.equal(parseThemeMode(42), 'system');

  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');

  assert.equal(nextThemeMode('system'), 'light');
  assert.equal(nextThemeMode('light'), 'dark');
  assert.equal(nextThemeMode('dark'), 'system');
});

test('THEME_INIT_SCRIPT is static, CSP-safe, and initializes documentElement theme', () => {
  assert.equal(THEME_INIT_SCRIPT.includes('<'), false);
  assert.equal(THEME_INIT_SCRIPT.includes('&'), false);
  assert.equal(THEME_INIT_SCRIPT.includes('${'), false);

  function runInitScript({ stored, systemDark, throwStorage = false }) {
    const htmlEl = { dataset: {}, style: {} };
    const sandbox = {
      document: { documentElement: htmlEl },
      window: {
        localStorage: {
          getItem(key) {
            assert.equal(key, 'mf_theme');
            if (throwStorage) throw new Error('storage blocked');
            return stored;
          },
        },
        matchMedia(query) {
          assert.equal(query, '(prefers-color-scheme: dark)');
          return { matches: systemDark };
        },
      },
    };
    vm.runInNewContext(THEME_INIT_SCRIPT, sandbox);
    return htmlEl;
  }

  const darkFromStorage = runInitScript({ stored: 'dark', systemDark: false });
  assert.equal(darkFromStorage.dataset.theme, 'dark');
  assert.equal(darkFromStorage.style.colorScheme, 'dark');

  const lightFromStorage = runInitScript({ stored: 'light', systemDark: true });
  assert.equal(lightFromStorage.dataset.theme, 'light');
  assert.equal(lightFromStorage.style.colorScheme, 'light');

  const systemDarkResult = runInitScript({ stored: 'system', systemDark: true });
  assert.equal(systemDarkResult.dataset.theme, 'dark');
  assert.equal(systemDarkResult.style.colorScheme, 'dark');

  const fallbackOnStorageError = runInitScript({
    stored: 'dark',
    systemDark: true,
    throwStorage: true,
  });
  assert.equal(fallbackOnStorageError.dataset.theme, 'dark');
  assert.equal(fallbackOnStorageError.style.colorScheme, 'dark');
});

// --- toast-queue.ts tests ---

test('toast queue resolves default durations and bounds active toasts to MAX_VISIBLE_TOASTS', () => {
  assert.equal(MAX_VISIBLE_TOASTS, 4);
  assert.equal(DEFAULT_TOAST_DURATION_MS, 4500);
  assert.equal(DEFAULT_ACTION_TOAST_DURATION_MS, 7000);

  assert.equal(resolveToastDuration({}), 4500);
  assert.equal(
    resolveToastDuration({ action: { label: 'Undo', onClick: () => {} } }),
    7000,
  );
  assert.equal(resolveToastDuration({ durationMs: 0 }), 0);
  assert.equal(resolveToastDuration({ durationMs: -5 }), 4500);

  let queue = [];
  for (let i = 1; i <= 6; i += 1) {
    queue = enqueueToast(queue, {
      id: `t-${i}`,
      title: `Toast ${i}`,
      tone: i % 2 === 0 ? 'success' : 'info',
      createdAt: 1000 + i,
    }).queue;
  }

  assert.equal(queue.length, 4);
  assert.deepEqual(
    queue.map((t) => t.id),
    ['t-3', 't-4', 't-5', 't-6'],
  );

  // Deduplicates matching ID
  queue = enqueueToast(queue, {
    id: 't-4',
    title: 'Updated Toast 4',
    tone: 'warning',
    createdAt: 2000,
  }).queue;
  assert.equal(queue.length, 4);
  assert.deepEqual(
    queue.map((t) => t.id),
    ['t-3', 't-5', 't-6', 't-4'],
  );
  assert.equal(queue[3].title, 'Updated Toast 4');
  assert.equal(queue[3].tone, 'warning');

  const afterDismiss = dismissToast(queue, 't-5');
  assert.deepEqual(
    afterDismiss.map((t) => t.id),
    ['t-3', 't-6', 't-4'],
  );

  assert.deepEqual(clearToasts(), []);
});

// --- format-locale.ts tests ---

test('format-locale formats dates, datetimes, numbers, and currencies across en/hi/te/ta', () => {
  const iso = '2026-12-19T14:30:00Z';
  for (const loc of ['en', 'hi', 'te', 'ta']) {
    const d = formatLocaleDate(iso, loc);
    const dt = formatLocaleDateTime(iso, loc);
    const num = formatLocaleNumber(125000, loc);
    const cur = formatLocaleCurrency(25000, 'INR', loc);
    assert.ok(d.length > 0, `expected date for ${loc}`);
    assert.ok(dt.length > 0, `expected datetime for ${loc}`);
    assert.ok(num.length > 0, `expected number for ${loc}`);
    assert.ok(cur.includes('₹') || cur.includes('INR'), `expected INR symbol for ${loc}, got ${cur}`);
  }

  assert.equal(formatLocaleDate('bad-date', 'en'), '');
  assert.equal(formatLocaleDate(null, 'en'), '');
  assert.equal(formatLocaleDateTime(undefined, 'ta'), '');
  assert.equal(formatLocaleNumber(Number.NaN, 'en'), '0');
  assert.equal(formatLocaleCurrency(Number.NaN, 'INR', 'en'), '');

  const usd = formatLocaleCurrency(1500.5, 'usd', 'en');
  assert.ok(usd.includes('$') || usd.includes('USD'), `expected USD format, got ${usd}`);

  const unknownCur = formatLocaleCurrency(500, 'XYZ', 'en');
  assert.ok(unknownCur.includes('XYZ') && unknownCur.includes('500'));
});

test('formatPayRange formats paid ranges, single amounts, and unpaid roles cleanly in all 4 locales', () => {
  const enPaid = formatPayRange(
    {
      payStatus: 'PAID',
      engagementType: 'FREELANCE',
      currency: 'INR',
      amountMin: 2000,
      amountMax: 3500,
      payBasis: 'DAY',
    },
    'en',
  );
  assert.ok(enPaid.includes('₹') && enPaid.includes('2,000') && enPaid.includes('3,500') && enPaid.endsWith('/ day'));

  const singleAmount = formatPayRange(
    {
      payStatus: 'PAID',
      currency: 'INR',
      amountMin: 50000,
      amountMax: 50000,
      payBasis: 'PROJECT',
    },
    'en',
  );
  assert.equal(singleAmount.includes('–'), false);
  assert.ok(singleAmount.includes('50,000') && singleAmount.endsWith('/ project'));

  const hiPaid = formatPayRange(
    { payStatus: 'PAID', currency: 'INR', amountMin: 1500, amountMax: 2500, payBasis: 'DAY' },
    'hi',
  );
  assert.ok(hiPaid.endsWith('/ दिन'));

  const teUnpaid = formatPayRange({ payStatus: 'UNPAID', engagementType: 'VOLUNTEER' }, 'te');
  assert.equal(teUnpaid, 'వేతనం లేనిది · VOLUNTEER');

  const taUnpaid = formatPayRange({ payStatus: 'UNPAID' }, 'ta');
  assert.equal(taUnpaid, 'ஊதியமற்றது');
});

// --- dark mode WCAG 2.2 AA contrast regression checks ---

test('dark mode semantic tokens: feed-post-card-view filter-warn-banner avoids hardcoded #7c3b07', () => {
  const feedCardSource = readFileSync(
    new URL('../components/feed/feed-post-card-view.tsx', import.meta.url),
    'utf8',
  );
  // Regression: filter-warn-banner used background var(--mf-accent-soft) with hardcoded #7c3b07 (1.45:1 in dark mode)
  assert.equal(
    feedCardSource.includes("color: '#7c3b07'"),
    false,
    'filter-warn-banner must use var(--mf-accent-soft-ink) instead of hardcoded #7c3b07',
  );
});

test('dark mode semantic tokens: notification-popover unread badge avoids #ffffff on var(--mf-danger)', () => {
  const notifPopoverSource = readFileSync(
    new URL('../components/notification-popover.tsx', import.meta.url),
    'utf8',
  );
  // Regression: unread badge paired background var(--mf-danger) (#f87171 in dark mode) with #ffffff (2.77:1)
  const usesUnsafeDangerBadge =
    /background:\s*['"]var\(--mf-danger\)['"][\s\S]{0,80}color:\s*['"]#ffffff['"]/i.test(
      notifPopoverSource,
    );
  assert.equal(
    usesUnsafeDangerBadge,
    false,
    'notification-popover unread badge must use var(--mf-danger-fill) and var(--mf-on-primary) for >=4.5:1 dark-mode contrast',
  );
});
