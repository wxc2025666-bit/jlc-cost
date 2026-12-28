import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createLiveTask, createReviewPrompt, auditReview } from '../src/core/ai-review';
import { analyzeProjectComponents } from '../src/core/cost-engine';
import { parseEprj3Project } from '../src/core/eprj3-parser';
import { parseLiveAnswer, REVIEW_SYSTEM } from '../src/core/live-review';
import * as browser from '../src/extension/review-browser';

const report = analyzeProjectComponents(parseEprj3Project('examples/case2-24v-industrial-buck.eprj3').components);
const task = createLiveTask(report);
const raw = readFileSync('docs/case2-codex.json', 'utf8');
const valid = JSON.parse(raw);

describe('实时分析与本地核价', () => {
  it('实时/离线共用任务编号，网页和命令行生成同样的公开任务', async () => {
    assert.equal(task.scenarioId, valid.scenarioId);
    assert.equal(task.bytes, Buffer.byteLength(REVIEW_SYSTEM + '\n\n' + task.prompt));
    assert.equal(task.candidates, report.items.reduce((n, r) => n + r.alternatives.length, 0));
    assert.deepEqual(await browser.createLiveTask(report), task);
    assert.ok(task.prompt.includes('C116713'));
    assert.match(task.prompt, /"boards":5/);
  });
  it('不发送工程路径、任意网络名、未映射位号、分析排名和建议答案', () => {
    const copy = structuredClone(report);
    copy.projectName = 'Private Name';
    copy.projectSource = 'C:\\Private\\Project';
    copy.items[0].sourceInstance.context.evidenceNotes.push('PrivateNet');
    copy.unmappedItems.push({ ...copy.unmappedItems[0], designators: ['PrivatePin'] });
    const brief = createLiveTask(copy);
    assert.doesNotMatch(brief.prompt, /Private|recommendationScore|safetyReason|estimatedTotalSavingRmb|evidence/);
    assert.match(createReviewPrompt(copy), /PrivateNet/);
    assert.notEqual(brief.scenarioId, task.scenarioId);
  });
  it('拒绝空任务、超大任务与生成过程中的报价变化', async () => {
    assert.throws(() => createLiveTask({ ...report, items: [] }), /候选/);
    const copy = structuredClone(report);
    const pending = browser.createLiveTask(copy);
    copy.boardCount++;
    await assert.rejects(pending, /已变化/);
    copy.items[0].designators = ['超'.repeat(70000)];
    assert.throws(() => createLiveTask(copy), /192 KiB/);
  });
  it('解析围栏及纯 JSON，剔除模型自报金额和多余字段，保留受限的文字建议', () => {
    const decorated = { ...valid, summary: '先核对电压', checks: ['确认压差', 1, 'x'.repeat(121)],
      estimatedTotalSavingRmb: 999999, apiKey: 'not-a-real-key' };
    const answer = parseLiveAnswer('```json\n' + JSON.stringify(decorated) + '\n```', task);
    assert.deepEqual(answer, { ...valid, summary: '先核对电压', checks: ['确认压差'] });
    assert.equal(auditReview(report, answer).estimatedTotalSavingRmb, 50.80);
    assert.deepEqual(parseLiveAnswer(raw, task).picks, valid.picks);
  });
  it('拒绝旧编号、混入正文、结构损坏、重复过多和超长响应', () => {
    for (const reply of ['{}', '```json' + ' '.repeat(512000) + 'x', raw + raw, '这是回答' + raw, '0'.repeat(1048577),
        JSON.stringify({ ...valid, picks: [null] }),
        JSON.stringify({ ...valid, picks: Array(task.rows + 1).fill(valid.picks[0]) }),
        JSON.stringify({ ...valid, picks: [{ ...valid.picks[0], reason: 'a'.repeat(501) }] })]) {
      assert.throws(() => parseLiveAnswer(reply, task));
    }
    assert.throws(() => parseLiveAnswer(raw, createLiveTask({ ...report, boardCount: 100 })), /编号/);
  });
  it('无提案及危险替代均不计收益', () => {
    const empty = parseLiveAnswer(JSON.stringify({ scenarioId: task.scenarioId, picks: [] }), task);
    const unsafe = parseLiveAnswer(readFileSync('docs/review-unsafe.json', 'utf8'), task);
    for (const answer of [empty, unsafe]) {
      const audit = auditReview(report, answer);
      assert.equal(audit.passed, false);
      assert.equal(audit.estimatedTotalSavingRmb, null);
    }
  });
});
