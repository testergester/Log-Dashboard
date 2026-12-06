import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCrashLogger, sanitizeError, sanitizeStack, scrubText} from '../src/crash-log.js';

function memStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key(i) { return [...m.keys()][i] ?? null; },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
  };
}

test('scrubText redacts emails, JWTs, Bearer tokens, API keys, and Firebase UIDs', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiJhYmNkIn0.signature12345678';
  const raw = `Auth failed for teacher@school.edu with Bearer supersecrettoken123 and ${jwt} key=AIzaSyA12345678901234567890123 at users/abcdef12345678901234/students`;
  const clean = scrubText(raw, 400);
  assert.equal(clean.includes('teacher@school.edu'), false);
  assert.equal(clean.includes('supersecrettoken123'), false);
  assert.equal(clean.includes('signature12345678'), false);
  assert.equal(clean.includes('AIzaSyA12345678901234567890123'), false);
  assert.equal(clean.includes('abcdef12345678901234'), false);
  assert.match(clean, /\[redacted-email\]/);
  assert.match(clean, /\[redacted-token\]/);
  assert.match(clean, /\[uid\]/);
});

test('sanitizeStack extracts clean file:line:col frames without host URLs or query strings', () => {
  const stack = `TypeError: Cannot read properties of null\n    at saveAll (https://desk.example/assets/main-AbC123.js?v=99:412:18)\n    at file:///Users/secret/src/SessionView.jsx:290:7`;
  const frames = sanitizeStack(stack);
  assert.deepEqual(frames, ['saveAll@main-AbC123.js:412:18', 'SessionView.jsx:290:7']);
  const desc = sanitizeError({name: 'TypeError', message: 'Boom for user@example.com', stack});
  assert.equal(desc.name, 'TypeError');
  assert.equal(desc.message, 'Boom for [redacted-email]');
  assert.equal(desc.stack.length, 2);
});

test('createCrashLogger records breadcrumbs, attaches last 30 steps to errors, persists, clears, and deduplicates remote reporting', () => {
  const storage = memStorage();
  const sessionStore = memStorage();
  const remoteCalls = [];
  let t = 1_700_000_000_000;
  const logger = createCrashLogger({
    storage,
    sessionStore,
    page: 'main',
    version: '2.0.0',
    defaultRemote: true,
    now: () => (t += 100),
    fetchImpl: async (url, opts) => {
      remoteCalls.push({url, body: JSON.parse(opts.body)});
      return {ok: true, status: 202};
    },
  });

  for (let i = 0; i < 35; i++) logger.step('click', {target: '#btn-' + i});
  const makeRenderError = () => new TypeError('Unexpected state in render');
  const entry = logger.record(makeRenderError(), {
    kind: 'react-boundary',
    view: 'session',
    componentStack: 'at SessionView\n at ErrorBoundary\n at UnifiedApp',
  });
  assert.equal(entry.kind, 'react-boundary');
  assert.equal(entry.steps.length, 30);
  assert.deepEqual(entry.componentStack, ['SessionView', 'ErrorBoundary', 'UnifiedApp']);
  assert.equal(remoteCalls.length, 1);
  assert.equal(remoteCalls[0].url, '/api/client-errors');
  assert.equal(remoteCalls[0].body.kind, 'react-boundary');

  // Same error from same call site within 60s is deduplicated for remote reporting
  logger.record(makeRenderError(), {kind: 'react-boundary', view: 'session'});
  assert.equal(remoteCalls.length, 1);

  // Handled errors stay local and are not forwarded remotely
  logger.record(new Error('Validation error'), {kind: 'handled', action: 'saveLog'});
  assert.equal(remoteCalls.length, 1);

  const snap = logger.read();
  assert.equal(snap.errors.length, 3);
  assert.equal(snap.steps.length, 35);

  logger.clear();
  const cleared = logger.read();
  assert.equal(cleared.errors.length, 0);
  assert.equal(cleared.steps.length, 0);
  logger.destroy();
});
