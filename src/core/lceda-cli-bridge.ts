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

/** 自动探测本机已安装的嘉立创 EDA 专业版 CLI 可执行文件路径 */
export function detectLcedaProBinary(): string | undefined {
  if (process.env.LCEDA_PRO_BIN && fs.existsSync(process.env.LCEDA_PRO_BIN)) {
    return process.env.LCEDA_PRO_BIN;
  }

  const candidates = [
    'D:/jialichuang/lceda-pro/lceda-pro.exe',
    'C:/Program Files/lceda-pro/lceda-pro.exe',
    'D:/Program Files/lceda-pro/lceda-pro.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs/lceda-pro/lceda-pro.exe'),
    'C:/Program Files/easyeda-pro/easyeda-pro.exe',
  ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

/**
 * 通过显式 stdio 管道执行 lceda-pro CLI 命令，可靠捕获 JSON 或文本输出
 */
export function runLcedaCliCommand(
  args: string[],
  timeoutMs = 15000,
): Promise<{ code: number; stdout: string; stderr: string; cliPath?: string }> {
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
        code: code ?? 0,
        stdout: Buffer.concat(outChunks).toString('utf8').trim(),
        stderr: Buffer.concat(errChunks).toString('utf8').trim(),
        cliPath,
      });
    });
  });
}

/** 获取本地嘉立创 EDA 客户端确切版本号（取 `--help` 首行） */
export async function getLcedaCliVersion(): Promise<string | undefined> {
  const res = await runLcedaCliCommand(['--help'], 8000);
  if (!res.stdout) {
    return undefined;
  }
  const firstLine = res.stdout.split(/\r?\n/)[0]?.trim();
  return firstLine || undefined;
}

/**
 * 调用嘉立创官方 `lceda-pro format validate --file <path>` 校验 .eprj3 源文件的结构、JSON Schema 与跨图元引用完整性
 */
export async function validateEprj3SourceWithOfficialCli(
  filePath: string,
): Promise<FormatValidateResult> {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const res = await runLcedaCliCommand(['format', 'validate', '--file', normalizedPath], 15000);

  if (res.code === 127) {
    return {
      cliFound: false,
      ok: false,
      rawOutput: res.stderr,
      errorCount: 0,
      warningCount: 0,
    };
  }

  const raw = res.stdout || res.stderr;
  try {
    // 提取输出中的 JSON 主体
    const jsonStart = raw.indexOf('{');
    const jsonEnd = raw.lastIndexOf('}');
    if (jsonStart !== -1 && jsonEnd > jsonStart) {
      const parsed = JSON.parse(raw.slice(jsonStart, jsonEnd + 1)) as {
        ok?: boolean;
        value?: {
          errorCount?: number;
          warningCount?: number;
          summary?: { errors?: number; warnings?: number };
        };
      };
      const errCount =
        parsed.value?.errorCount ?? parsed.value?.summary?.errors ?? (parsed.ok ? 0 : 1);
      const warnCount = parsed.value?.warningCount ?? parsed.value?.summary?.warnings ?? 0;
      return {
        cliFound: true,
        cliPath: res.cliPath,
        ok: Boolean(parsed.ok) && errCount === 0,
        rawOutput: raw,
        errorCount: errCount,
        warningCount: warnCount,
      };
    }
  } catch {
    // 回退到退出码判断
  }

  return {
    cliFound: true,
    cliPath: res.cliPath,
    ok: res.code === 0 && !raw.includes('"ok":false'),
    rawOutput: raw,
    errorCount: res.code === 0 ? 0 : 1,
    warningCount: 0,
  };
}
