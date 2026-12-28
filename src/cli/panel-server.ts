/** 一次进程一个临时配对码。浏览器交来的密钥只用于本次请求。 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { TextDecoder } from 'node:util';
import { MAX_PROMPT_BYTES, REVIEW_SYSTEM } from '../core/live-review';
import {
  ModelRequestError, ModelTransport, modelErrorHint, requestModel, REVIEW_PROVIDERS,
} from '../core/model-client';

const LOOPBACK = '127.0.0.1';
const EDA_ORIGINS = new Set(['null', 'https://pro.lceda.cn', 'https://pro.easyeda.com']);
const TOKEN_HEADER = 'x-costpilot-token';
const MAX_BODY = MAX_PROMPT_BYTES * 2 + 16_384; // 预留 JSON 转义和请求头以外的字段
const fields = ['providerId', 'model', 'apiKey', 'prompt'] as const;
type ReviewRequest = Record<typeof fields[number], string>;

function allowedInput(data: unknown): data is ReviewRequest {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const item = data as Record<string, unknown>;
  return Object.keys(data).length === fields.length
    && fields.every(k => Object.hasOwn(data, k) && typeof item[k] === 'string')
    && REVIEW_PROVIDERS.some(p => p.id === item.providerId);
}

function json(res: ServerResponse, status: number, data: { error: string } | { text: string }) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

// 计数用字节，分块请求和不提供长度的请求也受限。超限时不缓存剩余正文。
async function readBody(req: IncomingMessage): Promise<unknown> {
  if (Number(req.headers['content-length']) > MAX_BODY) return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  return JSON.parse(text) as unknown;
}

function validToken(actual: string | string[] | undefined, token: string) {
  return typeof actual === 'string' && /^[0-9a-f]{64}$/.test(actual)
    && timingSafeEqual(Buffer.from(actual), Buffer.from(token));
}

function localPolicy(html: string) {
  // 打包器只生成无属性的内联脚本，授权该脚本内容，不允许任意内联脚本或第三方脚本。
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(([, source]) =>
    "'sha256-" + createHash('sha256').update(source.replace(/\r\n?/g, '\n')).digest('base64') + "'");
  return [
    "default-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
    "style-src 'unsafe-inline'", "img-src 'self' data:", "connect-src 'self' https://pro.lceda.cn",
    'script-src ' + (scripts.join(' ') || "'none'"),
  ].join('; ');
}

export async function startPanelServer(panelHtml: string, transport?: ModelTransport) {
  const token = randomBytes(32).toString('hex');
  const policy = localPolicy(panelHtml);
  const calls: number[] = [];
  let running = 0;
  let host = '';
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    function fail(status: number, error: string) {
      if (res.destroyed || res.writableEnded) return;
      if (!req.complete) {
        res.setHeader('Connection', 'close');
        req.resume();
      }
      json(res, status, { error });
    }
    if (req.headers.host !== host || req.headersDistinct.host?.length !== 1) {
      return fail(403, '本机地址不匹配。');
    }
    // 文件页的 Origin 为 null，部分宿主请求不带 Origin。实际调用一律要求独立配对码。
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== 'http://' + host && !EDA_ORIGINS.has(origin)) {
      return fail(403, '未允许的来源。');
    }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': policy,
        'X-Frame-Options': 'DENY',
      });
      res.end(panelHtml);
      return;
    }
    if (req.url !== '/api/review') return fail(404, '未知路径。');

    if (origin !== undefined) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      const headers = req.headers['access-control-request-headers']?.toLowerCase().split(',').map(s => s.trim());
      if (!origin || req.headers['access-control-request-method'] !== 'POST'
          || !headers?.includes(TOKEN_HEADER)
          || headers.some(name => name !== TOKEN_HEADER && name !== 'content-type')) {
        return fail(403, '不支持的跨域请求。');
      }
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CostPilot-Token');
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST') return fail(405, '请使用 POST。');
    if (!validToken(req.headers[TOKEN_HEADER], token)) {
      return fail(403, '配对码无效或已过期，请复制当前启动窗口里的配对码。');
    }
    if (req.headersDistinct['content-type']?.length !== 1
        || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')
        || req.headers['content-encoding']) return fail(415, '仅支持 UTF-8 JSON。');

    async function review() {
      const data = await readBody(req).catch(() => null);
      if (res.destroyed) return;
      if (data === undefined) return fail(413, '请求过大，请缩小分析范围。');
      if (!allowedInput(data)) return fail(400, '请选择已有服务商，并检查请求字段。');
      const { providerId, prompt } = data;
      const model = data.model.trim();
      const apiKey = data.apiKey.trim();
      if (!model || model.length > 256 || /[\u0000-\u001f\u007f]/.test(model)
          || !prompt.trim() || !/^[\x21-\x7e]{0,4096}$/.test(apiKey)
          || (!apiKey && providerId !== 'local')) return fail(400, '请检查模型名称、密钥和任务内容。');
      if (Buffer.byteLength(REVIEW_SYSTEM + '\n\n' + prompt) > MAX_PROMPT_BYTES) {
        return fail(413, '任务过大，请缩小分析范围。');
      }

      const now = Date.now();
      while (calls.length && calls[0] <= now - 60_000) calls.shift();
      if (running >= 2 || calls.length >= 12) return fail(429, '本机请求过多，请稍后再试。');
      calls.push(now);
      running++;
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      try {
        const text = await requestModel({
          providerId, model, apiKey, prompt, system: REVIEW_SYSTEM, timeoutMs: 90_000, signal: controller.signal,
        }, transport);
        if (apiKey && text.includes(apiKey)) return fail(502, '模型返回异常内容，已丢弃。');
        json(res, 200, { text });
      } catch (e) {
        const hint = e instanceof ModelRequestError ? modelErrorHint(e) : '模型调用失败。';
        fail(502, apiKey && hint.includes(apiKey) ? '模型调用失败。' : hint);
      } finally {
        running--;
      }
    }
    void review().catch(() => fail(500, '本机服务未能完成请求。'));
  });
  server.maxConnections = 32;
  server.listen(0, LOOPBACK);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('本机端口分配失败。');
  host = LOOPBACK + ':' + address.port;
  const origin = 'http://' + host;
  const pairing = address.port + '.' + token;
  return { server, origin, token, pairing, url: origin + '/#costpilot=' + pairing };
}

function openBrowser(url: string) {
  // url 仅由本机 IP、系统分配的端口和随机十六进制码组成，不启动命令解释器。
  const win = process.platform === 'win32';
  const executable = win ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe')
    : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(executable, win ? ['url.dll,FileProtocolHandler', url] : [url], {
    shell: false, windowsHide: true, stdio: 'ignore',
  });
  child.on('error', () => console.warn('请手动复制上方地址到浏览器。'));
  child.unref();
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(s => s !== '--open')) throw new Error('无效选项。');
  const html = await readFile(join(__dirname, 'panel-preview.html'), 'utf8');
  const { url, pairing } = await startPanelServer(html);
  console.log('JLC-CostPilot · 本机 AI 面板，请保留此窗口。');
  console.log('浏览器地址　' + url);
  console.log('EDA 配对码　' + pairing);
  console.log('地址与配对码仅供本人使用，请勿分享。按 Ctrl+C 结束服务。');
  if (args.includes('--open')) openBrowser(url);
}

if (require.main === module) {
  main().catch(() => {
    console.error('启动失败。请使用 Node.js 22 或更新版本，并检查同目录的 panel-preview.html。');
    process.exitCode = 1;
  });
}
