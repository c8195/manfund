import { postgresAuth } from './postgres-auth.mjs';
import { readFileSync } from 'node:fs';
import { createIdentityStore } from './email-verification.mjs';
import { createMobileOtpStore } from './mobile-otp.mjs';
import { createSessionManager } from './sessions.mjs';
import { createSecurityEventLog } from './security-events.mjs';
import { createConsentGate } from './age-consent.mjs';
import { createStaffAccessPolicy } from './staff-separation.mjs';
import { createCaseManager } from './case-management.mjs';
import { logAuthFailure, normalizeAuthUserError } from './auth-errors.mjs';
import { resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';
import { isReleaseServiceMode } from '../platform/service-discovery.mjs';

const authOpenApiRaw = readFileSync(new URL('../../openapi/auth.json', import.meta.url), 'utf8');
const authOpenApi = JSON.parse(authOpenApiRaw);

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(html);
}

function readJson(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function renderDocsHtml() {
  const rows = Object.entries(authOpenApi.paths)
    .flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, op]) => {
        const safeMethod = method.toUpperCase();
        const safeSummary = String(op.summary || '').replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch]));
        return `<tr><td><code>${safeMethod}</code></td><td><code>${path}</code></td><td>${safeSummary}</td></tr>`;
      }),
    )
    .join('\n');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>MAN-FUND Local API Docs</title>
<style>body{font-family:system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#111;background:#fafafa}table{border-collapse:collapse;width:100%;background:#fff}th,td{border:1px solid #ddd;padding:.6rem;text-align:left}code{background:#eee;padding:.1rem .3rem;border-radius:3px}</style>
</head><body>
<h1>MAN-FUND Local B03 Auth &amp; Governance API</h1>
<p>Synthetic loopback-only routes. Import <a href="/api/v1/auth/openapi.json"><code>/api/v1/auth/openapi.json</code></a> into Postman or Swagger Editor.</p>
<table><thead><tr><th>Method</th><th>Path</th><th>Summary</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}

/**
 * Local synthetic HTTP handler for B03 auth/governance routes + OpenAPI docs.
 * Designed to be mounted on NestJS in bootstrap.ts without altering health routes.
 */
export function createAuthHttpHandler({
  authPool,
  deliveryAdapter = null,
  secEvents = createSecurityEventLog(),
  sessions = createSessionManager({ events: secEvents }),
  staff = createStaffAccessPolicy(),
  logger,
} = {}) {
  const identity = createIdentityStore();
  const otp = createMobileOtpStore({ maxAttempts: 3, ttlMs: 5 * 60 * 1000 });
  const consent = createConsentGate({ minAge: 18, currentTermsVersion: '2026-12-v1' });
  const cases = createCaseManager({ staff });
  cases.createCase({ caseId: 'case_demo_1', sensitivity: 'HIGH', subjectId: 'synthetic-subject-1', traceId: 'tr_demo_1' });

  return async function handleAuthRequest(req, res) {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const path = parsedUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    const surface = path.includes('/email/') || path.includes('/otp/') ? 'recovery' : 'login';
    const send = (status, body) => {
      if (status >= 400 && body && typeof body === 'object' && !Array.isArray(body)) {
        const internalCode = String(body.code || body.error || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED'));
        logAuthFailure(logger, { internalCode, surface, detail: { path, method, status } });
        const safeTitle = typeof body.title === 'string' && body.title.trim()
          ? body.title
          : normalizeAuthUserError(internalCode, { surface });
        return sendApiResponse(res, status, { ...body, title: safeTitle }, { traceId });
      }
      return sendApiResponse(res, status, body, { traceId });
    };

    try {
      if (method === 'GET' && path === '/api/v1/auth/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(authOpenApiRaw);
        return;
      }
      if (method === 'GET' && path === '/api/v1/docs') {
        sendHtml(res, 200, renderDocsHtml());
        return;
      }
      if (authPool !== undefined) {
        const route = path.slice('/api/v1/auth/'.length);
        const isInternalOidc = method === 'POST' && route === 'oidc/local-login' && Boolean(process.env.OIDC_BRIDGE_SECRET);
        if (!isInternalOidc && (!authOpenApi.paths[path]?.[method.toLowerCase()] || !['GET', 'POST'].includes(method))) {
          return sendJson(res, 404, { error: 'NOT_FOUND' });
        }
        const body = method === 'POST' ? await readJson(req) : {};
        if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
        const [status, data] = await postgresAuth(authPool, {
          route, body, target: parsedUrl.searchParams.get('accountId'),
          token: /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1],
          bridgeSecretHeader: req.headers['x-mf-bridge-secret'],
        }, { deliveryAdapter });
        return send(status, data);
      }
      if (isReleaseServiceMode()) {
        if (method === 'POST' && path === '/api/v1/auth/register') {
          return send(403, { error: 'FORBIDDEN' });
        }
        return send(503, { error: 'AUTH_UNAVAILABLE' });
      }
      if (method === 'POST' && path === '/api/v1/auth/register') {
        const body = await readJson(req);
        if (body.issuer !== 'https://idp.synthetic.invalid/realms/manfund' ||
            body.audience !== 'manfund-web-synthetic' || typeof body.subject !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,100}$/.test(body.subject) || !/@example[.]invalid$/i.test(body.email)) {
          throw new Error('SYNTHETIC_ONLY');
        }
        const now = Date.now();
        const account = identity.registerWithSubject({
          issuer: body.issuer,
          subject: body.subject,
          audience: body.audience,
          email: body.email,
          subjectExpiresAt: now + 60 * 60 * 1000,
          now,
        });
        const challenge = identity.issueEmailChallenge({ accountId: account.accountId, now });
        secEvents.record({ accountId: account.accountId, type: 'identity.linked', summary: 'Synthetic identity linked', metadata: { issuer: String(body.issuer || '') }, now });
        const session = sessions.signIn({ accountId: account.accountId, deviceId: 'registration', now });
        sendJson(res, 201, { account, challenge, session });
        return;
      }
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      let principal;
      try {
        principal = sessions.authorize({ token });
      } catch {
        logAuthFailure(logger, { internalCode: 'SESSION_REQUIRED', surface, detail: { path, method, status: 401 } });
        return sendProblem(res, {
          status: 401,
          code: 'SESSION_REQUIRED',
          title: normalizeAuthUserError('SESSION_REQUIRED', { surface }),
          traceId,
        });
      }
      const { accountId } = principal;
      if (method === 'GET' && path === '/api/v1/auth/security-events') {
        const targetAccountId = parsedUrl.searchParams.get('accountId');
        return sendJson(res, 200, secEvents.listForAccount({ requesterId: accountId, targetAccountId }));
      }
      if (method === 'POST') {
        const body = await readJson(req);
        if (body.accountId !== undefined && body.accountId !== accountId) throw new Error('FORBIDDEN');
        // Recheck after reading the stream so a revoked session cannot commit a delayed write.
        sessions.authorize({ token });
        switch (path) {
          case '/api/v1/auth/email/verify':
            return sendJson(res, 200, identity.consumeEmailChallenge({ accountId, token: body.token }));
          case '/api/v1/auth/email/change': {
            if (!/@example[.]invalid$/i.test(body.newEmail)) throw new Error('SYNTHETIC_ONLY');
            const state = identity.changeEmail({ accountId, newEmail: body.newEmail });
            const challenge = identity.issueEmailChallenge({ accountId });
            return sendJson(res, 200, { ...state, challenge });
          }
          case '/api/v1/auth/otp/issue':
            if (!/^[+]91000000[0-9]{4}$/.test(body.phone)) throw new Error('SYNTHETIC_ONLY');
            return sendJson(res, 201, otp.issueChallenge({ accountId, phone: body.phone, purpose: body.purpose }));
          case '/api/v1/auth/otp/verify':
            return sendJson(res, 200, identity.verifyPhoneChallenge({ accountId, code: body.code, purpose: body.purpose }, otp));
          case '/api/v1/auth/session/signin':
            if (identity.getAccountState(accountId).status !== 'CONTACTS_VERIFIED') throw new Error('FORBIDDEN');
            consent.assertCanCaptureEvidence(accountId);
            return sendJson(res, 201, sessions.rotateDevice({ token, deviceId: body.deviceId }));
          case '/api/v1/auth/session/revoke':
            if (body.current === true) {
              sessions.revokeSession({ accountId, sessionId: principal.sessionId });
            } else {
              sessions.revokeDevice({ accountId, deviceId: body.deviceId });
            }
            return sendJson(res, 200, { revoked: true });
          case '/api/v1/auth/consent':
            return sendJson(res, 200, consent.recordEligibilityAndConsent({
              accountId, isAdultConfirmed: body.isAdultConfirmed, ageYears: body.ageYears, consents: body.consents,
            }));
          case '/api/v1/auth/cases/claim':
            if (!principal.elevated || (body.officerId && body.officerId !== accountId)) throw new Error('FORBIDDEN');
            return sendJson(res, 200, await cases.claimCase({ caseId: body.caseId, officerId: accountId }));
        }
      }
      sendJson(res, 404, { error: 'NOT_FOUND' });
    } catch (err) {
      const code = String(err?.message || 'REQUEST_FAILED');
      const status = /^(FORBIDDEN|AGE_GATE|STAFF_|CASE_|GRANT_|INVALID_PURPOSE)/.test(code) ? 403 : code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      logAuthFailure(logger, { internalCode: code, surface, detail: { path, method, status } });
      sendProblem(res, {
        status,
        code,
        title: normalizeAuthUserError(code, { surface }),
        traceId,
      });
    }
  };
}
