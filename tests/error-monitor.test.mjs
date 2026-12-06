import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createErrorMonitor, redactServerText} from '../server/error-monitor.mjs';

test('redactServerText strips configured secrets and tokens', () => {
  const out = redactServerText('Failed with sk-secretkey123456789 and secret-deepseek-val for a@b.com', ['secret-deepseek-val']);
  assert.equal(out.includes('secret-deepseek-val'), false);
  assert.equal(out.includes('sk-secretkey123456789'), false);
  assert.equal(out.includes('a@b.com'), false);
});

test('errorMonitor handles POST /api/client-errors with origin, schema, size, rate-limit, and webhook checks', async () => {
  const logged = [];
  const webhooks = [];
  const monitor = createErrorMonitor({
    env: {
      APP_ORIGIN: 'https://desk.example',
      DEEPSEEK_API_KEY: 'my-super-secret-deepseek',
      ERROR_WEBHOOK_URL: 'https://hooks.example/alert',
    },
    logger: (line) => logged.push(JSON.parse(line)),
    fetchImpl: async (url, opts) => {
      webhooks.push({url, body: JSON.parse(opts.body)});
      return new Response('ok', {status: 200});
    },
  });

  const server = http.createServer((req, res) => monitor.middleware(req, res, () => { res.writeHead(404).end(); }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (body, headers = {}) => fetch(base + '/api/client-errors', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: 'https://desk.example', ...headers},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

  try {
    // Rejects untrusted origin, wrong content-type, missing message, and oversized payload
    assert.equal((await send({message: 'err'}, {Origin: 'https://evil.example'})).status, 403);
    assert.equal((await send('plain', {'Content-Type': 'text/plain'})).status, 415);
    assert.equal((await send({page: 'main'})).status, 400);
    assert.equal((await send({message: 'x'.repeat(20 * 1024)})).status, 413);

    // Accepts valid scrubbed crash report and triggers webhook
    const ok = await send({
      page: 'main',
      version: '2.0.0',
      kind: 'react-boundary',
      name: 'TypeError',
      message: 'Crash leaking my-super-secret-deepseek and user@test.com',
      stack: ['SessionView.jsx:10:2'],
    });
    assert.equal(ok.status, 202);
    const json = await ok.json();
    assert.equal(json.ok, true);
    assert.ok(json.id);

    assert.equal(logged.length, 1);
    assert.equal(logged[0].source, 'client');
    assert.equal(logged[0].message.includes('my-super-secret-deepseek'), false);
    assert.equal(logged[0].message.includes('user@test.com'), false);
    assert.equal(webhooks.length, 1);
    assert.equal(webhooks[0].url, 'https://hooks.example/alert');

    // Direct server error reporting also redacts secrets and deduplicates webhook
    monitor.reportServerError(new Error('DB crash my-super-secret-deepseek'), {route: '/api/school/mutate', status: 500});
    monitor.reportServerError(new Error('DB crash my-super-secret-deepseek'), {route: '/api/school/mutate', status: 500});
    assert.equal(logged.length, 3);
    assert.equal(webhooks.length, 2); // second identical server error deduped within 60s
    assert.equal(monitor.getSummary().errorCount, 3);

    // Rate limit kicks in after 20 requests/hour from same IP (we already sent 3 valid/bad past rate limit)
    let got429 = false;
    for (let i = 0; i < 25; i++) {
      const r = await send({page: 'main', kind: 'runtime', message: `Burst ${i}`});
      if (r.status === 429) { got429 = true; break; }
    }
    assert.equal(got429, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
