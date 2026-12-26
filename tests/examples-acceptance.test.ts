/**
 * 4 组真实 .eprj3 验收测试工程端到端回归测试
 */

import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { analyzeProjectComponents } from '../src/core/cost-engine';
import { parseEprj3Project } from '../src/core/eprj3-parser';

const EXAMPLES_DIR = path.resolve(__dirname, '../../examples');

describe('赛事 4 组真实 .eprj3 硬件工程端到端验收测试', () => {
  it('Case 1: 12V 电机与电源控制板按快照价格复算物料与换料费', () => {
    const proj = parseEprj3Project(path.join(EXAMPLES_DIR, 'case1-motor-power-board.eprj3'));
    assert.equal(proj.components.length, 7);
    const report = analyzeProjectComponents(proj.components, { boardCount: 5 });
    assert.equal(report.summary.originalTotalCostRmb, 414.12);
    assert.equal(report.summary.optimizedTotalCostRmb, 303.70);
    assert.equal(report.summary.estimatedTotalSavingRmb, 110.42);
    assert.equal(report.summary.plannedLines, 4);
    assert.equal(report.items.find(i => i.designators.includes("R1"))?.orderQuantity, 100);
  });

  it('Case 2: 24V 工业总线准确放行 40V 降压芯片并红灯拦截 5.5V/16V 低压芯片与 25V 欠余量电容', () => {
    const proj = parseEprj3Project(path.join(EXAMPLES_DIR, 'case2-24v-industrial-buck.eprj3'));
    const report = analyzeProjectComponents(proj.components, { boardCount: 5 });
    const buck = report.items.find((i) => i.sourceInstance.partName.includes('LM2596'));
    assert.ok(buck);
    assert.equal(buck.sourceInstance.context.detectedInputVoltageV, 24);
    const cap = report.items.find(i => i.designators.includes("C1"));
    assert.equal(cap?.alternatives.find(a => a.candidate.lcscId === "C15850")?.safetyStatus, "danger");
    assert.equal(cap?.alternatives.find(a => a.candidate.lcscId === "C22367830")?.safetyStatus, "safe");
    assert.equal(
      buck.alternatives.find((a) => a.candidate.mpn === 'SCT2430STER')?.safetyStatus,
      'safe',
    );
    assert.equal(
      buck.alternatives.find((a) => a.candidate.mpn === 'SY8089AAAC')?.safetyStatus,
      'danger',
    );
    assert.equal(
      buck.alternatives.find((a) => a.candidate.mpn === 'MT2492')?.safetyStatus,
      'danger',
    );
  });

  it('Case 3: 跨器件网表追踪检出 3.3V STM32 直驱 IRF540N 欠压发热隐患', () => {
    const proj = parseEprj3Project(path.join(EXAMPLES_DIR, 'case3-mcu-mosfet-driver.eprj3'));
    const report = analyzeProjectComponents(proj.components, { boardCount: 5 });
    const mos = report.items.find((i) => i.sourceInstance.partName.includes('IRF540'));
    assert.ok(mos);
    assert.equal(mos.sourceInstance.context.detectedControlLogicV, 3.3);
    assert.ok(mos.originalCircuitWarning);
  });

  it('Case 4: 电池待机 AMS1117 漏电告警、无编号芯片模糊匹配与自定义接插件安全跳过', () => {
    const proj = parseEprj3Project(path.join(EXAMPLES_DIR, 'case4-unmapped-custom-parts.eprj3'));
    const report = analyzeProjectComponents(proj.components, { boardCount: 5 });
    const ldo = report.items.find((i) => i.sourceInstance.partName.includes('AMS1117'));
    assert.ok(ldo?.originalCircuitWarning);
    assert.equal(report.unmappedItems.length, 2);
  });
});
