/** 仅使用合成响应，测试不连接商城，也无需访问令牌。 */
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  convertLcscProductToProfile,
  fetchLiveBundlesForComponents,
  getTierPrice,
  JsonPostRequester,
  LcscRawProductItem,
  lookupLiveLcscChipAndPeers,
  parseVoltageSpecRange,
} from '../src/core/live-lcsc-client';
import { SchematicComponentInstance } from '../src/core/types';

const source: LcscRawProductItem = {
  code: 'C70001',
  model: 'DEMO-5.0',
  catalogId: 42,
  catalogName: '线性稳压器',
  priceList: [{ startNumber: 1, endNumber: -1, price: 2.8 }],
  stockNumber: '1,040',
};

function component(partName = 'DEMO-5.0', lcscId?: string): SchematicComponentInstance {
  return {
    designator: 'U1', primitiveId: 'i1', sheetName: 'S', partName, lcscId, pins: [],
    context: { isBatteryPowered: false, evidenceNotes: [] },
  };
}

function response(...productList: unknown[]) {
  return { code: 200, result: { productList } };
}

function profile(overrides: Partial<LcscRawProductItem>) {
  const result = convertLcscProductToProfile({ ...source, ...overrides }, 'live_cat_42');
  assert.ok(result);
  return result;
}

describe('按整批用量获取报价与库存', () => {
  it('报价乱序、起点不在百颗、末档上界为负数时仍命中正确区间', () => {
    const p = profile({
      priceList: [
        { startNumber: 450, endNumber: -1, price: 0.72 },
        { startNumber: 45, endNumber: 89, price: 0.96 },
        { startNumber: '90', endNumber: '449', price: '0.8053' },
        { startNumber: 1, endNumber: 9, price: 1.5 },
        { startNumber: 10, endNumber: 44, price: 1.2 },
      ],
    });
    assert.equal(p.stockCount, 1040);
    assert.equal(p.orderMultiple, 1);
    assert.equal(p.bulkPriceRmb, 0.8053);
    assert.deepEqual(
      [1, 9, 10, 44, 45, 89, 90, 100, 449, 450, 5000].map(n => getTierPrice(p, n)),
      [1.5, 1.5, 1.2, 1.2, 0.96, 0.96, 0.8053, 0.8053, 0.8053, 0.72, 0.72],
    );
  });

  it('小于起订量、报价空档和无效价格均不能套用低价', () => {
    const p = profile({
      priceList: [
        { startNumber: 1, endNumber: 4, price: 'N/A' },
        { startNumber: 5, endNumber: 45, price: '1.005' },
        { startNumber: 46, endNumber: 49, price: 0 },
        { startNumber: 50, endNumber: 145, price: 0.75 },
        { startNumber: 150, endNumber: '-5', price: 0.65 },
      ],
    });
    for (const n of [-1, 0, 1, 4, 5.5, 46, 49, 149, NaN]) assert.equal(getTierPrice(p, n), undefined);
    assert.equal(getTierPrice(p, 5), 1.005);
    assert.equal(p.orderMultiple, 5);
    assert.equal(getTierPrice(p, 1500), 0.65);
    assert.equal(profile({ priceList: [{ startNumber: 5, price: 1 }] }).orderMultiple, undefined);
    assert.equal(getTierPrice(profile({ priceList: [] }), 500), undefined);
    const offline = { ...p, priceTiers: undefined };
    assert.equal(getTierPrice(offline, 99), offline.unitPriceRmb);
    assert.equal(getTierPrice(offline, 100), offline.bulkPriceRmb);
  });

  it('区分库存不明和已售罄，异常数据不产生伪造的零库存告警', () => {
    for (const stockNumber of [undefined, '', 'N/A', -1, 5.5, '12,34']) {
      const p = profile({ stockNumber });
      assert.equal(p.stockCount, undefined);
      assert.match(p.specs.keyParamSummary, /库存未知/);
    }
    assert.equal(profile({ stockNumber: '0' }).stockCount, 0);
  });

  it('重复起点且价格冲突的区间不报价，仍保留末档的包装倍数', () => {
    const p = profile({ priceList: [
      { startNumber: 50, endNumber: 50, price: 3.1 },
      { startNumber: 50, endNumber: -50, price: 2.6 },
    ] });
    assert.equal(p.orderMultiple, 50);
    assert.equal(getTierPrice(p, 50), undefined);
    assert.equal(getTierPrice(p, 100), 2.6);
  });
});

describe('电气字段归一化', () => {
  it('区分输入上下限、固定输出和峰值电流', () => {
    const p = profile({ device_info: { attributes: {
      'Voltage - Input (Min)': '850mV',
      'Voltage - Input (Max)': '15V',
      'Output Type': '固定',
      'Output Voltage': '3.3V',
      'Output Current': '650mA',
      'Peak Current': '2A',
      'Quiescent Current': '25µA',
    } } });
    assert.deepEqual(
      [p.specs.minVinV, p.specs.maxVinV, p.specs.fixedVoutV, p.specs.maxCurrentA, p.specs.quiescentCurrentUa],
      [0.85, 15, 3.3, 0.65, 25],
    );
    assert.ok(p.specs.paramHighlights?.some(x => x.label === '峰值电流' && x.value === '2A'));
  });

  it('不把共模电压当作供电上限，不从栅极阈值外推低阻导通电压', () => {
    const p = profile({ device_info: { attributes: {
      'Vcm - Common Mode Voltage': '-0.3V~80V',
      'Single Supply': '2.7V~5.5V',
      'Gate Threshold Voltage': '2V',
    } } });
    assert.equal(p.specs.maxVinV, 5.5);
    assert.equal(p.specs.minGateDriveV, undefined);
    assert.ok(p.specs.paramHighlights?.some(x => x.label === '栅极阈值' && x.value === '2V'));
    const onlyVcm = profile({ device_info: { attributes: { 'Vcm - Common Mode Voltage': '80V' } } });
    assert.equal(onlyVcm.specs.maxVinV, undefined);
  });

  it('解析电机供电字段，离散工作电压不能合并为连续区间', () => {
    const p = profile({ device_info: { attributes: {
      'Motor Drive Voltage(Vm)': '2.7V–10.8V',
      'Control Voltage': '1.8V~5V',
    } } });
    assert.equal(p.specs.maxVinV, 10.8);
    assert.equal(parseVoltageSpecRange('3.3V；5V').maxV, undefined);
    assert.equal(parseVoltageSpecRange('3.3V / 5V').minV, undefined);
    assert.equal(parseVoltageSpecRange('18V~3V').maxV, undefined);
  });
});

describe('实时检索的身份与失败边界', () => {
  it('不拼接冲突的商品身份，只有商品描述时不登记为已确认型号', () => {
    assert.equal(profile({}).identityVerified, true);
    assert.equal(profile({ model: undefined, name: '稳压器' }).identityVerified, false);
    for (const [key, value] of [['Supplier Part', 'C88888'], ['Manufacturer Part', 'DEMO-3.3']]) {
      assert.equal(convertLcscProductToProfile({
        ...source, device_info: { attributes: { [key]: value } },
      }, 'live_cat_42'), null);
    }
  });

  it('编号缺失时拒绝套用首条结果，型号前缀也不能当作准确命中', async () => {
    const request: JsonPostRequester = async () => response(source);
    const byCode = await lookupLiveLcscChipAndPeers(component('DEMO-5.0', 'C70002'), request);
    const byPrefix = await lookupLiveLcscChipAndPeers(component('DEMO'), request);
    for (const r of [byCode, byPrefix]) {
      assert.equal(r.lookupIssue, 'no_exact_match');
      assert.equal(r.sourceProfile, undefined);
    }
  });

  it('同型号有多个订货编号时提示歧义，指定编号后才能取价', async () => {
    const request: JsonPostRequester = async () => response(source, { ...source, code: 'C70002' });
    const ambiguous = await lookupLiveLcscChipAndPeers(component(), request);
    assert.equal(ambiguous.lookupIssue, 'ambiguous_match');
    const exact = await lookupLiveLcscChipAndPeers(component('demo-5.0', ' c70002 '), request);
    assert.equal(exact.sourceProfile?.lcscId, 'C70002');
    assert.equal(exact.peerCandidates.length, 0);
  });

  it('同目录候选去重并保留低库存商品，缺货和无报价仅保留观测记录', async () => {
    const peer = { ...source, code: 'C71001', model: 'PEER-1', stockNumber: '8' };
    const request: JsonPostRequester = async (_, payload) => !payload.catalogId
      ? response(null, { ...source, model: 'DEMO-X', code: 'C70002' }, source)
      : response(
        null, source, peer, { ...peer, code: 'c71001' },
        { ...peer, code: 'C71002', catalogId: 777 },
        { ...peer, code: 'C71003', stockNumber: '0' },
        { ...peer, code: 'C71004', priceList: [] },
        { ...peer, code: 'C71005', stockNumber: '未知' },
      );
    const r = await lookupLiveLcscChipAndPeers(component(), request);
    assert.equal(r.sourceProfile?.lcscId, 'C70001');
    assert.deepEqual(r.peerCandidates.map(p => p.lcscId), ['C71001']);
    assert.equal(r.peerObservations?.get('C71003')?.stockCount, 0);
    assert.equal(r.peerObservations?.get('C71004')?.unitPriceRmb, 0);
    assert.equal(r.peerObservations?.has('C71002'), false);
  });

  it('权限失败、非预期响应和空结果不写入长期缓存，网络恢复可重试', async () => {
    let tries = 0;
    const request: JsonPostRequester = async () => {
      tries++;
      if (tries === 1) throw new Error('Permission denied');
      if (tries === 2) return { code: 503 };
      if (tries === 3) return response();
      return response({ ...source, catalogId: undefined });
    };
    const denied = await lookupLiveLcscChipAndPeers(component(), request);
    assert.equal(denied.externalPermissionBlocked, true);
    assert.equal(denied.lookupIssue, 'permission');
    assert.equal((await lookupLiveLcscChipAndPeers(component(), request)).lookupIssue, 'invalid_response');
    assert.equal((await lookupLiveLcscChipAndPeers(component(), request)).lookupIssue, 'no_exact_match');
    assert.equal((await lookupLiveLcscChipAndPeers(component(), request)).sourceProfile?.stockCount, 1040);
    assert.equal(tries, 4);
  });

  it('并发查询共享同一请求，不同请求器间隔离价格和库存', async () => {
    let calls = 0;
    const request: JsonPostRequester = async () => {
      calls++;
      return response({ ...source, catalogId: undefined });
    };
    await Promise.all([component(), component('demo-5.0')].map(c => lookupLiveLcscChipAndPeers(c, request)));
    assert.equal(calls, 1);
    const second = await lookupLiveLcscChipAndPeers(component(), async () => response({
      ...source, catalogId: undefined, stockNumber: 19,
    }));
    assert.equal(second.sourceProfile?.stockCount, 19);
  });

  it('同类请求失败保留已确认的原件，扫描按查询键汇报失败原因', async () => {
    const request: JsonPostRequester = async (_, payload) => {
      if (payload.catalogId) throw new Error('HTTP 502');
      if (payload.keyword === 'C70002') throw new Error('未开启外部交互');
      return response(source);
    };
    const result = await fetchLiveBundlesForComponents([
      component(), component('other', 'C70002'), component('unknown'),
    ], request);
    assert.equal(result.bundlesByGroupKey.get('DEMO-5.0')?.sourceProfile?.unitPriceRmb, 2.8);
    assert.equal(result.issuesByGroupKey.get('DEMO-5.0'), 'request_failed');
    assert.equal(result.issuesByGroupKey.get('C70002'), 'permission');
    assert.equal(result.issuesByGroupKey.get('UNKNOWN'), 'no_exact_match');
    assert.equal(result.externalPermissionBlocked, true);
    assert.equal(result.bundlesByGroupKey.size, 1);
  });
});
