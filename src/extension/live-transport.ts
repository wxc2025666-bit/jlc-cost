/** 独立文件和 EDA 均可直连。只有显式配对后才经本机启动器转发。 */
import { REVIEW_SYSTEM, ReviewInputError } from '../core/live-review';
import { ModelInput, ModelRequestError, ModelTransport, requestModel } from '../core/model-client';
import { getEdaHost } from './eda-host';

interface Pair { origin: string; token: string }
const launched = location.protocol === 'http:' && location.hostname === '127.0.0.1';

function parsePair(code: string): Pair {
  const match = /^([1-9]\d{3,4})\.([0-9a-f]{64})$/.exec(code.trim());
  if (!match || Number(match[1]) > 65535 || Number(match[1]) < 1024 ||
      (launched && match[1] !== location.port)) {
    throw new ReviewInputError('请从当前启动窗口复制完整的 EDA 配对码，或重新打开启动器提供的链接。');
  }
  return { origin: 'http://127.0.0.1:' + match[1], token: match[2] };
}

function launcherPair(): Pair | undefined {
  if (!launched || !location.hash.startsWith('#costpilot=')) return;
  const code = location.hash.slice('#costpilot='.length);
  history.replaceState(null, '', location.pathname);
  try { return parsePair(code); } catch { return; }
}

const session = launcherPair();
export const paired = !!session;
export const needsPair = launched && !session;
export const canSend = location.protocol === 'file:' || launched || !!getEdaHost();

type Query = Pick<ModelInput, 'providerId' | 'model' | 'apiKey' | 'prompt'>;

async function throughLauncher(pair: Pair, data: Query, signal: AbortSignal, transport: ModelTransport) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, 95_000);
  signal.addEventListener('abort', abort, { once: true });
  const stopped = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new ModelRequestError(
      signal.aborted ? '已取消模型请求' : '本机转发超时')), { once: true });
  });
  async function post(): Promise<string> {
    const response = await transport(pair.origin + '/api/review', {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', 'X-CostPilot-Token': pair.token },
      body: JSON.stringify(data), signal: controller.signal,
    });
    if (response.redirected || Number(response.headers?.get?.('content-length')) > 2 * 1024 * 1024) {
      throw new ModelRequestError('启动器响应异常，请检查配对码。');
    }
    const result = JSON.parse(await response.text());
    if (!response.ok || typeof result?.text !== 'string') {
      const message = result?.error;
      if (typeof message === 'string' && message.length <= 160 &&
          !(data.apiKey && message.includes(data.apiKey)) && !message.includes(pair.token)) {
        throw new ModelRequestError(message);
      }
      throw new ModelRequestError('本机转发失败，请检查服务和配对码。');
    }
    return result.text;
  }
  try {
    return await Promise.race([post(), stopped]);
  } catch (error) {
    if (error instanceof ModelRequestError) throw error;
    throw new ModelRequestError('未能连接启动器，请确认窗口仍在运行，且已允许访问本机网络。');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

export async function analyze(data: Query, code: string, signal: AbortSignal) {
  if (!canSend) throw new ReviewInputError('请下载后在本机打开面板，或从 EDA 插件发起分析。');
  if (signal.aborted) throw new ModelRequestError('已取消模型请求');
  const pair = session ?? (code.trim() || needsPair ? parsePair(code) : undefined);
  const client = getEdaHost()?.sys_ClientUrl;
  const transport: ModelTransport = client?.request
    ? (url, init) => client.request!(url, 'POST', init.body as string, { headers: init.headers as Record<string, string> })
    : fetch;
  if (pair) return throughLauncher(pair, data, signal, transport);
  return requestModel({ ...data, signal, system: REVIEW_SYSTEM }, transport);
}
