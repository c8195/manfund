import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAsvsMatrix, validateAsvsMatrix } from './check-asvs.mjs';

test('AT-MF-169 uncovered authorization boundary blocks review until assigned and tested', () => {
  const base = {
    controlId: 'ASVS-V4-99', asvsRef: 'V4.1', boundary: 'Recovery → Preview',
    abuseCase: 'IDOR', owner: 'Security', testId: 'AT-MF-129',
    outcome: 'PASS_LOCAL', exceptionExpiry: 'N/A', residualRisk: 'Low',
  };
  assert.deepEqual(validateAsvsMatrix([base]), []);
  assert.match(validateAsvsMatrix([{ ...base, outcome: 'UNCOVERED' }]).join('\n'), /uncovered authorization boundary/i);
  assert.match(validateAsvsMatrix([{ ...base, owner: '' }]).join('\n'), /missing owner/i);
  assert.match(validateAsvsMatrix([{ ...base, testId: '' }]).join('\n'), /missing testId/i);
  assert.match(validateAsvsMatrix([{ ...base, outcome: 'PENDING_B07' }], { releaseGate: true }).join('\n'), /pending at release gate/i);
});

test('repository ASVS matrix parses cleanly with no uncovered boundaries', () => {
  const md = readFileSync(new URL('../docs/security/asvs-threat-model.md', import.meta.url), 'utf8');
  const rows = parseAsvsMatrix(md);
  assert.ok(rows.length >= 10);
  assert.deepEqual(validateAsvsMatrix(rows), []);
});
