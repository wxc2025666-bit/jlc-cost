/** 独立预览与 EDA 窗口共用同一界面、文本解析器和报价引擎。 */
import { analyzeProjectComponents } from '../core/cost-engine';
import { parseEprj3Text } from '../core/eprj3-parser';
import { findProfileByLcscId, findProfileByPartName, PART_PROFILES_DB } from '../core/knowledge-base';
import { LiveChipLookupBundle, isChipOrPowerSemiconductor } from '../core/live-lcsc-client';
import { CATEGORY_LABELS, ComponentComparisonItem, EvaluatedAlternative, PartSpecProfile,
  ProjectCostReport, SchematicComponentInstance, SmtLibraryTier } from '../core/types';
import { getEdaHost, locatePrimitive, lookupForPanel, placePart, readCanvas, selectionSignature } from './eda-host';

import { bindAnalysis } from './live-analysis';
import { bindReview } from './review-dialog';
declare const DEMO_SHEETS: string[];
const titles = ['12V 电机控制板', '24V 工业降压板', '3.3V 栅极驱动', '电池供电与自定义器件'];
const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const val = (id: string) => input(id).value;
const host = getEdaHost();
const escape = (s: unknown) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;')
  .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const money = (n?: number) => n === undefined ? '待报价' : '¥' + n.toFixed(2);
const price = (n?: number) => n ? '¥' + n.toFixed(5).replace(/(\.\d\d\d*?)0+$/, '$1') : '待报价';
const tier = (t: SmtLibraryTier) => ({basic:'基础库', preferred:'优选库', extended:'扩展库', unknown:'库别待核'})[t];
const idFor = (i: ComponentComparisonItem) => i.sourceInstance.primitiveId;
const origin = (p?: PartSpecProfile) => p?.snapshotDate ? '目录快照' : p?.isLiveFromLcsc ? '商城查询' : '参考资料';
const statusLabels = { safe: '初筛通过', warning: '待复核', danger: '已拦截' };
const diff = {pin_to_pin:'同引脚候选', minor_passive_tweak:'同封装核对引脚', redesign_circuit:'需改版'};
const optionNames = ['vin','logic','battery'];
let data: SchematicComponentInstance[] = [];
let title = '', mode = '', caseId = 0, boards = 5, filter = 'all', focused = '', find = '';
let bundles = new Map<string,LiveChipLookupBundle>();
let report: ProjectCostReport;
const invalidateAnalysis = bindAnalysis(() => report, saveFile);
const invalidateReview = bindReview(() => report, saveFile);
let messages: string[] = [];
let requestId = 0, lastSignature = '', polling = false;
let toastTimer: ReturnType<typeof setTimeout>;
function toast(text: string) {
  const element = el('toast-bar');
  element.textContent = text;
  element.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('visible'), 3200);
}
function status(text = '') {
  el('status').hidden = !text;
  el('status').textContent = text;
}
function resetSimulation() {
  input('vin').value = input('logic').value = '';
  input('battery').checked = false;
}
function load(parts: SchematicComponentInstance[], label: string, source: string, preset = 0) {
  if (!parts.length) throw new Error('未找到原理图器件。请选择含 SCH_PAGE 的 .esch2 及对应符号文件。');
  ++requestId;
  data = parts;
  title = label;
  mode = source;
  caseId = preset;
  bundles = new Map();
  messages = [];
  focused = find = '';
  filter = 'all';
  resetSimulation();
  if (mode !== 'canvas') input('follow').checked = false;
  if (mode !== 'query') input('query').value = '';
  if (mode !== 'catalog') input('category').value = '';
  if (mode === 'query') {
    input('chips').checked = false;
    (el('sim') as HTMLDetailsElement).open = true;
  }
  status();
  calculate();
}
function openCase(id: number) {
  const parsed = parseEprj3Text(DEMO_SHEETS[id - 1], titles[id - 1]);
  load(parsed.components, titles[id - 1], 'example', id);
}
function activeParts() {
  return data.filter(p => !input('chips').checked || isChipOrPowerSemiconductor(p));
}
function calculate() {
  if (invalidateAnalysis()) toast('核算条件已变化，请重新分析');
  if (invalidateReview()) toast('核算条件已变化，请重新核验提案');
  // 每次从不可变原始图页重算。模拟不会改写原图，也不覆盖其他电源域。
  const item = report?.items.find(i => idFor(i) === focused);
  const simulated = item && (val('vin') || val('logic') || input('battery').checked);
  const parts = activeParts().map(p => {
    if (!simulated || !item.designators.includes(p.designator) ||
        (p.lcscId || p.partName) !== (item.sourceInstance.lcscId || item.sourceInstance.partName)) return p;
    const context = {...p.context, evidenceNotes: [...p.context.evidenceNotes]};
    if (val('vin')) context.detectedInputVoltageV = Number(val('vin'));
    if (val('logic')) context.detectedControlLogicV = Number(val('logic'));
    context.isBatteryPowered ||= input('battery').checked;
    context.evidenceNotes.push('模拟覆盖 ' + simulationText());
    return {...p, context};
  });
  const notices = [...messages];
  if (simulated) notices.unshift('模拟中 · ' + item.designators.join('、') + ' 使用 ' + simulationText() + '。其他物料使用读图值。');
  report = analyzeProjectComponents(parts, {
    projectName:title, projectSource:mode, boardCount:boards, liveBundles:bundles,
    pinOnly:input('pin').checked, includeSmtChangeoverFee:input('smt').checked, notices,
  });
  if (!report.items.some(i => idFor(i) === focused)) {
    focused = idForOrEmpty(report.items.find(i => Boolean(i.originalCircuitWarning)) ?? report.items[0]);
  }
  el('title').textContent = title;
  el('kicker').textContent = caseId ? 'CASE 0' + caseId + '   /   DESIGN REVIEW' : 'BOM   /   DESIGN REVIEW';
  document.querySelectorAll<HTMLButtonElement>('[data-case],[data-n]').forEach(btn => {
    const on = btn.dataset.case ? Number(btn.dataset.case) === caseId : Number(btn.dataset.n) === boards;
    btn.classList.toggle('active',on);
    btn.setAttribute('aria-pressed', String(on));
  });
  const s = report.summary;
  const percent = s.originalTotalCostRmb ? 100 - s.savingPercentage : 0;
  const sourceCount = report.items.filter(i => i.matchedSourceProfile?.isLiveFromLcsc).length;
  el('summary').innerHTML = `<div class="summary">
    <div class="metric"><div class="micro">当前采购估算</div><b>${money(s.pricedLines ? s.originalTotalCostRmb : undefined)}</b>
      <small>${s.pricedLines} / ${s.uniqueBomLines} 行计价 · ${boards} 片</small></div>
    <div class="metric"><div class="micro">方案估算</div><b>${money(s.pricedLines ? s.optimizedTotalCostRmb : undefined)}</b>
      <div class="bar"><i style="width:${percent}%"></i></div></div>
    <div class="metric"><div class="micro">预计可省 · ${s.plannedLines} 项</div>
      <div class="saving"><b>${s.pricedLines ? money(s.estimatedTotalSavingRmb) : '待核算'}</b> ${s.pricedLines ? '<span class="percent">' + s.savingPercentage + '%</span>' : ''}</div>
      <small class="hide-small">${s.pricedLines ? '其中换料费减少 ' + money(s.originalFeeRmb - s.optimizedFeeRmb) : '缺少有效报价'}</small></div></div>
    <div class="caption">${sourceCount ? '商城查询 ' + sourceCount + ' 行 · 其余使用本地资料' : '本地快照 2026-12-26'}　/　${report.pinOnly ? '仅同引脚' : '允许改版'}　/　${report.includeSmtChangeoverFee ? '含换料费' : '仅物料'}　/　${s.originalAlerts} 项原件预警</div>
    ${report.notices.map(n => `<div class="notice">${escape(n)}</div>`).join('')}`;
  const filters = [
    ['all','全部 ' + s.uniqueBomLines],['plan','已计入 ' + s.plannedLines],
    ['danger','拦截 ' + s.blockedCandidates],['unmapped','未匹配 ' + s.unmappedLines],
  ];
  el('filters').innerHTML = filters.map(([key,label]) =>
    `<button data-filter="${key}" class="${key===filter?'active':''} ${key==='danger'?'alert':''}" aria-pressed="${key===filter}">${label}</button>`).join('') +
    `<input aria-label="筛选位号或型号" class="find" placeholder="筛选位号或型号" value="${escape(find)}">`;
  renderList();
}
function simulationText() {
  return [val('vin') && '输入 ' + val('vin') + 'V', val('logic') && '驱动 ' + val('logic') + 'V',
    input('battery').checked && '电池供电'].filter(Boolean).join(' · ');
}
function idForOrEmpty(item?: ComponentComparisonItem) { return item ? idFor(item) : ''; }
function alternatives(item: ComponentComparisonItem) {
  return item.alternatives.filter(a => filter === 'all' || (filter === 'plan' && a.includedInPlan)
    || (filter === 'danger' && a.safetyStatus === 'danger')).sort((a,b) => Number(b.includedInPlan) - Number(a.includedInPlan));
}
function renderList() {
  const hit = (s: string) => s.toUpperCase().includes(find.trim().toUpperCase());
  const rows = report.items.filter(i => (filter === 'all' || alternatives(i).length > 0) &&
    hit([i.designators, i.sourceInstance.partName, i.matchedSourceProfile?.lcscId, ...i.alternatives.map(a => a.candidate.mpn + ' ' + a.candidate.lcscId)].join(' ')));
  const skip = report.unmappedItems.filter(i => hit(i.designators.join(' ') + ' ' + i.partName));
  const showSkip = (filter === 'unmapped' || filter === 'all') && skip.length;
  const expanded = rows.find(i => idFor(i) === focused) ?? rows[0];
  const simTarget = simulationText() ? report.items.find(i => idFor(i) === focused) : expanded;
  if (simTarget) focused = idFor(simTarget);
  el('sim').querySelector('summary')!.textContent = '模拟电压与供电' + (simTarget ? ' · ' + simTarget.designators.join(', ') : '');
  const parts = rows.map(i => {
    const p = i.sourceInstance;
    const plan = i.alternatives.find(a => a.includedInPlan);
    const blocked = i.alternatives.filter(a => a.safetyStatus === 'danger').length;
    return `<details class="part" data-idx="${report.items.indexOf(i)}" ${i===expanded?'open':''}>
      <summary><span class="ref">${escape(i.designators.join(', '))}</span>
      <div class="name"><strong>${escape(p.partName)}</strong><small>${escape(CATEGORY_LABELS[i.category])} · ${price(i.estimatedOriginalUnitPriceRmb)} × ${i.orderQuantity}</small></div>
      ${i.originalCircuitWarning ? '<span class="badge danger">原件预警</span>' : blocked ? `<span class="badge danger">拦截 ${blocked}</span>` : ''}
      <div class="price">${plan ? `<b class="green">省 ${money(plan.totalEstimatedSavingRmb)}</b><small>${diff[plan.difficulty]}</small>` : '<small>保留原件</small>'}</div>
      </summary><div class="body">${i===expanded ? body(i) : ''}</div></details>`;
  });
  if (showSkip) parts.push(`<div class="block"><h3>未匹配物料 · 不计入总额</h3>${skip.map(u =>
    `<div class="skip"><b>${escape(u.designators.join(', '))} · ${escape(u.partName)}</b><br><small>${escape(u.reason)}</small></div>`).join('')}</div>`);
  el('results').innerHTML = parts.join('') || '<div class="block">没有符合条件的物料。可切回“全部”或调整筛选条件。</div>';
  if (!rows.length && !report.items.length && mode === 'query') {
    el('results').insertAdjacentHTML('afterbegin','<p class="notice">本地无精确记录。可点击“从商城更新报价”继续查询。</p>');
  }
}
function body(i: ComponentComparisonItem) {
  const c = i.sourceInstance.context, profile = i.matchedSourceProfile;
  const context = [
    c.detectedInputVoltageV !== undefined ? '输入 ' + c.detectedInputVoltageV + 'V' : '输入电压未知',
    c.detectedOutputVoltageV !== undefined && '输出 ' + c.detectedOutputVoltageV + 'V',
    c.detectedControlLogicV !== undefined && '驱动 ' + c.detectedControlLogicV + 'V',
    c.isBatteryPowered && '电池供电',
  ].filter(Boolean);
  const alts = alternatives(i);
  return `${i.originalCircuitWarning ? `<p class="hazard">${escape(i.originalCircuitWarning)}</p>` : ''}
    <div class="evidence"><div class="split"><b>${context.join('　·　')}</b>
    ${mode==='canvas' ? `<button class="outline" data-locate="${escape(idFor(i))}">定位</button>` : ''}
    <button class="outline" data-sim="${report.items.indexOf(i)}">模拟条件</button></div>
    <div>${escape(c.evidenceNotes.join('；') || '没有可读的电压网络，可手动模拟。')}</div>
    <details><summary>${escape(profile?.lcscId || '无编号')} · ${tier(i.originalSmtTier)} · 采购与参数依据</summary>
    ${escape(profile?.specs.keyParamSummary)}<br>${escape(profile?.packageName)} · ${origin(profile)} · 需求 ${i.quantityPerBoard*boards} 颗 · 采购 ${i.orderQuantity} 颗<br>
    物料 ${money(i.originalMaterialCostRmb)} + 换料 ${money(i.originalFeeRmb)} · ${escape(i.matchConfidence)}<br>${escape(i.reviewNotes.join('；'))}</details></div>
    ${voltageChart(i, alts)}
    ${alts.map(a => alternative(a, i)).join('') || '<small>暂无可比较候选，请核对型号或查询商城。</small>'}`;
}
/** 统一比例尺比较工作上限。虚线表示当前输入，颜色沿用整项判定。 */
function voltageChart(item: ComponentComparisonItem, alts: EvaluatedAlternative[]) {
  const vin = item.sourceInstance.context.detectedInputVoltageV;
  if (!vin || item.category !== 'dcdc_regulator' || item.quantityPerBoard !== 1) return '';
  const values = alts.filter(a => a.candidate.specs.maxVinV && !a.candidate.functionalGroup.startsWith('live_'))
    .sort((a,b) => a.candidate.specs.maxVinV! - b.candidate.specs.maxVinV!);
  if (values.length < 2) return '';
  const max = Math.max(vin, ...values.map(a => a.candidate.specs.maxVinV!));
  const pct = (n: number) => (100 * n / max).toFixed(2) + '%';
  return `<section class="scale"><div class="split"><h3>候选输入上限</h3><small>虚线为当前输入 ${vin}V</small></div>
    ${values.map(a => {
      const v = a.candidate.specs.maxVinV!;
      return `<button class="track ${a.safetyStatus}" data-jump="${escape(a.candidate.lcscId)}">
        <span>${escape(a.candidate.mpn)}</span><span class="rail"><i style="width:${pct(v)}"></i>
        <u style="left:${pct(vin)}"></u></span><b>${v}V</b><em>${statusLabels[a.safetyStatus]}</em></button>`;
    }).join('')}</section>`;
}
function alternative(a: EvaluatedAlternative, item: ComponentComparisonItem) {
  const p = a.candidate;
  const valid = a.safetyStatus === 'safe' && p.identityVerified && /^C\d+$/.test(p.lcscId);
  const priceText = a.includedInPlan ? '已计入 · 省 ' + money(a.totalEstimatedSavingRmb) :
    a.safetyStatus==='danger' ? '禁止替换' : a.safetyStatus==='warning' ? '不计入' : '未计入';
  const results = a.effectiveUnitPriceRmb && item.estimatedOriginalUnitPriceRmb ?
    (a.totalEstimatedSavingRmb >= 0 ? '节省 ' : '增加 ') + money(Math.abs(a.totalEstimatedSavingRmb)) : '价差待核对';
  return `<article class="alt" data-code="${escape(p.lcscId)}">
    <div class="row"><span class="badge ${a.safetyStatus}">${statusLabels[a.safetyStatus]}</span><strong>${escape(p.mpn)}</strong>
    <small>${escape(p.lcscId)}</small><span class="result ${a.includedInPlan?'green':a.safetyStatus==='danger'?'red':''}">${priceText}</span></div>
    <div class="reason ${a.safetyStatus==='danger'?'red':''}">${escape(a.safetyReason)}</div>
    <div class="strip"><span class="chip">${price(a.effectiveUnitPriceRmb)} × ${a.orderQuantity}</span>
    <span class="chip">${tier(p.smtTier)}</span><span class="chip">${escape(p.packageName)} · ${diff[a.difficulty]}</span>
    <span class="chip">${escape(p.specs.keyParamSummary)}</span></div>
    <details><summary>查看价格明细与换型要求</summary>
    <p>${escape(p.brand)} · ${origin(p)} ${p.stockCount!==undefined ? '库存 ' + p.stockCount : '库存未知'}<br>
    物料 ${money(a.materialCostRmb)} + 换料 ${money(a.feeRmb)} · ${results}${!a.includedInPlan?'（未计入）':''}</p>
    <p>${escape(p.schematicChangeGuide)}</p><div class="row">
    ${/^C\d+$/.test(p.lcscId) ? `<a target="_blank" rel="noopener noreferrer" href="https://www.lcsc.com/product-detail/${p.lcscId}.html">查看商城资料 ↗</a>` : ''}
    <button class="outline" ${valid ? `data-code-action="${escape(p.lcscId)}" data-mpn="${escape(p.mpn)}"` : 'disabled'}>${!valid ? '已锁定' : host ? '放置到原理图' : '复制编号'}</button></div>
    </details></article>`;
}
function queryPart(text: string, index=0): SchematicComponentInstance {
  const profile = findProfileByLcscId(text) ?? findProfileByPartName(text)?.profile;
  return { primitiveId:'query_' + index, sheetName:'选型', designator:'U' + (index+1),
    partName: /^C\d+$/i.test(text) && profile ? profile.mpn : text,
    lcscId: /^C\d+$/i.test(text) ? text.toUpperCase() : undefined,
    pins:[], context:{isBatteryPowered:false, evidenceNotes:[]} };
}
function download(csv: boolean) {
  // 对来自用户图纸的值按文本导出，避免表格软件执行公式。
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replace(/"/g,'""') + '"';
  };
  const rows = [['位号','原型号','原编号','采购数量','方案型号','方案编号','方案数量','操作','预计差额（元）','审查意见']];
  for (const i of report.items) {
    const plan = i.alternatives.find(a => a.includedInPlan);
    rows.push([i.designators.join(','),i.sourceInstance.partName,i.matchedSourceProfile?.lcscId ?? '',String(i.orderQuantity),
      plan?.candidate.mpn ?? '',plan?.candidate.lcscId ?? '',plan ? String(plan.orderQuantity) : '',
      plan ? diff[plan.difficulty] : '保留原件',plan?.totalEstimatedSavingRmb.toFixed(2) ?? '',
      [i.originalCircuitWarning,...i.reviewNotes,plan?.candidate.schematicChangeGuide].filter(Boolean).join('；')]);
  }
  for (const u of report.unmappedItems) rows.push([u.designators.join(','),u.partName,'','','','','','未匹配','',u.reason]);
  const content = csv ? '\uFEFF' + rows.map(row=>row.map(cell).join(',')).join('\r\n') : JSON.stringify(report,null,2);
  saveFile(content, 'costpilot-' + boards + (csv ? '.csv' : '.json'), csv?'text/csv;charset=utf-8':'application/json');
}
function saveFile(content: string, name: string, type: string) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(new Blob([content],{type}));
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
async function task(label: string, run: () => Promise<() => void>) {
  const id = ++requestId;
  status(label);
  try {
    const complete = await run();
    if (id === requestId) { status(); complete(); }
  } catch (e) {
    if (id === requestId) status('操作未完成，保留原结果。' + (e as Error).message);
  }
}
async function canvas(selected: boolean) {
  await task('正在读取原理图…',async () => {
    const parts = await readCanvas(selected);
    return () => load(parts,selected?'画布选中器件':'当前原理图页','canvas');
  });
}
function bind() {
  el('export-csv').onclick = () => download(true);
  el('export-json').onclick = () => download(false);
  document.querySelectorAll<HTMLButtonElement>('[data-case]').forEach(b => b.onclick = () => openCase(Number(b.dataset.case)));
  document.querySelectorAll<HTMLButtonElement>('[data-n]').forEach(b => b.onclick = () => { boards = Number(b.dataset.n); calculate(); });
  for (const id of ['chips','smt','pin',...optionNames]) input(id).onchange = () => {
    if (id==='chips') { resetSimulation(); filter='all'; }
    if (optionNames.includes(id) && !focused) {
      resetSimulation(); toast('请先选择已匹配物料'); return;
    }
    calculate();
  };
  el('filters').onclick = e => {
    const key = (e.target as HTMLElement).dataset.filter;
    if (!key) return;
    filter = key; find = ''; calculate();
  };
  el('filters').oninput = e => { find = (e.target as HTMLInputElement).value; renderList(); };
  el('results').onclick = async e => {
    const target = e.target as HTMLElement;
    const b = target.closest('button');
    if (b) {
      try {
        if (b.dataset.jump) {
          const row = Array.from(el('results').querySelectorAll<HTMLElement>('article')).find(a => a.dataset.code === b.dataset.jump);
          if (row) {
            row.querySelector('details')!.open = true;
            row.scrollIntoView({block:'center',behavior:'smooth'});
          }
        } else if (b.dataset.sim !== undefined) {
          const next = idFor(report.items[Number(b.dataset.sim)]);
          if (next !== focused) {
            resetSimulation();
            focused = next;
            calculate();
          }
          const sim = el('sim') as HTMLDetailsElement;
          sim.open = true;
          sim.scrollIntoView({block:'center'}); input('vin').focus();
        } else if (b.dataset.locate) await locatePrimitive(b.dataset.locate);
        else if (b.dataset.codeAction) {
          if (host) { await placePart(b.dataset.codeAction,b.dataset.mpn!); toast('器件已绑定鼠标，请在画布上确认位置'); }
          else { await navigator.clipboard.writeText(b.dataset.codeAction); toast('已复制 ' + b.dataset.codeAction); }
        }
      } catch (error) { toast((error as Error).message); }
      return;
    }
    const summary = target.closest('.part > summary');
    if (!summary) return;
    e.preventDefault();
    const details = summary.parentElement as HTMLDetailsElement;
    if (details.open) { details.open = false; return; }
    focused = idFor(report.items[Number(details.dataset.idx)]);
    resetSimulation(); calculate();
  };
  input('upload').onchange = () => {
    const files = Array.from(input('upload').files ?? []);
    input('upload').value = '';
    if (!files.length) return;
    void task('正在本地解析…', async () => {
      if (files.reduce((n,f)=>n+f.size,0) > 32*1024*1024) throw new Error('文件超过 32 MiB，请用 CLI 扫描。');
      const streams = await Promise.all(files.map(f=>f.text()));
      const label = files[0].name + (files.length > 1 ? ' 等 ' + files.length + ' 个文件' : '');
      const parsed = parseEprj3Text(streams.join('\n'),label);
      return () => load(parsed.components,label,'file');
    });
  };
  el('search').onsubmit = e => {
    e.preventDefault();
    const q = val('query').trim();
    if (q) load([queryPart(q)],q,'query');
  };
  for (const [key,name] of Object.entries(CATEGORY_LABELS)) {
    if (key !== 'other') (el('category') as HTMLSelectElement).add(new Option(name,key));
  }
  input('category').onchange = () => {
    const category = val('category');
    if (!category) { openCase(2); return; }
    const profiles = PART_PROFILES_DB.filter(p => p.category === category);
    const chosen = profiles.filter((p,i) => profiles.findIndex(t => t.functionalGroup===p.functionalGroup) === i);
    load(chosen.map((p,i) => queryPart(p.lcscId,i)),CATEGORY_LABELS[profiles[0].category],'catalog');
  };
  el('live').onclick = () => void task('正在核对商城编号、阶梯价与库存…',async () => {
    const result = await lookupForPanel(activeParts());
    return () => { bundles=result.bundles; messages=result.notices;
      calculate(); toast('本次取得 ' + bundles.size + ' 组商城或系统库记录'); };
  });
  openCase(2);
  if (!host) return;
  el('host-tools').hidden = false; el('env').textContent = '已连接 EDA';
  el('selected').onclick = () => void canvas(true);
  el('scan').onclick = () => void canvas(false);
  host.sys_MessageBus?.subscribePublic?.('jlc_cost_pilot:command', p => {
    if (p.action === 'analyze_selected' || p.action === 'scan_all') void canvas(p.action === 'analyze_selected');
  });
  input('follow').onchange = () => { lastSignature=''; };
  setInterval(async () => {
    if (polling || !input('follow').checked) return;
    polling = true;
    try {
      const signature = await selectionSignature();
      if (signature && signature !== lastSignature && input('follow').checked) await canvas(true);
      lastSignature = signature;
    } catch { input('follow').checked=false; toast('无法读取选择，已暂停跟随'); }
    finally { polling=false; }
  },1000);
  void canvas(false);
}
bind();
