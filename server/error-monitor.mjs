// Production server error monitoring, structured stderr logging,
// optional webhook forwarding (ERROR_WEBHOOK_URL), and POST /api/client-errors ingestion.
import crypto from 'node:crypto';

const MAX_CLIENT_BODY = 16 * 1024;
const CLIENT_RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const DEDUPE_WINDOW_MS = 60 * 1000;
const MAX_BUFFER = 100;

const ALLOWED_KINDS = new Set(['runtime', 'unhandled-promise', 'react-boundary', 'resource', 'request', 'handled', 'server']);
const ALLOWED_PAGES = new Set(['main', 'classic', 'analysis', 'server']);

function collectSecrets(env = {}) {
  const values = [];
  for (const k of ['DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY', 'ERROR_WEBHOOK_URL', 'FIREBASE_SERVICE_ACCOUNT']) {
    const v = String(env[k] || '').trim();
    if (v.length >= 8 && !v.startsWith('{') && !v.startsWith('./') && !v.startsWith('/')) {
      values.push(v);
    }
  }
  return values;
}

export function redactServerText(raw, secrets = [], maxLen = 500) {
  let s = String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  for (const secret of secrets) {
    if (secret && s.includes(secret)) s = s.split(secret).join('[redacted-secret]');
  }
  s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted-token]');
  s = s.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]');
  s = s.replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/g, '[redacted-key]');
  s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[redacted-email]');
  return s.slice(0, maxLen);
}

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

async function readBodyLimited(req, limit = MAX_CLIENT_BODY) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const err = new Error('Crash report payload is too large.');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON payload.');
    err.status = 400;
    throw err;
  }
}

export function createErrorMonitor({
  env = process.env,
  fetchImpl = globalThis.fetch,
  logger = (line) => process.stderr.write(line + '\n'),
  now = () => Date.now(),
} = {}) {
  const secrets = collectSecrets(env);
  const webhookUrl = String(env.ERROR_WEBHOOK_URL || '').trim();
  const events = [];
  const rateByIp = new Map();
  const webhookDedupe = new Map();
  let errorCount = 0;
  let lastErrorAt = null;
  const startedAt = now();

  function recordIncident(entry) {
    errorCount++;
    lastErrorAt = entry.time;
    events.push(entry);
    if (events.length > MAX_BUFFER) events.shift();

    try {
      logger(JSON.stringify({ service: 'dashfirebase', level: 'error', ...entry }));
    } catch { /* ignore logger error */ }

    if (webhookUrl && fetchImpl && /^https?:\/\//.test(webhookUrl)) {
      const fp = `${entry.source}|${entry.kind}|${entry.name}|${entry.message}`;
      const last = webhookDedupe.get(fp) || 0;
      if (now() - last >= DEDUPE_WINDOW_MS) {
        webhookDedupe.set(fp, now());
        Promise.resolve(fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: `[DashFirebase ${entry.source}/${entry.kind}] ${entry.name}: ${entry.message}`,
            event: entry,
          }),
        })).catch(() => { /* never crash on webhook failure */ });
      }
    }
    return entry;
  }

  function reportServerError(error, context = {}) {
    const id = crypto.randomUUID();
    const stack = String(error?.stack || '')
      .split('\n')
      .slice(0, 12)
      .map((l) => redactServerText(l, secrets, 240))
      .filter(Boolean);
    return recordIncident({
      id,
      time: new Date(now()).toISOString(),
      source: 'server',
      kind: ALLOWED_KINDS.has(context.kind) ? context.kind : 'server',
      route: redactServerText(context.route || '', secrets, 120),
      method: redactServerText(context.method || '', secrets, 16),
      status: Number.isInteger(context.status) ? context.status : 500,
      name: redactServerText(error?.name || 'Error', secrets, 64) || 'Error',
      message: redactServerText(error?.message || String(error || 'Unknown server error'), secrets, 300),
      stack,
    });
  }

  function validateClientPayload(body) {
    if (!body || typeof body !== 'object') {
      const err = new Error('Invalid crash payload.');
      err.status = 400;
      throw err;
    }
    const page = ALLOWED_PAGES.has(body.page) ? body.page : 'main';
    const kind = ALLOWED_KINDS.has(body.kind) ? body.kind : 'runtime';
    const name = redactServerText(body.name || 'Error', secrets, 64) || 'Error';
    const message = redactServerText(body.message || '', secrets, 280);
    if (!message) {
      const err = new Error('Crash report requires a message.');
      err.status = 400;
      throw err;
    }
    const stack = Array.isArray(body.stack)
      ? body.stack.slice(0, 12).map((f) => redactServerText(f, secrets, 160)).filter(Boolean)
      : [];
    const componentStack = Array.isArray(body.componentStack)
      ? body.componentStack.slice(0, 10).map((f) => redactServerText(f, secrets, 80)).filter(Boolean)
      : [];
    const recentSteps = Array.isArray(body.recentSteps)
      ? body.recentSteps.slice(-10).map((s) => ({
          time: redactServerText(s?.time || '', secrets, 40),
          event: redactServerText(s?.event || '', secrets, 40),
          ...(s?.action ? { action: redactServerText(s.action, secrets, 64) } : {}),
          ...(s?.view ? { view: redactServerText(s.view, secrets, 40) } : {}),
          ...(s?.target ? { target: redactServerText(s.target, secrets, 80) } : {}),
        }))
      : [];
    return {
      id: crypto.randomUUID(),
      time: new Date(now()).toISOString(),
      source: 'client',
      page,
      version: redactServerText(body.version || 'unknown', secrets, 32),
      kind,
      name,
      message,
      ...(body.code ? { code: redactServerText(body.code, secrets, 64) } : {}),
      stack,
      ...(componentStack.length ? { componentStack } : {}),
      ...(recentSteps.length ? { recentSteps } : {}),
    };
  }

  function checkRateLimit(ip) {
    const t = now();
    const list = (rateByIp.get(ip) || []).filter((ts) => t - ts < RATE_WINDOW_MS);
    if (list.length >= CLIENT_RATE_LIMIT) {
      rateByIp.set(ip, list);
      return false;
    }
    list.push(t);
    rateByIp.set(ip, list);
    return true;
  }

  async function middleware(req, res, next) {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/api/client-errors') {
      if (next) return next();
      res.writeHead(404).end();
      return;
    }

    const send = (status, payload) => {
      if (!res.destroyed) {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify(payload));
      }
    };

    try {
      if (req.method !== 'POST') return send(405, { error: 'Use POST for client error reports.' });
      const allowedOrigin = env.APP_ORIGIN || ('http://' + req.headers.host);
      if (req.headers.origin && req.headers.origin !== allowedOrigin) {
        return send(403, { error: 'Untrusted origin.' });
      }
      if (!req.headers['content-type']?.startsWith('application/json')) {
        return send(415, { error: 'Send JSON crash reports.' });
      }
      const ip = clientIp(req);
      if (!checkRateLimit(ip)) {
        return send(429, { error: 'Too many crash reports from this client.' });
      }
      const body = await readBodyLimited(req);
      const entry = validateClientPayload(body);
      recordIncident(entry);
      return send(202, { ok: true, id: entry.id });
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 400;
      return send(status, { error: error?.message || 'Invalid crash report.' });
    }
  }

  function installProcessHandlers() {
    const onUncaught = (err) => {
      reportServerError(err, { kind: 'server', route: 'process:uncaughtException' });
    };
    const onUnhandled = (reason) => {
      const err = reason instanceof Error ? reason : new Error(String(reason || 'Unhandled rejection'));
      reportServerError(err, { kind: 'unhandled-promise', route: 'process:unhandledRejection' });
    };
    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUnhandled);
    return () => {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
    };
  }

  function getSummary() {
    return { startedAt, errorCount, lastErrorAt, recent: [...events] };
  }

  return {
    middleware,
    reportServerError,
    installProcessHandlers,
    getSummary,
  };
}
