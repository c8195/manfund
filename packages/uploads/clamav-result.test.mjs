import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyClamAVResult } from './postgres-worker.mjs';

test('scanner infrastructure failures cannot classify an upload as malware', () => {
  assert.equal(classifyClamAVResult({ status: 1, stdout: Buffer.alloc(0) }), 'UNAVAILABLE');
  assert.equal(classifyClamAVResult({ status: 125, stdout: Buffer.from('docker failed') }), 'UNAVAILABLE');
  assert.equal(classifyClamAVResult({ status: -1, stdout: Buffer.alloc(0) }), 'UNAVAILABLE');
});
test('clean and infected ClamAV verdicts retain their classifications', () => {
  assert.equal(classifyClamAVResult({ status: 0, stdout: Buffer.from('stdin: OK\n') }), 'CLEAN');
  assert.equal(classifyClamAVResult({ status: 1, stdout: Buffer.from('stdin: Synthetic-Test-Signature FOUND\n') }), 'INFECTED');
});
