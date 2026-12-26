import * as assert from 'node:assert/strict';
import { describe, it, TestContext } from 'node:test';
import { getTierPrice } from '../src/core/live-lcsc-client';
import { SchematicComponentInstance } from '../src/core/types';
import {
  EdaHostBridge, getEdaHost, locatePrimitive, lookupForPanel, placePart, readCanvas, selectionSignature,
} from '../src/extension/eda-host';

function installHost(t: TestContext, host: EdaHostBridge): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { parent: { eda: host } } });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'window', before);
    else Reflect.deleteProperty(globalThis, 'window');
  });
}

const component = (designator: string, partName: string, lcscId: string): SchematicComponentInstance => ({
  primitiveId: designator, sheetName: 'main', designator, partName, lcscId,
  pins: [], context: { evidenceNotes: [], isBatteryPowered: false },
});

describe('EDA 宿主适配（模拟宿主，不调用真实画布）', () => {
  it('读取选区时，先分析整页并用一次只读网表补全缺失网络，排除不计 BOM 的元件', async (t) => {
    const pinNets = [
      { designator: 'U1', pins: [{ pinNumber: '1', netName: '3V3' }, { pinNumber: '2', net: 'HEATER' }] },
      { props: { Designator: 'Q1' }, pins: { '1': 'HEATER' } },
    ];
    let netlistRequests = 0;
    const host: EdaHostBridge = {
      sch_SelectControl: {
        getAllSelectedPrimitives: async () => [
          { getState_PrimitiveId: () => 'q' }, { getState_PrimitiveId: () => 'aux' },
        ],
      },
      sch_ManufactureData: {
        getNetlistFile: async () => {
          netlistRequests++;
          return new Blob([JSON.stringify({ components: pinNets })]);
        },
      },
      sch_PrimitiveComponent: {
        getAll: async (kind) => {
          assert.equal(kind, 'part');
          return [
            { getState_PrimitiveId: () => 'mcu', getState_Designator: () => 'U1', getState_Name: () => 'STM32F103' },
            {
              getState_PrimitiveId: () => 'q', getState_Designator: () => 'Q1',
              getState_Name: () => '={Value}', getState_OtherProperty: () => ({ Value: 'IRF540N' }),
            },
            { getState_PrimitiveId: () => 'aux', getState_Designator: () => 'U2', getState_AddIntoBom: () => false },
          ];
        },
        getAllPinsByPrimitiveId: async (id) => id === 'q'
          ? [{ getState_PinName: () => 'G', getState_PinNumber: () => '1' },
             { pinName: 'D', pinNumber: '2', net: 'VIN_24V' }]
          : [{ pinName: 'VDD', pinNumber: '1' }, { pinName: 'PA8', pinNumber: '2' }],
      },
    };
    installHost(t, host);
    assert.equal(getEdaHost(), host);
    assert.equal(await selectionSignature(), 'aux,q');
    assert.equal(netlistRequests, 0);
    const parts = await readCanvas(true);
    assert.equal(netlistRequests, 1);
    assert.equal(parts.length, 1);
    assert.equal(parts[0].partName, 'IRF540N');
    assert.equal(parts[0].context.detectedInputVoltageV, 24);
    assert.equal(parts[0].context.detectedControlLogicV, 3.3);
  });

  it('选区为空时提示，定位被拒绝时不能宣称成功', async (t) => {
    const locations: string[][] = [];
    installHost(t, {
      sch_PrimitiveComponent: { getAll: async () => [] },
      sch_SelectControl: {
        getAllSelectedPrimitives: async () => [],
        doSelectPrimitives: async (ids) => { locations.push(ids); return false; },
      },
    });
    assert.equal(await selectionSignature(), '');
    await assert.rejects(readCanvas(true), /选中/);
    await assert.rejects(readCanvas(false), /图页/);
    await assert.rejects(locatePrimitive('old'), /未找到/);
    assert.deepEqual(locations, [['old']]);
  });

  it('拒绝近似号、同编号异型号、缺少 UUID、冲突属性和多条匹配，绝不使用第一条兜底', async (t) => {
    const correct = { uuid: 'u', supplierId: 'C12345', manufacturerId: 'ABC-3.3' };
    let placed = 0;
    let rows: unknown;
    installHost(t, {
      lib_Device: { getByLcscIds: async () => rows },
      sch_PrimitiveComponent: { placeComponentWithMouse: async () => { placed++; return true; } },
    });
    for (const bad of [
      [{ ...correct, supplierId: 'C123456' }],
      [{ ...correct, manufacturerId: 'ABC-5.0' }],
      [{ ...correct, uuid: ' ' }],
      [{ ...correct, otherProperty: { 'Manufacturer Part': 'ABC-5.0' } }],
      [{ ...correct, manufacturerId: undefined, name: 'ABC-3.3' }],
      [correct, { ...correct, uuid: 'other' }],
    ]) {
      rows = bad;
      await assert.rejects(placePart('C12345', 'ABC-3.3'), /取消放置/);
    }
    rows = [correct];
    await assert.rejects(placePart('C991234567', 'ABC-3.3'), /取消放置/);
    assert.equal(placed, 0);
  });

  it('可以从多个检索结果中取唯一精确对象，保留宿主实例并检查放置调用结果', async (t) => {
    const exact = {
      uuid: 'device',
      otherProperty: { 'Supplier Part': 'C12345', 'Manufacturer Part': 'ABC-5.0' },
    };
    let calls = 0;
    installHost(t, {
      lib_Device: {
        getByLcscIds: async () => ({ C12345: [
          { uuid: 'wrong', supplierId: 'C12345', manufacturerId: 'ABC-3.3' }, exact,
        ] }),
      },
      sch_PrimitiveComponent: {
        placeComponentWithMouse: async (item) => {
          assert.equal(item, exact);
          return ++calls === 1;
        },
      },
    });
    await placePart('c12345', 'abc-5.0');
    await assert.rejects(placePart('c12345', 'abc-5.0'), /未进入放置/);
    assert.equal(calls, 2);
  });

  it('混合结果保留成功报价，仅受限项回退系统库，跨分类或身份不一致的结果被剔除', async (t) => {
    const classification = ['电源管理', 'LDO'];
    const libRequests: string[] = [];
    installHost(t, {
      sys_ClientUrl: {
        request: async (_url, _method, data) => {
          const key = JSON.parse(data!).keyword;
          if (key !== 'C1000') throw new Error('外部交互权限未开启');
          return Response.json({ code: 200, result: { productList: [{
            code: key, model: 'M1', stockNumber: 99, priceList: [{ startNumber: 1, price: 1.25 }],
          }] } });
        },
      },
      lib_Device: {
        getByLcscIds: async (code) => {
          libRequests.push(code);
          return [{ uuid: 'id', supplierId: code, manufacturerId: 'M2', classification }];
        },
        search: async () => [
          { uuid: 'alt1', supplierId: 'C1122', manufacturerId: 'ALT1', classification },
          { uuid: 'alt2', supplierId: 'C2233', manufacturerId: 'ALT2', classification: ['其他', '降压'] },
        ],
      },
    });
    const { bundles, notices } = await lookupForPanel([
      component('U1', 'M1', 'C1000'), component('U2', 'M2', 'C2000'),
      component('U3', 'M2', 'C2000'), component('U4', 'M3', 'C3000'),
    ]);
    assert.deepEqual(libRequests, ['C2000', 'C3000']);
    assert.equal(bundles.size, 2);
    assert.equal(getTierPrice(bundles.get('C1000')!.sourceProfile!, 5), 1.25);
    const fallback = bundles.get('C2000')!;
    assert.equal(fallback.sourceProfile?.isLiveFromLcsc, false);
    assert.equal(getTierPrice(fallback.sourceProfile!, 5), undefined);
    assert.deepEqual(fallback.peerCandidates.map((p) => p.mpn), ['ALT1']);
    assert.equal(getTierPrice(fallback.peerCandidates[0], 10), undefined);
    assert.match(notices.join(' '), /权限受限.*综合库/);
  });

  it('缺失外部交互接口时只走宿主系统库，拒绝仅按关键词的首条近似结果', async (t) => {
    installHost(t, { lib_Device: {
      search: async () => [{ uuid: 'other', supplierId: 'C1001', manufacturerId: 'M10' }],
    } });
    const { bundles, notices } = await lookupForPanel([component('U1', 'M1', 'C1000')]);
    assert.equal(bundles.size, 0);
    assert.match(notices.join(' '), /权限/);
  });
});
