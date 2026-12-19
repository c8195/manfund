import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Sandbox configuration disables networking and maps the bundle read-only', () => {
  const script = readFileSync(new URL('./verify-windows-sandbox.ps1', import.meta.url), 'utf8');
  assert.match(script, /<Networking>Disable<\/Networking>/);
  assert.match(script, /<ReadOnly>true<\/ReadOnly>/);
  assert.match(script, /<ClipboardRedirection>Disable<\/ClipboardRedirection>/);
  assert.match(script, /<MemoryInMB>4096<\/MemoryInMB>/);
});

test('guest requires verified manifest, clean destination and successful restore', () => {
  const script = readFileSync(new URL('./sandbox-guest.ps1', import.meta.url), 'utf8');
  assert.match(script, /Get-FileHash/);
  assert.match(script, /Test-Path.*destination/);
  assert.match(script, /\$process\.ExitCode -ne 0/);
  assert.match(script, /result.json/);
});
