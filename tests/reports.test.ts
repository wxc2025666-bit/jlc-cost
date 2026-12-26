import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatHtmlReport,
  formatMarkdownReport,
  formatModelBenchMarkdown,
  formatTerminalSummary,
} from '../src/cli/reporter';
import { analyzeProjectComponents } from '../src/core/cost-engine';
import { MODEL_BENCHMARK_ID } from '../src/core/llm-providers';
import { ModelProviderBenchRecord, SchematicComponentInstance } from '../src/core/types';

const source: SchematicComponentInstance = {
  primitiveId: 'u1',
  sheetName: 'Power',
  designator: 'U1',
  partName: 'LM2596S-5.0/NOPB',
  lcscId: 'C116713',
  context: {
    detectedInputVoltageV: 24,
    detectedOutputVoltageV: 5,
    isBatteryPowered: false,
    evidenceNotes: ['VIN | 24V'],
  },
  pins: [],
};

const formats = [formatTerminalSummary, formatMarkdownReport, formatHtmlReport];

describe('批次审查报告', () => {
  it('各格式均显示当前批量的有效单价、采购数量和实际计入的候选', () => {
    const report = analyzeProjectComponents([source]);
    const item = report.items[0];
    const selected = item.alternatives.find((alt) => alt.includedInPlan);
    assert.ok(selected);
    // 即使被计入的候选排到末尾，终端摘要也应显示它，不能显示 unitPriceRmb 的首档值。
    item.alternatives.reverse();
    selected.candidate.unitPriceRmb = 876.54;
    selected.effectiveUnitPriceRmb = 0.00345;
    selected.orderQuantity = 200;
    report.notices.push('批次备注');
    item.reviewNotes.push('物料备注');
    for (const render of formats) {
      const output = render(report);
      assert.match(output, /¥0\.00345 × 200 颗/);
      assert.doesNotMatch(output, /¥876\.54/);
      assert.ok(output.includes(selected.candidate.lcscId));
      assert.ok(output.includes('计入方案'));
      assert.ok(output.includes('批次备注'));
      assert.ok(output.includes('物料备注'));
      assert.ok(output.includes('快照 2026-12-26'));
      assert.ok(output.includes('原件告警'));
      assert.ok(output.includes('已拦截'));
    }
  });

  it('缺报价时保留审查结果，不把缺失价格当作免费', () => {
    const report = analyzeProjectComponents([source]);
    const item = report.items[0];
    item.estimatedOriginalUnitPriceRmb = 0;
    report.summary.pricedLines = 0;
    for (const alt of item.alternatives) {
      alt.includedInPlan = false;
      alt.effectiveUnitPriceRmb = undefined;
    }
    for (const render of formats) {
      const output = render(report);
      assert.match(output, /未计价/);
      assert.match(output, /暂无报价/);
      assert.match(output, /无法比价/);
      assert.doesNotMatch(output, /¥0\.00 ×/);
    }
  });

  it('未匹配器件、原理图文字及商城参数均转义，Markdown 表格列数不受竖线影响', () => {
    const attack = '<img src=x onerror=alert(1)>|[x](bad)\nabc\u001b[31m';
    const report = analyzeProjectComponents([source], { projectName: attack });
    const item = report.items[0];
    item.reviewNotes.push(attack);
    item.alternatives[0].candidate.specs.keyParamSummary = 'A | B | C';
    item.alternatives[0].candidate.datasheetUrl = 'javascript:alert(1)';
    item.alternatives[0].candidate.lcscId = 'C999" onclick="alert(1)';
    report.unmappedItems.push({ partName: attack, designators: ['J2'], reason: '缺少型号' });
    const html = formatHtmlReport(report);
    assert.ok(html.includes('&lt;img'));
    assert.ok(html.includes('缺少型号'));
    assert.doesNotMatch(html, /<img|javascript:|onclick="alert/);
    assert.match(html, /name="viewport"/);
    assert.match(html, /data-filter="blocked"/);
    const md = formatMarkdownReport(report);
    assert.ok(md.includes('A \\| B \\| C'));
    assert.ok(md.includes('\\[x\\](bad)'));
    assert.doesNotMatch(md, /<img|\nabc/);
    assert.doesNotMatch(formatTerminalSummary(report), /\u001b|\nabc/);
  });
});

describe('模型兼容性报告', () => {
  it('缺密钥不计入厂商实测，同一厂商多条结果只计一次', () => {
    const row: ModelProviderBenchRecord = {
      providerName: '模拟厂商', modelId: 'model|id', passed: true,
      latencyMs: 18, recommendedLcscIds: [], caughtHighVoltageHazard: true, notes: 'a|b',
    };
    const md = formatModelBenchMarkdown([row, { ...row, modelId: 'another' },
      { ...row, providerName: '未配置', passed: false, skipped: true, latencyMs: 0 }]);
    assert.ok(md.includes(MODEL_BENCHMARK_ID));
    assert.ok(md.includes('共发起 1 家测试，通过 1 家，跳过 1 项'));
    assert.ok(md.includes('model\\|id'));
    assert.ok(md.includes('a\\|b'));
  });
});
