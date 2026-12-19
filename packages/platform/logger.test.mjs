import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from './logger.mjs';

test('AT-MF-173 correlates API and worker logs by traceId with zero secret token leakage', () => {
  const token = 'SYNTHETIC_SECRET_TOKEN_9f3a2b1c';
  const lines = [];
  const apiLog = createLogger({ service: 'api', traceId: 'tr_upload_42', knownSecrets: [token], sink: l => lines.push(l) });
  const workerLog = apiLog.child('worker');

  const fakeDsn = 'postgresql://' + 'user' + ':' + 'pass' + '@127.0.0.1:5432/db';
  apiLog.log('error', 'upload.failed', {
    headers: { Authorization: 'Bearer ' + token, 'x-request-id': 'r1' },
    url: 'http://127.0.0.1:9000/quarantine/file.png?sig=' + token,
    body: { token, fileName: 'clip.png' },
    error: new Error('Upload rejected for ' + token + ' at ' + fakeDsn),
  });
  workerLog.log('info', 'upload.quarantined', { status: 'PENDING', reason: token });

  assert.equal(lines.length, 2);
  const parsed = lines.map(l => JSON.parse(l));
  assert.equal(parsed[0].traceId, 'tr_upload_42');
  assert.equal(parsed[1].traceId, 'tr_upload_42');
  assert.equal(parsed[0].service, 'api');
  assert.equal(parsed[1].service, 'worker');
  assert.equal(lines.join('\n').includes(token), false);
  assert.equal(lines.join('\n').includes('user:pass'), false);
});
