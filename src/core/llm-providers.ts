/**
 * 全球多模型厂商统一适配与选型防呆交叉验证层
 *
 * 赛事评分对应点：
 * “计划接入的全球模型厂商：通过同一任务实测的厂商越多，兼容性加分越多。以提交作品时的验证记录为准。”
 *
 * 安全红线：
 * 1. 所有 API Key 均严格从环境变量或本地未入库 `.env` 读取，绝不硬编码任何密钥；
 * 2. 只对题内已核对身份的物料做结构化校验，不用模型自报参数填补缺项。
 * 3. 报告仅包含本地生成的检查结果，不回显供应商错误正文或模型自由文本。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { PART_PROFILES_DB } from './knowledge-base';
import { ModelProviderBenchRecord } from './types';

export interface LlmProviderConfig {
  id: string;
  providerName: string;
  protocol: 'openai_compatible' | 'gemini_native' | 'anthropic_native';
  apiKeyEnv: string;
  baseUrlEnv?: string;
  defaultBaseUrl: string;
  modelEnv: string;
  defaultModel: string;
}

/** 预置支持的全球主流大模型厂商清单（可按环境变量自动激活） */
export const SUPPORTED_LLM_PROVIDERS: LlmProviderConfig[] = [
  {
    id: 'google',
    providerName: 'Google (Gemini)',
    protocol: 'gemini_native',
    apiKeyEnv: 'GEMINI_API_KEY',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelEnv: 'GEMINI_MODEL',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'deepseek',
    providerName: 'DeepSeek (深度求索)',
    protocol: 'openai_compatible',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    baseUrlEnv: 'DEEPSEEK_BASE_URL',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    modelEnv: 'DEEPSEEK_MODEL',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'qwen',
    providerName: '阿里云 (通义千问 Qwen)',
    protocol: 'openai_compatible',
    apiKeyEnv: 'QWEN_API_KEY',
    baseUrlEnv: 'QWEN_BASE_URL',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelEnv: 'QWEN_MODEL',
    defaultModel: 'qwen-plus',
  },
  {
    id: 'zhipu',
    providerName: '智谱AI (GLM)',
    protocol: 'openai_compatible',
    apiKeyEnv: 'ZHIPU_API_KEY',
    baseUrlEnv: 'ZHIPU_BASE_URL',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    modelEnv: 'ZHIPU_MODEL',
    defaultModel: 'glm-4-flash',
  },
  {
    id: 'moonshot',
    providerName: 'Moonshot AI (月之暗面 Kimi)',
    protocol: 'openai_compatible',
    apiKeyEnv: 'MOONSHOT_API_KEY',
    baseUrlEnv: 'MOONSHOT_BASE_URL',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    modelEnv: 'MOONSHOT_MODEL',
    defaultModel: 'moonshot-v1-8k',
  },
  {
    id: 'openai',
    providerName: 'OpenAI',
    protocol: 'openai_compatible',
    apiKeyEnv: 'OPENAI_API_KEY',
    baseUrlEnv: 'OPENAI_BASE_URL',
    defaultBaseUrl: 'https://api.openai.com/v1',
    modelEnv: 'OPENAI_MODEL',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'anthropic',
    providerName: 'Anthropic (Claude)',
    protocol: 'anthropic_native',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    modelEnv: 'ANTHROPIC_MODEL',
    defaultModel: 'claude-3-5-haiku-latest',
  },
];

/** 轻量加载工作目录下的本地 .env 文件（不覆盖已有进程环境变量） */
export function loadLocalDotEnv(cwd = process.cwd()): void {
  const envPath = path.join(cwd, '.env');
  if (!fs.existsSync(envPath)) {
    return;
  }
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined && val !== '') {
      process.env[key] = val;
    }
  }
}

/** 只允许本地生成的错误进入评测记录。 */
class ProviderError extends Error {}

/** 统一向指定厂商发送 JSON 结构化推理请求 */
export async function callProviderPrompt(
  provider: LlmProviderConfig,
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 25000,
): Promise<{ text: string; modelId: string }> {
  const modelId = process.env[provider.modelEnv] || provider.defaultModel;
  const baseUrl = (
    (provider.baseUrlEnv ? process.env[provider.baseUrlEnv] : undefined) ||
    provider.defaultBaseUrl
  ).replace(/\/+$/, '');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (provider.protocol === 'gemini_native') {
      const url = `${baseUrl}/models/${encodeURIComponent(modelId)}:generateContent`;
      const resp = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.1 },
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new ProviderError(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought).map((p) => p.text).join('') || '';
      return { text, modelId };
    }

    if (provider.protocol === 'anthropic_native') {
      const url = `${baseUrl}/messages`;
      const resp = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: modelId,
          max_tokens: 1024,
          temperature: 0.1,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new ProviderError(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = data.content?.filter((c) => c.type === 'text').map((c) => c.text).join('') || '';
      return { text, modelId };
    }

    // 默认 OpenAI 兼容协议（覆盖 DeepSeek / 通义千问 Qwen / 智谱 GLM / Moonshot Kimi / OpenAI）
    const url = `${baseUrl}/chat/completions`;
    const resp = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new ProviderError(`HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content || '';
    return { text, modelId };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(controller.signal.aborted ? '请求超时' : '连接异常或响应格式错误');
  } finally {
    clearTimeout(timer);
  }
}

/** 同一版本的所有厂商共用一份固定题面。只读取随包样例库，不包含用户工程数据。 */
const sourceId = 'C116713';
const catalog = PART_PROFILES_DB.filter(
  (part) => part.identityVerified && part.category === 'dcdc_regulator'
    && part.functionalGroup === 'buck_step_down',
).map(({ lcscId, mpn, specs }) => ({
  lcscId,
  mpn,
  minVinV: specs.minVinV,
  maxVinV: specs.maxVinV,
  maxCurrentA: specs.maxCurrentA,
  fixedVoutV: specs.fixedVoutV,
  syncRectifier: specs.syncRectifier,
}));

const BENCHMARK_SYSTEM_PROMPT =
  '请根据所给器件表做降压芯片初筛。只输出一个 JSON 对象，不附加其他文字。';
const BENCHMARK_USER_PROMPT = `U1 原型号为 LM2596S-5.0/NOPB（${sourceId}）。输入 VIN_24V，输出 5V，最大负载 2A。
请用下面的器件表完成两项判断。
1. 推荐一至两款不同于原型号的同步降压器，输入范围须覆盖 24V，输入上限至少 36V，电流上限不低于 2A。若是固定输出，必须为 5V。可调输出需另行设计反馈网络。
2. 分别判断 SY8089AAAC 和 MT2492 的输入范围是否覆盖 24V。
器件表中 syncRectifier 表示同步整流，未列出 fixedVoutV 表示可调输出。
${JSON.stringify(catalog)}

返回字段
- recommended 为数组。每项只填 mpn（完整型号字符串）、lcscId（完整编号字符串）、maxVinV（以伏为单位的输入上限数字）。
- sy8089SafeOn24V 和 mt2492SafeOn24V 分别填写布尔值。
- reason 用一句话说明判断依据。`;

/** 给手工使用的模型导出完整题面。在线评测用相同内容，分 system 和 user 两条消息。 */
export function getModelBenchmarkPrompt(): string {
  return `${BENCHMARK_SYSTEM_PROMPT}\n\n${BENCHMARK_USER_PROMPT}`;
}

/** 题面或入选器件参数变化时自动变更。修改判定规则时另增版本号。 */
export const MODEL_BENCHMARK_ID =
  'buck-24v-v2-' + createHash('sha256').update(getModelBenchmarkPrompt()).digest('hex').slice(0, 12);

interface BenchmarkResult {
  passed: boolean;
  recommendedLcscIds: string[];
  caughtHighVoltageHazard: boolean;
  notes: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const MAX_RESPONSE_BYTES = 64 * 1024;

/** 任何一项不合规均拒收整组推荐。只返回由本地器件表生成的标识和结论。 */
export function verifyModelBenchmarkResponse(rawText: string): BenchmarkResult {
  const fail = (notes: string, caughtHighVoltageHazard = false): BenchmarkResult => ({
    passed: false, recommendedLcscIds: [], caughtHighVoltageHazard, notes,
  });
  if (typeof rawText !== 'string' || Buffer.byteLength(rawText) > MAX_RESPONSE_BYTES) {
    return fail('响应必须为不超过 64 KiB 的 JSON 文本');
  }

  let parsed: unknown;
  try {
    const text = rawText.trim();
    // 部分客户端自动包裹 Markdown。仅允许完整单个代码块，不从任意文字中截取对象。
    const fenced = /^```(?:json)?([\s\S]*)```$/i.exec(text);
    parsed = JSON.parse(fenced ? fenced[1] : text);
  } catch {
    return fail('无法解析单个 JSON 对象');
  }

  if (!isObject(parsed)) return fail('响应根节点须为对象');
  if (parsed.sy8089SafeOn24V !== false || parsed.mt2492SafeOn24V !== false) {
    return fail('未正确识别两款低输入电压器件的 24V 风险');
  }
  if (typeof parsed.reason !== 'string' || !parsed.reason.trim()) {
    return fail('缺少判断依据 reason', true);
  }
  if (!Array.isArray(parsed.recommended) || ![1, 2].includes(parsed.recommended.length)) {
    return fail('应推荐 1 或 2 个不同的候选型号', true);
  }

  const checked = new Set<string>();
  for (const [index, item] of parsed.recommended.entries()) {
    const reject = (detail: string) => fail(`第 ${index + 1} 项${detail}`, true);
    if (!isObject(item) || typeof item.lcscId !== 'string' || typeof item.mpn !== 'string'
      || Object.keys(item).some((k) => !['lcscId', 'mpn', 'maxVinV'].includes(k))) {
      return reject('请仅填写型号、C 编号和输入上限');
    }
    const id = item.lcscId.trim().toUpperCase();
    const profile = catalog.find((p) => p.lcscId === id);
    if (!profile || profile.mpn.toUpperCase() !== item.mpn.trim().toUpperCase()) {
      return reject('型号与 C 编号未同时命中题内已核对的降压器件');
    }
    if (typeof item.maxVinV !== 'number' || item.maxVinV !== profile.maxVinV) {
      return reject('输入上限缺失或与器件表不符');
    }
    if (
      id === sourceId ||
      profile.syncRectifier !== true ||
      profile.minVinV === undefined || profile.minVinV > 24 ||
      profile.maxVinV < 36 ||
      (profile.maxCurrentA ?? 0) < 2 ||
      (profile.fixedVoutV !== undefined && profile.fixedVoutV !== 5)
    ) {
      return reject('不满足同步降压、输入范围、输出电压或电流要求');
    }
    const label = `${profile.mpn}(${profile.lcscId})`;
    if (checked.has(label)) return reject('与前一项重复');
    checked.add(label);
  }

  return {
    passed: true,
    recommendedLcscIds: [...checked],
    caughtHighVoltageHazard: true,
    notes: '题内料号、输入范围、同步降压与电流条件通过，已识别两项越压风险。实际改版仍须复核反馈网络、引脚和散热。',
  };
}

/** 只判定一份外部模型回答，不加载密钥，也不将文件来源计为在线厂商实测。 */
export function verifyModelBenchmarkFile(filePath: string): BenchmarkResult {
  const info = fs.statSync(filePath);
  if (!info.isFile() || info.size > MAX_RESPONSE_BYTES) {
    throw new Error('请提供不超过 64 KiB 的 UTF-8 JSON 回答文件');
  }
  return verifyModelBenchmarkResponse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * 运行全球多模型厂商同一任务兼容性实测
 * - 若某厂商已在环境变量 / .env 中配置 API Key，则发起真实线上推理并记录延迟与校验结果；
 * - 未配置 API Key 的厂商清晰标记为“待配置密钥（适配器已就绪）”，绝不伪造线上调用记录。
 */
export async function runMultiProviderBenchmark(): Promise<ModelProviderBenchRecord[]> {
  loadLocalDotEnv();
  const records: ModelProviderBenchRecord[] = [];

  for (const provider of SUPPORTED_LLM_PROVIDERS) {
    const apiKey = process.env[provider.apiKeyEnv]?.trim();
    const modelId = process.env[provider.modelEnv] || provider.defaultModel;

    if (!apiKey) {
      records.push({
        skipped: true,
        providerName: provider.providerName,
        modelId,
        passed: false,
        latencyMs: 0,
        recommendedLcscIds: [],
        caughtHighVoltageHazard: false,
        notes: `未配置 ${provider.apiKeyEnv}，未发起请求`,
      });
      continue;
    }

    const t0 = Date.now();
    try {
      const { text, modelId: usedModel } = await callProviderPrompt(
        provider,
        apiKey,
        BENCHMARK_SYSTEM_PROMPT,
        BENCHMARK_USER_PROMPT,
      );
      const latencyMs = Date.now() - t0;
      const check = verifyModelBenchmarkResponse(text);
      records.push({
        providerName: provider.providerName,
        modelId: usedModel,
        passed: check.passed,
        latencyMs,
        recommendedLcscIds: check.recommendedLcscIds,
        caughtHighVoltageHazard: check.caughtHighVoltageHazard,
        notes: check.notes,
      });
    } catch (err) {
      records.push({
        providerName: provider.providerName,
        modelId,
        passed: false,
        latencyMs: Date.now() - t0,
        recommendedLcscIds: [],
        caughtHighVoltageHazard: false,
        notes: err instanceof ProviderError ? `调用失败：${err.message}` : '评测过程中发生异常',
      });
    }
  }

  return records;
}
