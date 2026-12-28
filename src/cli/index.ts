#!/usr/bin/env node
/** 工程扫描、单器件比对、样例验收和模型基准共用的 CLI 入口。 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { analyzeProjectComponents } from '../core/cost-engine';
import { auditReview, createLiveTask, createReviewPrompt } from '../core/ai-review';
import { parseLiveAnswer, REVIEW_SYSTEM } from '../core/live-review';
import { modelErrorHint, requestModel, REVIEW_PROVIDERS } from '../core/model-client';
import { parseEprj3Project } from '../core/eprj3-parser';
import {
  detectLcedaProBinary,
  getLcedaCliVersion,
  validateEprj3SourceWithOfficialCli,
} from '../core/lceda-cli-bridge';
import { fetchLiveBundlesForComponents, LiveLookupIssue } from '../core/live-lcsc-client';
import {
  getModelBenchmarkPrompt,
  loadLocalDotEnv,
  MODEL_BENCHMARK_ID,
  runMultiProviderBenchmark,
  verifyModelBenchmarkFile,
} from '../core/llm-providers';
import { ProjectCostReport, SchematicComponentInstance } from '../core/types';
import {
  formatHtmlReport,
  formatMarkdownReport,
  formatModelBenchMarkdown,
  formatTerminalSummary,
} from './reporter';

function printHelp(): void {
  console.log(`
JLC-CostPilot · 嘉立创 EDA 元器件成本估算与电气边界检查

命令
  jlc-cost scan <工程目录、.eprj3 或 .esch2 文件> [--chips-only]
  jlc-cost compare <型号或 C 编号> [--vin V] [--vout V] [--logic V] [--battery]
  jlc-cost review <工程> [--boards N] [--pin-only] [--no-smt-fee] [--response <提案.json>] [--out <文件>]
  jlc-cost review <工程> --provider <服务> [--model ID] [--preview] [--out <文件>]
  jlc-cost verify [--require-cli]
  jlc-cost bench-models [--prompt | --response <回答.json>] [--out <文件>]

scan 和 compare 共用选项
  --boards N       生产板数，默认 5，范围 1 至 1000000
  --no-smt-fee     仅计算物料费
  --pin-only       仅将同封装、引脚兼容的候选计入方案
  --live           将查询用的 C 编号或型号发往商城。默认只查本地目录
  --format F       text（默认）、md、html 或 json
  --out <文件>     将报告写入文件，省略时输出到终端

验收和模型评测
  review           导出本工程选型任务。带 --response 可离线复核 AI 提案，拒绝时退出码为 1
  --provider       仅向指定服务发送精简物料和候选数据，云端可能计费。不可与 --response 混用
                   ${REVIEW_PROVIDERS.map(p => p.id).join('、')}
  --model          覆盖所选服务的模型 ID，默认读取环境变量、当前目录 .env 或预设值
  --preview        仅预览将发送的系统消息和任务，无需密钥，不发送请求
  verify           检查四组样例。有官方 CLI 时同时校验格式
  --require-cli    找不到 lceda-pro 时也返回失败，可用 LCEDA_PRO_BIN 指定路径
  --prompt         离线输出固定题面
  --response       离线核验模型回答，输出 JSON，未通过时退出码为 1
  bench-models     不带上述两项时向已配置密钥的厂商发送固定题面

示例
  jlc-cost scan ./examples/case1-motor-power-board.eprj3 --boards 5
  jlc-cost scan ./examples/case2-24v-industrial-buck.eprj3 --format html --out report.html
  jlc-cost compare C116713 --vin 24 --vout 5 --format json
  jlc-cost compare IRF540NPBF --vin 12 --logic 3.3
  jlc-cost review ./examples/case2-24v-industrial-buck.eprj3 --provider local --preview
  jlc-cost bench-models --prompt --out question.txt
  jlc-cost bench-models --response answer.json
`);
}

const flag = { type: 'boolean' } as const;
const value = { type: 'string' } as const;
const reportOptions = {
  boards: value, format: value, out: value, live: flag, 'no-smt-fee': flag, 'pin-only': flag,
};
const commands = {
  scan: { ...reportOptions, 'chips-only': flag },
  review: {
    boards: value, out: value, response: value, 'no-smt-fee': flag, 'pin-only': flag,
    provider: value, model: value, preview: flag,
  },
  compare: { ...reportOptions, vin: value, vout: value, logic: value, battery: flag },
  verify: { 'require-cli': flag },
  'bench-models': { prompt: flag, response: value, out: value },
};
type Command = keyof typeof commands;

function readArgs(command: Command, args: string[]) {
  const schema: Record<string, typeof flag | typeof value> = commands[command];
  const { positionals, values, tokens } = parseArgs({
    args, options: schema, tokens: true, allowPositionals: true, strict: true,
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new Error('选项重复 --' + token.name);
    seen.add(token.name);
    if (token.value !== undefined && !token.value.trim()) throw new Error('选项不能为空 --' + token.name);
  }
  const target = positionals[0]?.trim();
  if (command === 'scan' || command === 'compare' || command === 'review') {
    if (!target || positionals.length !== 1) {
      throw new Error(command !== 'compare' ? '请指定一个工程目录或文件' : '请指定一个型号或 C 编号');
    }
  } else if (positionals.length) {
    throw new Error(command + ' 不接受额外参数');
  }
  const stringOption = (name: string) => typeof values[name] === 'string' ? values[name] : undefined;
  const has = (name: string) => values[name] === true;
  if (command === 'review') {
    const liveOptions = has('preview') || stringOption('model') !== undefined;
    if (stringOption('response') && (liveOptions || stringOption('provider'))) {
      throw new Error('--response 不能与 --provider、--model 或 --preview 同时使用');
    }
    if (liveOptions && !stringOption('provider')) throw new Error('--model 和 --preview 需要显式指定 --provider');
  }
  return { target, has, stringOption, out: stringOption('out') };
}
type Args = ReturnType<typeof readArgs>;

function checkDestination(out: string, inputs: string[]): string {
  const dest = path.resolve(out);
  if (/^\.env[. ]*$/i.test(path.basename(dest))) throw new Error('--out 不能覆盖 .env');
  const existing = fs.lstatSync(dest, { throwIfNoEntry: false, bigint: true });
  if (existing) {
    if (!existing.isFile()) throw new Error('--out 应为普通文件，不能写入目录或符号链接');
    for (const input of [...inputs, '.env']) {
      const stat = fs.statSync(input, { throwIfNoEntry: false, bigint: true });
      if (stat && stat.dev === existing.dev && stat.ino === existing.ino) {
        throw new Error('--out 不能覆盖输入文件或 .env');
      }
    }
  }
  return dest;
}

function writeResult(text: string, out?: string, inputs: string[] = []): void {
  if (!out) {
    console.log(text);
    return;
  }
  const dest = checkDestination(out, inputs);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text, 'utf8');
  console.error('已写入 ' + dest);
}

function compareInstance({ target, has, stringOption }: Args): SchematicComponentInstance {
  const evidenceNotes: string[] = [];
  const voltage = (key: string) => {
    const text = stringOption(key);
    if (text === undefined) return undefined;
    const volts = Number(text);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || !Number.isFinite(volts) || volts <= 0) {
      throw new Error('--' + key + ' 须为大于 0 的电压值，单位 V');
    }
    evidenceNotes.push('命令行指定 ' + key + ' = ' + volts + ' V');
    return volts;
  };
  if (has('battery')) evidenceNotes.push('命令行指定电池供电');
  return {
    primitiveId: 'cli_query_1', sheetName: 'CLI_Quick_Compare', designator: 'U_QUERY',
    partName: target, lcscId: /^C\d{3,10}$/i.test(target) ? target.toUpperCase() : undefined,
    pins: [],
    context: {
      detectedInputVoltageV: voltage('vin'), detectedOutputVoltageV: voltage('vout'),
      detectedControlLogicV: voltage('logic'), isBatteryPowered: has('battery'), evidenceNotes,
    },
  };
}

const liveIssueLabels: Record<LiveLookupIssue, string> = {
  no_exact_match: '未找到精确匹配',
  ambiguous_match: '同型号对应多个编号，请指定 C 编号',
  permission: '没有外部访问权限',
  request_failed: '请求失败或超时',
  invalid_response: '接口返回数据无效',
};

async function handleLiveReview(report: ProjectCostReport, args: Args, providerId: string, inputs: string[]) {
  const provider = REVIEW_PROVIDERS.find(p => p.id === providerId);
  if (!provider) throw new Error('未知的 --provider，可选 ' + REVIEW_PROVIDERS.map(p => p.id).join('、'));
  // 计费请求前先检查输出位置，写入时再次检查。
  if (args.out) checkDestination(args.out, inputs);
  const task = createLiveTask(report);
  loadLocalDotEnv();
  const apiKey = process.env[provider.apiKeyEnv]?.trim() ?? '';
  const model = args.stringOption('model')?.trim() || process.env[provider.modelEnv]?.trim() || provider.defaultModel;
  if (model.length > 256 || /[\u0000-\u001f\u007f]/.test(model)) throw new Error('请检查模型 ID');
  const messages = { system: REVIEW_SYSTEM, prompt: task.prompt };
  if (args.has('preview')) {
    if (apiKey && [model, messages.system, messages.prompt].some(v => v.includes(apiKey))) {
      throw new Error('请求参数或任务文本中含密钥，已取消预览');
    }
    const preview = { mode: 'preview', provider: providerId, model, ...messages, scenarioId: task.scenarioId, bytes: task.bytes };
    return writeResult(JSON.stringify(preview, null, 2), args.out, inputs);
  }
  if (!apiKey && provider.id !== 'local') {
    throw new Error('请在环境变量或当前目录的 .env 中设置 ' + provider.apiKeyEnv + '，也可先用 --preview 预览');
  }
  const baseUrl = provider.baseUrlEnv ? process.env[provider.baseUrlEnv]?.trim() || undefined : undefined;
  let text: string;
  try {
    text = await requestModel({ providerId, model, apiKey, baseUrl, ...messages });
  } catch (error) {
    throw new Error(modelErrorHint(error));
  }
  const answer = parseLiveAnswer(text, task);
  const audit = auditReview(report, answer);
  const result = { mode: 'live', provider: providerId, model, answer, audit };
  writeResult(JSON.stringify(result, null, 2), args.out, inputs);
  if (!audit.passed) process.exitCode = 1;
}

async function handleReport(command: 'scan' | 'compare' | 'review', args: Args): Promise<void> {
  const { target, has, stringOption, out } = args;
  const count = stringOption('boards') ?? '5';
  const boardCount = Number(count);
  if (!/^\d+$/.test(count) || boardCount < 1 || boardCount > 1_000_000) {
    throw new Error('--boards 须为 1 至 1000000 的整数');
  }
  const format = stringOption('format')?.toLowerCase() ?? 'text';
  if (!['text', 'json', 'md', 'markdown', 'html'].includes(format)) {
    throw new Error('--format 仅支持 text、md、html 或 json');
  }

  const parsed = command !== 'compare' ? parseEprj3Project(target) : undefined;
  if (parsed && !parsed.documentCount) throw new Error('未读取到有效的 EDA 文档，请检查工程路径及文件格式');
  const components = parsed?.components ?? [compareInstance(args)];
  const onlyChips = has('chips-only');
  const live = has('live') ? await fetchLiveBundlesForComponents(components, undefined, onlyChips) : undefined;
  const notices: string[] = [];
  if (live) {
    for (const [key, issue] of live.issuesByGroupKey) {
      const partial = live.bundlesByGroupKey.has(key);
      notices.push('商城 ' + key + ' · ' + liveIssueLabels[issue] +
        (partial ? '，已保留原件信息，同类候选可能不完整。' : '，仅使用本地可匹配的信息。'));
    }
  }
  if (!components.length) notices.push('文档中没有可分析的器件。');
  const report = analyzeProjectComponents(components, {
    boardCount, includeSmtChangeoverFee: !has('no-smt-fee'), pinOnly: has('pin-only'),
    onlyChipsAndPower: onlyChips, liveBundles: live?.bundlesByGroupKey, notices,
    projectName: parsed?.projectName ?? '单器件比对 (' + target + ')',
    projectSource: parsed?.projectPath ?? 'cli-compare',
  });
  if (command === 'review' && parsed) {
    if (!report.items.length) throw new Error('未匹配到可审查的物料，请检查工程或器件编号');
    const input = stringOption('response');
    const protectedFiles = [target, ...parsed.scannedFiles];
    const provider = stringOption('provider');
    if (provider) return handleLiveReview(report, args, provider, protectedFiles);
    if (!input) return writeResult(createReviewPrompt(report), out, protectedFiles);
    const stat = fs.statSync(input);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('提案应为不超过 1 MiB 的 JSON 文件');
    const answer = JSON.parse(fs.readFileSync(input, 'utf8').replace(/^\uFEFF/, ''));
    const result = auditReview(report, answer);
    writeResult(JSON.stringify(result, null, 2), out, [...protectedFiles, input]);
    if (!result.passed) process.exitCode = 1;
    return;
  }
  const rendered = format === 'json' ? JSON.stringify(report, null, 2)
    : format === 'html' ? formatHtmlReport(report)
    : format === 'text' ? formatTerminalSummary(report)
    : formatMarkdownReport(report);
  writeResult(rendered, out, parsed ? [target, ...parsed.scannedFiles] : []);
}

interface ExampleCheck {
  folder: string;
  name: string;
  check: (report: ProjectCostReport) => { pass: boolean; detail: string };
}

const checks: ExampleCheck[] = [
  {
    folder: 'case1-motor-power-board.eprj3',
    name: '样例 1 · 五片打样的起订量、换料费和批次总额',
    check: ({ items, summary: s }) => {
      const quantity = (ref: string) => items.find(item => item.designators.includes(ref))?.orderQuantity;
      const plans = items.flatMap(item => item.alternatives.filter(a => a.includedInPlan));
      const savedCents = plans.reduce((sum, a) => sum + Math.round(a.totalEstimatedSavingRmb * 100), 0);
      return {
        pass: s.pricedLines === 7 && s.plannedLines === 4 && plans.length === 4 &&
          quantity('R1') === 100 && quantity('C1') === 20 && quantity('U1') === 5 &&
          s.originalFeeRmb === 120 && s.optimizedFeeRmb === 60 &&
          s.originalTotalCostRmb === 414.12 && s.optimizedTotalCostRmb === 303.70 &&
          s.estimatedTotalSavingRmb === 110.42 && savedCents === 11042 && s.savingPercentage === 26.7,
        detail: `计价 ${s.pricedLines} 行，采纳 ${s.plannedLines} 行，R1 采购 ${quantity('R1')} 颗，C1 采购 ${quantity('C1')} 颗。`
          + `¥${s.originalTotalCostRmb.toFixed(2)} → ¥${s.optimizedTotalCostRmb.toFixed(2)}，预计节省 ¥${s.estimatedTotalSavingRmb.toFixed(2)}（${s.savingPercentage}%）`,
      };
    },
  },
  {
    folder: 'case2-24v-industrial-buck.eprj3',
    name: '样例 2 · 24V 母线的降压器和电容耐压检查',
    check: ({ items }) => {
      const buck = items.find(i => i.designators.includes('U1'));
      const cap = items.find(i => i.designators.includes('C1'));
      const chipStatus = (mpn: string) => buck?.alternatives.find(a => a.candidate.mpn === mpn)?.safetyStatus;
      const capStatus = (code: string) => cap?.alternatives.find(a => a.candidate.lcscId === code)?.safetyStatus;
      const sct = chipStatus('SCT2430STER'), sy = chipStatus('SY8089AAAC'), mt = chipStatus('MT2492');
      const low = capStatus('C15850'), high = capStatus('C22367830');
      return {
        pass: buck?.sourceInstance.context.detectedInputVoltageV === 24 &&
          sct === 'safe' && sy === 'danger' && mt === 'danger' && low === 'danger' && high === 'safe',
        detail: `SCT2430STER=${sct}，SY8089AAAC=${sy}，MT2492=${mt}，25V 电容=${low}，50V 电容=${high}`,
      };
    },
  },
  {
    folder: 'case3-mcu-mosfet-driver.eprj3',
    name: '样例 3 · 跨器件追踪 STM32 的栅极驱动电平',
    check: ({ items }) => {
      const mos = items.find(i => i.designators.includes('Q1'));
      const logic = mos?.sourceInstance.context.detectedControlLogicV;
      const nce = mos?.alternatives.find(a => a.candidate.mpn === 'NCE6050KA');
      const eg = items.find(i => i.designators.includes('U2'))?.alternatives.find(a => a.candidate.mpn === 'EG2104M');
      return {
        pass: logic === 3.3 && Boolean(mos?.originalCircuitWarning) &&
          nce?.safetyStatus === 'danger' && !nce.includedInPlan && eg?.difficulty === 'pin_to_pin',
        detail: `Q1 驱动 ${logic}V，原件告警=${Boolean(mos?.originalCircuitWarning)}，NCE6050KA=${nce?.safetyStatus}，EG2104M=${eg?.difficulty}`,
      };
    },
  },
  {
    folder: 'case4-unmapped-custom-parts.eprj3',
    name: '样例 4 · 电池待机、模糊匹配和未识别器件',
    check: ({ items, unmappedItems, summary }) => {
      const ldo = items.find(i => i.sourceInstance.partName.includes('AMS1117'));
      const charger = items.find(i => i.sourceInstance.partName.includes('LTC4054'));
      const standby = Boolean(ldo?.sourceInstance.context.isBatteryPowered && ldo.originalCircuitWarning);
      return {
        pass: standby && charger?.matchConfidence === 'fuzzy_rule' &&
          charger.originalMaterialCostRmb === undefined && unmappedItems.length === 2 && summary.pricedLines === 1,
        detail: `待机功耗告警=${standby}，LTC4054=${charger?.matchConfidence}，未识别 ${unmappedItems.length} 行，计价 ${summary.pricedLines} 行`,
      };
    },
  },
];

async function handleVerify(requireCli: boolean): Promise<void> {
  const examples = path.resolve(__dirname, '../../../examples');
  const installed = detectLcedaProBinary();
  const version = installed ? await getLcedaCliVersion() : undefined;
  console.log('JLC-CostPilot · 四组 .eprj3 样例验收');
  if (installed && !version) throw new Error('无法确认官方 CLI 版本，请检查 LCEDA_PRO_BIN');
  console.log(version || '未找到 lceda-pro，跳过官方格式校验。');
  let passed = true;
  for (const test of checks) {
    const project = path.join(examples, test.folder);
    const parsed = parseEprj3Project(project);
    const result = test.check(analyzeProjectComponents(parsed.components, { boardCount: 5 }));
    const validation = version
      ? await validateEprj3SourceWithOfficialCli(path.join(project, 'schematic.esch2'))
      : undefined;
    const ok = result.pass && (!validation || validation.ok);
    passed = passed && ok;
    console.log((ok ? '[通过] ' : '[失败] ') + test.name);
    console.log('  ' + result.detail);
    if (validation) {
      console.log(`  官方格式校验 ${validation.errorCount} 个错误，${validation.warningCount} 个警告`);
    }
  }
  if (!passed) throw new Error('样例规则或官方格式校验未通过');
  if (!version && requireCli) throw new Error('--require-cli 需要安装 lceda-pro 或设置 LCEDA_PRO_BIN');
  console.log(version ? '4 组样例规则及官方格式校验均通过。' : '4 组样例规则通过。官方格式校验已跳过。');
}

async function handleBenchModels({ has, stringOption, out }: Args): Promise<void> {
  const response = stringOption('response');
  if (has('prompt') && response) throw new Error('--prompt 与 --response 不能同时使用');
  if (has('prompt')) {
    writeResult(getModelBenchmarkPrompt(), out);
  } else if (response) {
    const result = verifyModelBenchmarkFile(response);
    writeResult(JSON.stringify({ benchmarkId: MODEL_BENCHMARK_ID, mode: 'offline', ...result }, null, 2), out, [response]);
    if (!result.passed) process.exitCode = 1;
  } else {
    const records = await runMultiProviderBenchmark();
    writeResult(formatModelBenchMarkdown(records), out);
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === 'help' || process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
    printHelp();
    return;
  }
  switch (command) {
    case 'scan':
    case 'review':
    case 'compare':
      return handleReport(command, readArgs(command, rest));
    case 'verify':
      return handleVerify(readArgs(command, rest).has('require-cli'));
    case 'bench-models':
      return handleBenchModels(readArgs(command, rest));
    default:
      throw new Error('未知子命令 ' + command);
  }
}

main().catch((error: unknown) => {
  console.error('执行失败 · ' + (error instanceof Error ? error.message : String(error)));
  console.error('运行 jlc-cost --help 查看用法。');
  process.exitCode = 1;
});
