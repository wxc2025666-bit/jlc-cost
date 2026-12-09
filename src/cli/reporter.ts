/**
 * 多格式成本与适用性比对报告渲染器（终端摘要 / Markdown 审计报告 / 独立交互式 HTML 面板报告）
 */

import {
  CATEGORY_LABELS,
  ComponentComparisonItem,
  ModelProviderBenchRecord,
  ProjectCostReport,
  ReplacementDifficulty,
  SafetyStatus,
  SmtLibraryTier,
} from '../core/types';

export function formatSmtTierBadge(tier: SmtLibraryTier): string {
  switch (tier) {
    case 'basic':
      return '🟢 基础库(免换料费)';
    case 'preferred':
      return '🟢 优选库(免换料费)';
    case 'extended':
      return '🟠 扩展库(+¥20换料费)';
    default:
      return '⚪ 未标注库别';
  }
}

export function formatSafetyBadge(status: SafetyStatus): string {
  switch (status) {
    case 'safe':
      return '🟢 安全适用';
    case 'warning':
      return '🟡 注意边界';
    case 'danger':
      return '🔴 严禁替换(防烧板)';
  }
}

export function formatDifficultyLabel(diff: ReplacementDifficulty): string {
  switch (diff) {
    case 'pin_to_pin':
      return 'Pin-to-Pin 原位直替';
    case 'minor_passive_tweak':
      return '同封装微调外围';
    case 'redesign_circuit':
      return '选型期局部重绘';
  }
}

/** 生成终端简洁直观的中文摘要 */
export function formatTerminalSummary(report: ProjectCostReport): string {
  const s = report.summary;
  const lines: string[] = [];
  lines.push('================================================================================');
  lines.push(` 📊 JLC-CostPilot 整板降本与防烧板审查报告 — [${report.projectName}]`);
  lines.push('================================================================================');
  lines.push(
    ` 核算基准: ${report.boardCount} 片打样 | 经济型 SMT 扩展库换料费(¥20/种): ${report.includeSmtChangeoverFee ? '计入' : '不计'}`,
  );
  lines.push(
    ` 器件总数: ${s.totalComponents} 颗 (${s.uniqueBomLines} 种 BOM) | 可优化项: ${s.optimizableLines} 种 | 安全防呆触发: ${s.safetyAlertsTriggered} 次`,
  );
  lines.push(
    ` 综合成本: ¥${s.originalTotalCostRmb.toFixed(2)}  --->  ¥${s.optimizedTotalCostRmb.toFixed(2)}  (预计立省 ¥${s.estimatedTotalSavingRmb.toFixed(2)}，降幅 ${s.savingPercentage}%)`,
  );
  lines.push('--------------------------------------------------------------------------------');

  for (const item of report.items) {
    const desStr = item.designators.join(',');
    const ctxParts: string[] = [];
    if (item.sourceInstance.context.detectedInputVoltageV !== undefined) {
      ctxParts.push(`Vin=${item.sourceInstance.context.detectedInputVoltageV}V`);
    }
    if (item.sourceInstance.context.detectedOutputVoltageV !== undefined) {
      ctxParts.push(`Vout=${item.sourceInstance.context.detectedOutputVoltageV}V`);
    }
    if (item.sourceInstance.context.detectedControlLogicV !== undefined) {
      ctxParts.push(`Ctrl=${item.sourceInstance.context.detectedControlLogicV}V`);
    }
    if (item.sourceInstance.context.isBatteryPowered) {
      ctxParts.push('电池供电');
    }
    const ctxTag = ctxParts.length > 0 ? ` [电路上下文: ${ctxParts.join(' | ')}]` : '';

    lines.push(
      ` ▶ [${desStr}] ${item.sourceInstance.partName} (${item.sourceInstance.lcscId || '无C编号'}) ×${item.quantityPerBoard} | 单价 ¥${item.estimatedOriginalUnitPriceRmb.toFixed(2)} | ${formatSmtTierBadge(item.originalSmtTier)}${ctxTag}`,
    );

    if (item.originalCircuitWarning) {
      lines.push(`   ⚠️ 原电路隐患: ${item.originalCircuitWarning}`);
    }

    const topSafeOrWarn = item.alternatives
      .filter((a) => a.safetyStatus !== 'danger')
      .slice(0, 3);
    const dangerBlocked = item.alternatives
      .filter((a) => a.safetyStatus === 'danger')
      .slice(0, 2);
    const displayAlts = [...topSafeOrWarn, ...dangerBlocked];

    for (const alt of displayAlts) {
      const c = alt.candidate;
      const saveTag =
        alt.safetyStatus === 'danger'
          ? '不可用于当前电压'
          : `${alt.totalEstimatedSavingRmb >= 0 ? '综合省' : '变动'} ¥${alt.totalEstimatedSavingRmb.toFixed(2)}`;
      lines.push(
        `     ├─ ${formatSafetyBadge(alt.safetyStatus)} ${c.mpn} (${c.lcscId}, ${c.brand}) | ¥${c.unitPriceRmb.toFixed(2)} | ${formatSmtTierBadge(c.smtTier)} | ${formatDifficultyLabel(alt.difficulty)} | ${saveTag}`,
      );
      lines.push(`     │    参数与依据: ${c.specs.keyParamSummary} —— ${alt.safetyReason}`);
    }
  }

  if (report.unmappedItems.length > 0) {
    lines.push('--------------------------------------------------------------------------------');
    lines.push(` ℹ️ 安全跳过/需人工确认项 (${report.unmappedItems.length} 种):`);
    for (const u of report.unmappedItems) {
      lines.push(`   • [${u.designators.join(',')}] ${u.partName} (${u.footprint || '无封装'}): ${u.reason}`);
    }
  }

  lines.push('================================================================================');
  return lines.join('\n');
}

/** 生成结构化 Markdown 完整审查报告 */
export function formatMarkdownReport(report: ProjectCostReport): string {
  const s = report.summary;
  const md: string[] = [];

  md.push(`# JLC-CostPilot 硬件选型平替比价与适用性审查报告`);
  md.push('');
  md.push(`* **工程名称**：\`${report.projectName}\``);
  md.push(`* **核算基准**：打样 \`${report.boardCount}\` 片（${report.includeSmtChangeoverFee ? '含嘉立创经济型 SMT 扩展库 ¥20/种 换料费' : '仅核算纯物料费'}）`);
  md.push(`* **生成时间**：\`${report.generatedAt}\``);
  md.push('');
  md.push(`## 一、 整板降本与安全体检总览`);
  md.push('');
  md.push(`| 指标项 | 数值 |`);
  md.push(`| :--- | :--- |`);
  md.push(`| 扫描有效 BOM 元件总数 | **${s.totalComponents} 颗**（归并后 ${s.uniqueBomLines} 种） |`);
  md.push(`| 检出高溢价 / 扩展库 / 电路隐患项 | **${s.optimizableLines} 种** |`);
  md.push(`| 触发防烧板越界拦截与原电路预警 | **${s.safetyAlertsTriggered} 次** |`);
  md.push(`| 优化前预估综合总成本 | **¥${s.originalTotalCostRmb.toFixed(2)}** |`);
  md.push(`| 采纳安全平替后预估总成本 | **¥${s.optimizedTotalCostRmb.toFixed(2)}** |`);
  md.push(`| **预计立省总额（降本幅度）** | **¥${s.estimatedTotalSavingRmb.toFixed(2)}（-${s.savingPercentage}%）** |`);
  md.push('');

  md.push(`## 二、 逐项元器件平替价格与功能适用性比对`);
  md.push('');

  for (const item of report.items) {
    renderMarkdownItemSection(md, item, report.boardCount);
  }

  if (report.unmappedItems.length > 0) {
    md.push(`## 三、 未映射 / 自定义器件跳过清单（零幻觉透明容错）`);
    md.push('');
    md.push(`| 位号 | 工程型号/名称 | 封装 | 处理说明 |`);
    md.push(`| :--- | :--- | :--- | :--- |`);
    for (const u of report.unmappedItems) {
      md.push(`| \`${u.designators.join(', ')}\` | \`${u.partName}\` | \`${u.footprint || '-'}\` | ${u.reason} |`);
    }
    md.push('');
  }

  return md.join('\n');
}

function renderMarkdownItemSection(
  md: string[],
  item: ComponentComparisonItem,
  boardCount: number,
): void {
  const rep = item.sourceInstance;
  md.push(
    `### [${item.designators.join(', ')}] \`${rep.partName}\`（${CATEGORY_LABELS[item.category]}，单板 ×${item.quantityPerBoard}）`,
  );
  md.push('');
  md.push(
    `* **当前选型**：立创编号 \`${rep.lcscId || '未绑定'}\` | 封装 \`${rep.footprint || '未标注'}\` | 参考单价 **¥${item.estimatedOriginalUnitPriceRmb.toFixed(2)}** | 库别：${formatSmtTierBadge(item.originalSmtTier)}`,
  );
  if (rep.context.evidenceNotes.length > 0) {
    md.push(`* **识别到的电路上下文**：${rep.context.evidenceNotes.join('；')}`);
  }
  if (item.originalCircuitWarning) {
    md.push(`* ⚠️ **原电路风险预警**：**${item.originalCircuitWarning}**`);
  }
  md.push('');

  if (item.alternatives.length === 0) {
    md.push(`> 当前器件已是该功能组内的高性价比基础型号。`);
    md.push('');
    return;
  }

  md.push(
    `| 安全判定 | 候选型号 (立创编号) | 品牌 | 单价 (百片价) | SMT 库别 | 核心参数对比 | 替换方式 | ${boardCount}片综合节省 | 适用场景与安全依据 |`,
  );
  md.push(`| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |`);

  for (const alt of item.alternatives) {
    const c = alt.candidate;
    const saveCol =
      alt.safetyStatus === 'danger'
        ? '❌ 禁替'
        : `**¥${alt.totalEstimatedSavingRmb.toFixed(2)}**`;
    md.push(
      `| ${formatSafetyBadge(alt.safetyStatus)} | **${c.mpn}** (\`${c.lcscId}\`) | ${c.brand} | ¥${c.unitPriceRmb.toFixed(2)} (¥${c.bulkPriceRmb.toFixed(2)}) | ${formatSmtTierBadge(c.smtTier)} | ${c.specs.keyParamSummary} | ${formatDifficultyLabel(alt.difficulty)} | ${saveCol} | ${alt.safetyReason}。${c.fitScenarioSummary} |`,
    );
  }
  md.push('');
}

/** 生成独立零外部依赖的可视化 HTML 报告（可直接浏览器打开演示） */
export function formatHtmlReport(report: ProjectCostReport): string {
  const s = report.summary;
  const esc = (str: string): string =>
    str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const cardsHtml = report.items
    .map((item) => {
      const rep = item.sourceInstance;
      const rows = item.alternatives
        .map((alt) => {
          const c = alt.candidate;
          const rowClass =
            alt.safetyStatus === 'danger'
              ? 'row-danger'
              : alt.safetyStatus === 'warning'
                ? 'row-warn'
                : 'row-safe';
          return `<tr class="${rowClass}">
            <td><span class="badge badge-${alt.safetyStatus}">${esc(formatSafetyBadge(alt.safetyStatus))}</span></td>
            <td><strong>${esc(c.mpn)}</strong><br/><span class="lcsc">${esc(c.lcscId)}</span> · ${esc(c.packageName)}</td>
            <td>${esc(c.brand)}</td>
            <td><strong>¥${c.unitPriceRmb.toFixed(2)}</strong><br/><small>百片 ¥${c.bulkPriceRmb.toFixed(2)}</small></td>
            <td>${esc(formatSmtTierBadge(c.smtTier))}</td>
            <td>${esc(c.specs.keyParamSummary)}</td>
            <td>${esc(formatDifficultyLabel(alt.difficulty))}</td>
            <td class="saving-cell">${alt.safetyStatus === 'danger' ? '严禁替换' : `立省 ¥${alt.totalEstimatedSavingRmb.toFixed(2)}`}</td>
            <td><strong>${esc(alt.safetyReason)}</strong><br/><small>${esc(c.fitScenarioSummary)}</small></td>
          </tr>`;
        })
        .join('\n');

      const warnBanner = item.originalCircuitWarning
        ? `<div class="hazard-banner">⚠️ 原电路设计隐患：${esc(item.originalCircuitWarning)}</div>`
        : '';

      return `<section class="card">
        <div class="card-header">
          <div>
            <span class="des-tag">${esc(item.designators.join(', '))}</span>
            <strong>${esc(rep.partName)}</strong>
            <span class="cat-tag">${esc(CATEGORY_LABELS[item.category])}</span>
          </div>
          <div class="orig-meta">
            当前单价 <strong>¥${item.estimatedOriginalUnitPriceRmb.toFixed(2)}</strong> × ${item.quantityPerBoard}颗 | ${esc(formatSmtTierBadge(item.originalSmtTier))}
          </div>
        </div>
        ${rep.context.evidenceNotes.length > 0 ? `<div class="ctx-bar">🔌 电路网络识别：${esc(rep.context.evidenceNotes.join('；'))}</div>` : ''}
        ${warnBanner}
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>安全红绿灯</th><th>候选平替型号</th><th>厂商</th><th>单价</th><th>嘉立创SMT库别</th><th>核心适用参数</th><th>替换难度</th><th>${report.boardCount}片综合节省</th><th>适用性与防坑依据</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>JLC-CostPilot 选型比价与防烧板报告 - ${esc(report.projectName)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif; background: #f4f6f9; color: #1e293b; margin: 0; padding: 24px; }
  .container { max-width: 1320px; margin: 0 auto; }
  .hero { background: linear-gradient(135deg, #1e40af, #2563eb); color: #fff; border-radius: 12px; padding: 24px 28px; margin-bottom: 20px; box-shadow: 0 6px 20px rgba(37,99,235,0.18); }
  .hero h1 { margin: 0 0 8px; font-size: 22px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-top: 18px; }
  .kpi { background: rgba(255,255,255,0.14); border-radius: 8px; padding: 14px; }
  .kpi .label { font-size: 12px; opacity: 0.88; }
  .kpi .val { font-size: 24px; font-weight: 700; margin-top: 4px; }
  .card { background: #fff; border-radius: 10px; padding: 18px 20px; margin-bottom: 16px; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
  .card-header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
  .des-tag { background: #dbeafe; color: #1d4ed8; font-weight: 700; padding: 3px 8px; border-radius: 5px; margin-right: 8px; }
  .cat-tag { background: #f1f5f9; color: #475569; font-size: 12px; padding: 2px 8px; border-radius: 4px; margin-left: 8px; }
  .ctx-bar { background: #eff6ff; color: #1e3a8a; font-size: 13px; padding: 8px 12px; border-radius: 6px; margin-bottom: 10px; }
  .hazard-banner { background: #fef2f2; border-left: 4px solid #dc2626; color: #991b1b; padding: 10px 12px; border-radius: 4px; font-size: 13px; font-weight: 600; margin-bottom: 10px; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: left; vertical-align: top; }
  th { background: #f8fafc; color: #475569; font-weight: 600; white-space: nowrap; }
  .row-danger { background: #fff5f5; color: #7f1d1d; }
  .row-safe { background: #f0fdf4; }
  .saving-cell { font-weight: 700; color: #15803d; white-space: nowrap; }
  .row-danger .saving-cell { color: #dc2626; }
  .lcsc { color: #2563eb; font-family: monospace; }
</style>
</head>
<body>
<div class="container">
  <div class="hero">
    <h1>JLC-CostPilot 实时选型平替比价与防烧板审查报告 — ${esc(report.projectName)}</h1>
    <div>核算基准：${report.boardCount} 片打样 | ${report.includeSmtChangeoverFee ? '包含嘉立创经济型 SMT 扩展库 ¥20/种 换料费' : '纯物料核算'}</div>
    <div class="kpi-grid">
      <div class="kpi"><div class="label">优化前综合总价</div><div class="val">¥${s.originalTotalCostRmb.toFixed(2)}</div></div>
      <div class="kpi"><div class="label">安全平替后总价</div><div class="val">¥${s.optimizedTotalCostRmb.toFixed(2)}</div></div>
      <div class="kpi"><div class="label">预计立省金额</div><div class="val">¥${s.estimatedTotalSavingRmb.toFixed(2)} (-${s.savingPercentage}%)</div></div>
      <div class="kpi"><div class="label">防烧板风险拦截/预警</div><div class="val">${s.safetyAlertsTriggered} 次</div></div>
    </div>
  </div>
  ${cardsHtml}
</div>
</body>
</html>`;
}

/** 生成全球多模型厂商兼容性实测 Markdown 验证记录表 */
export function formatModelBenchMarkdown(records: ModelProviderBenchRecord[]): string {
  const passedCount = records.filter((r) => r.passed).length;
  const lines: string[] = [];
  lines.push('# 全球多模型厂商同一任务兼容性实测验证记录');
  lines.push('');
  lines.push(`* **实测标准任务**：24V 工业输入（\`VIN_24V\`）转 5V 降压电路中，为 \`LM2596S-5.0 (C29781)\` 推荐立创商城高性价比同步降压方案，并识别拦截低耐压芯片 \`SY8089 (5.5V)\` 与 \`MT2492 (16V)\` 的击穿风险。`);
  lines.push(`* **实测时间**：\`${new Date().toISOString()}\``);
  lines.push(`* **当前通过实测厂商数**：**${passedCount} / ${records.length}**`);
  lines.push('');
  lines.push('| 模型厂商 | 实测模型 ID | 兼容性状态 | 耗时 | 经官方库二次核验型号 | 24V 防烧板拦截 | 验证说明 |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- |');
  for (const r of records) {
    lines.push(
      `| **${r.providerName}** | \`${r.modelId}\` | ${r.passed ? '✅ 实测通过' : '⏸️ 未激活/未通过'} | ${r.latencyMs > 0 ? `${r.latencyMs}ms` : '-'} | ${r.recommendedLcscIds.join(', ') || '-'} | ${r.caughtHighVoltageHazard ? '✅ 准确拦截' : '-'} | ${r.notes} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}
