import test from 'node:test';
import assert from 'node:assert/strict';
import { validate } from './check-tracker.mjs';

const ids = [
  ...Array.from({ length: 9 }, (_, i) => 'B0' + (i + 1)),
  ...Array.from({ length: 200 }, (_, i) => 'MF-' + String(i + 1).padStart(3, '0')),
];
const tracker = ['id,prerequisite,status,next_action,tests',
  ...ids.map(id => [id, id === 'B01' ? '' : 'B01', 'DISCOVERY', 'check', 'AT-' + id].join(',')),
].join('\r\n');
const tests = ['id,parent,result,command,revision,evidence',
  ...ids.map(id => 'AT-' + id + ',' + id + ',NOT RUN,,,'),
  'extra,B01,PASS,node check,abc1234,log.txt',
].join('\r\n');

function rejects(name, input, pattern) {
  test(name, () => assert.match(validate(...input).join('\n'), pattern));
}

rejects('duplicate requirement', [tracker.replace('MF-002,', 'MF-001,'), tests], /duplicate.*MF-001/i);
rejects('duplicate ticket', [tracker.replace('B02,', 'B01,'), tests], /duplicate.*B01/i);
rejects('duplicate test', [tracker, tests.replace('extra,', 'AT-B01,')], /duplicate.*AT-B01/i);
rejects('unknown dependency', [tracker.replace('B02,B01', 'B02,"B01, B99"'), tests], /B02.*B99/);
rejects('blank next action', [tracker.replace(',check,', ',  ,'), tests], /B01.*next_action/);
rejects('invalid state', [tracker.replace('DISCOVERY', 'DONE'), tests], /B01.*DONE/);
rejects('unknown test parent', [tracker, tests.replace('extra,B01', 'extra,MF-999')], /extra.*MF-999/);
rejects('missing parent', [tracker, tests.replace('extra,B01', 'extra,')], /extra.*parent/);
rejects('missing test record', [tracker, tests.replace('AT-B01', 'other')], /B01.*AT-B01/);
rejects('wrong test owner', [tracker, tests.replace('AT-B01,B01', 'AT-B01,B02')], /B01.*AT-B01/);
for (const [field, value] of Object.entries({ command: 'node check', revision: 'abc1234', evidence: 'log.txt' })) {
  rejects('PASS requires ' + field, [tracker, tests.replace(value, '  ')], new RegExp('extra.*' + field));
}
for (const id of ['MF-200', 'B09']) {
  rejects('missing ' + id, [tracker.split('\r\n').filter(row => !row.startsWith(id + ',')).join('\n'), tests],
    new RegExp('missing ' + id, 'i'));
}
test('valid baseline with BOM, quoted comma, escaped quotes and newline', () => {
  const csv = '\uFEFF' + tracker.replace(',check,', ',"read, ""verify""\r\nagain",');
  assert.deepEqual(validate(csv, tests), []);
});
test('malformed CSV fails closed', () => {
  assert.throws(() => validate(tracker + '\n"unfinished', tests), /quote/i);
});
rejects('blank test link', [tracker.replace('AT-B01', ' '), tests], /B01.*missing test/);
rejects('invalid test result', [tracker, tests.replace('PASS', 'pass')], /extra.*invalid result/);
test('multiple test references allow spaces after commas', () => {
  assert.deepEqual(validate(tracker.replace('AT-B01', '"AT-B01, extra"'), tests), []);
});
