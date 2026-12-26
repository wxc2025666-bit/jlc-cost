/**
 * 立创商城全量芯片动态参数解析与双层比价融合单元测试
 */

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeProjectComponents } from '../src/core/cost-engine';
import {
  convertLcscProductToProfile,
  isChipOrPowerSemiconductor,
  LcscRawProductItem,
} from '../src/core/live-lcsc-client';
import { SchematicComponentInstance } from '../src/core/types';

describe('立创商城全量芯片属性解析与芯片聚焦过滤测试', () => {
  it('当商城 Voltage-Supply 字段为 "-" 占位符时，自动从 LCSC Part Name 提取适用多少伏、多少安与导通内阻胶囊', () => {
    const mockDrv8874: LcscRawProductItem = {
      code: 'C1855818',
      model: 'DRV8874PWPR',
      catalogId: 13506,
      catalogName: '有刷直流电机驱动芯片',
      brandName: 'TI(德州仪器)',
      standard: 'HTSSOP-16-EP',
      stockNumber: '2',
      priceList: [
        { startNumber: 1, endNumber: 9, price: 35.05 },
        { startNumber: 100, endNumber: 499, price: 26.8 },
      ],
      'JLCPCB Part Class': 'Extended Part',
      device_info: {
        attributes: {
          'LCSC Part Name': '6A 有刷直流电机驱动芯片 4.5V~37V',
          'Voltage - Supply': '-',
          'Output Current': '-',
          'Peak Current': '6A',
          'RDS(on)': '200mΩ',
        },
      },
    };

    const profile = convertLcscProductToProfile(mockDrv8874, 'live_cat_13506');
    assert.ok(profile);
    assert.equal(profile.specs.minVinV, 4.5);
    assert.equal(profile.specs.maxVinV, 37);
    assert.equal(profile.specs.maxCurrentA, undefined, '峰值电流不能当作持续电流');
    assert.equal(profile.stockCount, 2);

    const pills = profile.specs.paramHighlights || [];
    assert.ok(pills.some((p) => p.label === '适用电压' && p.value === '4.5V~37V'));
    assert.ok(pills.some((p) => p.label === '峰值电流' && p.value === '6A'));
    assert.ok(pills.some((p) => p.label === '导通内阻' && p.value === '200mΩ'));

    // 验证库存仅剩 2 颗时自动触发断货预警
    const comp: SchematicComponentInstance = {
      primitiveId: 'u3',
      sheetName: 'Motor',
      designator: 'U3',
      partName: 'DRV8874PWPR',
      lcscId: 'C1855818',
      pins: [],
      context: { detectedInputVoltageV: 24, isBatteryPowered: false, evidenceNotes: [] },
    };
    const liveBundles = new Map([
      [
        'C1855818',
        {
          sourceProfile: profile,
          peerCandidates: [],
        },
      ],
    ]);
    const report = analyzeProjectComponents([comp], {
      liveBundles,
      onlyChipsAndPower: true,
    });
    assert.equal(report.items.length, 1);
    assert.ok(report.items[0].originalCircuitWarning?.includes('库存告急'));
  });

  it('芯片聚焦过滤器准确保留 U/Q/TVS 芯片并过滤 H/J 排针端子与普通阻容', () => {
    const mk = (des: string, partName: string): SchematicComponentInstance => ({
      primitiveId: des,
      sheetName: 'S1',
      designator: des,
      partName,
      pins: [],
      context: { isBatteryPowered: false, evidenceNotes: [] },
    });

    assert.equal(isChipOrPowerSemiconductor(mk('U1', 'TCAN3413DR')), true);
    assert.equal(isChipOrPowerSemiconductor(mk('Q1', 'CJ3400')), true);
    assert.equal(isChipOrPowerSemiconductor(mk('H1', 'XH2.54-4A')), false);
    assert.equal(isChipOrPowerSemiconductor(mk('J2', 'HEADER_6P')), false);
    assert.equal(isChipOrPowerSemiconductor(mk('R5', '10k')), false);
  });
});
