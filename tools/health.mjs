// B02.1 local prototype. A missing database probe must never report ready.
import { createServer } from 'node:http';
import { postgresReadiness } from './postgres-readiness.mjs';

const live = '/api/v1/health/live';
const ready = '/api/v1/health/ready';
const messages = {
  en: ['Service status', 'Ready', 'Unavailable'],
  te: ['సేవ స్థితి', 'సిద్ధంగా ఉంది', 'అందుబాటులో లేదు'],
  hi: ['सेवा की स्थिति', 'तैयार', 'उपलब्ध नहीं'],
};

async function isReady(probe) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => {
      resolve(false);
      controller.abort();
    }, 1000);
  });
  try {
    return (await Promise.race([probe(controller.signal), deadline])) === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function healthHandler(probe = () => false) {
  return async (req, res) => {
    const [path, query] = req.url.split('?', 2);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    function send(code, status) {
      res.writeHead(code);
      res.end(JSON.stringify({ status }));
    }
    if (![live, ready, '/'].includes(path)) return send(404, 'not found');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return send(405, 'method not allowed');
    }
    if (path === live) return send(200, 'live');

    const ok = await isReady(probe);
    if (path === ready) return ok ? send(200, 'ready') : send(503, 'unavailable');

    const requested = new URLSearchParams(query).get('lang');
    const lang = Object.hasOwn(messages, requested) ? requested : 'en';
    const [title, up, down] = messages[lang];
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="${lang}"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>MAN-FUND | ${title}</title><main><h1>MAN-FUND</h1>
      <h2>${title}</h2><p>${ok ? up : down}</p>
      <nav><a href="?lang=en">English</a> · <a href="?lang=te">తెలుగు</a> · <a href="?lang=hi">हिन्दी</a></nav>
      </main></html>`);
  };
}

export function start(probe) {
  return createServer(healthHandler(probe)).listen(0, '127.0.0.1');
}

export function startWithPostgres(pool) {
  return start(postgresReadiness(pool));
}

if (import.meta.main) {
  const server = start();
  server.once('listening', () => console.log('http://127.0.0.1:' + server.address().port));
}
