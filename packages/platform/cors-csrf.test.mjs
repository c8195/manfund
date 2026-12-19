import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCorsCsrf } from './cors-csrf.mjs';

test('AT-MF-017 unapproved origin and missing CSRF token are denied independently of session cookie', () => {
  const allowedOrigins = ['http://127.0.0.1:3000'];
  const writes = [];
  const handle = req => {
    const decision = evaluateCorsCsrf({ ...req, allowedOrigins });
    if (decision.allowed) writes.push(req);
    return decision;
  };

  // Valid cookie with unapproved origin -> denied, no write
  const badOrigin = handle({
    method: 'POST', origin: 'https://evil.example',
    csrfHeader: 'tok_123', csrfCookie: 'tok_123', hasSessionCookie: true,
  });
  assert.equal(badOrigin.allowed, false);
  assert.equal(badOrigin.status, 403);
  assert.equal(writes.length, 0);

  // Permitted origin without CSRF token -> denied, no write
  const missingToken = handle({
    method: 'POST', origin: 'http://127.0.0.1:3000',
    csrfHeader: undefined, csrfCookie: 'tok_123', hasSessionCookie: true,
  });
  assert.equal(missingToken.allowed, false);
  assert.equal(missingToken.code, 'CSRF_TOKEN_INVALID');
  assert.equal(writes.length, 0);

  // Valid origin + matching token -> succeeds once
  const ok = handle({
    method: 'POST', origin: 'http://127.0.0.1:3000',
    csrfHeader: 'tok_123', csrfCookie: 'tok_123', hasSessionCookie: true,
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.corsHeaders['Access-Control-Allow-Origin'], 'http://127.0.0.1:3000');
  assert.equal(ok.corsHeaders['Access-Control-Allow-Credentials'], 'true');
  assert.equal(writes.length, 1);
});
