import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeProjectComponents, quoteOrder } from '../src/core/cost-engine';
import { findProfileByLcscId, PART_PROFILES_DB } from '../src/core/knowledge-base';
import { SchematicComponentInstance, PartSpecProfile } from '../src/core/types';

const part = (id: string) => findProfileByLcscId(id)!;
const unit = (des: string, vin?: number): SchematicComponentInstance => ({
  primitiveId: des, designator: des, sheetName:'S', partName: 'LM2596S-5.0/NOPB',
  lcscId: 'C116713', pins:[], context:{detectedInputVoltageV: vin, isBatteryPowered:false, evidenceNotes:[]},
});

describe('采购量与保守方案', () => {
  it('目录身份唯一、区间无交叉，起订和包装倍数正确', () => {
    assert.equal(new Set(PART_PROFILES_DB.map(p => p.lcscId)).size, PART_PROFILES_DB.length);
    for (const p of PART_PROFILES_DB) {
      assert.match(p.lcscId, /^C\d+$/);
      assert.ok(p.identityVerified && p.orderMultiple && p.priceTiers?.length);
      let last = 0;
      for (const t of p.priceTiers) {
        assert.ok(t.price > 0 && t.startNumber > last, p.mpn);
        last = t.endNumber ?? Infinity;
        assert.ok(last >= t.startNumber);
      }
    }
    assert.equal(quoteOrder(part('C15850'), 5, true).quantity, 20);
    assert.equal(quoteOrder(part('C15850'), 181, true).unit, 0.1015);
    assert.equal(quoteOrder(part('C15850'), 181, true).quantity, 200);
  });
  it('同一物料的多个位号只付一次换料费，同时保留低压和高压约束', () => {
    const result = analyzeProjectComponents([unit('U1',24),unit('U2',3.3)]);
    assert.equal(result.summary.originalFeeRmb,20);
    assert.equal(result.items[0].orderQuantity,10);
    assert.equal(result.items[0].estimatedOriginalUnitPriceRmb,part('C116713').priceTiers![1].price);
    const sct = result.items[0].alternatives.find(a=>a.candidate.lcscId==='C509397')!;
    assert.equal(sct.safetyStatus,'danger');
    assert.match(sct.safetyReason,/U2.*欠压/);
    assert.equal(result.summary.plannedLines,0);
  });
  it('未知输入与库存不足不纳入核算。目录近似命中也不能补出原价', () => {
    assert.equal(analyzeProjectComponents([unit('U1')]).summary.plannedLines,0);
    const fuzzy = {...unit('U1',24),lcscId:undefined,partName:'LM2596S-5.0'};
    assert.equal(analyzeProjectComponents([fuzzy]).summary.pricedLines,0);
    const u = unit('U1',24);
    const live = (p: PartSpecProfile) => ({...p,isLiveFromLcsc:true,stockCount:4});
    const observations = new Map(PART_PROFILES_DB.map(p=>[p.lcscId,live(p)]));
    const report = analyzeProjectComponents([u],{liveBundles:new Map([
      ['C116713',{sourceProfile:part('C116713'),peerCandidates:[],peerObservations:observations}],
    ])});
    assert.equal(report.summary.plannedLines,0);
    assert.match(report.items[0].alternatives.find(a=>a.candidate.lcscId==='C509397')!.safetyReason,/库存不足/);
  });
  it('线上无报价、同目录低价器件、编号冲突均不能制造虚假节省', () => {
    const noPrice = {...part('C509397'), priceTiers:[], unitPriceRmb:0, bulkPriceRmb:0, isLiveFromLcsc:true};
    const foreign = {...part('C9864'), lcscId:'C555666', mpn:'同目录未知拓扑'};
    const {items} = analyzeProjectComponents([unit('U1',24)], {liveBundles:new Map([
      ['C116713',{sourceProfile:part('C116713'),peerCandidates:[noPrice,foreign]}],
    ])});
    for (const p of [noPrice, foreign]) {
      const a = items[0].alternatives.find(x=>x.candidate.lcscId===p.lcscId)!;
      assert.equal(a.safetyStatus,'warning');
      assert.equal(a.includedInPlan,false);
    }
    const bad = analyzeProjectComponents([{...unit('U1',24),lcscId:'C9864'}]);
    assert.equal(bad.summary.unmappedLines,1);
    assert.equal(bad.summary.originalTotalCostRmb,0);
  });
  it('未知无源器件按值和封装展示候选，不凭空估算采购成本', () => {
    const cap = {...unit('C3',24),lcscId:undefined,partName:'10µF',footprint:'C0805'};
    const report = analyzeProjectComponents([cap]);
    assert.equal(report.items[0].alternatives.find(a=>a.candidate.lcscId==='C15850')?.safetyStatus,'danger');
    assert.equal(report.summary.pricedLines,0);
    assert.equal(report.summary.estimatedTotalSavingRmb,0);
    assert.equal(analyzeProjectComponents([{...cap,partName:'110uF'}]).items.length,0);
  });
});
