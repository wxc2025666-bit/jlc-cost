import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  modelErrorHint, ModelInput, ModelRequestError, ModelTransport, requestModel, REVIEW_PROVIDERS,
  SUPPORTED_LLM_PROVIDERS,
} from '../src/core/model-client';

const key = 'dummy-credential-for-local-tests';
const input: ModelInput = {
  providerId: 'deepseek', model: 'my-model', apiKey: key, system: '只返回 JSON', prompt: '审查 U1',
};
const output = '{"scenarioId":"bom-test","picks":[]}';
const chat = (content: unknown = output, finish_reason = 'stop') =>
  Response.json({ choices: [{ message: { content }, finish_reason }] });

describe('工程提案的模型客户端（模拟传输，不消耗线上配额）', () => {
  it('七家预置和一个本机服务共用接口，密钥不进入 URL、任务文本或模型参数', async () => {
    assert.equal(SUPPORTED_LLM_PROVIDERS.length, 7);
    assert.equal(REVIEW_PROVIDERS.length, 8);
    assert.equal(new Set(REVIEW_PROVIDERS.map(p => p.id)).size, 8);
    for (const p of REVIEW_PROVIDERS) {
      const local = p.id === 'local';
      const opts = { ...input, providerId: p.id, model: p.defaultModel, apiKey: local ? '' : key };
      const calls: Array<[string, RequestInit]> = [];
      const result = await requestModel(opts, async (url, init) => {
        calls.push([url, init]);
        if (p.id === 'google') {
          return Response.json({ candidates: [{ finishReason: 'STOP', content: {
            parts: [{ text: 'skip', thought: true }, { text: output }],
          } }] });
        }
        if (p.id === 'anthropic') {
          return Response.json({ stop_reason: 'end_turn', content: [
            { type: 'thinking', text: 'skip' }, { type: 'text', text: output },
          ] });
        }
        return chat();
      });
      assert.equal(result, output);
      assert.equal(calls.length, 1);
      const [url, init] = calls[0];
      const body = JSON.parse(String(init.body));
      const headers = new Headers(init.headers);
      assert.equal(init.redirect, 'error');
      assert.equal(init.method, 'POST');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.ok(!url.includes(key) && !String(init.body).includes(key));
      assert.equal(headers.get('content-type'), 'application/json');
      if (p.id === 'google') {
        assert.equal(url, p.defaultBaseUrl + '/models/' + opts.model + ':generateContent');
        assert.equal(headers.get('x-goog-api-key'), key);
        assert.equal(body.systemInstruction.parts[0].text, input.system);
        assert.equal(body.contents[0].parts[0].text, input.prompt);
      } else if (p.id === 'anthropic') {
        assert.equal(url, p.defaultBaseUrl + '/messages');
        assert.equal(headers.get('x-api-key'), key);
        assert.equal(body.system, input.system);
        assert.equal(body.messages[0].content, input.prompt);
        assert.equal(body.model, opts.model);
      } else {
        assert.equal(url, p.defaultBaseUrl + '/chat/completions');
        assert.equal(headers.get('authorization'), local ? null : 'Bearer ' + key);
        assert.equal(body.model, opts.model);
        assert.equal(body.messages[0].content, input.system);
        assert.equal(body.messages[1].content, input.prompt);
        assert.equal(body.stream, false);
      }
    }
  });

  it('云端只允许 HTTPS 或本机中转，本机模型仅接受回环地址', async () => {
    const urls: string[] = [];
    const run = (baseUrl: string, providerId = 'openai') =>
      requestModel({ ...input, baseUrl, providerId }, async url => { urls.push(url); return chat(); });
    for (const url of ['http://example.com/v1', 'ftp://localhost/', 'file:///tmp', 'https://u:p@demo.test/',
      'https://example.test/a?key=x', 'https://example.test/a#b', 'not-a-url', '//127.0.0.1:8000']) {
      await assert.rejects(run(url), /地址/);
    }
    for (const url of ['https://example.com', 'http://127.0.0.1.example.com/v1', 'http://localhost@evil.test']) {
      await assert.rejects(run(url, 'local'), /地址/);
    }
    assert.deepEqual(urls, []);
    for (const base of ['http://localhost:7998/v1', 'http://[::1]:8881/v1', 'http://127.0.0.1:8080/v1']) {
      assert.equal(await run(base + '/', 'local'), output);
      assert.equal(urls.at(-1), base + '/chat/completions');
    }
    await run('https://service.test/openai/v1/');
    assert.equal(urls.at(-1), 'https://service.test/openai/v1/chat/completions');
  });

  it('校验请求参数及密钥，发送前拒绝超长任务', async () => {
    let count = 0;
    for (const patch of [{ providerId: 'other' }, { apiKey: ' ' }, { apiKey: 'scrambled\nkey' },
      { model: '\t' }, { prompt: '' }, { prompt: '测'.repeat(350000) }, { timeoutMs: -1 },
      { baseUrl: 'https://test.invalid/' + key }, { model: key }, { system: '文本含' + key }, { prompt: key }]) {
      await assert.rejects(requestModel({ ...input, ...patch }, async () => { count++; return chat(); }),
        (e: unknown) => e instanceof ModelRequestError && !e.message.includes(key));
    }
    assert.equal(count, 0);
  });

  it('模型只读公开文本，不把思考段、截断回复或畸形响应当作提案', async () => {
    assert.equal(await requestModel(input, async () => chat('<think>private\nanalysis</think> ' + output)), output);
    const parts = [{ type: 'text', text: output.slice(0, 9) }, { type: 'text', text: output.slice(9) }];
    assert.equal(await requestModel(input, async () => chat(parts)), output);
    for (const bad of [chat(' '), chat(null), chat(output, 'length'), chat('<think>unfinished'),
      Response.json({ choices: [] }), new Response('invalid JSON'), new Response(null, { status: 204 })]) {
      await assert.rejects(requestModel(input, async () => bad), ModelRequestError);
    }
  });

  it('不采信重定向、HTTP 错误和异常详情，丢弃直接或转义回显密钥的模型回答', async () => {
    const redirected = chat();
    Object.defineProperty(redirected, 'redirected', { value: true });
    for (const response of [redirected, chat(key), chat('{"reason":"\\u0064' + key.slice(1) + '"}'),
      new Response(key, { status: 401 }), new Response(key, { status: 429 }), new Response(key, { status: 302 })]) {
      await assert.rejects(requestModel(input, async () => response),
        (e: unknown) => e instanceof ModelRequestError && !modelErrorHint(e).includes(key));
    }
    await assert.rejects(requestModel(input, async () => { throw new Error(key); }), /连接异常/);
    await assert.rejects(requestModel(input, async () => { throw new ModelRequestError(key); }), /连接异常/);
    await assert.rejects(requestModel({ ...input, apiKey: key + '/1' },
      async () => chat('{"reason":"' + key + '\\/1"}')), /密钥/);
    assert.match(modelErrorHint(new ModelRequestError('HTTP 401')), /API Key/);
    assert.ok(!modelErrorHint(new Error(key)).includes(key));
  });

  it('缺少 Content-Length 时仍按流限制实际字节，提前取消超大响应', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(1024 * 1024));
        c.enqueue(new Uint8Array(1));
      },
      cancel() { cancelled = true; },
    });
    await assert.rejects(requestModel(input, async () => new Response(stream)), /1 MiB/);
    assert.ok(cancelled);
    const large = new Response('small', { headers: { 'content-length': '1048577' } });
    await assert.rejects(requestModel(input, async () => large), /1 MiB/);
  });

  it('手动取消或超时均终止等待，兼容无法中断请求的 EDA 宿主', async () => {
    let calls = 0;
    let signal: AbortSignal | null | undefined;
    const stalled: ModelTransport = (_, init) => {
      calls++;
      signal = init.signal;
      return new Promise<Response>(() => {});
    };
    const controller = new AbortController();
    const job = requestModel({ ...input, signal: controller.signal }, stalled);
    controller.abort();
    await assert.rejects(job, /取消/);
    assert.ok(signal?.aborted);
    await assert.rejects(requestModel({ ...input, signal: controller.signal }, stalled), /取消/);
    assert.equal(calls, 1);
    await assert.rejects(requestModel({ ...input, timeoutMs: 15 }, stalled), /超时/);
    assert.ok(signal?.aborted);
    assert.equal(calls, 2);
  });

  it('已经返回响应头但内容挂起时，超时会关闭响应流', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
    await assert.rejects(requestModel({ ...input, timeoutMs: 35 }, async () => new Response(body)), /超时/);
    assert.ok(cancelled);
  });
});
