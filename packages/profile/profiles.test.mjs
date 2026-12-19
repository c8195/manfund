import assert from 'node:assert/strict';
import test from 'node:test';
import { createProfileStore } from './profiles.mjs';

test('AT-MF-019 switching persona changes presentation sections without granting access to another production', () => {
  const store = createProfileStore();
  store.createProfile({
    accountId: 'person_1',
    stageName: 'Kiran Rao',
    legalName: 'Kiran Legal Full Name',
    personas: ['actor', 'producer'],
    ownedProductions: ['prod_own'],
  });
  const switched = store.switchPersona({ accountId: 'person_1', persona: 'producer' });
  assert.equal(switched.activePersona, 'producer');
  assert.ok(switched.sections.includes('productions'));
  assert.throws(
    () => store.assertCanViewApplications({ accountId: 'person_1', productionId: 'prod_other' }),
    /PRODUCTION_FORBIDDEN/,
  );
  assert.doesNotThrow(() => store.assertCanViewApplications({ accountId: 'person_1', productionId: 'prod_own' }));
});

test('AT-MF-020 hidden fields are omitted from public JSON, HTML, snippet, metadata tags, and cached cards', () => {
  const store = createProfileStore();
  store.createProfile({
    accountId: 'person_2',
    stageName: 'Meera',
    legalName: 'Meera Secret Legal',
    phone: '+910000000099',
    exactLocation: '123 Secret Street',
    availabilityNotes: 'Available after night shoot',
    bio: 'Editor working across Hyderabad.',
    visibility: { bio: 'PUBLIC', phone: 'PRIVATE', exactLocation: 'PRIVATE', availabilityNotes: 'PRIVATE' },
  });
  const pub = store.getPublicBundle('person_2');
  for (const view of [JSON.stringify(pub.json), pub.html, pub.snippet, JSON.stringify(pub.meta), JSON.stringify(pub.cachedCard)]) {
    assert.ok(!view.includes('Meera Secret Legal'));
    assert.ok(!view.includes('+910000000099'));
    assert.ok(!view.includes('123 Secret Street'));
    assert.ok(!view.includes('Available after night shoot'));
  }
  // Hide bio too -> omitted everywhere
  store.setFieldVisibility({ accountId: 'person_2', field: 'bio', visibility: 'PRIVATE' });
  const pub2 = store.getPublicBundle('person_2');
  assert.ok(!JSON.stringify(pub2).includes('Editor working across Hyderabad.'));
});

test('AT-MF-021 multilingual stage name with no pronouns saves safely, rejects executable links, and hides legal name', () => {
  const store = createProfileStore();
  store.createProfile({
    accountId: 'person_3',
    stageName: 'కిరణ్ రావు (Kiran)',
    legalName: 'Kiran Legal Hidden',
    pronouns: null,
    links: ['https://example.invalid/reel'],
  });
  const pub = store.getPublicBundle('person_3');
  assert.equal(pub.json.stageName, 'కిరణ్ రావు (Kiran)');
  assert.equal(pub.json.pronouns, null);
  assert.ok(!pub.html.includes('Kiran Legal Hidden'));
  assert.throws(
    () => store.updateLinks({ accountId: 'person_3', links: ['javascript:alert(1)'] }),
    /UNSAFE_LINK_SCHEME/,
  );
});

test('AT-MF-022 stable taxonomy IDs deduplicate languages and preserve selections when craft is renamed', () => {
  const store = createProfileStore();
  store.registerCraft({ id: 'craft_edit', label: 'Editing' });
  store.registerCraft({ id: 'craft_sound', label: 'Sound' });
  store.setSkillsAndLanguages({
    accountId: 'person_4',
    craftIds: ['craft_edit', 'craft_sound'],
    languages: ['te', 'en', 'te', 'en'],
  });
  store.renameCraft({ id: 'craft_sound', label: 'Location Sound & Sync' });
  const owner = store.getSkillsAndLanguages('person_4');
  assert.deepEqual(owner.languages, ['te', 'en']);
  assert.deepEqual(owner.craftIds, ['craft_edit', 'craft_sound']);
  assert.ok(owner.craftLabels.includes('Location Sound & Sync'));
});
