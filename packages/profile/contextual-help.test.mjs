import assert from 'node:assert/strict';
import test from 'node:test';
import { createContextualHelp } from './contextual-help.mjs';

test('AT-MF-012 routes rejected verification help with safe reference and strips images, doc numbers, and signed links', () => {
  const help = createContextualHelp();
  const ticket = help.openSupportCase({
    screen: 'verification',
    failureCode: 'DOC_REJECTED',
    correlationId: 'corr_9981',
    narrative: 'My check failed — please help.',
    consentToShareNarrative: true,
    attachments: [{ kind: 'id_image', url: 'https://storage.invalid/secret?sig=abc' }],
    documentNumber: 'ABCD1234E',
    signedUrl: 'https://storage.invalid/doc?X-Amz-Signature=deadbeef',
  });

  assert.equal(ticket.route, '/help/verification/appeal');
  assert.equal(ticket.correlationId, 'corr_9981');
  assert.equal(ticket.narrative, 'My check failed — please help.');
  const raw = JSON.stringify(ticket);
  assert.ok(!raw.includes('ABCD1234E'));
  assert.ok(!raw.includes('X-Amz-Signature'));
  assert.ok(!raw.includes('sig=abc'));
  assert.ok(!raw.includes('id_image'));

  // Narrative withheld if consent not granted
  const noConsent = help.openSupportCase({
    screen: 'verification',
    failureCode: 'DOC_REJECTED',
    correlationId: 'corr_9982',
    narrative: 'Private details',
    consentToShareNarrative: false,
  });
  assert.equal(noConsent.narrative, null);
});
