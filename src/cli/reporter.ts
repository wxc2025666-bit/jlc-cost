/** 三种审查报告共用同一批次的单价、起订量、计入状态及风险口径。 */
import { version } from '../../package.json';
import { MODEL_BENCHMARK_ID } from '../core/llm-providers';
import {
  CATEGORY_LABELS,
  ComponentComparisonItem,
  EvaluatedAlternative,
  ModelProviderBenchRecord,
  PartSpecProfile,
  ProjectCostReport,
  ReplacementDifficulty,
  SafetyStatus,
  SmtLibraryTier,
} from '../core/types';

export function formatSmtTierBadge(tier: SmtLibraryTier): string {
  return { basic: '基础库', preferred: '优选库', extended: '扩展库', unknown: '库别待核' }[tier];
}

export function formatSafetyBadge(status: SafetyStatus): string {
  return { safe: '初筛通过', warning: '待复核', danger: '已拦截' }[status];
}

export function formatDifficultyLabel(diff: ReplacementDifficulty): string {
  return {
    pin_to_pin: '引脚兼容候选',
    minor_passive_tweak: '核对引脚与外围',
    redesign_circuit: '需改版',
  }[diff];
}

const precision = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 6, useGrouping: false,
});
const money = (n: number) => `¥${n.toFixed(2)}`;
const hasPrice = (n?: number): n is number => n !== undefined && Number.isFinite(n) && n > 0;
const price = (n?: number) => hasPrice(n) ? `¥${precision.format(n)}` : '暂无报价';
const join = (fields: Array<string | undefined>) => fields.filter(Boolean).join(' · ');
const caveat = '仅汇总有报价的物料。初筛通过仍需核对引脚、外围、负载和散热，未计改版成本。';

function overview(report: ProjectCostReport) {
  const s = report.summary;
  const total = (value: number) => s.pricedLines ? money(value) : '未计价';
  return {
    basis: join([
      `${report.boardCount} 片`,
      report.pinOnly ? '仅引脚兼容候选' : '允许改版',
      report.includeSmtChangeoverFee ? '扩展库换料费按 ¥20/种估算' : '不计换料费',
    ]),
    coverage: `${s.totalComponents} 颗 · 已计价 ${s.pricedLines}/${s.uniqueBomLines} 种 · 计入方案 ${s.plannedLines} 种`,
    alerts: `原件告警 ${s.originalAlerts} 项 · 已拦截 ${s.blockedCandidates} 个候选 · 未匹配 ${s.unmappedLines} 种`,
    before: total(s.originalTotalCostRmb),
    after: total(s.optimizedTotalCostRmb),
    fees: `换料费 ${total(s.originalFeeRmb)} → ${total(s.optimizedFeeRmb)}`,
    saving: total(s.estimatedTotalSavingRmb),
    reduction: s.pricedLines ? `${s.savingPercentage}%` : '—',
  };
}

function provenance(part?: PartSpecProfile): string {
  if (part?.isLiveFromLcsc) return '商城查询';
  return part?.snapshotDate ? `快照 ${part.snapshotDate}` : '参考估算';
}

function context(item: ComponentComparisonItem): string {
  const c = item.sourceInstance.context;
  return join([
    c.detectedInputVoltageV !== undefined ? `输入 ${c.detectedInputVoltageV}V` : '',
    c.detectedOutputVoltageV !== undefined ? `输出 ${c.detectedOutputVoltageV}V` : '',
    c.detectedControlLogicV !== undefined ? `驱动 ${c.detectedControlLogicV}V` : '',
    c.isBatteryPowered ? '电池供电' : '',
  ]);
}

function originalInfo(item: ComponentComparisonItem): string {
  const source = item.sourceInstance;
  const profile = item.matchedSourceProfile;
  return join([
    source.lcscId || '未绑定 C 编号',
    profile && profile.lcscId !== source.lcscId ? `匹配 ${profile.mpn} (${profile.lcscId})` : '',
    source.footprint || profile?.packageName,
    formatSmtTierBadge(item.originalSmtTier),
    provenance(profile),
    item.originalStockCount !== undefined ? `库存 ${item.originalStockCount} 颗` : '',
  ]);
}

function purchase(unit: number | undefined, quantity: number, fee: number): string {
  if (!hasPrice(unit)) return `暂无报价 · 数量 ${quantity} 颗`;
  return join([
    `${price(unit)} × ${quantity} 颗`,
    fee > 0 ? `换料费 ${money(fee)}` : '',
  ]);
}

function originalCost(item: ComponentComparisonItem): string {
  return purchase(item.estimatedOriginalUnitPriceRmb, item.orderQuantity, item.originalFeeRmb);
}

function altCost(alt: EvaluatedAlternative): string {
  return purchase(alt.effectiveUnitPriceRmb, alt.orderQuantity, alt.feeRmb);
}

function change(item: ComponentComparisonItem, alt: EvaluatedAlternative): string {
  if (alt.safetyStatus === 'danger') return '不计入';
  if (!hasPrice(item.estimatedOriginalUnitPriceRmb) || !hasPrice(alt.effectiveUnitPriceRmb)) {
    return '无法比价';
  }
  const delta = alt.totalEstimatedSavingRmb;
  if (delta === 0) return '持平';
  const amount = `${delta > 0 ? '省' : '增加'} ${money(Math.abs(delta))}`;
  return alt.includedInPlan ? amount : `未计入 · ${amount}`;
}

function verdict(alt: EvaluatedAlternative): string {
  return join([formatSafetyBadge(alt.safetyStatus), alt.includedInPlan ? '计入方案' : '']);
}

function candidateInfo(c: PartSpecProfile): string {
  return join([c.brand, c.packageName, formatSmtTierBadge(c.smtTier), provenance(c),
    c.stockCount !== undefined ? `库存 ${c.stockCount} 颗` : '']);
}

// 处理来自工程名称、网名、商城描述等外部输入的换行及控制字符。
const line = (value: string): string => value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
const html = (value: string): string => line(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const md = (value: string): string => html(value)
  .replace(/[\\|\x60*_[\]~]/g, '\\$&');

export function formatTerminalSummary(report: ProjectCostReport): string {
  const info = overview(report);
  const lines = [
    `JLC-CostPilot  /  ${report.projectName}`,
    info.basis, info.coverage, info.alerts,
    `批次估算 ${info.before} → ${info.after} · 预计节省 ${info.saving}（${info.reduction}）`,
    info.fees, caveat, ...report.notices,
  ];
  for (const item of report.items) {
    lines.push('', `[${item.designators.join(', ')}] ${item.sourceInstance.partName} · 单板 ${item.quantityPerBoard} 颗`,
      `  ${originalInfo(item)}`, `  ${join([originalCost(item), context(item)])}`);
    if (item.originalCircuitWarning) lines.push(`  原件告警  ${item.originalCircuitWarning}`);
    for (const note of item.reviewNotes) lines.push(`  复核  ${note}`);
    // 摘要始终包含已选项，另列最多两个普通候选和两个拦截项。
    const visible = [
      ...item.alternatives.filter((a) => a.includedInPlan),
      ...item.alternatives.filter((a) => !a.includedInPlan && a.safetyStatus !== 'danger').slice(0, 2),
      ...item.alternatives.filter((a) => a.safetyStatus === 'danger').slice(0, 2),
    ];
    for (const alt of visible) {
      const c = alt.candidate;
      lines.push(`  → ${verdict(alt)}  ${c.mpn} (${c.lcscId}) · ${altCost(alt)} · ${change(item, alt)}`,
        `    ${join([formatDifficultyLabel(alt.difficulty), provenance(c), alt.safetyReason])}`);
    }
    const remaining = item.alternatives.length - visible.length;
    if (remaining) lines.push(`  另有 ${remaining} 个候选，详见 HTML、Markdown 或 JSON 报告。`);
    if (!visible.length) lines.push('  暂无候选');
  }
  for (const u of report.unmappedItems) {
    lines.push(`[${u.designators.join(', ')}] 未匹配  ${u.partName} · ${u.reason}`);
  }
  return lines.map(line).join('\n');
}

function row(...cells: string[]): string {
  return `| ${cells.map(md).join(' | ')} |`;
}

export function formatMarkdownReport(report: ProjectCostReport): string {
  const info = overview(report);
  const lines = [
    `# ${md(report.projectName)} · BOM 选型审查`, '',
    `JLC-CostPilot v${version} · ${md(report.generatedAt)}`, '',
    info.basis, '',
    '| 原方案 | 候选方案 | 预计节省 | 预计降幅 |', '| ---: | ---: | ---: | ---: |',
    row(info.before, info.after, info.saving, info.reduction), '',
    `- ${info.coverage}`, `- ${info.alerts}`, `- ${info.fees}`, `- ${caveat}`,
    ...report.notices.map((n) => `- ${md(n)}`), '',
  ];
  for (const item of report.items) {
    const source = item.sourceInstance;
    lines.push(`## ${md(item.designators.join(', '))} · ${md(source.partName)}`, '',
      `- ${md(originalInfo(item))}`,
      `- 单板 ${item.quantityPerBoard} 颗 · 原料采购 ${originalCost(item)}`);
    if (context(item)) lines.push(`- ${context(item)}`);
    for (const note of source.context.evidenceNotes) lines.push(`- 依据 · ${md(note)}`);
    if (item.originalCircuitWarning) lines.push(`- **原件告警** · ${md(item.originalCircuitWarning)}`);
    for (const note of item.reviewNotes) lines.push(`- 复核 · ${md(note)}`);
    if (!item.alternatives.length) {
      lines.push('', '暂无候选。', '');
      continue;
    }
    lines.push('', '| 判定 | 型号与编号 | 批次采购 | 批次差额 | 参数与来源 | 改版与判定依据 |',
      '| --- | --- | --- | --- | --- | --- |');
    for (const alt of item.alternatives) {
      const c = alt.candidate;
      lines.push(row(verdict(alt), `${c.mpn} (${c.lcscId})`, altCost(alt), change(item, alt),
        join([candidateInfo(c), c.specs.keyParamSummary]),
        join([formatDifficultyLabel(alt.difficulty), alt.safetyReason])));
    }
    lines.push('');
  }
  if (report.unmappedItems.length) {
    lines.push('## 未匹配物料', '', '| 位号 | 工程型号 | 封装 | 说明 |', '| --- | --- | --- | --- |');
    for (const u of report.unmappedItems) {
      lines.push(row(u.designators.join(', '), u.partName, u.footprint || '—', u.reason));
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function formatModelBenchMarkdown(records: ModelProviderBenchRecord[]): string {
  const tested = records.filter((r) => !r.skipped);
  const names = new Set(tested.map((r) => r.providerName));
  const passed = new Set(tested.filter((r) => r.passed).map((r) => r.providerName));
  const lines = [
    '# 24V 降压选型 · 模型兼容性记录', '',
    `JLC-CostPilot v${version} · ${MODEL_BENCHMARK_ID} · ${new Date().toISOString()}`, '',
    '从题内器件表为 LM2596S-5.0/NOPB（C116713）选择同步降压候选，输入 24V，输出 5V，负载 2A。另判定 SY8089AAAC 和 MT2492 的输入范围。', '',
    `按配置厂商去重，共发起 ${names.size} 家测试，通过 ${passed.size} 家，跳过 ${records.length - tested.length} 项。`,
    '核验范围限于题内料号与结构化字段。配置自定义网关时，还需核对实际模型来源。', '',
    '| 厂商 | 配置模型 | 状态 | 耗时 | 核验通过的候选 | 识别两项越压 | 说明 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const r of records) {
    lines.push(row(r.providerName, r.modelId, r.skipped ? '跳过' : r.passed ? '通过' : '未通过',
      r.skipped ? '—' : `${r.latencyMs} ms`, r.recommendedLcscIds.join(', ') || '—',
      r.skipped ? '—' : r.caughtHighVoltageHazard ? '是' : '未确认', r.notes));
  }
  return lines.join('\n') + '\n';
}

function renderCandidate(item: ComponentComparisonItem, alt: EvaluatedAlternative): string {
  const c = alt.candidate;
  const status = alt.safetyStatus;
  const state = status === 'danger' ? 'danger' : status === 'warning' ? 'warning' : 'safe';
  const id = html(c.lcscId);
  // 只链接已核对的 C 编号，不把远程返回的 URL 直接写入 href。
  const link = c.identityVerified && /^C\d+$/.test(c.lcscId)
    ? `<a href="https://www.lcsc.com/product-detail/${id}.html" rel="noreferrer" target="_blank">${id} ↗</a>` : id;
  return `<div class="candidate ${state}${alt.includedInPlan ? ' planned' : ''}">
    <div class="name"><span class="badge">${formatSafetyBadge(status)}</span>
      ${alt.includedInPlan ? '<span class="chosen">计入方案</span>' : ''}
      <h3>${html(c.mpn)}</h3><div class="meta">${link} · ${formatDifficultyLabel(alt.difficulty)}</div></div>
    <div class="quote"><strong>${change(item, alt)}</strong><div class="meta">${altCost(alt)}</div></div>
    <div class="why">${html(alt.safetyReason)}
      <div class="meta">${html(c.specs.keyParamSummary)}</div>
      <div class="meta">${html(candidateInfo(c))}</div>
    </div>
  </div>`;
}

function renderItem(item: ComponentComparisonItem): string {
  const source = item.sourceInstance;
  const seen = source.context.evidenceNotes;
  const alert = item.originalCircuitWarning;
  const hasPlan = item.alternatives.some((a) => a.includedInPlan);
  const warnings = item.reviewNotes.map((n) => `<p class="note">复核 · ${html(n)}</p>`).join('');
  return `<article data-plan="${Number(hasPlan)}" data-alert="${Number(Boolean(alert))}">
    <div class="origin">
      <div class="headline">
        <div><h2><span>${html(item.designators.join(', '))}</span> ${html(source.partName)}</h2>
          <div class="meta">${html(originalInfo(item))}</div></div>
        <div class="purchase"><strong>${originalCost(item)}</strong><div class="meta">原料采购 · 单板 ${item.quantityPerBoard} 颗</div></div>
      </div>
      <div class="context">${html(join([CATEGORY_LABELS[item.category], context(item)]))}</div>
      ${alert ? `<p class="alert">原件告警 · ${html(alert)}</p>` : ''}${warnings}
      ${seen.length ? `<details><summary>查看网络依据（${seen.length}）</summary>${seen.map((s) => `<div>${html(s)}</div>`).join('')}</details>` : ''}
    </div>
    ${item.alternatives.map((a) => renderCandidate(item, a)).join('') || '<p class="empty">暂无候选</p>'}
  </article>`;
}

/** 可直接离线查看和打印。筛选仅改变可见行，原始批次统计保持不变。 */
export function formatHtmlReport(report: ProjectCostReport): string {
  const info = overview(report);
  const s = report.summary;
  const filters: Array<[string, string, number]> = [
    ['all', '全部', s.uniqueBomLines], ['plan', '计入方案', s.plannedLines],
    ['alert', '原件告警', s.originalAlerts], ['blocked', '拦截候选', s.blockedCandidates],
    ['unknown', '未匹配', s.unmappedLines],
  ];
  const title = html(report.projectName);
  const unknown = report.unmappedItems.map((u) =>
    `<article data-unknown="1"><div class="origin">
      <h2><span>${html(u.designators.join(', '))}</span> ${html(u.partName)}</h2>
      <p class="note">未匹配 · ${html(join([u.footprint, u.reason]))}</p>
    </div></article>`).join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · BOM 选型审查 | JLC-CostPilot</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<main>
  <header>
    <div class="brand">
      <svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2.8" aria-hidden="true">
        <path d="M2 10h9l10 10h5M2 18h6l11 11h15M18 3v4l6 6h10"/>
        <circle cx="29" cy="20" r="3"/><circle cx="7" cy="28" r="2.6"/>
      </svg>
      JLC-CostPilot <span> / BOM 选型审查</span>
    </div>
    <button type="button" id="print" hidden>打印报告</button>
  </header>
  <div class="overview">
    <h1>${title}</h1>
    <div class="basis">${info.basis}</div>
    <div class="stats">
      <div><span>原方案估算</span><b>${info.before}</b></div>
      <div><span>候选方案估算</span><b>${info.after}</b></div>
      <div class="saving"><span>批次预计节省</span><b>${info.saving}</b></div>
      <div><span>预计降幅</span><b>${info.reduction}</b></div>
    </div>
    <div class="basis">${info.coverage} · ${info.fees}</div>
  </div>
  <div class="scope">${caveat}${report.notices.map((n) => `<div>${html(n)}</div>`).join('')}</div>
  <div id="toolbar" hidden>
    <div id="filters" role="group" aria-label="筛选物料">
      ${filters.map(([id, text, count]) => `<button type="button" data-filter="${id}" aria-pressed="${id === 'all'}">${text} <b>${count}</b></button>`).join('')}
    </div>
    <input type="search" id="query" aria-label="查找位号、型号或编号" placeholder="查找位号、型号或编号">
  </div>
  <div id="count" role="status">${info.alerts}</div>
  ${report.items.map(renderItem).join('')}
  ${unknown}
  <p class="empty" id="empty" hidden>没有符合条件的物料。请清空搜索或切换筛选。</p>
  <footer>JLC-CostPilot v${version} · ${html(report.generatedAt)} · 金额单位为人民币元</footer>
</main>
<script>
const byId = id => document.getElementById(id);
const articles = Array.from(document.querySelectorAll('article'));
const buttons = Array.from(document.querySelectorAll('[data-filter]'));
let mode = 'all';
function matches(node, term) {
  return node.textContent.toLowerCase().includes(term);
}
function update() {
  const term = byId('query').value.trim().toLowerCase();
  let visible = 0;
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.filter === mode));
  for (const article of articles) {
    const originMatches = matches(article.querySelector('.origin'), term);
    let anyCandidate = false;
    for (const candidate of article.querySelectorAll('.candidate')) {
      const eligible = mode === 'blocked' ? candidate.classList.contains('danger')
        : mode !== 'plan' || candidate.classList.contains('planned');
      candidate.hidden = !eligible || !(originMatches || matches(candidate, term));
      if (!candidate.hidden) anyCandidate = true;
    }
    const eligible = mode === 'all' || mode === 'blocked' || article.dataset[mode] === '1';
    article.hidden = !eligible || !(anyCandidate || (originMatches && mode !== 'blocked' && mode !== 'plan'));
    if (!article.hidden) visible++;
  }
  byId('count').textContent = '显示 ' + visible + ' / ' + articles.length + ' 种物料 · 顶部金额按完整批次计算';
  byId('empty').hidden = visible > 0;
}
for (const button of buttons) button.onclick = () => { mode = button.dataset.filter; update(); };
byId('toolbar').hidden = false;
byId('print').hidden = false;
byId('query').oninput = update;
byId('print').onclick = () => window.print();
update();
</script>
</body>
</html>`;
}

const REPORT_CSS = `
:root{--ink:#162d3a;--muted:#526976;--line:#dbe4e7;--teal:#006957}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#f2f6f7;color:var(--ink);font:14px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
main{width:min(1120px,94%);margin:0 auto}
header,.brand,.headline,#toolbar,#filters{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header,.headline,#toolbar{justify-content:space-between}
header{padding:22px 0}
.brand{font-size:18px;font-weight:700;gap:8px}
.brand span{font-size:14px;font-weight:500;color:var(--muted)}
svg{color:var(--teal);width:29px}
h1,h2,h3,p{margin:0}
h1{font-size:clamp(20px,3vw,29px);letter-spacing:-.02em;line-height:1.35}
.overview{padding:25px 30px;border-radius:14px;color:white;background:#12353f}
.basis{color:#d0e0e4;margin-top:6px;font-size:13px}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:20px 0 12px;gap:14px;padding:18px 0;border-block:1px solid #385760}
.stats span{color:#d0e0e4;font-size:13px}
.stats b{display:block;font-size:clamp(21px,3vw,30px);letter-spacing:-.02em}
.saving b{color:#7ce5c3}
.scope,#count,footer,.meta,details,.empty{color:var(--muted);font-size:13px}
.scope{margin:12px 2px 22px}
button,input{padding:8px 13px;background:white;border:1px solid var(--line);border-radius:8px;font:inherit;color:inherit}
button,summary{cursor:pointer}
button:hover{border-color:var(--teal)}
button[aria-pressed=true]{background:var(--teal);border-color:var(--teal);color:white}
button b{margin-left:4px}
:focus-visible{outline:3px solid #3688cc;outline-offset:2px}
input{width:220px;max-width:100%}
#filters{gap:6px}
#count{margin:12px 0}
article{background:white;border-radius:12px;border:1px solid var(--line);margin-bottom:18px;overflow:hidden}
.origin{padding:20px 23px}
.headline{align-items:start}
h2{font-size:19px;line-height:1.45}
h2 span{color:var(--teal);margin-right:5px}
h3{font-size:16px;margin-top:6px}
.purchase{text-align:right}
.meta{margin-top:3px}
.context,details{margin-top:6px}
details>div{padding-left:15px}
.alert,.note{margin-top:10px;background:#fff4e1;color:#84450c;border-radius:6px;padding:7px 12px}
.alert{background:#fff0ee;color:#a32d23}
.candidate{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,2.55fr) minmax(0,1fr);gap:20px;padding:17px 23px;border-top:1px solid var(--line);align-items:start}
.planned{background:#f0fbf7;box-shadow:inset 4px 0 var(--teal)}
.quote{grid-column:3;grid-row:1;text-align:right}
.planned .quote{color:var(--teal)}
.why{grid-column:2;grid-row:1}
.badge,.chosen{display:inline-block;border-radius:5px;padding:2px 8px;background:#e0f6ec;color:var(--teal);font-size:12px;font-weight:600}
.danger .badge{background:#ffe6e1;color:#a1261e}
.warning .badge{background:#fff0ce;color:#864409}
.chosen{background:var(--teal);color:white}
a{color:#006780;text-underline-offset:3px}
.empty{padding:16px 22px;border-top:1px solid var(--line)}
footer{padding:14px 0 30px}
@media(max-width:820px){
  .stats{grid-template-columns:repeat(2,minmax(0,1fr))}
  .candidate{grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:10px}
  .quote{grid-column:2}
  .why{grid-column:1/-1;grid-row:2}
  input{width:100%}
}
@media(max-width:560px){
  header{padding:14px 0}.brand span{display:none}
  .overview,.origin,.candidate{padding:16px}
  .purchase{text-align:left}
  .headline{display:block}.purchase{margin-top:8px}
  button{font-size:13px;padding:7px 9px}h2{font-size:17px}
}
@media print{
  body{background:white;font-size:10pt}
  main{width:100%}
  header button,#toolbar{display:none}
  .overview{background:white;padding:0}
  .overview,.stats span,.stats b,.basis{color:black}
  .candidate,.origin{break-inside:avoid}
  .origin{break-after:avoid}
  article{overflow:visible}
}
`;
