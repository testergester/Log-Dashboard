// Site-wide privacy-first crash logger & activity breadcrumb recorder.
// Stores sanitized diagnostics locally per tab (7-day retention, ring buffer)
// and optionally forwards severe scrubbed crashes to /api/client-errors in production.

const STORAGE_PREFIX = 'dashfirebase:crashlog:v1:';
const TAB_ID_KEY = 'dashfirebase:crashlog:tab';
const REPORTING_PREF_KEY = 'dashfirebase:crashReportingEnabled';
const MAX_STEPS = 500;
const MAX_ERRORS = 100;
const MAX_TABS = 8;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const ALLOWED_TYPES = new Set([
  'Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError',
  'URIError', 'EvalError', 'AbortError', 'SecurityError', 'QuotaExceededError',
  'DOMException', 'HttpError',
]);

const ALLOWED_KINDS = new Set([
  'handled', 'request', 'runtime', 'unhandled-promise', 'resource', 'react-boundary',
]);

const ALLOWED_EVENTS = new Set([
  'page-open', 'page-leave', 'page-resume', 'page-hidden', 'page-visible',
  'click', 'submit', 'navigate', 'view-change', 'dialog-open', 'dialog-close',
  'online', 'offline', 'auth-change', 'request-start', 'request-success',
  'request-failure', 'notice', 'access-notice', 'draft-restored', 'draft-saved',
  'draft-cleared', 'export', 'error',
]);

function safeUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Scrubs sensitive data (emails, JWTs, Bearer tokens, API keys, long quoted PII)
 * from error messages while retaining actionable developer diagnostics.
 */
export function scrubText(raw, maxLen = 280) {
  let text = String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!text) return '';
  // Redact JWTs
  text = text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted-token]');
  // Redact Bearer / auth tokens & provider keys (AIza..., sk-..., ghp_...)
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]');
  text = text.replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/g, '[redacted-key]');
  // Redact email addresses
  text = text.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[redacted-email]');
  // Redact query params like ?key=... or ?token=...
  text = text.replace(/([?&](?:key|token|auth|api_key|apikey|password|secret)=)[^&\s]+/gi, '$1[redacted]');
  // Redact Firebase UID paths users/<uid>/
  text = text.replace(/(users\/)[A-Za-z0-9_-]{16,}(\/|$)/g, '$1[uid]$2');
  return text.slice(0, maxLen);
}

/** Extracts clean file:line:col frames without full local/host URLs or query strings. */
export function sanitizeStack(stack, maxFrames = 14) {
  if (!stack) return [];
  const lines = String(stack).split('\n').slice(0, 40);
  const frames = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    // Match file.js:12:34 or assets/main-abc.js:12:34
    const match = line.match(/(?:\/|\\|\b)([A-Za-z0-9._-]+\.(?:[mc]?js|jsx|ts|tsx))(?:\?[^:\s)]*)?:(\d+):(\d+)\)?/);
    if (match) {
      const fnMatch = line.match(/^at\s+([A-Za-z0-9_$.<>]+)\s+\(/);
      const prefix = fnMatch ? `${fnMatch[1]}@` : '';
      frames.push(`${prefix}${match[1]}:${match[2]}:${match[3]}`);
      if (frames.length >= maxFrames) break;
    }
  }
  return frames;
}

export function sanitizeComponentStack(componentStack, maxFrames = 10) {
  if (!componentStack) return [];
  return String(componentStack)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = l.match(/^at\s+([A-Za-z0-9_$.]+)/);
      return m ? m[1] : '';
    })
    .filter(Boolean)
    .slice(0, maxFrames);
}

export function sanitizeError(error) {
  const rawName = error?.name || 'Error';
  const name = ALLOWED_TYPES.has(rawName) ? rawName : 'Error';
  const rawMsg = typeof error === 'string' ? error : (error?.message || '');
  const message = scrubText(rawMsg) || 'Unexpected error';
  const code = typeof error?.code === 'string' ? scrubText(error.code, 64) : undefined;
  const status = Number.isInteger(error?.status) ? error.status : undefined;
  const stack = sanitizeStack(error?.stack);
  return {
    name,
    message,
    ...(code ? { code } : {}),
    ...(status ? { status } : {}),
    stack,
  };
}

function defaultProductionReporting() {
  try {
    return typeof import.meta !== 'undefined' && Boolean(import.meta.env?.PROD);
  } catch {
    return false;
  }
}

export function createCrashLogger({
  storage = globalThis.localStorage,
  sessionStore = globalThis.sessionStorage,
  page = 'main',
  version = '1.0.0',
  remoteEndpoint = '/api/client-errors',
  fetchImpl = globalThis.fetch?.bind(globalThis),
  defaultRemote = defaultProductionReporting(),
  now = () => Date.now(),
} = {}) {
  let tabId = safeUuid();
  try {
    const saved = sessionStore?.getItem(TAB_ID_KEY);
    if (/^[a-f0-9-]{36}$/.test(saved || '')) tabId = saved;
    sessionStore?.setItem(TAB_ID_KEY, tabId);
  } catch { /* ignore */ }

  const storageKey = STORAGE_PREFIX + safeUuid();
  let history = { steps: [], errors: [] };
  let persistTimer = null;
  let lastPruned = 0;
  let installed = false;
  let teardownFns = [];
  const listeners = new Set();
  const recentRemoteSent = new Map(); // fingerprint -> timestamp (dedupe bursts)

  function emit() {
    for (const fn of listeners) {
      try { fn(); } catch { /* never recurse into errors */ }
    }
  }

  function isValidEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const t = Date.parse(entry.time || '');
    return Number.isFinite(t) && t >= now() - RETENTION_MS;
  }

  function storageKeys() {
    if (!storage) return [];
    const keys = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k);
      }
    } catch { /* ignore */ }
    return keys;
  }

  function readBucket(k) {
    try {
      const parsed = JSON.parse(storage?.getItem(k) || '{}');
      return {
        steps: Array.isArray(parsed.steps) ? parsed.steps.filter(isValidEntry).slice(-MAX_STEPS) : [],
        errors: Array.isArray(parsed.errors) ? parsed.errors.filter(isValidEntry).slice(-MAX_ERRORS) : [],
      };
    } catch {
      return { steps: [], errors: [] };
    }
  }

  function persistNow() {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    if (!storage) return;
    try {
      history.steps = history.steps.filter(isValidEntry).slice(-MAX_STEPS);
      history.errors = history.errors.filter(isValidEntry).slice(-MAX_ERRORS);
      if (now() - lastPruned > 60_000) {
        const others = storageKeys()
          .filter((k) => k !== storageKey)
          .map((k) => {
            const b = readBucket(k);
            const newest = Math.max(0, ...[...b.steps, ...b.errors].map((e) => Date.parse(e.time) || 0));
            return { k, newest };
          })
          .sort((a, b) => b.newest - a.newest);
        others.forEach((item, idx) => {
          if (!item.newest || idx >= MAX_TABS - 1) {
            try { storage.removeItem(item.k); } catch { /* ignore */ }
          }
        });
        lastPruned = now();
      }
      storage.setItem(storageKey, JSON.stringify(history));
    } catch {
      // Storage full or disabled; trim aggressively and try once more
      try {
        history.steps = history.steps.slice(-100);
        history.errors = history.errors.slice(-30);
        storage.setItem(storageKey, JSON.stringify(history));
      } catch { /* ignore */ }
    }
  }

  function schedulePersist() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(persistNow, 250);
  }

  function isRemoteEnabled() {
    try {
      const pref = storage?.getItem(REPORTING_PREF_KEY);
      if (pref === 'false') return false;
      if (pref === 'true') return true;
    } catch { /* ignore */ }
    return Boolean(defaultRemote);
  }

  function setRemoteEnabled(enabled) {
    try {
      storage?.setItem(REPORTING_PREF_KEY, enabled ? 'true' : 'false');
    } catch { /* ignore */ }
    emit();
  }

  function cleanContext(details = {}) {
    const out = {};
    if (typeof details.action === 'string' && details.action.length <= 64) out.action = scrubText(details.action, 64);
    if (typeof details.target === 'string' && details.target.length <= 80) out.target = scrubText(details.target, 80);
    if (typeof details.view === 'string' && details.view.length <= 40) out.view = scrubText(details.view, 40);
    if (typeof details.level === 'string' && ['info', 'warn', 'error'].includes(details.level)) out.level = details.level;
    if (Number.isFinite(details.durationMs)) out.durationMs = Math.max(0, Math.min(3600000, Math.round(details.durationMs)));
    if (typeof details.requestId === 'string' && details.requestId.length <= 64) out.requestId = scrubText(details.requestId, 64);
    return out;
  }

  function baseEntry() {
    return {
      id: safeUuid(),
      time: new Date(now()).toISOString(),
      tab: tabId,
      page,
      version,
      online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    };
  }

  function step(event, details = {}) {
    try {
      const safeEvent = ALLOWED_EVENTS.has(event) ? event : 'notice';
      const entry = { ...baseEntry(), event: safeEvent, ...cleanContext(details) };
      history.steps.push(entry);
      if (history.steps.length > MAX_STEPS) history.steps = history.steps.slice(-MAX_STEPS);
      schedulePersist();
      emit();
      return entry.id;
    } catch {
      return null;
    }
  }

  function forwardRemote(entry) {
    if (!remoteEndpoint || !fetchImpl || !isRemoteEnabled()) return;
    if (!['runtime', 'unhandled-promise', 'react-boundary'].includes(entry.kind)) return;
    const fp = `${entry.page}|${entry.kind}|${entry.name}|${entry.message}|${entry.stack?.[0] || ''}`;
    const last = recentRemoteSent.get(fp) || 0;
    if (now() - last < 60_000) return;
    recentRemoteSent.set(fp, now());
    try {
      const payload = {
        id: entry.id,
        time: entry.time,
        page: entry.page,
        version: entry.version,
        kind: entry.kind,
        name: entry.name,
        message: entry.message,
        ...(entry.code ? { code: entry.code } : {}),
        ...(entry.status ? { status: entry.status } : {}),
        stack: (entry.stack || []).slice(0, 10),
        ...(entry.componentStack?.length ? { componentStack: entry.componentStack.slice(0, 8) } : {}),
        recentSteps: (entry.steps || []).slice(-10).map((s) => ({
          time: s.time,
          event: s.event,
          ...(s.action ? { action: s.action } : {}),
          ...(s.view ? { view: s.view } : {}),
          ...(s.target ? { target: s.target } : {}),
        })),
      };
      fetchImpl(remoteEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => { /* never loop on monitoring failure */ });
    } catch { /* ignore */ }
  }

  function record(error, details = {}) {
    try {
      const safe = sanitizeError(error);
      const kind = ALLOWED_KINDS.has(details.kind) ? details.kind : 'handled';
      const componentStack = details.componentStack ? sanitizeComponentStack(details.componentStack) : undefined;
      const entry = {
        ...baseEntry(),
        event: 'error',
        kind,
        ...cleanContext(details),
        ...safe,
        ...(componentStack?.length ? { componentStack } : {}),
        steps: history.steps.slice(-30),
      };
      history.errors.push(entry);
      if (history.errors.length > MAX_ERRORS) history.errors = history.errors.slice(-MAX_ERRORS);
      persistNow();
      emit();
      forwardRemote(entry);
      return entry;
    } catch {
      return null;
    }
  }

  function read() {
    const mergedSteps = [...history.steps];
    const mergedErrors = [...history.errors];
    for (const k of storageKeys()) {
      if (k === storageKey) continue;
      const b = readBucket(k);
      mergedSteps.push(...b.steps);
      mergedErrors.push(...b.errors);
    }
    const byTimeDesc = (a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0);
    return {
      page,
      version,
      tab: tabId,
      generatedAt: new Date(now()).toISOString(),
      steps: mergedSteps.filter(isValidEntry).sort(byTimeDesc).slice(0, MAX_STEPS),
      errors: mergedErrors.filter(isValidEntry).sort(byTimeDesc).slice(0, MAX_ERRORS),
    };
  }

  function clear() {
    history = { steps: [], errors: [] };
    for (const k of storageKeys()) {
      try { storage?.removeItem(k); } catch { /* ignore */ }
    }
    emit();
  }

  function exportJson() {
    return JSON.stringify(read(), null, 2);
  }

  function download(filename) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
    const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = filename || `teaching-desk-crashlog-${stamp}.json`;
    const blob = new Blob([exportJson()], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function describeTarget(el) {
    if (!el || typeof el.closest !== 'function') return '';
    const node = el.closest('[data-crash-target],[id],button,a,form');
    if (!node) return '';
    if (node.dataset?.crashTarget) return node.dataset.crashTarget;
    if (node.id) return '#' + node.id;
    const tag = (node.tagName || '').toLowerCase();
    const role = node.getAttribute?.('role');
    return role ? `${tag}[${role}]` : tag;
  }

  function install(win = globalThis.window, doc = globalThis.document) {
    if (installed || !win) return () => {};
    installed = true;

    const onError = (event) => {
      if (event?.error) {
        record(event.error, { kind: 'runtime' });
      } else if (event?.target && event.target !== win) {
        const tag = String(event.target.tagName || 'resource').toLowerCase();
        record(new Error(`Failed to load ${tag} resource`), { kind: 'resource', target: tag });
      } else if (event?.message) {
        record(new Error(event.message), { kind: 'runtime' });
      }
    };
    const onRejection = (event) => {
      const reason = event?.reason instanceof Error
        ? event.reason
        : new Error(typeof event?.reason === 'string' ? event.reason : 'Unhandled promise rejection');
      record(reason, { kind: 'unhandled-promise' });
    };
    const onOnline = () => step('online');
    const onOffline = () => step('offline');
    const onVisibility = () => step(doc?.visibilityState === 'hidden' ? 'page-hidden' : 'page-visible');
    const onPageHide = () => { step('page-leave'); persistNow(); };
    const onClick = (e) => {
      const target = describeTarget(e.target);
      if (target) step('click', { target });
    };
    const onSubmit = (e) => {
      const target = describeTarget(e.target);
      if (target) step('submit', { target });
    };

    win.addEventListener('error', onError, true);
    win.addEventListener('unhandledrejection', onRejection);
    win.addEventListener('online', onOnline);
    win.addEventListener('offline', onOffline);
    win.addEventListener('pagehide', onPageHide);
    doc?.addEventListener('visibilitychange', onVisibility);
    doc?.addEventListener('click', onClick, true);
    doc?.addEventListener('submit', onSubmit, true);

    step('page-open');

    const teardown = () => {
      win.removeEventListener('error', onError, true);
      win.removeEventListener('unhandledrejection', onRejection);
      win.removeEventListener('online', onOnline);
      win.removeEventListener('offline', onOffline);
      win.removeEventListener('pagehide', onPageHide);
      doc?.removeEventListener('visibilitychange', onVisibility);
      doc?.removeEventListener('click', onClick, true);
      doc?.removeEventListener('submit', onSubmit, true);
      installed = false;
    };
    teardownFns.push(teardown);
    return teardown;
  }

  function destroy() {
    teardownFns.forEach((fn) => fn());
    teardownFns = [];
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  }

  return {
    step,
    record,
    read,
    clear,
    exportJson,
    download,
    subscribe,
    install,
    destroy,
    persistNow,
    isRemoteEnabled,
    setRemoteEnabled,
  };
}

let singleton = null;

export function getCrashLog() {
  if (!singleton) {
    singleton = createCrashLogger({ page: 'main' });
  }
  return singleton;
}

export function installCrashLog({ page = 'main', version = '1.0.0' } = {}) {
  if (!singleton) {
    singleton = createCrashLogger({ page, version });
  }
  singleton.install();
  if (typeof globalThis.window !== 'undefined') {
    globalThis.window.CrashLog = {
      step: singleton.step,
      record: singleton.record,
      read: singleton.read,
      clear: singleton.clear,
      download: singleton.download,
      exportJson: singleton.exportJson,
      open: () => globalThis.window.dispatchEvent(new CustomEvent('dashfirebase:open-crashlog')),
      close: () => globalThis.window.dispatchEvent(new CustomEvent('dashfirebase:close-crashlog')),
    };
  }
  return singleton;
}

export const recordError = (error, details) => getCrashLog().record(error, details);
export const recordStep = (event, details) => getCrashLog().step(event, details);
export const readCrashLog = () => getCrashLog().read();
export const clearCrashLog = () => getCrashLog().clear();
export const downloadCrashLogJson = (filename) => getCrashLog().download(filename);
export const subscribeCrashLog = (fn) => getCrashLog().subscribe(fn);
export const isRemoteReportingEnabled = () => getCrashLog().isRemoteEnabled();
export const setRemoteReportingEnabled = (enabled) => getCrashLog().setRemoteEnabled(enabled);
