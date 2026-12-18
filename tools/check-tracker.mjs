import { readFileSync } from 'node:fs';

const states = new Set(['DISCOVERY', 'SPECIFIED', 'APPROVED', 'IN_PROGRESS', 'REVIEW',
  'RELEASE_CANDIDATE', 'SHIPPED', 'BLOCKED', 'DEFERRED']);
const results = new Set(['NOT RUN', 'BLOCKED', 'FAIL', 'PASS']);
const required = new Set([
  ...Array.from({ length: 9 }, (_, i) => 'B0' + (i + 1)),
  ...Array.from({ length: 200 }, (_, i) => 'MF-' + String(i + 1).padStart(3, '0')),
]);

// Consume a complete field including its delimiter, even across quoted newlines.
function records(text, file, columns) {
  const csv = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const field = /(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/y;
  let row = [], header;
  const rows = [];
  while (field.lastIndex < csv.length) {
    const match = field.exec(csv);
    if (!match) throw new Error(file + ' invalid CSV quote in record ' + (rows.length + 2));
    const [, quoted, plain, delimiter] = match;
    row.push((quoted === undefined ? plain : quoted.replaceAll('""', '"')).trim());
    if (delimiter === ',' && field.lastIndex < csv.length) continue;
    if (delimiter === ',') row.push('');
    if (!header) {
      header = row;
      if (new Set(header).size !== header.length) throw new Error(file + ' duplicate column');
    } else if (row.length !== 1 || row[0]) {
      if (row.length !== header.length) throw new Error(file + ' wrong width in record ' + (rows.length + 2));
      rows.push(Object.fromEntries(header.map((key, i) => [key, row[i]])));
    }
    row = [];
  }
  for (const name of columns) {
    if (!header?.includes(name)) throw new Error(file + ' missing column ' + name);
  }
  return rows;
}

function references(value) {
  return value.split(/[,;\s]+/).filter(Boolean);
}

export function validate(trackerCsv, testCsv) {
  const errors = [];
  const tracker = records(trackerCsv, 'FEATURE_TRACKER.csv', ['id', 'prerequisite', 'status', 'next_action', 'tests']);
  const tests = records(testCsv, 'TESTS.csv', ['id', 'parent', 'result', 'command', 'revision', 'evidence']);
  const ids = new Set();
  const owners = new Map();
  for (const { id } of tracker) {
    if (ids.has(id)) errors.push('duplicate tracker ID ' + id);
    if (!required.has(id)) errors.push('unexpected tracker ID ' + id);
    ids.add(id);
  }
  for (const id of required) if (!ids.has(id)) errors.push('missing ' + id);

  for (const { id, parent, result, command, revision, evidence } of tests) {
    if (!id) errors.push('missing test ID for ' + parent);
    if (owners.has(id)) errors.push('duplicate test ID ' + id);
    owners.set(id, parent);
    if (!ids.has(parent)) errors.push(id + ' unknown parent ' + parent);
    if (!results.has(result)) errors.push(id + ' invalid result ' + result);
    if (result === 'PASS') {
      if (!command) errors.push(id + ' PASS missing command');
      if (!revision) errors.push(id + ' PASS missing revision');
      if (!evidence) errors.push(id + ' PASS missing evidence');
    }
  }

  for (const row of tracker) {
    const { id, prerequisite, status, next_action, tests } = row;
    if (!states.has(status)) errors.push(id + ' invalid status ' + status);
    if (!next_action) errors.push(id + ' missing next_action');
    for (const dep of references(prerequisite)) {
      if (!ids.has(dep)) errors.push(id + ' unknown dependency ' + dep);
    }
    const linked = references(tests);
    if (!linked.length) errors.push(id + ' missing test reference');
    for (const test of linked) {
      if (owners.get(test) !== id) errors.push(id + ' missing or mismatched test ' + test);
    }
  }
  return errors;
}

if (import.meta.main) {
  try {
    const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
    const errors = validate(read('FEATURE_TRACKER.csv'), read('TESTS.csv'));
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('PASS FEATURE_TRACKER.csv and TESTS.csv');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
