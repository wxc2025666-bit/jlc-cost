import * as assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { auditReview, createReviewPrompt } from '../src/core/ai-review';
import { analyzeProjectComponents } from '../src/core/cost-engine';
import { parseEprj3Project } from '../src/core/eprj3-parser';
import { ProjectCostReport } from '../src/core/types';
import * as browser from '../src/extension/review-browser';

const load = (name: string) => JSON.parse(readFileSync('docs/review-' + name + '.json', 'utf8'));
const project = parseEprj3Project('examples/case2-24v-industrial-buck.eprj3');
const report = analyzeProjectComponents(project.components);
const valid = load('valid');
const pick = valid.picks[0];
const row = (r: ProjectCostReport) => r.items.find((i) => i.designators.includes('U1'))!;
const candidate = (r: ProjectCostReport) => row(r).alternatives.find((a) => a.candidate.lcscId === pick.candidateId)!;

function submit(r: ProjectCostReport, ...picks: unknown[]) {
  const scenarioId = createReviewPrompt(r).match(/bom-v1-[a-f0-9]+/)?.[0];
  return auditReview(r, { scenarioId, picks });
}

describe('浏览器与 CLI 提案互通', () => {
  // Node 18 默认没有全局 Web Crypto。仅在测试期间将标准实现装到全局。
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  function restore() {
    if (original) Object.defineProperty(globalThis, 'crypto', original);
    else Reflect.deleteProperty(globalThis, 'crypto');
  }

  it('UTF-8 任务、编号及有效、越压、过期回答的核验结果完全相同', async (t) => {
    t.after(restore);
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    const changed = { ...report, boardCount: report.boardCount + 1 };
    for (const r of [report, changed]) {
      assert.equal(await browser.createReviewPrompt(r), createReviewPrompt(r));
      for (const input of [valid, load('unsafe'), null]) {
        assert.deepEqual(await browser.auditReview(r, input), auditReview(r, input));
      }
    }
    assert.equal((await browser.auditReview(report, valid)).passed, true);
    assert.match((await browser.auditReview(changed, valid)).violations.join(), /任务编号/);
    const copy = structuredClone(report);
    const pending = browser.auditReview(copy, valid);
    copy.boardCount++;
    await assert.rejects(pending, /已变化/);
  });

  it('无 crypto.subtle 时明确提示 CLI 路径，不生成或接受缺失编号', async (t) => {
    t.after(restore);
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    await assert.rejects(browser.createReviewPrompt(report), /Web Crypto.*CLI review/);
    await assert.rejects(browser.auditReview(report, valid), /Web Crypto.*CLI review/);
  });
});

describe('外部 AI 提案与本地规则闭环', () => {
  it('任务隐藏机器路径和建议答案，运行时间与候选排序不改变任务编号', () => {
    const copy = structuredClone(report);
    copy.projectName = '/Users/private/项目';
    copy.projectSource = 'C:\\Users\\private\\工程';
    copy.generatedAt = '2099';
    copy.items.reverse();
    row(copy).alternatives.reverse();
    const prompt = createReviewPrompt(copy);
    assert.equal(prompt, createReviewPrompt(report));
    assert.doesNotMatch(prompt, /private|safetyStatus|includedInPlan|recommendationScore/);
    assert.match(prompt, /VIN_24V/);
    assert.match(prompt, /C78988/);
    row(copy).sourceInstance.context.evidenceNotes.push('原始数据 C:\\private\\demo.esch2');
    assert.doesNotMatch(createReviewPrompt(copy), /private/);
  });

  it('两份公开样例在真实工程上产生相反判定。只为指定的 U1 候选重算，忽略模型自报金额', () => {
    const before = structuredClone(report);
    const result = auditReview(report, valid);
    assert.equal(result.passed, true);
    assert.equal(result.estimatedTotalSavingRmb, 9);
    assert.equal(result.proposedTotalCostRmb, 152.26);
    assert.equal(submit(report, { ...pick, savingRmb: 5000 }).estimatedTotalSavingRmb, 9);
    const rejected = auditReview(report, load('unsafe'));
    assert.equal(rejected.passed, false);
    assert.match(rejected.decisions[0].localEvidence!, /5\.5V/);
    assert.equal(rejected.estimatedTotalSavingRmb, null);
    assert.deepEqual(report, before);
  });

  it('工程条件、价格、批量或策略变化后，旧任务回答失效', () => {
    for (const mutate of [
      (r: ProjectCostReport) => r.boardCount++,
      (r: ProjectCostReport) => r.pinOnly = true,
      (r: ProjectCostReport) => r.includeSmtChangeoverFee = false,
      (r: ProjectCostReport) => candidate(r).effectiveUnitPriceRmb = 1,
      (r: ProjectCostReport) => row(r).sourceInstance.context.detectedInputVoltageV = 48,
    ]) {
      const copy = structuredClone(report);
      mutate(copy);
      assert.match(auditReview(copy, valid).violations.join(), /任务编号/);
    }
  });

  it('拒绝无效输入、错误原件、未知位号、重复选择和混合不合规清单', () => {
    for (const malformed of [null, 0, {}, [], { ...valid, picks: [] }]) {
      assert.equal(auditReview(report, malformed).passed, false);
    }
    for (const invalid of [
      null, { ...pick, designators: ['U99'] }, { ...pick, designators: [] },
      { ...pick, candidateId: 'C1234567' }, { ...pick, sourceId: 'C78988' },
      { ...pick, reason: ' ' }, { ...pick, reason: 'a'.repeat(501) },
      { ...pick, candidateId: 'C2916525' },
    ]) {
      assert.equal(submit(report, invalid).passed, false);
      assert.equal(submit(report, pick, invalid).proposedTotalCostRmb, null);
    }
    assert.match(submit(report, pick, pick).violations.join(), /重复选择/);
  });

  it('核对完整位号集合、位号唯一性及预留料号', () => {
    const copy = structuredClone(report);
    const u1 = row(copy);
    const u2 = copy.items.find((i) => i.designators.includes('U2'))!;
    u1.designators.push('U9');
    assert.equal(submit(copy, pick).passed, false);
    const full = { ...pick, designators: ['U9', 'U1'] };
    assert.equal(submit(copy, full).passed, true);
    u2.designators = ['U9'];
    assert.match(submit(copy, full).violations.join(), /重名/);
    u2.designators = ['U2'];
    u2.matchedSourceProfile!.lcscId = pick.candidateId;
    assert.match(submit(copy, full).violations.join(), /原始 BOM/);
  });

  it('拒绝待复核、未核实、缺价、库存不足、重复编号、非引脚兼容候选', () => {
    for (const mutate of [
      (r: ProjectCostReport) => candidate(r).safetyStatus = 'warning',
      (r: ProjectCostReport) => candidate(r).candidate.identityVerified = false,
      (r: ProjectCostReport) => candidate(r).candidate.stockCount = 4,
      (r: ProjectCostReport) => candidate(r).candidate.stockCount = undefined,
      (r: ProjectCostReport) => candidate(r).effectiveUnitPriceRmb = undefined,
      (r: ProjectCostReport) => row(r).estimatedOriginalUnitPriceRmb = 0,
      (r: ProjectCostReport) => row(r).alternatives.push(candidate(r)),
      (r: ProjectCostReport) => r.pinOnly = true,
    ]) {
      const copy = structuredClone(report);
      mutate(copy);
      const result = submit(copy, pick);
      assert.equal(result.passed, false);
      assert.equal(result.estimatedTotalSavingRmb, null);
      assert.ok(result.decisions[0].violations.length);
    }
  });
});
