import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CRAFT_DEPARTMENTS,
  CRAFT_TAXONOMY,
  getCraftById,
  projectPublicCraftAttributes,
  validateCraftAttributes,
} from './craft-schemas.mjs';

test('craft taxonomy covers all 11 film departments, 50+ roles, multilingual labels, and keeps legacy IDs', () => {
  assert.equal(CRAFT_DEPARTMENTS.length, 11);
  assert.ok(CRAFT_TAXONOMY.length >= 50, `Expected >= 50 roles, got ${CRAFT_TAXONOMY.length}`);
  const ids = new Set(CRAFT_TAXONOMY.map(c => c.id));
  assert.equal(ids.size, CRAFT_TAXONOMY.length, 'Craft IDs must be unique');
  for (const legacy of ['actor', 'producer', 'editor', 'sound']) {
    assert.ok(ids.has(legacy), `Legacy craft ID missing: ${legacy}`);
  }
  for (const craft of CRAFT_TAXONOMY) {
    assert.ok(craft.localizedLabels.en && craft.localizedLabels.te && craft.localizedLabels.hi);
    assert.ok(Array.isArray(craft.fields) && craft.fields.length >= 2);
  }
});

test('validateCraftAttributes enforces strict department allowlist, safe URLs, and private-by-default projection', () => {
  const dp = getCraftById('cinematographer');
  assert.equal(dp.department, 'camera_dit');

  const validated = validateCraftAttributes(
    'cinematographer',
    {
      cameraSystems: ['ARRI Alexa Mini LF', 'Sony Venice 2'],
      lensPackages: 'Cooke S4/i',
      reelUrl: 'https://example.invalid/dp-reel',
      dayRateNotes: 'Negotiable per schedule',
    },
    ['cameraSystems', 'reelUrl'],
  );
  assert.deepEqual(validated.publicFields, ['cameraSystems', 'reelUrl']);

  const pub = projectPublicCraftAttributes(validated.attributes, validated.publicFields);
  assert.deepEqual(pub.cameraSystems, ['ARRI Alexa Mini LF', 'Sony Venice 2']);
  assert.equal(pub.reelUrl, 'https://example.invalid/dp-reel');
  assert.equal('dayRateNotes' in pub, false, 'Private attribute must not leak into public projection');
  assert.equal('lensPackages' in pub, false, 'Unlisted attribute must stay private by default');

  // Unknown field rejected
  assert.throws(
    () => validateCraftAttributes('cinematographer', { homeAddress: '123 Secret' }, []),
    /UNKNOWN_CRAFT_FIELD/,
  );
  // Privilege escalation key rejected
  assert.throws(
    () => validateCraftAttributes('actor', { isStaff: true }, []),
    /UNKNOWN_CRAFT_FIELD/,
  );
  // Executable URL rejected
  assert.throws(
    () => validateCraftAttributes('cinematographer', { reelUrl: 'javascript:alert(1)' }, ['reelUrl']),
    /UNSAFE_LINK_SCHEME/,
  );
  // Credentialed URL rejected
  assert.throws(
    () => validateCraftAttributes('cinematographer', { reelUrl: 'https://user:pass@example.invalid/reel' }, ['reelUrl']),
    /UNSAFE_LINK_SCHEME/,
  );
});
