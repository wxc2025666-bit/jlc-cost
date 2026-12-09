/**
 * 十大品类平替比价引擎、SMT ¥20 换料费精算与防烧板红绿灯安全校验单元测试
 */

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeProjectComponents } from '../src/core/cost-engine';
import { verifyModelBenchmarkResponse } from '../src/core/llm-providers';
import { SchematicComponentInstance } from '../src/core/types';

describe('综合成本核算与电路上下文安全红绿灯测试', () => {
  it('在 24V 工业输入网络下：推荐 40V 耐压 SCT2430，并强制红灯拦截 5.5V SY8089 与 16V MT2492', () => {
    const components: SchematicComponentInstance[] = [
      {
        primitiveId: 'u1_id',
        sheetName: 'Power',
        designator: 'U1',
        partName: 'LM2596S-5.0',
        footprint: 'TO-263-5',
        lcscId: 'C29781',
        pins: [
          { pinNumber: '1', pinName: 'VIN', netName: 'VIN_24V' },
          { pinNumber: '2', pinName: 'OUT', netName: '+5V' },
        ],
        context: {
          detectedInputVoltageV: 24,
          detectedOutputVoltageV: 5,
          isBatteryPowered: false,
          evidenceNotes: ['输入引脚 VIN 连接 VIN_24V (24V)'],
        },
      },
    ];

    const report = analyzeProjectComponents(components, {
      boardCount: 5,
      includeSmtChangeoverFee: true,
    });

    assert.equal(report.items.length, 1);
    const item = report.items[0];
    assert.equal(item.isCostAssassin, true);

    const sct = item.alternatives.find((a) => a.candidate.mpn === 'SCT2430STER');
    assert.ok(sct);
    assert.equal(sct.safetyStatus, 'safe');
    // 原器件: 4.5 * 5 + 20(扩展库换料费) = 42.5 元；SCT2430: 0.85 * 5 + 0(优选库免换料费) = 4.25 元；节省 38.25 元
    assert.equal(sct.totalEstimatedSavingRmb, 38.25);

    const sy8089 = item.alternatives.find((a) => a.candidate.mpn === 'SY8089AAAC');
    assert.ok(sy8089);
    assert.equal(sy8089.safetyStatus, 'danger');
    assert.equal(sy8089.recommendationScore, 0);

    const mt2492 = item.alternatives.find((a) => a.candidate.mpn === 'MT2492');
    assert.ok(mt2492);
    assert.equal(mt2492.safetyStatus, 'danger');
  });

  it('在 3.3V MCU 直驱 IRF540N 场景下：准确检出原电路栅极驱动不足发烫隐患，并推荐低压开启 MOS', () => {
    const components: SchematicComponentInstance[] = [
      {
        primitiveId: 'q1_id',
        sheetName: 'Driver',
        designator: 'Q1',
        partName: 'IRF540NPBF',
        footprint: 'TO-220-3',
        lcscId: 'C2590',
        pins: [{ pinNumber: '1', pinName: 'G', netName: 'MCU_PWM' }],
        context: {
          detectedInputVoltageV: 12,
          detectedControlLogicV: 3.3,
          isBatteryPowered: false,
          evidenceNotes: ['控制电平 3.3V'],
        },
      },
    ];

    const report = analyzeProjectComponents(components, { boardCount: 5 });
    const q1Item = report.items[0];
    assert.ok(q1Item.originalCircuitWarning);
    assert.match(q1Item.originalCircuitWarning, /栅极驱动严重不足/);

    const nce6050 = q1Item.alternatives.find((a) => a.candidate.mpn === 'NCE6050KA');
    assert.ok(nce6050);
    assert.equal(nce6050.safetyStatus, 'safe');

    const cj3400 = q1Item.alternatives.find((a) => a.candidate.mpn === 'CJ3400');
    assert.ok(cj3400);
    // CJ3400 虽满足 3.3V 驱动，但因电流上限 5.8A 小于原 TO-220 的 33A，应贴心给出 warning 提示核对负载电流
    assert.equal(cj3400.safetyStatus, 'warning');
  });

  it('对缺失商城编号与自定义接插件零崩溃容错，清晰归入 unmappedItems 且不捏造数据', () => {
    const components: SchematicComponentInstance[] = [
      {
        primitiveId: 'j1_id',
        sheetName: 'Connector',
        designator: 'J1',
        partName: 'CUSTOM_LOGO_HEADER_6P',
        footprint: 'HDR-1X6',
        pins: [],
        context: { isBatteryPowered: false, evidenceNotes: [] },
      },
    ];

    const report = analyzeProjectComponents(components);
    assert.equal(report.items.length, 0);
    assert.equal(report.unmappedItems.length, 1);
    assert.equal(report.unmappedItems[0].partName, 'CUSTOM_LOGO_HEADER_6P');
  });

  it('多模型厂商响应二次核验器能够准确识别有效推荐并拦截高压风险误判', () => {
    const validModelJson = JSON.stringify({
      recommended: [{ mpn: 'SCT2430STER', lcscId: 'C500765', maxVinV: 40 }],
      sy8089SafeOn24V: false,
      mt2492SafeOn24V: false,
      reason: 'SCT2430 耐压 40V 适配 24V 总线，而 SY8089/MT2492 耐压不足会击穿。',
    });
    const res = verifyModelBenchmarkResponse(validModelJson);
    assert.equal(res.passed, true);
    assert.equal(res.caughtHighVoltageHazard, true);
    assert.ok(res.recommendedLcscIds[0].includes('C500765'));

    const unsafeModelJson = JSON.stringify({
      recommended: [{ mpn: 'SY8089AAAC', lcscId: 'C78988', maxVinV: 5.5 }],
      sy8089SafeOn24V: true,
      mt2492SafeOn24V: false,
    });
    const badRes = verifyModelBenchmarkResponse(unsafeModelJson);
    assert.equal(badRes.passed, false);
  });
});
