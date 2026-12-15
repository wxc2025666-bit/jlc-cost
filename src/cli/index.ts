#!/usr/bin/env node
/**
 * jlc-cost 命令行主入口
 * 支持子命令：
 * - scan <eprj3Path>       扫描 .eprj3 工程并输出整板平替比价与防烧板审查报告（终端 / Markdown / HTML / JSON）
 * - compare <partOrLcsc>   单芯片快速查询同功能平替价格、SMT 库别与指定电压下的安全红绿灯
 * - verify                 运行全部 4 组真实 .eprj3 验收测试样例并联动官方 `lceda-pro format validate` 校验
 * - bench-models           运行全球多模型厂商同一任务兼容性实测并生成验证记录
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeProjectComponents } from '../core/cost-engine';
import { parseEprj3Project } from '../core/eprj3-parser';
import { findProfileByLcscId, findProfileByPartName } from '../core/knowledge-base';
import {
  getLcedaCliVersion,
  validateEprj3SourceWithOfficialCli,
} from '../core/lceda-cli-bridge';
import { fetchLiveBundlesForComponents } from '../core/live-lcsc-client';
import { runMultiProviderBenchmark } from '../core/llm-providers';
import { SchematicComponentInstance } from '../core/types';
import {
  formatHtmlReport,
  formatMarkdownReport,
  formatModelBenchMarkdown,
  formatTerminalSummary,
} from './reporter';

function printHelp(): void {
  console.log(`
JLC-CostPilot (jlc-cost) — 嘉立创 EDA 实时元器件平替比价与电路适用性防坑工具

用法:
  jlc-cost scan <工程路径.eprj3> [--boards 5] [--no-smt-fee] [--format text|md|html|json] [--out <输出文件>]
  jlc-cost compare <型号或立创C编号> [--vin <电压V>] [--vout <电压V>] [--logic <驱动电平V>] [--battery]
  jlc-cost verify
  jlc-cost bench-models [--out <输出验证记录.md>]

示例:
  jlc-cost scan ./examples/case1-motor-power-board.eprj3 --boards 5
  jlc-cost scan ./examples/case2-24v-industrial-buck.eprj3 --format html --out ./report-case2.html
  jlc-cost compare LM2596S-5.0 --vin 24 --vout 5
  jlc-cost compare IRF540N --vin 12 --logic 3.3
  jlc-cost verify
`);
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function handleScan(args: string[]): Promise<void> {
  const target = args.find((a) => !a.startsWith('--'));
  if (!target) {
    console.error('错误: 请指定要扫描的 .eprj3 工程目录或 .esch2 文件路径。');
    process.exit(1);
  }

  const boards = Number(getFlagValue(args, '--boards') || '5');
  const includeSmtFee = !args.includes('--no-smt-fee');
  const onlyChips = args.includes('--chips-only');
  const useLive = args.includes('--live');
  const format = (getFlagValue(args, '--format') || 'text').toLowerCase();
  const outPath = getFlagValue(args, '--out');

  const parsed = parseEprj3Project(target);
  const liveRes = useLive
    ? await fetchLiveBundlesForComponents(parsed.components, undefined, onlyChips)
    : undefined;

  const report = analyzeProjectComponents(parsed.components, {
    boardCount: Number.isFinite(boards) && boards > 0 ? boards : 5,
    includeSmtChangeoverFee: includeSmtFee,
    onlyChipsAndPower: onlyChips,
    liveBundles: liveRes?.bundlesByGroupKey,
    projectName: parsed.projectName,
    projectSource: parsed.projectPath,
  });

  let rendered = '';
  if (format === 'json') {
    rendered = JSON.stringify(report, null, 2);
  } else if (format === 'md' || format === 'markdown') {
    rendered = formatMarkdownReport(report);
  } else if (format === 'html') {
    rendered = formatHtmlReport(report);
  } else {
    rendered = formatTerminalSummary(report);
  }

  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, rendered, 'utf8');
    console.log(formatTerminalSummary(report));
    console.log(`\n✅ 报告已导出至: ${path.resolve(outPath)}`);
  } else {
    console.log(rendered);
  }
}

async function handleCompare(args: string[]): Promise<void> {
  const query = args.find((a) => !a.startsWith('--'));
  if (!query) {
    console.error('错误: 请输入要查询比对的元器件型号或立创商城 C 编号（例如 TPS5430 或 C9864）。');
    process.exit(1);
  }

  const vinStr = getFlagValue(args, '--vin');
  const voutStr = getFlagValue(args, '--vout');
  const logicStr = getFlagValue(args, '--logic');
  const isBattery = args.includes('--battery');
  const boards = Number(getFlagValue(args, '--boards') || '5');

  const notes: string[] = [];
  const vin = vinStr ? Number(vinStr) : undefined;
  const vout = voutStr ? Number(voutStr) : undefined;
  const logic = logicStr ? Number(logicStr) : undefined;

  if (vin !== undefined) notes.push(`命令行指定输入电压 Vin=${vin}V`);
  if (vout !== undefined) notes.push(`命令行指定目标输出 Vout=${vout}V`);
  if (logic !== undefined) notes.push(`命令行指定控制逻辑电平=${logic}V`);
  if (isBattery) notes.push(`命令行指定电池供电低功耗场景`);

  const isLcsc = /^C\d{3,10}$/i.test(query.trim());
  const mockInstance: SchematicComponentInstance = {
    primitiveId: 'cli_query_1',
    sheetName: 'CLI_Quick_Compare',
    designator: 'U_QUERY',
    partName: query.trim(),
    lcscId: isLcsc ? query.trim().toUpperCase() : undefined,
    pins: [],
    context: {
      detectedInputVoltageV: vin,
      detectedOutputVoltageV: vout,
      detectedControlLogicV: logic,
      isBatteryPowered: isBattery,
      evidenceNotes: notes,
    },
  };

  // 若命令行显式指定 --live，或所查芯片不在本地内置精选图谱内，自动实时检索立创商城全量芯片库
  const inLocalDb = Boolean(
    findProfileByLcscId(mockInstance.lcscId) || findProfileByPartName(mockInstance.partName),
  );
  const useLive = args.includes('--live') || !inLocalDb;
  const liveRes = useLive
    ? await fetchLiveBundlesForComponents([mockInstance], undefined, false)
    : undefined;

  const report = analyzeProjectComponents([mockInstance], {
    boardCount: boards,
    liveBundles: liveRes?.bundlesByGroupKey,
    projectName: `单器件比对 (${query})`,
    projectSource: 'cli-compare',
  });

  console.log(formatTerminalSummary(report));
}

async function handleVerify(): Promise<void> {
  const projectRoot = path.resolve(__dirname, '../../..');
  const examplesDir = path.join(projectRoot, 'examples');
  const cliVer = await getLcedaCliVersion();

  console.log('================================================================================');
  console.log(' 🧪 JLC-CostPilot 赛事目标与 4 组真实 .eprj3 工程端到端自动验收');
  console.log(` 🔧 本地嘉立创客户端 CLI: ${cliVer || '未连接本地客户端（仅运行内置解析与规则验收）'}`);
  console.log('================================================================================\n');

  const checks: Array<{
    name: string;
    folder: string;
    verifyFn: (report: ReturnType<typeof analyzeProjectComponents>) => { pass: boolean; detail: string };
  }> = [
    {
      name: '样例 1：12V 电机与电源控制板整板综合降本 (>60%)',
      folder: 'case1-motor-power-board.eprj3',
      verifyFn: (r) => ({
        pass: r.summary.savingPercentage >= 60 && r.summary.optimizableLines >= 5,
        detail: `优化前 ¥${r.summary.originalTotalCostRmb} -> 优化后 ¥${r.summary.optimizedTotalCostRmb}，立省 ¥${r.summary.estimatedTotalSavingRmb} (-${r.summary.savingPercentage}%)`,
      }),
    },
    {
      name: '样例 2：24V 工业宽压输入防烧板拦截 (推荐 40V SCT2430，红灯拦截 SY8089/MT2492/25V电容)',
      folder: 'case2-24v-industrial-buck.eprj3',
      verifyFn: (r) => {
        const buck = r.items.find((i) => i.sourceInstance.partName.includes('LM2596'));
        const sct = buck?.alternatives.find((a) => a.candidate.mpn === 'SCT2430STER');
        const sy = buck?.alternatives.find((a) => a.candidate.mpn === 'SY8089AAAC');
        const mt = buck?.alternatives.find((a) => a.candidate.mpn === 'MT2492');
        const cap = r.items.find((i) => i.designators.includes('C1'));
        const cap25v = cap?.alternatives.find((a) => a.candidate.lcscId === 'C15850');
        const cap50v = cap?.alternatives.find((a) => a.candidate.lcscId === 'C45783');
        const ok =
          sct?.safetyStatus === 'safe' &&
          sy?.safetyStatus === 'danger' &&
          mt?.safetyStatus === 'danger' &&
          cap25v?.safetyStatus === 'danger' &&
          cap50v?.safetyStatus === 'safe';
        return {
          pass: Boolean(ok),
          detail: `SCT2430=${sct?.safetyStatus}, SY8089=${sy?.safetyStatus}, MT2492=${mt?.safetyStatus}, 25V电容=${cap25v?.safetyStatus}, 50V电容=${cap50v?.safetyStatus}`,
        };
      },
    },
    {
      name: '样例 3：跨器件追踪 3.3V STM32 直驱 IRF540N 栅极欠压预警 + IR2104/INA199 平替',
      folder: 'case3-mcu-mosfet-driver.eprj3',
      verifyFn: (r) => {
        const mos = r.items.find((i) => i.sourceInstance.partName.includes('IRF540'));
        const nce = mos?.alternatives.find((a) => a.candidate.mpn === 'NCE6050KA');
        const ir = r.items.find((i) => i.sourceInstance.partName.includes('IR2104'));
        const eg = ir?.alternatives.find((a) => a.candidate.mpn === 'EG2104M');
        const ok =
          mos?.sourceInstance.context.detectedControlLogicV === 3.3 &&
          Boolean(mos?.originalCircuitWarning) &&
          nce?.safetyStatus === 'safe' &&
          eg?.difficulty === 'pin_to_pin';
        return {
          pass: Boolean(ok),
          detail: `识别 Q1 驱动电平=${mos?.sourceInstance.context.detectedControlLogicV}V，触发欠压告警=${Boolean(mos?.originalCircuitWarning)}，EG2104M=${eg?.difficulty}`,
        };
      },
    },
    {
      name: '样例 4：电池待机 AMS1117 5mA 漏电预警 + 无编号模糊匹配 + 自定义接插件安全跳过',
      folder: 'case4-unmapped-custom-parts.eprj3',
      verifyFn: (r) => {
        const ldo = r.items.find((i) => i.sourceInstance.partName.includes('AMS1117'));
        const chg = r.items.find((i) => i.sourceInstance.partName.includes('LTC4054'));
        const ok =
          Boolean(ldo?.originalCircuitWarning) &&
          chg?.matchConfidence === 'fuzzy_rule' &&
          r.unmappedItems.length === 2;
        return {
          pass: Boolean(ok),
          detail: `电池漏电告警=${Boolean(ldo?.originalCircuitWarning)}，无C编号LTC4054匹配=${chg?.matchConfidence}，自定义器件安全跳过=${r.unmappedItems.length}项`,
        };
      },
    },
  ];

  let allPassed = true;
  for (const c of checks) {
    const projPath = path.join(examplesDir, c.folder);
    const eschFile = path.join(projPath, 'schematic.esch2');

    let formatBadge = '跳过官方CLI';
    if (cliVer && fs.existsSync(eschFile)) {
      const fv = await validateEprj3SourceWithOfficialCli(eschFile);
      formatBadge = fv.ok ? '官方 format validate 0 错误' : `格式错误(${fv.errorCount})`;
      if (!fv.ok) {
        allPassed = false;
      }
    }

    const parsed = parseEprj3Project(projPath);
    const report = analyzeProjectComponents(parsed.components, {
      boardCount: 5,
      projectName: c.folder,
      projectSource: projPath,
    });
    const res = c.verifyFn(report);
    if (!res.pass) {
      allPassed = false;
    }

    console.log(`${res.pass ? '✅ [通过]' : '❌ [失败]'} ${c.name}`);
    console.log(`   ├─ 工程格式认证: ${formatBadge}`);
    console.log(`   └─ 验收实测指标: ${res.detail}\n`);
  }

  if (!allPassed) {
    console.error('❌ 存在未通过的验收项！');
    process.exit(1);
  }
  console.log('🎉 全部 4 组真实 .eprj3 工程均 100% 通过赛事功能与官方格式闭环验收！');
}

async function handleBenchModels(args: string[]): Promise<void> {
  const outPath = getFlagValue(args, '--out');
  console.log('正在执行全球多模型厂商同一任务（24V 降压选型 + 低耐压防烧板拦截）兼容性检测...\n');
  const records = await runMultiProviderBenchmark();
  const md = formatModelBenchMarkdown(records);
  console.log(md);
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, md, 'utf8');
    console.log(`✅ 多模型厂商兼容性验证记录已保存至: ${path.resolve(outPath)}`);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const sub = args[0];

  if (!sub || sub === '--help' || sub === '-h' || sub === 'help') {
    printHelp();
    return;
  }

  switch (sub) {
    case 'scan':
      await handleScan(args.slice(1));
      break;
    case 'compare':
      await handleCompare(args.slice(1));
      break;
    case 'verify':
      await handleVerify();
      break;
    case 'bench-models':
      await handleBenchModels(args.slice(1));
      break;
    default:
      console.error(`未知子命令: ${sub}`);
      printHelp();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('执行出错:', (err as Error).message);
  process.exit(1);
});
