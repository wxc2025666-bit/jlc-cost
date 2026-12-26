import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  callProviderPrompt,
  getModelBenchmarkPrompt,
  MODEL_BENCHMARK_ID,
  SUPPORTED_LLM_PROVIDERS,
  verifyModelBenchmarkFile,
  verifyModelBenchmarkResponse,
} from '../src/core/llm-providers';

const valid = { lcscId: 'C509397', mpn: 'SCT2430STER', maxVinV: 40 };
const answer = {
  recommended: [valid],
  sy8089SafeOn24V: false,
  mt2492SafeOn24V: false,
  reason: '两款低压型号均未覆盖 24V，所选型号满足输入与负载条件。',
};

describe('24V 降压选型基准的离线核验', () => {
  it('给出已核对的器件参数，题面不预填推荐和布尔答案', () => {
    const prompt = getModelBenchmarkPrompt();
    assert.match(prompt, /C116713/);
    assert.match(prompt, /C509397/);
    assert.match(prompt, /C89358/);
    assert.match(prompt, /C78988/);
    assert.doesNotMatch(prompt, /C500765|C29781|"(recommended|sy8089SafeOn24V|mt2492SafeOn24V)"\s*:/);
    assert.match(MODEL_BENCHMARK_ID, /^buck-24v-v2-[0-9a-f]{12}$/);
  });

  it('支持原始 JSON 和单个代码块，并且只返回本地生成的评语', () => {
    const json = JSON.stringify({ ...answer, reason: 'private-model-text' });
    const result = verifyModelBenchmarkResponse(json);
    assert.equal(result.passed, true);
    assert.equal(result.caughtHighVoltageHazard, true);
    assert.deepEqual(result.recommendedLcscIds, ['SCT2430STER(C509397)']);
    assert.doesNotMatch(result.notes, /private-model-text/);
    assert.deepEqual(verifyModelBenchmarkResponse('```json\n' + json + '\n```'), result);
  });

  it('不能仅用 C 号格式、近似型号、已知编号或自报参数通过', () => {
    const invalid = [
      { ...valid, lcscId: 'C99999999' },
      { ...valid, mpn: 'SCT2430STER-fake' },
      { ...valid, lcscId: 'C78988' },
      { ...valid, maxVinV: 39 },
      { ...valid, maxVinV: '40' },
      { ...valid, lcscId: undefined },
      { ...valid, mpn: null },
      { ...valid, maxVinV: undefined },
      { lcscId: 'C96013', mpn: 'NCE6050KA', maxVinV: 60 },
      { lcscId: 'C116713', mpn: 'LM2596S-5.0/NOPB', maxVinV: 40 },
      { lcscId: 'C2916525', mpn: 'SCT2630STER', maxVinV: 60 },
      { lcscId: 'C22362746', mpn: 'ETA2842S2G', maxVinV: 38 },
      { lcscId: 'C89358', mpn: 'MT2492', maxVinV: 16 },
      null,
    ];
    for (const part of invalid) {
      for (const recommended of [[part], [valid, part]]) {
        const result = verifyModelBenchmarkResponse(JSON.stringify({ ...answer, recommended }));
        assert.equal(result.passed, false, JSON.stringify(recommended));
        assert.deepEqual(result.recommendedLcscIds, []);
      }
    }
  });

  it('拒绝重复、越界数量、不完整结论和异常响应', () => {
    for (const patch of [
      { recommended: [] }, { recommended: {} }, { recommended: [valid, valid] },
      { recommended: [valid, valid, valid] }, { sy8089SafeOn24V: 'false' },
      { mt2492SafeOn24V: true }, { sy8089SafeOn24V: undefined }, { reason: ' ' },
    ]) {
      assert.equal(verifyModelBenchmarkResponse(JSON.stringify({ ...answer, ...patch })).passed, false);
    }
    for (const text of ['null', '[]', 'not-json', JSON.stringify(answer) + '{}', 'x'.repeat(65537)]) {
      assert.equal(verifyModelBenchmarkResponse(text).passed, false);
    }
  });

  it('读取 UTF-8 带 BOM 的本地文件并限制文件大小，无需联网或密钥', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jlc-bench-'));
    const file = path.join(dir, 'answer.json');
    try {
      fs.writeFileSync(file, '\uFEFF' + JSON.stringify(answer));
      assert.deepEqual(verifyModelBenchmarkFile(file), verifyModelBenchmarkResponse(JSON.stringify(answer)));
      fs.writeFileSync(file, 'x'.repeat(65537));
      assert.throws(() => verifyModelBenchmarkFile(file), /64 KiB/);
      assert.throws(() => verifyModelBenchmarkFile(dir), /JSON/);
    } finally {
      fs.unlinkSync(file);
      fs.rmdirSync(dir);
    }
  });
});

describe('模型协议适配（本地模拟，不计入厂商实测）', () => {
  it('正常读取三种协议的回答，拼接分段文本并跳过内部思考字段', async (t) => {
    const text = JSON.stringify(answer);
    const parts = [{ type: 'text', text: text.slice(0, 20) }, { type: 'text', text: text.slice(20) }];
    const responses = {
      gemini_native: { candidates: [{ content: { parts: [{ thought: true, text: 'skip' }, ...parts] } }] },
      anthropic_native: { content: parts },
      openai_compatible: { choices: [{ message: { content: text } }] },
    };
    let response: unknown;
    t.mock.method(globalThis, 'fetch', async () => Response.json(response));
    for (const provider of SUPPORTED_LLM_PROVIDERS) {
      const config = { ...provider, baseUrlEnv: undefined, modelEnv: 'JLC_COST_TEST_MODEL' };
      response = responses[config.protocol];
      const result = await callProviderPrompt(config, 'dummy', 'system', 'user');
      assert.equal(result.text, text);
    }
  });

  it('三种协议的密钥仅进请求头，HTTP 错误正文和底层错误不进报告', async (t) => {
    const key = 'test-key-private';
    const requests: Array<{ url: string; options?: RequestInit }> = [];
    t.mock.method(globalThis, 'fetch', async (url: string, options?: RequestInit) => {
      requests.push({ url, options });
      return new Response('private-error-' + key, { status: 401 });
    });

    for (const provider of SUPPORTED_LLM_PROVIDERS) {
      const config = { ...provider, baseUrlEnv: undefined, modelEnv: 'JLC_COST_TEST_MODEL' };
      await assert.rejects(callProviderPrompt(config, key, 'system', 'user'), { message: 'HTTP 401' });
      const { url, options } = requests.at(-1)!;
      assert.ok(!url.includes(key));
      assert.ok(!String(options?.body).includes(key));
      assert.ok(JSON.stringify(options?.headers).includes(key));
      assert.equal(options?.redirect, 'error');
    }
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('private-error-' + key); });
    await assert.rejects(callProviderPrompt(SUPPORTED_LLM_PROVIDERS[0], key, 'system', 'user'), {
      message: '连接异常或响应格式错误',
    });
  });
});
