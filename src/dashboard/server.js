import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { nickKey } from '../customers.js';

const issueActions = new Set(['approve', 'deliver', 'reject', 'retry']);
const providerActions = new Set(['pause', 'resume']);
const maxBytes = 10 * 1024;
const csp = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'";

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function fail(res, status, message) {
  json(res, status, { ok: false, message });
}

function authorized(header, secret) {
  if (typeof header !== 'string') return false;
  const received = Buffer.from(header);
  return received.length === secret.length && timingSafeEqual(received, secret);
}

/** Cap the bytes retained, including when a client omits Content-Length. */
async function actionBody(req, res) {
  if (Number(req.headers['content-length']) > maxBytes) {
    fail(res, 413, 'Požiadavka je príliš veľká.');
    req.resume();
    return;
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      fail(res, 413, 'Požiadavka je príliš veľká.');
      req.resume();
      return;
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* Invalid JSON uses the same response as a non-object body. */ }
  fail(res, 400, 'Neplatné údaje požiadavky.');
}

async function validAction(body, getSnapshot) {
  const fields = Object.keys(body).length;
  if (body.action === 'credit') {
    return fields === 4 && Boolean(nickKey(body.customer)) && typeof body.pack === 'boolean'
      && Number.isFinite(body.amount) && Math.abs(body.amount) <= 10000
      && (await getSnapshot()).customers.some(c => nickKey(c.nick) === nickKey(body.customer));
  }
  if (issueActions.has(body.action)) return fields === 2 && Number.isSafeInteger(body.issue) && body.issue > 0;
  if (providerActions.has(body.action)) {
    return fields === 2 && typeof body.provider === 'string' && (await getSnapshot()).providers.some(p => p.name === body.provider);
  }
  return fields === 1 && body.action === 'run-once';
}

/**
 * Create an unbound local dashboard. The caller owns listen() and close().
 * `requirePageToken` (desktop app): the page itself also needs the token header, which the app adds to its own requests.
 * @param {{getSnapshot: Function, doAction: Function, html: string, token?: string, requirePageToken?: boolean, log?: Function}} options
 * @returns {import('node:http').Server}
 */
export function createDashboardServer({ getSnapshot, doAction, html, token = randomBytes(24).toString('hex'),
  requirePageToken = false, log }) {
  const secret = Buffer.from(token);
  if (!secret.length) throw new TypeError('Prázdny token.');
  const literal = JSON.stringify(token).slice(1, -1).replaceAll("'", '\\u0027').replaceAll('<', '\\u003c');
  const page = html.replaceAll('__SW_TOKEN__', () => literal);
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const port = req.socket.localPort;
    const hosts = ['127.0.0.1:' + port, 'localhost:' + port];
    try {
      if (!hosts.includes(req.headers.host)) return fail(res, 403, 'Nepovolený hostiteľ.');
      const { origin } = req.headers;
      if (req.method === 'POST' && origin !== undefined && !hosts.some(h => origin === 'http://' + h)) {
        return fail(res, 403, 'Nepovolený pôvod požiadavky.');
      }
      if ((requirePageToken || req.url.startsWith('/api/')) && !authorized(req.headers['x-offpeak-token'], secret)) {
        return fail(res, 403, 'Neplatný token.');
      }
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp });
        return res.end(page);
      }
      if (req.method === 'GET' && req.url === '/api/state') return json(res, 200, await getSnapshot());
      if (req.method === 'POST' && req.url === '/api/action') {
        const body = await actionBody(req, res);
        if (!body) return;
        if (!await validAction(body, getSnapshot)) return fail(res, 400, 'Neplatná akcia alebo parameter.');
        return json(res, 200, await doAction(body));
      }
      fail(res, 404, 'Cesta sa nenašla.');
    } catch (error) {
      log?.(error);
      fail(res, 500, 'Spracovanie požiadavky zlyhalo.');
    }
  });
  const listen = server.listen.bind(server);
  server.listen = (port = 4777, ...args) => {
    const callback = args.find(arg => typeof arg === 'function');
    if (typeof port === 'function') return listen(4777, '127.0.0.1', port);
    if (typeof port === 'object') port = port.port ?? 4777;
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('Neplatný port.');
    return listen(port, '127.0.0.1', callback);
  };
  return server;
}
