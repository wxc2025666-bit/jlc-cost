/** 面板与 CLI 共用的无状态协议层。不读取 .env、不写缓存、不同服务商之间不自动重试。 */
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
    defaultModel: 'gemini-3.8-flash',
  },
  {
    id: 'deepseek',
    providerName: 'DeepSeek (深度求索)',
    protocol: 'openai_compatible',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    baseUrlEnv: 'DEEPSEEK_BASE_URL',
    defaultBaseUrl: 'https://api.deepseek.com',
    modelEnv: 'DEEPSEEK_MODEL',
    defaultModel: 'deepseek-flash',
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
    defaultModel: 'glm-5.3-flash',
  },
  {
    id: 'moonshot',
    providerName: 'Moonshot AI (月之暗面 Kimi)',
    protocol: 'openai_compatible',
    apiKeyEnv: 'MOONSHOT_API_KEY',
    baseUrlEnv: 'MOONSHOT_BASE_URL',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    modelEnv: 'MOONSHOT_MODEL',
    defaultModel: 'kimi-k3.2-flash',
  },
  {
    id: 'openai',
    providerName: 'OpenAI',
    protocol: 'openai_compatible',
    apiKeyEnv: 'OPENAI_API_KEY',
    baseUrlEnv: 'OPENAI_BASE_URL',
    defaultBaseUrl: 'https://api.openai.com/v1',
    modelEnv: 'OPENAI_MODEL',
    defaultModel: 'gpt-6-luna',
  },
  {
    id: 'anthropic',
    providerName: 'Anthropic (Claude)',
    protocol: 'anthropic_native',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    modelEnv: 'ANTHROPIC_MODEL',
    defaultModel: 'claude-haiku-5-5',
  },
];

export const REVIEW_PROVIDERS: LlmProviderConfig[] = [
  ...SUPPORTED_LLM_PROVIDERS,
  {
    id: 'local',
    providerName: '本机模型（OpenAI 兼容）',
    protocol: 'openai_compatible',
    apiKeyEnv: 'LOCAL_API_KEY',
    baseUrlEnv: 'LOCAL_BASE_URL',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    modelEnv: 'LOCAL_MODEL',
    defaultModel: 'qwen3:4b',
  },
];

// 防止面板与协议层共享的预置地址被意外改写。
for (const provider of REVIEW_PROVIDERS) Object.freeze(provider);
Object.freeze(SUPPORTED_LLM_PROVIDERS);
Object.freeze(REVIEW_PROVIDERS);

export interface ModelInput {
  providerId: string;
  model: string;
  apiKey: string;
  system: string;
  prompt: string;
  /** 仅允许 Node 端从可信配置传入。不可透传页面或请求中的地址。 */
  baseUrl?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type ModelTransport = (url: string, init: RequestInit) => Promise<Response>;

export class ModelRequestError extends Error {
  readonly name = 'ModelRequestError';
}

const LIMIT = 1024 * 1024;
const NETWORK_ERROR = '连接异常或响应格式错误';

export function modelErrorHint(error: unknown): string {
  if (!(error instanceof ModelRequestError)) return NETWORK_ERROR;
  const message = error.message;
  switch (message) {
    case 'HTTP 400': case 'HTTP 422': return message + '，请检查模型 ID、请求协议和上下文长度';
    case 'HTTP 401': case 'HTTP 403': return message + '，请检查 API Key、模型权限和客户端联网权限';
    case 'HTTP 402': return message + '，请检查服务余额';
    case 'HTTP 404': return message + '，请检查模型是否可用、本机模型是否已下载';
    case 'HTTP 429': return message + '，请检查配额或稍后再试';
    case NETWORK_ERROR: return message + '，请检查服务地址、跨域限制或本机服务是否启动';
    default: return message;
  }
}

/** 只放行 HTTPS 或环回服务。禁止凭据、查询串、片段与非预置网页端地址。 */
function resolveEndpoint(provider: LlmProviderConfig, baseUrl?: string): string {
  const raw = baseUrl ?? provider.defaultBaseUrl;
  const invalid = new ModelRequestError('请检查模型服务地址，云端需使用 HTTPS，本机仅支持回环地址');
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw) || /[\s?#\\]/.test(raw)) throw invalid;
  let url: URL;
  try { url = new URL(raw); } catch { throw invalid; }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || (!loopback && (provider.id === 'local' || url.protocol !== 'https:'))) {
    throw invalid;
  }
  const normalized = url.href.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && normalized !== provider.defaultBaseUrl) throw invalid;
  return normalized;
}

function requestData(provider: LlmProviderConfig, input: ModelInput, key: string) {
  const { system, prompt } = input;
  const model = input.model.trim();
  if (!model || model.length > 256 || /[\u0000-\u001f\u007f]/.test(model)) {
    throw new ModelRequestError('请检查模型 ID');
  }
  if (!key && provider.id !== 'local') throw new ModelRequestError('请填写所选服务的 API Key');
  if (key && !/^[\x21-\x7e]{1,4096}$/.test(key)) throw new ModelRequestError('API Key 格式不正确');
  if (!prompt.trim()) throw new ModelRequestError('缺少分析任务');
  const base = resolveEndpoint(provider, input.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = { role: 'user', content: prompt };
  let url: string;
  let data: object;
  switch (provider.protocol) {
    case 'gemini_native':
      url = base + '/models/' + encodeURIComponent(model) + ':generateContent';
      headers['x-goog-api-key'] = key;
      data = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      };
      break;
    case 'anthropic_native':
      url = base + '/messages';
      headers['x-api-key'] = key;
      headers['anthropic-version'] = '2023-06-01';
      data = { model, max_tokens: 4096, system, messages: [user] };
      break;
    case 'openai_compatible':
      url = base + '/chat/completions';
      if (key) headers.Authorization = 'Bearer ' + key;
      // 保持 OpenAI 兼容请求精简，避免给只接受固定温度的模型指定采样参数。
      data = {
        model, stream: false, messages: [{ role: 'system', content: system }, user],
        ...(provider.id === 'deepseek' && base === provider.defaultBaseUrl
          ? { thinking: { type: 'disabled' } } : {}),
      };
      break;
  }
  const body = JSON.stringify(data);
  if (key && [model, system, prompt, url, body].some(value => value.includes(key))) {
    throw new ModelRequestError('请求参数或任务文本中含密钥，已取消发送');
  }
  if (new TextEncoder().encode(body).length > LIMIT) throw new ModelRequestError('请求超过 1 MiB，请缩小物料范围');
  return { url, body, headers };
}

function cancelBody(response: Response): void {
  void response.body?.cancel?.().catch(() => undefined);
}

/** 对解压后的字节数再做限制，不能只看 Content-Length。 */
async function readJson(response: Response, signal: AbortSignal) {
  const tooLarge = new ModelRequestError('模型响应超过 1 MiB，请缩小物料范围');
  if (Number(response.headers?.get?.('content-length')) > LIMIT) {
    cancelBody(response);
    throw tooLarge;
  }
  const reader = response.body?.getReader?.();
  if (!reader) {
    // 部分 EDA 宿主只实现 Response.text()。
    const text = await response.text();
    if (new TextEncoder().encode(text).length > LIMIT) throw tooLarge;
    return JSON.parse(text);
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let result = '';
  let length = 0;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > LIMIT) throw tooLarge;
      result += decoder.decode(value, { stream: true });
    }
    return JSON.parse(result + decoder.decode());
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

interface ContentBlock { type?: string; thought?: boolean; text?: string }

function extractText(provider: LlmProviderConfig, data: {
  candidates?: Array<{ content?: { parts?: ContentBlock[] }; finishReason?: string }>;
  content?: ContentBlock[];
  stop_reason?: string;
  choices?: Array<{ message?: { content?: string | ContentBlock[] }; finish_reason?: string }>;
}): string {
  let content: string | ContentBlock[] | undefined;
  let finish: string | undefined;
  switch (provider.protocol) {
    case 'gemini_native':
      content = data.candidates?.[0]?.content?.parts;
      finish = data.candidates?.[0]?.finishReason;
      break;
    case 'anthropic_native':
      content = data.content;
      finish = data.stop_reason;
      break;
    case 'openai_compatible':
      content = data.choices?.[0]?.message?.content;
      finish = data.choices?.[0]?.finish_reason;
      break;
  }
  if (finish && !['STOP', 'stop', 'end_turn', 'stop_sequence'].includes(finish)) {
    throw new ModelRequestError('模型未正常完成输出，请检查模型设置或缩小物料范围');
  }
  const joined = Array.isArray(content)
    ? content.filter(part => !part?.thought && (provider.protocol === 'gemini_native' || part?.type === 'text')
        && typeof part?.text === 'string').map(part => part.text).join('')
    : content;
  const text = typeof joined === 'string' ? joined.trim().replace(/^<think>[\s\S]*?<\/think>\s*/i, '') : '';
  if (!text || /^<think>/i.test(text)) throw new ModelRequestError('模型未返回可核验的文本');
  return text;
}

async function send(provider: LlmProviderConfig, input: ModelInput, transport: ModelTransport, signal: AbortSignal) {
  const key = input.apiKey.trim();
  const { url, headers, body } = requestData(provider, input, key);
  let response: Response;
  try {
    response = await transport(url, {
      method: 'POST', headers, body, signal, redirect: 'error', credentials: 'omit',
      cache: 'no-store', referrerPolicy: 'no-referrer',
    });
  } catch {
    // 不透传任何宿主网络异常，异常可能含完整的请求头。
    throw new ModelRequestError(NETWORK_ERROR);
  }
  if (response.redirected || !response.ok || signal.aborted) {
    cancelBody(response);
    if (response.redirected) throw new ModelRequestError('模型服务发生重定向，已拒绝响应');
    if (Number.isInteger(response.status)) throw new ModelRequestError('HTTP ' + response.status);
    throw new ModelRequestError(NETWORK_ERROR);
  }
  const text = extractText(provider, await readJson(response, signal));
  // 返回值通常还包含一层待解析的 JSON，不允许通过 JSON 转义回显密钥。
  const decoded = text.replace(/\\(?:u([0-9a-f]{4})|(["\\/]))/gi,
    (_, n, char) => n ? String.fromCharCode(parseInt(n, 16)) : char);
  if (key && (text.includes(key) || decoded.includes(key))) {
    throw new ModelRequestError('模型回答包含密钥，已拒绝显示，请更换该密钥');
  }
  return text;
}

export async function requestModel(input: ModelInput, transport: ModelTransport = fetch): Promise<string> {
  const provider = REVIEW_PROVIDERS.find(p => p.id === input.providerId);
  if (!provider) throw new ModelRequestError('未知的模型服务');
  const timeout = input.timeoutMs ?? 90_000;
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 2_147_483_647) {
    throw new ModelRequestError('超时设置无效');
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const cancelled = new ModelRequestError('已取消模型请求');
  if (input.signal?.aborted) throw cancelled;
  input.signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeout);
  try {
    // EDA 宿主可能无法中止底层网络请求，依然要让面板及时停止等待。
    const abort = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => {
        reject(input.signal?.aborted ? cancelled : new ModelRequestError('请求超时'));
      }, { once: true });
    });
    return await Promise.race([send(provider, input, transport, controller.signal), abort]);
  } catch (error) {
    if (error instanceof ModelRequestError) throw error;
    throw new ModelRequestError(NETWORK_ERROR);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', cancel);
  }
}
