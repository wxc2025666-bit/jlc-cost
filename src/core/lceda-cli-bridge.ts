/**
 * 嘉立创 EDA 专业版 (V4.1.70+) 官方客户端 CLI 桥接器
 *
 * 关键实现细节（依据本地 V4.1.126 官方内置文档）：
 * Windows 下 `lceda-pro.exe` 属于 GUI 子系统二进制，直接重定向或无管道调用时 stdout 可能为空，
 * 必须通过 Node `child_process.spawn` 显式挂载 stdio pipe (`['ignore', 'pipe', 'pipe']`) 读取完整输出流。
 */

import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** CLI 格式校验结果 */
export interface FormatValidateResult {
  cliFound: boolean;
  cliPath?: string;
  ok: boolean;
  rawOutput: string;
  errorCount: number;
  warningCount: number;
}

interface CliResponse {
  code: number;
  stdout: string;
  stderr: string;
  cliPath?: string;
}

function isExecutableFile(file: string): boolean {
  try {
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** 自动探测本机已安装的嘉立创 EDA 专业版 CLI 可执行文件路径 */
export function detectLcedaProBinary(): string | undefined {
  const configured = process.env.LCEDA_PRO_BIN?.trim().replace(/^"(.*)"$/, '$1');
  if (configured) {
    const absolute = path.resolve(configured);
    return isExecutableFile(absolute) ? absolute : undefined;
  }

  const windows = process.platform === 'win32';
  const names = windows ? ['lceda-pro.exe', 'easyeda-pro.exe'] : ['lceda-pro', 'easyeda-pro'];
  for (const entry of (process.env.PATH || '').split(path.delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }

  if (!windows) return undefined;
  const candidates = [
    'D:/jialichuang/lceda-pro/lceda-pro.exe',
    'C:/Program Files/lceda-pro/lceda-pro.exe',
    'D:/Program Files/lceda-pro/lceda-pro.exe',
    'C:/Program Files/easyeda-pro/easyeda-pro.exe',
  ];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs/lceda-pro/lceda-pro.exe'));
  }
  return candidates.find(isExecutableFile);
}

/**
 * 通过显式 stdio 管道执行 lceda-pro CLI 命令，可靠捕获 JSON 或文本输出
 */
export function runLcedaCliCommand(
  args: string[],
  timeoutMs = 15000,
): Promise<CliResponse> {
  const cliPath = detectLcedaProBinary();
  if (!cliPath) {
    return Promise.resolve({
      code: 127,
      stdout: '',
      stderr: '未探测到本地 lceda-pro.exe，请设置环境变量 LCEDA_PRO_BIN 或安装嘉立创 EDA 专业版 V4.1.70+',
    });
  }

  return new Promise((resolve) => {
    const child = spawn(cliPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    const timer = setTimeout(() => {
      child.kill();
      resolve({
        code: 124,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: `CLI 执行超时 (${timeoutMs}ms)`,
        cliPath,
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        code: 1,
        stdout: '',
        stderr: err.message,
        cliPath,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(outChunks).toString('utf8').trim(),
        stderr: Buffer.concat(errChunks).toString('utf8').trim(),
        cliPath,
      });
    });
  });
}

/** 跳过启动日志，提取 `--help` 中的客户端版本行。 */
export async function getLcedaCliVersion(): Promise<string | undefined> {
  const res = await runLcedaCliCommand(['--help'], 8000);
  if (res.code !== 0) return undefined;
  return res.stdout.split(/\r?\n/).map((line) => line.trim())
    .find((line) => /^(?:JLCEDA|LCEDA|EasyEDA)\s*Pro\s+v?\d+\.\d+/i.test(line));
}

interface ValidationEnvelope {
  ok?: boolean;
  value?: {
    ok?: boolean;
    errorCount?: number;
    warningCount?: number;
    summary?: { error?: number; warning?: number; errors?: number; warnings?: number };
  };
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * 外层 ok 仅说明命令已执行。4.1.126 对无效输入也可返回 exit 0 和 ok:true，
 * 真实校验状态在 value.ok 与 summary.error。无法确认时不得报告“零错误”。
 */
export function parseOfficialValidationResult(res: CliResponse): FormatValidateResult {
  const raw = res.stdout.trim() || res.stderr.trim();
  const cliFound = Boolean(res.cliPath) || res.code !== 127;
  const result: FormatValidateResult = {
    cliFound,
    cliPath: res.cliPath,
    ok: false,
    rawOutput: raw || '官方 CLI 未返回校验结果',
    errorCount: cliFound ? 1 : 0,
    warningCount: 0,
  };
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (!cliFound || start < 0 || end <= start) return result;

  let envelope: ValidationEnvelope;
  try {
    envelope = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return result;
  }

  const value = envelope.value;
  const errors = value?.summary?.error ?? value?.summary?.errors ?? value?.errorCount;
  const warnings = value?.summary?.warning ?? value?.summary?.warnings ?? value?.warningCount;
  if (!isCount(errors) || !isCount(warnings)) return result;
  result.warningCount = warnings;
  // 兼容只有统计字段而不返回内部 ok 的旧版，仍要求完整、可信的计数。
  const modern = value?.summary?.error !== undefined || value?.summary?.warning !== undefined;
  const validated = value?.ok === true || (!modern && value?.ok === undefined);
  const completed = res.code === 0 && envelope.ok === true && validated;
  result.ok = completed && errors === 0;
  result.errorCount = completed ? errors : Math.max(1, errors);
  return result;
}

/** 调用 format validate 校验单个 .esch2 / .epcb2 文本文件。 */
export async function validateEprj3SourceWithOfficialCli(
  filePath: string,
): Promise<FormatValidateResult> {
  const normalizedPath = path.resolve(filePath).replace(/\\/g, '/');
  const res = await runLcedaCliCommand(['format', 'validate', '--file', normalizedPath], 15000);
  return parseOfficialValidationResult(res);
}
