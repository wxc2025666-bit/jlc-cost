import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  detectLcedaProBinary,
  parseOfficialValidationResult,
} from '../src/core/lceda-cli-bridge';

function parse(stdout: string, code = 0) {
  return parseOfficialValidationResult({ code, stdout, stderr: '' });
}

describe('官方 CLI 校验结果', () => {
  it('4.1.126 外层成功仅表示命令完成，内层失败或错误计数非零仍不通过', () => {
    for (const [ok, error] of [[false, 1], [false, 0], [true, 2]] as const) {
      const result = parse(JSON.stringify({ ok: true, value: { ok, summary: { error, warning: 3 } } }));
      assert.equal(result.ok, false);
      assert.equal(result.errorCount, Math.max(error, 1));
      assert.equal(result.warningCount, 3);
    }
  });

  it('读取实际单数 error、warning 字段，保留警告数；进程非零退出时不通过', () => {
    const payload = '启动日志\n{"ok":true,"value":{"ok":true,"summary":{"error":0,"warning":5,"info":1}}}';
    const result = parse(payload);
    assert.equal(result.ok, true);
    assert.equal(result.errorCount, 0);
    assert.equal(result.warningCount, 5);
    assert.equal(parse(payload, 124).ok, false);
    assert.equal(parse(payload, 1).ok, false);
  });

  it('版本差异兼容：明确给出完整旧式数字统计也可读取', () => {
    for (const value of [{ errorCount: 0, warningCount: 4 }, { summary: { errors: 0, warnings: 4 } }]) {
      const result = parse(JSON.stringify({ ok: true, value }));
      assert.equal(result.ok, true);
      assert.equal(result.warningCount, 4);
    }
  });

  it('无输出、非 JSON、截断或缺少字段时不误报成功，缺少客户端单独标记', () => {
    for (const invalid of [
      '', 'ok', '{"ok":true', '{"ok":true}', '{"ok":true,"value":{"ok":true}}',
      '{"ok":true,"value":{"summary":{"error":0,"warning":0}}}',
      '{"ok":true,"value":{"ok":true,"summary":{"error":"0","warning":0}}}',
      '{"ok":true,"value":{"ok":true,"summary":{"error":0,"warning":-1}}}',
    ]) {
      const result = parse(invalid);
      assert.equal(result.ok, false);
      assert.ok(result.errorCount > 0);
    }
    assert.equal(parse('', 127).cliFound, false);
  });

  it('优先读取 LCEDA_PRO_BIN；为空时可探测 PATH 中含空格的安装目录', (t) => {
    const oldPath = process.env.PATH;
    const oldBin = process.env.LCEDA_PRO_BIN;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jlc cli '));
    t.after(() => {
      if (oldBin === undefined) delete process.env.LCEDA_PRO_BIN;
      else process.env.LCEDA_PRO_BIN = oldBin;
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const file = path.join(dir, process.platform === 'win32' ? 'lceda-pro.exe' : 'lceda-pro');
    fs.writeFileSync(file, '', { mode: 0o755 });
    process.env.PATH = dir;
    process.env.LCEDA_PRO_BIN = process.execPath;
    assert.equal(detectLcedaProBinary(), process.execPath);
    process.env.LCEDA_PRO_BIN = dir;
    assert.equal(detectLcedaProBinary(), undefined);
    delete process.env.LCEDA_PRO_BIN;
    assert.equal(detectLcedaProBinary(), file);
  });
});
