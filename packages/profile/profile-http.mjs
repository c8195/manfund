import { readFileSync } from 'node:fs';
import { createHandleRegistry } from './handles.mjs';
import { createOnboardingWizard } from './onboarding.mjs';
import { createContextualHelp } from './contextual-help.mjs';
import { createProfileStore } from './profiles.mjs';
import { createBadgesAndTaxonomy } from './badges-taxonomy.mjs';
import { postgresProfile } from './postgres-profile.mjs';
import { resolveTraceId, sendApiResponse, sendProblem } from '../platform/http-middleware.mjs';

const profileOpenApiRaw = readFileSync(new URL('../../openapi/profile.json', import.meta.url), 'utf8');

const routes = JSON.parse(profileOpenApiRaw).paths;

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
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

/**
 * Local synthetic HTTP handler for B04 profile/onboarding/help/safety endpoints.
 */
export function createProfileHttpHandler({ authPool } = {}) {
  const handles = createHandleRegistry();
  const wizard = createOnboardingWizard();
  const help = createContextualHelp();
  const profiles = createProfileStore();
  const badges = createBadgesAndTaxonomy();

  return async function handleProfileRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const traceId = resolveTraceId(req);
    const send = (status, body) => sendApiResponse(res, status, body, { traceId });

    try {
      if (method === 'GET' && path === '/api/v1/profile/openapi.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-correlation-id': traceId });
        res.end(profileOpenApiRaw);
        return;
      }
      if (authPool !== undefined) {
        if (!Object.hasOwn(routes, path)) return sendJson(res, 404, { error: 'NOT_FOUND' });
        if (!Object.hasOwn(routes[path], method.toLowerCase())) return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
        const route = path.slice('/api/v1/profile/'.length);
        const body = method === 'POST' ? await readJson(req) : {};
        if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('INVALID_JSON');
        const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
        const [status, data] = await postgresProfile(authPool, {
          route, method, body, token, target: url.searchParams.get('accountId'),
          handle: url.searchParams.get('handle'),
          department: url.searchParams.get('department'), q: url.searchParams.get('q'),
        });
        return send(status, data);
      }
      if (method === 'POST' && path === '/api/v1/profile/handles/reserve') {
        const body = await readJson(req);
        const result = await handles.reserve({ accountId: body.accountId, handle: body.handle });
        return sendJson(res, result.status === 'RESERVED' ? 201 : 409, result);
      }
      if (method === 'POST' && path === '/api/v1/profile/onboarding/step') {
        const body = await readJson(req);
        const result = body.skip === true
          ? wizard.skipStep({ accountId: body.accountId, step: body.step, data: body.data })
          : wizard.saveStep({ accountId: body.accountId, step: body.step, data: body.data });
        return sendJson(res, 200, result);
      }
      if (method === 'GET' && path === '/api/v1/profile/onboarding/resume') {
        const accountId = url.searchParams.get('accountId') || '';
        return sendJson(res, 200, wizard.resume({ accountId }));
      }
      if (method === 'POST' && path === '/api/v1/profile/help/case') {
        const body = await readJson(req);
        return sendJson(res, 201, help.openSupportCase(body));
      }
      if (method === 'POST' && path === '/api/v1/profile/create') {
        const body = await readJson(req);
        return sendJson(res, 201, profiles.createProfile(body));
      }
      if (method === 'GET' && path === '/api/v1/profile/public') {
        const accountId = url.searchParams.get('accountId') || '';
        return sendJson(res, 200, profiles.getPublicBundle(accountId));
      }
      if (method === 'POST' && path === '/api/v1/profile/safety/report') {
        const body = await readJson(req);
        return sendJson(res, 201, badges.fileSafetyReport(body));
      }
      return sendJson(res, 404, { error: 'NOT_FOUND' });
    } catch (err) {
      const code = String(err?.message || 'INVALID_REQUEST');
      const status = code === 'PROFILE_NOT_FOUND' ? 404 : code === 'PRIVILEGE_ESCALATION_DENIED' ? 403 : 400;
      return sendProblem(res, { status, code, traceId });
    }
  };
}
