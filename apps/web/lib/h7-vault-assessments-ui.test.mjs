import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { OPENAPI_OPERATIONS } from './generated-api.ts';

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE_PATH = resolve(WEB_ROOT, 'components/vault-b07-workspace.tsx');

test('H7 UI Parity: engagements/seb/handoff and engagements/docs/reveal-trace exist in generated-api OPENAPI_OPERATIONS', () => {
  const handoffOp = OPENAPI_OPERATIONS['engagements/seb/handoff'];
  assert.ok(handoffOp, 'engagements/seb/handoff missing from OPENAPI_OPERATIONS');
  assert.equal(handoffOp.proxyAllowed, true);
  assert.deepEqual(handoffOp.methods, ['POST']);

  const revealOp = OPENAPI_OPERATIONS['engagements/docs/reveal-trace'];
  assert.ok(revealOp, 'engagements/docs/reveal-trace missing from OPENAPI_OPERATIONS');
  assert.equal(revealOp.proxyAllowed, true);
  assert.deepEqual(revealOp.methods, ['POST']);

  const configOp = OPENAPI_OPERATIONS['engagements/seb/config'];
  assert.ok(configOp, 'engagements/seb/config missing from OPENAPI_OPERATIONS');
  assert.equal(configOp.proxyAllowed, true);
  assert.deepEqual(configOp.methods, ['GET']);
});

test('H7 UI Parity: .seb Handoff Launch form is accessible to all Vault participants in docs tab with Android/Linux fallback', () => {
  const src = readFileSync(WORKSPACE_PATH, 'utf8');

  const docsTabIdx = src.indexOf("{tab === 'docs' && (");
  const rosterTabIdx = src.indexOf("{tab === 'roster' && (");
  const auditTabIdx = src.indexOf("{tab === 'audit' && isOwner && (");
  assert.ok(docsTabIdx > 0 && rosterTabIdx > docsTabIdx && auditTabIdx > rosterTabIdx);

  const docsTabSection = src.slice(docsTabIdx, rosterTabIdx);
  assert.match(docsTabSection, /onSubmit=\{handleIssueSebHandoff\}/);
  assert.match(docsTabSection, /sebPurpose/);
  assert.match(docsTabSection, /sebTtlSeconds/);
  assert.match(docsTabSection, /\/api\/proxy\/engagements\/seb\/config\?projectId=/);
  assert.match(docsTabSection, /href=\{sebHandoff\.launchUri \|\| `\$\{[^}]*'sebs' : 'seb'\}:\/\//);
  assert.match(docsTabSection, /sebHandoff\.device\?\.sebSupported === false/);

  // Ensure the .seb handoff form inside docs tab is NOT inside any isOwner gate
  const ownerGateStart = docsTabSection.indexOf('{isOwner && (');
  const ownerDisclosureEnd = docsTabSection.indexOf('</Disclosure>\n          )}');
  assert.ok(ownerGateStart !== -1 && ownerDisclosureEnd > ownerGateStart);
  const ownerBlock = docsTabSection.slice(ownerGateStart, ownerDisclosureEnd);
  assert.equal(ownerBlock.includes('handleIssueSebHandoff'), false);
  assert.ok(
    docsTabSection.indexOf('onSubmit={handleIssueSebHandoff}') > ownerDisclosureEnd,
    '.seb handoff launch form must sit outside the isOwner-only disclosure block',
  );

  // Handler posts exact endpoint & payload fields
  assert.match(
    src,
    /apiPost<'engagements\/seb\/handoff',\s*SebHandoffResponse>\('engagements\/seb\/handoff',\s*\{\s*projectId,\s*purpose:\s*sebPurpose,\s*ttlSeconds:\s*boundedTtl,\s*\}\)/,
  );
});

test('H7 UI Parity: docs/reveal-trace form is owner-only in audit tab, renders read-only viewerId, and prompts /settings/security on 403 MFA_STEP_UP_REQUIRED', () => {
  const src = readFileSync(WORKSPACE_PATH, 'utf8');

  const auditTabIdx = src.indexOf("{tab === 'audit' && isOwner && (");
  assert.ok(auditTabIdx > 0);
  const auditSection = src.slice(auditTabIdx);

  assert.match(auditSection, /onSubmit=\{handleRevealTrace\}/);
  assert.match(auditSection, /id=\{`trace-alias-\$\{projectId\}`\}/);
  assert.match(auditSection, /<code>\{m\.viewerId\}<\/code>/);
  assert.match(auditSection, /<Link href="\/settings\/security"/);

  // viewerId must never be placed inside an input, textarea, select, or label
  assert.equal(/<(?:input|textarea|select|label)[^>]*viewerId/i.test(auditSection), false);

  // Handler posts exact endpoint & handles 403 MFA_STEP_UP_REQUIRED
  assert.match(
    src,
    /apiPost<'engagements\/docs\/reveal-trace',\s*RevealTraceResponse>\('engagements\/docs\/reveal-trace',\s*\{\s*projectId,\s*traceAlias:\s*cleanedAlias,\s*\}\)/,
  );
  assert.match(src, /res\.status === 403 && res\.error === 'MFA_STEP_UP_REQUIRED'/);
  assert.match(src, /setTraceMfaRequired\(true\)/);
});

test('H7 UI Parity: zero raw-UUID form inputs/labels, zero dangerouslySetInnerHTML, and 4-locale copy coverage', () => {
  const src = readFileSync(WORKSPACE_PATH, 'utf8');

  assert.equal(src.includes('dangerouslySetInnerHTML'), false);

  // Check form-control attributes and Field labels for raw "uuid" prompts
  const attrMatches = [...src.matchAll(/(?:placeholder|aria-label|label)=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})/g)];
  for (const m of attrMatches) {
    const text = m[1] || m[2] || m[3] || '';
    assert.equal(/\buuid\b/i.test(text), false, `Raw UUID prompt found in form attribute: ${text}`);
  }

  const copyStart = src.indexOf('}> = {', src.indexOf('const VAULT_COPY:'));
  const copyEnd = src.indexOf('export function VaultB07Workspace');
  const copyBlock = src.slice(copyStart, copyEnd);
  for (const localeKey of ['en:', 'hi:', 'te:', 'ta:']) {
    assert.ok(copyBlock.includes(localeKey), `Missing locale ${localeKey}`);
  }
  for (const copyKey of ['sebHandoffHeading:', 'traceHeading:', 'traceMfaPrompt:', 'traceAliasLabel:']) {
    const count = copyBlock.split(copyKey).length - 1;
    assert.equal(count, 4, `Expected ${copyKey} in all 4 locales, found ${count}`);
  }
});
