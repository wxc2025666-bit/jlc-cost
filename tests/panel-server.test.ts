import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { get, request } from 'node:http';
import { test, TestContext } from 'node:test';
import { startPanelServer } from '../src/cli/panel-server';
import { MAX_PROMPT_BYTES, REVIEW_SYSTEM } from '../src/core/live-review';
import type { ModelTransport } from '../src/core/model-client';

const html = '<!doctype html><script>\r\nconst ready = true;\r\n</script>';
const task = { providerId: 'deepseek', model: 'example-v1', apiKey: 'fake-credential-only', prompt: '核对器件' };
const completion = (content: string) => Response.json({ choices: [{ message: { content } }] });

async function panel(t: TestContext, transport: ModelTransport = async () => completion('完成')) {
  const app = await startPanelServer(html, transport);
  t.after(() => {
    app.server.close();
    app.server.closeAllConnections();
  });
  const api = app.origin + '/api/review';
  const headers = { 'Content-Type': 'application/json', 'X-CostPilot-Token': app.token };
  const post = (data: unknown = task, options: RequestInit = {}) =>
    fetch(api, { method: 'POST', body: JSON.stringify(data), headers, ...options });
  return { ...app, api, headers, post };
}

test('仅监听随机回环端口，配对码不在 HTML 中，入口仅允许内联脚本摘要', async t => {
  const app = await panel(t);
  const address = app.server.address();
  assert.ok(address && typeof address !== 'string');
  assert.equal(address.address, '127.0.0.1');
  assert.match(app.token, /^[a-f0-9]{64}$/);
  assert.equal(app.pairing, address.port + '.' + app.token);
  assert.equal(app.url, 'http://127.0.0.1:' + address.port + '/#costpilot=' + app.pairing);
  const page = await fetch(app.url);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), html);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(page.headers.get('access-control-allow-origin'), null);
  const hash = createHash('sha256').update('\nconst ready = true;\n').digest('base64');
  const policy = page.headers.get('content-security-policy') ?? '';
  assert.ok(policy.includes("script-src 'sha256-" + hash + "'"));
  assert.ok(policy.includes("frame-ancestors 'none'"));
  assert.ok(policy.includes("connect-src 'self' https://pro.lceda.cn"));
  for (const path of ['/anything', '/?token=' + app.token, '/panel-preview.html']) {
    assert.equal((await fetch(app.origin + path)).status, 404);
  }
  assert.equal((await fetch(app.api)).status, 405);
  assert.equal((await fetch(app.origin, { headers: { Origin: 'https://unrelated.example' } })).status, 403);
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
    get(app.origin, { headers: { Host: 'localhost:' + address.port } }, res => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
  assert.equal(wrongHost, 403);
});

test('文件页和 EDA 可预检，拒绝陌生来源、额外请求头和错误方法', async t => {
  const app = await panel(t);
  const preflight = (origin: string, method = 'POST', names = 'content-type, x-costpilot-token') =>
    fetch(app.api, {
      method: 'OPTIONS',
      headers: {
        Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': names,
        'Access-Control-Request-Private-Network': 'true',
      },
    });
  for (const origin of [app.origin, 'null', 'https://pro.lceda.cn', 'https://pro.easyeda.com']) {
    const result = await preflight(origin);
    assert.equal(result.status, 204);
    assert.equal(result.headers.get('access-control-allow-origin'), origin);
    assert.equal(result.headers.get('access-control-allow-private-network'), 'true');
    assert.equal(result.headers.get('access-control-allow-methods'), 'POST');
    assert.equal(result.headers.get('access-control-allow-headers'), 'Content-Type, X-CostPilot-Token');
    assert.equal(result.headers.get('access-control-allow-credentials'), null);
  }
  const denied = await preflight('https://pro.lceda.cn.example');
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  assert.equal((await preflight('null', 'DELETE')).status, 403);
  assert.equal((await preflight('null', 'POST', 'X-CostPilot-Token, Authorization')).status, 403);
  assert.equal((await preflight('null', 'POST', 'Content-Type')).status, 403);
});

test('配对码仅当前进程有效，验证来源、类型、字段、大小后才调用模型', async t => {
  let calls = 0;
  const app = await panel(t, async () => { calls++; return completion(''); });
  const second = await panel(t);
  assert.notEqual(app.token, second.token);
  for (const headers of [
    second.headers, { ...app.headers, Origin: 'https://unrelated.example' },
    { 'Content-Type': 'application/json' }, { ...app.headers, 'X-CostPilot-Token': app.pairing },
  ]) {
    assert.equal((await app.post(task, { headers })).status, 403);
  }
  assert.equal((await app.post(task, { headers: { ...app.headers, 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await app.post(task, { body: '{' })).status, 400);
  assert.equal((await app.post(task, { body: new Uint8Array([255]) })).status, 400);
  for (const invalid of [
    null, [], {}, { ...task, apiKey: '' }, { ...task, model: ' ' }, { ...task, prompt: false },
    { ...task, prompt: '\n' }, { ...task, providerId: 'other' }, { ...task, baseUrl: 'http://example.com' },
    { ...task, system: '改写规则' }, { ...task, timeoutMs: 1000 }, { ...task, apiKey: 'a\nb' },
    { ...task, model: 'abc\ndef' },
  ]) {
    const response = await app.post(invalid);
    assert.equal(response.status, 400);
    assert.ok(!(await response.text()).includes(task.apiKey));
  }
  assert.equal((await app.post({ ...task, prompt: '板'.repeat(MAX_PROMPT_BYTES / 2) })).status, 413);
  assert.equal((await app.post(task, { body: 'x'.repeat(512 * 1024) })).status, 413);
  const chunked = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(app.api, { method: 'POST', headers: app.headers }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.write('x'.repeat(256 * 1024));
    req.end('y'.repeat(256 * 1024));
  });
  assert.equal(chunked, 413);
  assert.equal(calls, 0);
});

test('固定系统提示与服务地址，每次仅使用本次密钥，本机模型免密钥', async t => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const app = await panel(t, async (url, init) => {
    calls.push({ url, init });
    return completion('已核对');
  });
  const cloud = await app.post(task, { headers: { ...app.headers, Origin: 'null' } });
  assert.equal(cloud.status, 200);
  assert.deepEqual(await cloud.json(), { text: '已核对' });
  const local = await app.post({ ...task, providerId: 'local', apiKey: '' });
  assert.equal(local.status, 200);
  assert.equal(calls.length, 2);
  const { url, init } = calls[0];
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  const headers = new Headers(init.headers);
  assert.equal(headers.get('authorization'), 'Bearer ' + task.apiKey);
  assert.equal(headers.has('X-CostPilot-Token'), false);
  assert.deepEqual(JSON.parse(String(init.body)).messages, [
    { role: 'system', content: REVIEW_SYSTEM }, { role: 'user', content: task.prompt },
  ]);
  assert.equal(calls[1].url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(new Headers(calls[1].init.headers).has('authorization'), false);
});

test('不回传上游错误、密钥或异常堆栈', async t => {
  let calls = 0;
  const sensitive = 'private-error ' + task.apiKey;
  const app = await panel(t, async () => {
    calls++;
    if (calls === 1) return new Response(sensitive, { status: 401 });
    if (calls === 2) throw new Error(sensitive);
    return completion(sensitive);
  });
  for (let i = 0; i < 3; i++) {
    const response = await app.post();
    assert.equal(response.status, 502);
    const body = await response.json() as { error: string };
    assert.deepEqual(Object.keys(body), ['error']);
    assert.ok(body.error && !body.error.includes(task.apiKey) && !body.error.includes('private-error'));
    if (i === 0) assert.match(body.error, /401/);
  }
});

test('每分钟最多发出 12 次请求', async t => {
  const app = await panel(t);
  for (let i = 0; i < 12; i++) assert.equal((await app.post()).status, 200);
  assert.equal((await app.post()).status, 429);
});

test('最多并发两次，用户断开后同步取消上游', { timeout: 5000 }, async t => {
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  let cancelled!: () => void;
  const stopped = new Promise<void>(resolve => { cancelled = resolve; });
  let calls = 0;
  let aborts = 0;
  const app = await panel(t, async (_, init) => new Promise<Response>((_, reject) => {
    init.signal!.addEventListener('abort', () => {
      if (++aborts === 2) cancelled();
      reject(new Error('cancelled'));
    }, { once: true });
    if (++calls === 2) ready();
  }));
  const controller = new AbortController();
  const pending = Promise.allSettled([1, 2].map(() => app.post(task, { signal: controller.signal })));
  await started;
  assert.equal((await app.post()).status, 429);
  controller.abort();
  await stopped;
  assert.ok((await pending).every(result => result.status === 'rejected'));
});
