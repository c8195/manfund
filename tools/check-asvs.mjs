import { readFileSync } from 'node:fs';

//developer notes is applied.

const validOutcomes = new Set(['PASS_LOCAL', 'PASS_CI', 'PENDING_B03', 'PENDING_B07', 'UNCOVERED']);

export function parseAsvsMatrix(markdown) {
  const rows = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('| ASVS-')) continue;
    const cols = line.split('|').slice(1, -1).map(c => c.trim());
    if (cols.length !== 9) throw new Error('Invalid ASVS row column count: ' + line);
    const [controlId, asvsRef, boundary, abuseCase, owner, testId, outcome, exceptionExpiry, residualRisk] = cols;
    rows.push({ controlId, asvsRef, boundary, abuseCase, owner, testId, outcome, exceptionExpiry, residualRisk });
  }
  return rows;
}

export function validateAsvsMatrix(rows, { releaseGate = false } = {}) {
  const errors = [];
  if (!rows.length) errors.push('ASVS matrix contains no controls');
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.controlId)) errors.push('Duplicate control ID ' + r.controlId);
    seen.add(r.controlId);
    if (!r.boundary) errors.push(r.controlId + ' missing trust boundary');
    if (!r.owner) errors.push(r.controlId + ' missing owner');
    if (!r.testId) errors.push(r.controlId + ' missing testId');
    if (!validOutcomes.has(r.outcome)) errors.push(r.controlId + ' invalid outcome ' + r.outcome);
    if (r.outcome === 'UNCOVERED') errors.push(r.controlId + ' uncovered authorization boundary');
    if (releaseGate && r.outcome.startsWith('PENDING_')) {
      errors.push(r.controlId + ' still pending at release gate (' + r.outcome + ')');
    }
  }
  return errors;
}

if (import.meta.main) {
  const md = readFileSync(new URL('../docs/security/asvs-threat-model.md', import.meta.url), 'utf8');
  const rows = parseAsvsMatrix(md);
  const errors = validateAsvsMatrix(rows, { releaseGate: process.argv.includes('--release') });
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('PASS ASVS threat model (' + rows.length + ' controls)');
  }
}
