import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { getModelBenchmarkPrompt, MODEL_BENCHMARK_ID } from '../src/core/llm-providers';
import { ProjectCostReport } from '../src/core/types';

const cli = path.resolve(__dirname, '../src/cli/index.js');
const example = path.resolve(__dirname, '../../examples/case1-motor-power-board.eprj3');
const bridge = path.resolve(__dirname, '../src/core/lceda-cli-bridge.js');

/** 隔离宿主安装状况。模拟接口的测试也用独立进程运行，验证退出码和标准输出。 */
function invoke(args: string[], setup = '') {
  const command = setup
    ? ['-e', setup + '\nrequire(process.argv[1]);', '--', cli, ...args]
    : [cli, ...args];
  const result = spawnSync(process.execPath, command, {
    env: { ...process.env, LCEDA_PRO_BIN: path.join(__dirname, 'missing-eda-bin') },
    encoding: 'utf8', timeout: 10_000, windowsHide: true,
  });
  if (result.error) throw result.error;
  assert.notEqual(result.status, null, '进程不应被信号中断');
  return result;
}

function successful(args: string[], setup = ''): string {
  const result = invoke(args, setup);
  assert.equal(result.status, 0, result.stderr + '\n' + result.stdout);
  return result.stdout;
}

describe('命令行参数及报告', () => {
  it('子命令帮助不会触发分析或模型调用', () => {
    const help = successful(['bench-models', '--help']);
    for (const opt of ['--live', '--chips-only', '--pin-only', '--require-cli', '--prompt', '--response']) {
      assert.ok(help.includes(opt));
    }
  });

  it('接受选项前置和等号语法，输出可直接解析的纯 JSON', () => {
    const result: ProjectCostReport = JSON.parse(successful([
      'compare', '--vin', '24', '--boards=20', 'c116713', '--vout', '5', '--logic', '3.3',
      '--format=json', '--battery', '--no-smt-fee',
    ]));
    assert.equal(result.boardCount, 20);
    assert.equal(result.summary.originalFeeRmb, 0);
    const component = result.items[0].sourceInstance;
    assert.equal(component.lcscId, 'C116713');
    assert.equal(component.context.detectedInputVoltageV, 24);
    assert.equal(component.context.detectedOutputVoltageV, 5);
    assert.equal(component.context.detectedControlLogicV, 3.3);
    assert.equal(component.context.isBatteryPowered, true);
  });

  it('仅引脚兼容模式缩小计入方案的集合，其他候选仍可复核', () => {
    const report: ProjectCostReport = JSON.parse(successful(['scan', example, '--pin-only', '--format', 'json']));
    const included = report.items.flatMap(i => i.alternatives.filter(a => a.includedInPlan));
    assert.equal(report.pinOnly, true);
    assert.equal(included.length, 2);
    assert.ok(included.every(a => a.difficulty === 'pin_to_pin'));
    assert.ok(report.items.some(i => i.alternatives.some(a => a.difficulty === 'redesign_circuit')));
  });

  it('两个命令都支持文件导出及终端显示，路径可包含空格', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jlc cli-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const html = path.join(dir, '输出', '比价报告.html');
    assert.equal(successful(['compare', 'C116713', '--format', 'html', '--out', html]), '');
    assert.match(fs.readFileSync(html, 'utf8'), /^<!doctype html>/i);
    const md = path.join(dir, '清单.md');
    assert.equal(successful(['scan', example, '--format', 'md', '--out', md]), '');
    assert.match(fs.readFileSync(md, 'utf8'), /^# .*BOM/);
    assert.match(successful(['compare', 'C116713', '--format', 'text']), /JLC-CostPilot/);
    const input = path.join(dir, 'input.esch2');
    fs.copyFileSync(path.join(example, 'schematic.esch2'), input);
    const before = fs.readFileSync(input);
    assert.equal(invoke(['scan', input, '--out', input]).status, 1);
    assert.deepEqual(fs.readFileSync(input), before);
  });

  it('拒绝未知参数、重复参数、无效板数、电压、格式及多余输入', () => {
    for (const options of [
      ['--boards', '0'], ['--boards=1.5'], ['--boards=1000001'], ['--vin=NaN'], ['--logic=-1'],
      ['--vout=0'], ['--format=pdf'], ['--boards', '2', '--boards=3'], ['--unsupported'],
      ['--out'], ['--out='], ['another-model'],
    ]) {
      const result = invoke(['compare', 'C116713', ...options]);
      assert.equal(result.status, 1, options.join(' '));
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /--help/);
    }
  });

  it('未知型号默认离线，显式 --live 失败时保留报告并解释数据缺口', () => {
    const fakeFetch = "globalThis.fetch = async () => { console.error('test-fetch'); throw new Error('timeout') };";
    const offline = invoke(['compare', 'FAKE-PART-123', '--format=json'], fakeFetch);
    assert.equal(offline.status, 0);
    assert.equal(JSON.parse(offline.stdout).summary.unmappedLines, 1);
    assert.doesNotMatch(offline.stderr, /test-fetch/);
    const live = invoke(['compare', 'C116713', '--format=json', '--live'], fakeFetch);
    assert.equal(live.status, 0);
    assert.match(live.stderr, /test-fetch/);
    const report: ProjectCostReport = JSON.parse(live.stdout);
    assert.equal(report.summary.pricedLines, 1);
    assert.ok(report.notices.some(n => /C116713.*请求失败/.test(n)));
  });
});

describe('离线评测与官方验收的退出码', () => {
  it('离线输出完整题面，标注回答来源和版本号，拒绝错误答案', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jlc-response-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'response.json');
    const guard = 'globalThis.fetch = async () => process.exit(91);';
    assert.equal(successful(['bench-models', '--prompt'], guard).trim(), getModelBenchmarkPrompt());
    const response = {
      recommended: [{ mpn: 'SCT2430STER', lcscId: 'C509397', maxVinV: 40 }],
      sy8089SafeOn24V: false, mt2492SafeOn24V: false, reason: '已核对题面给定的电压、电流和同步整流。',
    };
    fs.writeFileSync(file, JSON.stringify(response));
    const args = ['bench-models', '--response', file];
    const result = JSON.parse(successful(args, guard));
    assert.equal(result.mode, 'offline');
    assert.equal(result.benchmarkId, MODEL_BENCHMARK_ID);
    assert.equal(result.passed, true);
    fs.writeFileSync(file, JSON.stringify({ ...response, mt2492SafeOn24V: true }));
    const denied = invoke(args, guard);
    assert.equal(denied.status, 1);
    assert.equal(JSON.parse(denied.stdout).passed, false);
    assert.equal(invoke([...args, '--prompt'], guard).status, 1);
  });

  it('缺少官方 CLI 时只报告规则通过，强制验收返回失败', () => {
    const stdout = successful(['verify']);
    assert.match(stdout, /414\.12.*303\.70.*110\.42/);
    assert.match(stdout, /NCE6050KA=danger/);
    assert.match(stdout, /官方格式校验已跳过/);
    assert.doesNotMatch(stdout, /官方格式校验均通过/);
    const required = invoke(['verify', '--require-cli']);
    assert.equal(required.status, 1);
    assert.match(required.stderr, /--require-cli/);
  });

  it('官方校验失败会标记对应工程和警告数，不能仅凭本地规则返回成功', () => {
    const mock = `
      const bridge = require(${JSON.stringify(bridge)});
      bridge.detectLcedaProBinary = () => 'test';
      bridge.getLcedaCliVersion = async () => 'JLCEDA Pro 4.1.126';
      bridge.validateEprj3SourceWithOfficialCli = async file => {
        const ok = !file.includes('case2-');
        return { ok, errorCount: ok ? 0 : 2, warningCount: ok ? 1 : 3 };
      };
    `;
    const result = invoke(['verify'], mock);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /\[失败\] 样例 2/);
    assert.match(result.stdout, /2 个错误，3 个警告/);
    assert.match(result.stdout, /0 个错误，1 个警告/);
    assert.doesNotMatch(result.stdout, /官方格式校验均通过/);
  });
});
