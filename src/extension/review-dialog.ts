import { ProjectCostReport } from '../core/types';
import { auditReview, createReviewPrompt } from './review-browser';
import { ReviewResult } from '../core/review-shared';

declare const REVIEW_SAMPLES: unknown[];
const maxBytes = 1024 * 1024;
const byId = (id: string) => document.getElementById(id)!;

export function showDecisions(box: HTMLElement, result: ReviewResult, report: ProjectCostReport, reasons: unknown[], live = false) {
  // 来自图纸与回答的文本一律以纯文本显示。
  function line(tag: string, value: string, css = '') {
    const node = document.createElement(tag);
    node.className = css;
    node.textContent = value;
    box.appendChild(node);
  }
  box.replaceChildren();
  box.className = result.passed ? 'safe' : 'danger';
  line('h2', result.passed
    ? '通过初筛 · 本地重算可省 ¥' + result.estimatedTotalSavingRmb!.toFixed(2)
    : '提案未通过 · 整单不计收益');
  if (live && result.passed) {
    line('p', '已计价部分 ¥' + result.originalTotalCostRmb.toFixed(2) + ' → ¥' +
      result.proposedTotalCostRmb!.toFixed(2) + '  ·  本地默认方案预计可省 ¥' +
      report.summary.estimatedTotalSavingRmb.toFixed(2) + '（两个方案不可叠加）');
  }
  if (!result.decisions.length) line('p', result.violations.join('。'));
  for (const d of result.decisions) {
    const label = d.designators?.join(', ') || '第 ' + d.index + ' 项';
    const alt = d.candidateId && report.items.find(i => i.designators === d.designators)
      ?.alternatives.find(a => a.candidate.lcscId === d.candidateId);
    const pair = alt ? '  ·  ' + d.sourceId + ' → ' + alt.candidate.mpn + ' (' + d.candidateId + ')' : '';
    line('b', label + pair + '  ·  ' + (d.passed ? '通过' + (live ? ' · 省 ¥' + d.savingRmb!.toFixed(2) : '') : '拦截'));
    if (d.violations.length) line('p', d.violations.join('。'));
    if (d.localEvidence) line('p', d.localEvidence);
    if (d.passed && alt && alt.difficulty !== 'pin_to_pin') {
      line('p', alt.difficulty === 'redesign_circuit' ? '需改版，估算尚未扣除改版费用。' : '需核对封装引脚与外围参数。');
    }
    if (live && d.passed && alt && alt.candidate.schematicChangeGuide) {
      line('p', '改版核对 · ' + alt.candidate.schematicChangeGuide);
    }
    const reason = reasons[d.index - 1];
    if (typeof reason === 'string' && reason.length <= 500 && reason.trim()) {
      const detail = document.createElement('details');
      const title = document.createElement('summary');
      title.textContent = '查看提案原文依据（未核验文字内容）';
      detail.append(title, document.createTextNode(reason));
      box.appendChild(detail);
    }
  }
  line('small', result.scenarioId + '  /  只读核验，不修改方案或图纸。');
}

export function bindReview(current: () => ProjectCostReport,
    save: (content: string, name: string, type: string) => void) {
  const dialog = byId('review-dialog') as HTMLDialogElement;
  const field = byId('review-answer') as HTMLTextAreaElement;
  const file = byId('review-file') as HTMLInputElement;
  const output = byId('review-result');
  let revision = 0;
  function message(value = '', problem = false) {
    output.className = problem ? 'danger' : 'evidence';
    output.textContent = value;
  }
  function reset() {
    ++revision;
    message();
  }
  async function check(pending?: File) {
    const ticket = ++revision;
    const report = current();
    message('正在核对本地物料、规则与报价…');
    try {
      if (pending) {
        if (pending.size > maxBytes) throw new Error('文件超过 1 MiB，请只导入模型回答。');
        const text = await pending.text();
        if (ticket !== revision) return;
        field.value = text;
      }
      if (new Blob([field.value]).size > maxBytes) throw new Error('回答超过 1 MiB。');
      const answer = JSON.parse(field.value.trim());
      if (Array.isArray(answer?.picks) && answer.picks.length > Math.max(100, report.items.length)) {
        throw new Error('提案数超过本次物料行数，请检查是否有重复项。');
      }
      const result = await auditReview(report, answer);
      if (ticket === revision) showDecisions(output, result, report,
        result.decisions.map(d => answer.picks[d.index - 1]?.reason));
    } catch (error) {
      if (ticket === revision) message(error instanceof SyntaxError
        ? '无法读取 JSON。请只粘贴含 scenarioId 和 picks 的对象，去掉 Markdown 代码围栏。'
        : (error as Error).message, true);
    }
  }
  byId('review-open').onclick = () => {
    reset();
    const report = current();
    byId('review-info').textContent = [report.projectName, report.boardCount + ' 片',
      report.includeSmtChangeoverFee ? '含换料费' : '仅物料',
      report.pinOnly ? '仅同引脚' : '允许改版'].join(' · ');
    dialog.showModal();
    dialog.scrollTop = 0;
  };
  byId('review-close').onclick = () => dialog.close();
  dialog.onclose = reset;
  field.oninput = reset;
  byId('review-export').onclick = async () => {
    const ticket = ++revision;
    try {
      const prompt = await createReviewPrompt(current());
      if (ticket !== revision) return;
      save(prompt, 'costpilot-review.txt', 'text/plain;charset=utf-8');
      message('已生成本地任务。请检查内容后自行交给模型，将回答粘贴到上方。');
    } catch (e) {
      if (ticket === revision) message((e as Error).message, true);
    }
  };
  byId('review-run').onclick = () => void check();
  file.onchange = () => {
    const selected = file.files?.[0];
    file.value = '';
    if (selected) void check(selected);
  };
  for (const [i, id] of ['review-example', 'review-unsafe'].entries()) {
    byId(id).onclick = () => {
      field.value = JSON.stringify(REVIEW_SAMPLES[i], null, 2);
      void check();
    };
  }
  return () => {
    // EDA 跟随选择、后台报价返回等都可能在对话框打开时替换报告。
    if (dialog.open) {
      reset();
      dialog.close();
      return true;
    }
    return false;
  };
}
