/**
 * 嘉立创 EDA 侧边栏 IFrame 交互前端主程序
 * 与核心比价 & 防烧板引擎 100% 同源共享，支持：
 * 1. 嘉立创宿主实时模式：自动跟随原理图选中器件、全图成本刺客扫描、点击位号画布定位、一键跟随鼠标放置平替芯片；
 * 2. 主动选型试算模式：按十大品类或型号/C编号检索，自由切换 5V/12V/24V 输入电压与 3.3V/5V 控制电平实时查看红绿灯变化。
 */

import {
  enrichCrossComponentContext,
  inferSingleComponentContext,
} from '../core/circuit-context';
import { analyzeProjectComponents } from '../core/cost-engine';
import { PART_PROFILES_DB } from '../core/knowledge-base';
import {
  CATEGORY_LABELS,
  ComponentCategory,
  ComponentComparisonItem,
  PinNetConnection,
  ProjectCostReport,
  SchematicComponentInstance,
  SmtLibraryTier,
} from '../core/types';

/** 嘉立创 IFrame 宿主环境类型定义（兼容不同小版本 API） */
interface EdaHostBridge {
  sch_SelectControl?: {
    getAllSelectedPrimitives?: () => Promise<EdaPrimitiveObj[]>;
    doSelectPrimitives?: (ids: string[]) => Promise<unknown>;
  };
  sch_PrimitiveComponent?: {
    getAll?: (type?: string, allPages?: boolean) => Promise<EdaPrimitiveObj[]>;
    get?: (id: string) => Promise<EdaPrimitiveObj | undefined>;
    getAllPinsByPrimitiveId?: (id: string) => Promise<EdaPinObj[] | undefined>;
    placeComponentWithMouse?: (device: unknown, subPartName?: string) => Promise<boolean>;
  };
  lib_Device?: {
    getByLcscIds?: (lcscId: string, libUuid?: string, multi?: boolean) => Promise<unknown>;
    searchByProperties?: (
      props: Record<string, string>,
      libUuid?: string,
      cls?: unknown,
      symType?: unknown,
      items?: number,
      page?: number,
    ) => Promise<unknown[]>;
    search?: (
      key: string,
      libUuid?: string,
      cls?: unknown,
      symType?: number,
      items?: number,
      page?: number,
    ) => Promise<Array<{ uuid?: string; name?: string; supplierId?: string; description?: string }>>;
  };
  lib_LibrariesList?: {
    getSystemLibraryUuid?: () => Promise<string>;
  };
  sys_MessageBus?: {
    subscribePublic?: (topic: string, cb: (payload: { action?: string }) => void) => void;
  };
  sys_Message?: {
    showToastMessage?: (msg: string, type?: string) => void;
  };
  sys_ToastMessage?: {
    showMessage?: (msg: string) => void;
  };
}

interface EdaPrimitiveObj {
  getState_PrimitiveId?: () => string;
  getState_PrimitiveType?: () => string;
  getState_ComponentType?: () => string;
  getState_Designator?: () => string;
  getState_Name?: () => string;
  getState_ManufacturerId?: () => string;
  getState_Manufacturer?: () => string;
  getState_SupplierId?: () => string;
  getState_Footprint?: () => unknown;
  getState_Net?: () => string;
  getState_OtherProperty?: () => Record<string, unknown>;
}

interface EdaPinObj {
  pinNumber?: string;
  pinName?: string;
  name?: string;
  net?: string;
  netName?: string;
  getState_Net?: () => string;
  getState_PinName?: () => string;
  getState_PinNumber?: () => string;
}

function getEdaHost(): EdaHostBridge | undefined {
  const w = window as unknown as { eda?: EdaHostBridge; parent?: { eda?: EdaHostBridge } };
  if (w.eda && (w.eda.sch_PrimitiveComponent || w.eda.lib_Device)) {
    return w.eda;
  }
  try {
    if (w.parent && w.parent !== (window as unknown) && w.parent.eda) {
      return w.parent.eda;
    }
  } catch {
    // 跨域沙盒忽略
  }
  return undefined;
}

function showToast(msg: string): void {
  const statusEl = document.getElementById('toast-bar');
  if (statusEl) {
    statusEl.textContent = msg;
    statusEl.classList.add('visible');
    setTimeout(() => statusEl.classList.remove('visible'), 3600);
  }
  const host = getEdaHost();
  try {
    if (host?.sys_Message?.showToastMessage) {
      host.sys_Message.showToastMessage(msg);
    } else if (host?.sys_ToastMessage?.showMessage) {
      host.sys_ToastMessage.showMessage(msg);
    }
  } catch {
    // 忽略吐司兼容性异常
  }
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 从嘉立创画布图元对象提取标准 SchematicComponentInstance */
async function convertEdaPrimitiveToInstance(
  host: EdaHostBridge,
  prim: EdaPrimitiveObj,
): Promise<SchematicComponentInstance | null> {
  const primitiveId = prim.getState_PrimitiveId?.() || '';
  const designator = (prim.getState_Designator?.() || '').trim();
  const otherProps = prim.getState_OtherProperty?.() || {};

  const rawName = (
    prim.getState_ManufacturerId?.() ||
    prim.getState_Name?.() ||
    String(otherProps['Manufacturer Part'] || otherProps['LCSC Part Name'] || '')
  ).trim();

  if (!designator && !rawName) {
    return null;
  }

  const rawSupplier = (
    prim.getState_SupplierId?.() ||
    String(otherProps['Supplier Part'] || otherProps['LCSC Part'] || '')
  ).trim();
  const lcscMatch = rawSupplier.match(/\b(C\d{3,10})\b/i);
  const lcscId = lcscMatch ? lcscMatch[1].toUpperCase() : undefined;

  const rawFp = prim.getState_Footprint?.();
  let footprint: string | undefined;
  if (typeof rawFp === 'string') {
    footprint = rawFp;
  } else if (rawFp && typeof rawFp === 'object') {
    footprint = String((rawFp as Record<string, unknown>).name || (rawFp as Record<string, unknown>).title || '');
  }
  if (!footprint && typeof otherProps['Origin Footprint'] === 'string') {
    footprint = otherProps['Origin Footprint'];
  }

  const value = typeof otherProps['Value'] === 'string' ? otherProps['Value'] : undefined;

  let declaredSmtTier: SmtLibraryTier | undefined;
  const partClass = String(
    otherProps['JLCPCB Part Class'] || otherProps['LCSC Part Class'] || '',
  ).toLowerCase();
  if (partClass.includes('basic') || partClass.includes('基础')) {
    declaredSmtTier = 'basic';
  } else if (partClass.includes('prefer') || partClass.includes('优选')) {
    declaredSmtTier = 'preferred';
  } else if (partClass.includes('extend') || partClass.includes('扩展')) {
    declaredSmtTier = 'extended';
  }

  // 读取引脚及挂载的网络名
  const pins: PinNetConnection[] = [];
  if (primitiveId && host.sch_PrimitiveComponent?.getAllPinsByPrimitiveId) {
    try {
      const rawPins = await host.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId);
      if (Array.isArray(rawPins)) {
        for (const rp of rawPins) {
          const pinNumber = String(rp.pinNumber ?? rp.getState_PinNumber?.() ?? '');
          const pinName = String(rp.pinName ?? rp.name ?? rp.getState_PinName?.() ?? '');
          const netName = String(rp.net ?? rp.netName ?? rp.getState_Net?.() ?? '');
          if (netName) {
            pins.push({ pinNumber, pinName, netName });
          }
        }
      }
    } catch {
      // 忽略单器件引脚查询异常
    }
  }

  const partName = rawName || value || designator;
  const context = inferSingleComponentContext(partName, pins);

  return {
    primitiveId,
    sheetName: 'ActiveSheet',
    designator: designator || 'U?',
    partName,
    value,
    footprint,
    lcscId,
    manufacturer: prim.getState_Manufacturer?.(),
    declaredSmtTier,
    pins,
    context,
  };
}

// ============================================================================
// 状态与界面交互控制器
// ============================================================================

let autoFollowTimer: ReturnType<typeof setInterval> | null = null;
let lastSelectedSignature = '';
let currentBoardCount = 5;
let includeSmtFee = true;

/** 获取面板顶栏设置的电压覆盖参数（用于选型期主动试算） */
function getManualVoltageOverrides(): {
  vin?: number;
  vout?: number;
  logic?: number;
  battery: boolean;
} {
  const vinVal = (document.getElementById('sim-vin') as HTMLSelectElement | null)?.value || '';
  const voutVal = (document.getElementById('sim-vout') as HTMLSelectElement | null)?.value || '';
  const logicVal = (document.getElementById('sim-logic') as HTMLSelectElement | null)?.value || '';
  const batEl = document.getElementById('sim-battery') as HTMLInputElement | null;

  return {
    vin: vinVal ? Number(vinVal) : undefined,
    vout: voutVal ? Number(voutVal) : undefined,
    logic: logicVal ? Number(logicVal) : undefined,
    battery: Boolean(batEl?.checked),
  };
}

/** 渲染整个分析报告到侧边栏 DOM */
function renderReportToPanel(report: ProjectCostReport, modeTitle: string): void {
  const summaryBox = document.getElementById('kpi-summary');
  const listBox = document.getElementById('results-container');
  const host = getEdaHost();

  if (summaryBox) {
    const s = report.summary;
    summaryBox.innerHTML = `
      <div class="summary-title">${escapeHtml(modeTitle)} · ${report.boardCount}片核算 ${report.includeSmtChangeoverFee ? '(含扩展库¥20换料费)' : '(纯物料)'}</div>
      <div class="kpi-row">
        <div class="kpi-box">
          <div class="k-lbl">当前预估总价</div>
          <div class="k-val">¥${s.originalTotalCostRmb.toFixed(2)}</div>
        </div>
        <div class="kpi-box">
          <div class="k-lbl">安全平替后</div>
          <div class="k-val k-good">¥${s.optimizedTotalCostRmb.toFixed(2)}</div>
        </div>
        <div class="kpi-box kpi-highlight">
          <div class="k-lbl">预计综合立省</div>
          <div class="k-val">¥${s.estimatedTotalSavingRmb.toFixed(2)} <small>(-${s.savingPercentage}%)</small></div>
        </div>
      </div>
    `;
  }

  if (!listBox) {
    return;
  }

  if (report.items.length === 0 && report.unmappedItems.length === 0) {
    listBox.innerHTML = `<div class="empty-tip">未检出可比对元器件。请在原理图点选芯片、点击上方【全图体检】或在搜索框输入型号（如 TPS5430、LM2596、DRV8833、IRF540N）。</div>`;
    return;
  }

  const htmlParts: string[] = [];

  for (const item of report.items) {
    htmlParts.push(renderSingleItemCard(item, report.boardCount, Boolean(host)));
  }

  if (report.unmappedItems.length > 0) {
    const unmappedRows = report.unmappedItems
      .map(
        (u) =>
          `<div class="unmapped-row"><strong>[${escapeHtml(u.designators.join(','))}] ${escapeHtml(u.partName)}</strong> — ${escapeHtml(u.reason)}</div>`,
      )
      .join('');
    htmlParts.push(`
      <div class="part-card unmapped-card">
        <div class="card-head">ℹ️ 未映射 / 自定义器件安全跳过 (${report.unmappedItems.length} 种)</div>
        ${unmappedRows}
      </div>
    `);
  }

  listBox.innerHTML = htmlParts.join('\n');

  // 绑定【放置到画布】与【画布高亮定位】按钮事件
  listBox.querySelectorAll<HTMLButtonElement>('.btn-place-part').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lcsc = btn.dataset.lcsc || '';
      const mpn = btn.dataset.mpn || '';
      void placePartOntoSchematic(lcsc, mpn);
    });
  });

  listBox.querySelectorAll<HTMLButtonElement>('.btn-locate-prim').forEach((btn) => {
    btn.addEventListener('click', () => {
      const primId = btn.dataset.primId || '';
      void locatePrimitiveOnCanvas(primId);
    });
  });
}

function formatTierChip(tier: SmtLibraryTier): string {
  if (tier === 'basic') return `<span class="chip chip-basic">基础库·免换料费</span>`;
  if (tier === 'preferred') return `<span class="chip chip-pref">优选库·免换料费</span>`;
  if (tier === 'extended') return `<span class="chip chip-ext">扩展库 +¥20</span>`;
  return `<span class="chip chip-unk">未标库别</span>`;
}

function renderSingleItemCard(
  item: ComponentComparisonItem,
  boardCount: number,
  inEdaHost: boolean,
): string {
  const rep = item.sourceInstance;
  const ctxBadges: string[] = [];
  if (rep.context.detectedInputVoltageV !== undefined) {
    ctxBadges.push(`输入 Vin=${rep.context.detectedInputVoltageV}V`);
  }
  if (rep.context.detectedOutputVoltageV !== undefined) {
    ctxBadges.push(`输出 Vout=${rep.context.detectedOutputVoltageV}V`);
  }
  if (rep.context.detectedControlLogicV !== undefined) {
    ctxBadges.push(`控制电平=${rep.context.detectedControlLogicV}V`);
  }
  if (rep.context.isBatteryPowered) {
    ctxBadges.push(`🔋 电池供电`);
  }

  const locateBtn =
    inEdaHost && rep.primitiveId && !rep.primitiveId.startsWith('sim_')
      ? `<button class="btn-mini btn-locate-prim" data-prim-id="${escapeHtml(rep.primitiveId)}" title="在原理图中选中定位该器件">定位</button>`
      : '';

  const warnBox = item.originalCircuitWarning
    ? `<div class="orig-hazard">⚠️ <strong>原电路隐患：</strong>${escapeHtml(item.originalCircuitWarning)}</div>`
    : '';

  const altCards = item.alternatives
    .map((alt) => {
      const c = alt.candidate;
      const statusCls =
        alt.safetyStatus === 'danger'
          ? 'alt-danger'
          : alt.safetyStatus === 'warning'
            ? 'alt-warning'
            : 'alt-safe';
      const statusText =
        alt.safetyStatus === 'danger'
          ? '🔴 禁替防烧板'
          : alt.safetyStatus === 'warning'
            ? '🟡 注意边界'
            : '🟢 安全适用';
      const diffText =
        alt.difficulty === 'pin_to_pin'
          ? 'Pin-to-Pin 直替'
          : alt.difficulty === 'minor_passive_tweak'
            ? '同封装调外围'
            : '局部重绘电路';

      const saveBadge =
        alt.safetyStatus === 'danger'
          ? `<span class="save-danger">参数越界禁替</span>`
          : `<span class="save-good">${boardCount}片综合省 ¥${alt.totalEstimatedSavingRmb.toFixed(2)}</span>`;

      const placeActionBtn =
        alt.safetyStatus === 'danger'
          ? `<button class="btn-place-disabled" disabled>已拦截防烧板</button>`
          : `<button class="btn-place-part" data-lcsc="${escapeHtml(c.lcscId)}" data-mpn="${escapeHtml(c.mpn)}">${inEdaHost ? '🎯 放置到原理图' : `复制编号 ${escapeHtml(c.lcscId)}`}</button>`;

      return `
        <div class="alt-item ${statusCls}">
          <div class="alt-top">
            <div>
              <span class="status-pill pill-${alt.safetyStatus}">${statusText}</span>
              <strong class="alt-mpn">${escapeHtml(c.mpn)}</strong>
              <span class="alt-lcsc">${escapeHtml(c.lcscId)}</span>
            </div>
            <div>${saveBadge}</div>
          </div>
          <div class="alt-price-bar">
            <span>单价 <strong>¥${c.unitPriceRmb.toFixed(2)}</strong> <small>(百片¥${c.bulkPriceRmb.toFixed(2)})</small></span>
            <span>${formatTierChip(c.smtTier)}</span>
            <span class="chip chip-diff">${diffText} · ${escapeHtml(c.packageName)}</span>
          </div>
          <div class="alt-params">📐 <strong>规格比对：</strong>${escapeHtml(c.specs.keyParamSummary)}</div>
          <div class="alt-reason">🛡️ <strong>电路核验：</strong>${escapeHtml(alt.safetyReason)}</div>
          <div class="alt-fit">💡 <strong>适用场景：</strong>${escapeHtml(c.fitScenarioSummary)}</div>
          <div class="alt-guide">🔧 <strong>替换指引：</strong>${escapeHtml(c.schematicChangeGuide)}</div>
          <div class="alt-actions">
            <span class="brand-lbl">${escapeHtml(c.brand)}</span>
            ${placeActionBtn}
          </div>
        </div>
      `;
    })
    .join('\n');

  return `
    <div class="part-card">
      <div class="card-head">
        <div class="head-left">
          <span class="des-pill">${escapeHtml(item.designators.join(','))}</span>
          <strong class="src-mpn">${escapeHtml(rep.partName)}</strong>
          ${locateBtn}
        </div>
        <div class="head-right">
          ¥${item.estimatedOriginalUnitPriceRmb.toFixed(2)} ×${item.quantityPerBoard} ${formatTierChip(item.originalSmtTier)}
        </div>
      </div>
      <div class="sub-meta">
        <span>${escapeHtml(CATEGORY_LABELS[item.category])}</span>
        ${rep.lcscId ? `<span>立创 ${escapeHtml(rep.lcscId)}</span>` : ''}
        ${ctxBadges.map((b) => `<span class="ctx-pill">${escapeHtml(b)}</span>`).join('')}
      </div>
      ${warnBox}
      <div class="alt-list">
        ${altCards || '<div class="already-best">✅ 当前选型已是该品类高性价比型号</div>'}
      </div>
    </div>
  `;
}

/** 在嘉立创画布上定位并高亮选中原图元 */
async function locatePrimitiveOnCanvas(primitiveId: string): Promise<void> {
  const host = getEdaHost();
  if (!host?.sch_SelectControl?.doSelectPrimitives || !primitiveId) {
    return;
  }
  try {
    await host.sch_SelectControl.doSelectPrimitives([primitiveId]);
    showToast(`已在原理图中高亮选中器件`);
  } catch (err) {
    showToast(`定位失败: ${(err as Error).message}`);
  }
}

/** 调用嘉立创官方库检索并将选中的平替芯片绑定到鼠标放置到原理图 */
async function placePartOntoSchematic(lcscId: string, mpn: string): Promise<void> {
  const host = getEdaHost();
  if (!host?.lib_Device || !host?.sch_PrimitiveComponent?.placeComponentWithMouse) {
    // 独立浏览器预览模式：复制立创商城编号到剪贴板
    try {
      await navigator.clipboard.writeText(lcscId);
      showToast(`已复制立创商城编号 ${lcscId} (${mpn})！在嘉立创 EDA 插件内点击可直接跟随鼠标放置到画布`);
    } catch {
      showToast(`推荐型号: ${mpn} (${lcscId})`);
    }
    return;
  }

  showToast(`正在从嘉立创系统库检索 ${mpn} (${lcscId})...`);
  try {
    let targetDevice: unknown = undefined;

    // 路径 1：优先按属性 supplierId 精确查询系统库
    if (host.lib_Device.searchByProperties) {
      const exactList = await host.lib_Device.searchByProperties(
        { supplierId: lcscId },
        undefined,
        undefined,
        undefined,
        3,
        1,
      );
      if (Array.isArray(exactList) && exactList.length > 0) {
        targetDevice = exactList[0];
      }
    }

    // 路径 2：使用 getByLcscIds 接口
    if (!targetDevice && host.lib_Device.getByLcscIds) {
      const byId = await host.lib_Device.getByLcscIds(lcscId);
      if (byId && typeof byId === 'object') {
        const values = Object.values(byId as Record<string, unknown>);
        targetDevice = values.length > 0 ? values[0] : byId;
      }
    }

    // 路径 3：按立创 C 编号或型号模糊搜索兜底
    if (!targetDevice && host.lib_Device.search) {
      const searchRes = await host.lib_Device.search(lcscId, undefined, undefined, 2, 5, 1);
      if (Array.isArray(searchRes) && searchRes.length > 0) {
        targetDevice =
          searchRes.find((d) => (d.supplierId || '').toUpperCase() === lcscId.toUpperCase()) ||
          searchRes[0];
      }
    }

    if (!targetDevice) {
      showToast(`未在当前离线/系统库中找到 ${lcscId}，请确认客户端处于半离线或在线模式`);
      return;
    }

    const ok = await host.sch_PrimitiveComponent.placeComponentWithMouse(targetDevice);
    if (ok) {
      showToast(`✅ ${mpn} (${lcscId}) 已吸附到鼠标！请移动至原理图画布点击左键放置`);
    } else {
      showToast(`未能启动鼠标放置，请确认当前处于原理图图页编辑窗口`);
    }
  } catch (err) {
    showToast(`放置器件异常: ${(err as Error).message}`);
  }
}

/** 动作 A：分析嘉立创画布当前选中的器件 */
async function runAnalyzeSelectedInHost(silentIfEmpty = false): Promise<void> {
  const host = getEdaHost();
  if (!host?.sch_SelectControl?.getAllSelectedPrimitives) {
    if (!silentIfEmpty) {
      showToast('当前处于独立预览模式，请在搜索栏或品类选择器中体验比对');
    }
    return;
  }

  try {
    const selected = await host.sch_SelectControl.getAllSelectedPrimitives();
    if (!Array.isArray(selected) || selected.length === 0) {
      if (!silentIfEmpty) {
        showToast('请先在原理图画布上点选一个或多个元器件');
      }
      return;
    }

    const sig = selected
      .map((p) => p.getState_PrimitiveId?.() || '')
      .sort()
      .join(',');
    if (silentIfEmpty && sig === lastSelectedSignature) {
      return;
    }
    lastSelectedSignature = sig;

    // 同时拉取全图用于跨器件 MCU 控制电平推理（如识别 3.3V STM32 驱动的 MOS 栅极）
    const allPrims = (await host.sch_PrimitiveComponent?.getAll?.('part')) || selected;
    const allInstances: SchematicComponentInstance[] = [];
    for (const p of allPrims) {
      const inst = await convertEdaPrimitiveToInstance(host, p);
      if (inst) {
        allInstances.push(inst);
      }
    }
    enrichCrossComponentContext(allInstances);

    const selectedIdSet = new Set(
      selected.map((p) => p.getState_PrimitiveId?.() || '').filter(Boolean),
    );
    let targetInstances = allInstances.filter((inst) => selectedIdSet.has(inst.primitiveId));
    if (targetInstances.length === 0) {
      for (const p of selected) {
        const inst = await convertEdaPrimitiveToInstance(host, p);
        if (inst) targetInstances.push(inst);
      }
    }

    // 若用户在面板顶栏手动指定了试算电压，叠加覆盖以方便选型假设测试
    applyUiOverrides(targetInstances);

    const report = analyzeProjectComponents(targetInstances, {
      boardCount: currentBoardCount,
      includeSmtChangeoverFee: includeSmtFee,
      projectName: '当前选中器件',
      projectSource: 'eda-selection',
    });
    renderReportToPanel(report, `画布选中器件 (${targetInstances.length} 颗)`);
  } catch (err) {
    if (!silentIfEmpty) {
      showToast(`读取选中器件失败: ${(err as Error).message}`);
    }
  }
}

/** 动作 B：扫描当前打开的原理图全图 */
async function runScanAllInHost(): Promise<void> {
  const host = getEdaHost();
  if (!host?.sch_PrimitiveComponent?.getAll) {
    loadPresetDemoBoard('case1');
    return;
  }

  showToast('正在扫描当前原理图全部器件与供电网络...');
  try {
    const allPrims = await host.sch_PrimitiveComponent.getAll('part');
    const instances: SchematicComponentInstance[] = [];
    for (const p of allPrims || []) {
      const inst = await convertEdaPrimitiveToInstance(host, p);
      if (inst) {
        instances.push(inst);
      }
    }
    enrichCrossComponentContext(instances);
    applyUiOverrides(instances);

    const report = analyzeProjectComponents(instances, {
      boardCount: currentBoardCount,
      includeSmtChangeoverFee: includeSmtFee,
      projectName: '当前原理图全图',
      projectSource: 'eda-active-sheet',
    });
    renderReportToPanel(report, `全图成本与防烧板体检 (${instances.length} 颗)`);
    showToast(
      `扫描完成：检出 ${report.summary.optimizableLines} 种可优化器件，预计立省 ¥${report.summary.estimatedTotalSavingRmb.toFixed(2)}`,
    );
  } catch (err) {
    showToast(`全图扫描失败: ${(err as Error).message}`);
  }
}

function applyUiOverrides(instances: SchematicComponentInstance[]): void {
  const ov = getManualVoltageOverrides();
  for (const inst of instances) {
    if (ov.vin !== undefined) {
      inst.context.detectedInputVoltageV = ov.vin;
      inst.context.evidenceNotes.push(`面板试算设定输入电压 Vin=${ov.vin}V`);
    }
    if (ov.vout !== undefined) {
      inst.context.detectedOutputVoltageV = ov.vout;
    }
    if (ov.logic !== undefined) {
      inst.context.detectedControlLogicV = ov.logic;
      inst.context.evidenceNotes.push(`面板试算设定控制电平=${ov.logic}V`);
    }
    if (ov.battery) {
      inst.context.isBatteryPowered = true;
      inst.context.evidenceNotes.push(`面板设定电池低功耗供电场景`);
    }
  }
}

/** 动作 C：按搜索框关键字或十大品类下拉框主动比价选型（画图前即可查最便宜好用的芯片！） */
async function runQuickQueryOrCategory(queryText: string, categoryFilter: string): Promise<void> {
  const q = queryText.trim();
  const ov = getManualVoltageOverrides();

  let matchedProfiles = PART_PROFILES_DB;
  if (categoryFilter && categoryFilter !== 'all') {
    matchedProfiles = matchedProfiles.filter((p) => p.category === (categoryFilter as ComponentCategory));
  }
  if (q) {
    const upper = q.toUpperCase();
    matchedProfiles = matchedProfiles.filter(
      (p) =>
        p.mpn.toUpperCase().includes(upper) ||
        p.lcscId.toUpperCase().includes(upper) ||
        p.brand.toUpperCase().includes(upper) ||
        p.fitScenarioSummary.toUpperCase().includes(upper) ||
        CATEGORY_LABELS[p.category].toUpperCase().includes(upper),
    );
  }

  // 每个 functionalGroup 取溢价最高的那颗典型“老型号”作为对比锚点，直观拉出整个组的所有平替横向比对表
  const anchorByGroup = new Map<string, (typeof PART_PROFILES_DB)[number]>();
  if (q && matchedProfiles.length === 1) {
    anchorByGroup.set(matchedProfiles[0].functionalGroup, matchedProfiles[0]);
  } else {
    for (const p of matchedProfiles) {
      const cur = anchorByGroup.get(p.functionalGroup);
      if (!cur || p.unitPriceRmb > cur.unitPriceRmb) {
        anchorByGroup.set(p.functionalGroup, p);
      }
    }
  }

  const simInstances: SchematicComponentInstance[] = [];
  let idx = 1;
  for (const anchor of anchorByGroup.values()) {
    const notes: string[] = [];
    if (ov.vin !== undefined) notes.push(`试算输入电压 Vin=${ov.vin}V`);
    if (ov.vout !== undefined) notes.push(`试算目标输出 Vout=${ov.vout}V`);
    if (ov.logic !== undefined) notes.push(`试算控制电平=${ov.logic}V`);
    if (ov.battery) notes.push(`电池低功耗待机场景`);

    simInstances.push({
      primitiveId: `sim_${idx}`,
      sheetName: 'Selector',
      designator: `选型${idx}`,
      partName: anchor.mpn,
      footprint: anchor.packageName,
      lcscId: anchor.lcscId,
      declaredSmtTier: anchor.smtTier,
      pins: [],
      context: {
        detectedInputVoltageV: ov.vin,
        detectedOutputVoltageV: ov.vout,
        detectedControlLogicV: ov.logic,
        isBatteryPowered: ov.battery,
        evidenceNotes: notes,
      },
    });
    idx += 1;
  }

  // 若在嘉立创内且内置图谱未命中，联动调用官方 eda.lib_Device.search 展示商城库实时搜索结果
  const host = getEdaHost();
  if (simInstances.length === 0 && q && host?.lib_Device?.search) {
    try {
      const libItems = await host.lib_Device.search(q, undefined, undefined, 2, 6, 1);
      if (Array.isArray(libItems) && libItems.length > 0) {
        const listBox = document.getElementById('results-container');
        if (listBox) {
          listBox.innerHTML = libItems
            .map(
              (d) => `
              <div class="part-card">
                <div class="card-head">
                  <strong>${escapeHtml(d.name || q)}</strong>
                  <span class="alt-lcsc">${escapeHtml(d.supplierId || '')}</span>
                </div>
                <div class="alt-fit">${escapeHtml(d.description || '嘉立创官方综合库实时检索条目')}</div>
                <div class="alt-actions">
                  <span>嘉立创系统综合库</span>
                  ${d.supplierId ? `<button class="btn-place-part" data-lcsc="${escapeHtml(d.supplierId)}" data-mpn="${escapeHtml(d.name || '')}">🎯 放置到原理图</button>` : ''}
                </div>
              </div>`,
            )
            .join('');
          listBox.querySelectorAll<HTMLButtonElement>('.btn-place-part').forEach((btn) => {
            btn.addEventListener('click', () => {
              void placePartOntoSchematic(btn.dataset.lcsc || '', btn.dataset.mpn || '');
            });
          });
          return;
        }
      }
    } catch {
      // 回退到常规提示
    }
  }

  const report = analyzeProjectComponents(simInstances, {
    boardCount: currentBoardCount,
    includeSmtChangeoverFee: includeSmtFee,
    projectName: q || CATEGORY_LABELS[categoryFilter as ComponentCategory] || '全品类选型比价',
    projectSource: 'interactive-selector',
  });
  renderReportToPanel(report, q ? `选型搜索: "${q}"` : '品类横向平替比价');
}

/** 内置 3 组典型演示电路一键体验（供用户打开面板第一秒即看到丰富比对，亦便于赛事录屏演示） */
function loadPresetDemoBoard(presetKey: string): void {
  let demoParts: SchematicComponentInstance[] = [];
  let title = '';

  if (presetKey === 'case2_24v') {
    title = '样例2：24V工业降压与RS485板（防烧板红灯拦截演示）';
    demoParts = [
      {
        primitiveId: 'sim_24v_u1',
        sheetName: 'Demo24V',
        designator: 'U1',
        partName: 'LM2596S-5.0',
        footprint: 'TO-263-5',
        lcscId: 'C29781',
        pins: [],
        context: {
          detectedInputVoltageV: 24,
          detectedOutputVoltageV: 5,
          isBatteryPowered: false,
          evidenceNotes: ['输入引脚 VIN 连接网络 "VIN_24V" (24V)', '输出引脚 OUT 连接 "+5V" (5V)'],
        },
      },
      {
        primitiveId: 'sim_24v_u2',
        sheetName: 'Demo24V',
        designator: 'U2',
        partName: 'MAX485ESA+T',
        footprint: 'SOP-8',
        lcscId: 'C19738',
        pins: [],
        context: {
          detectedInputVoltageV: 5,
          isBatteryPowered: false,
          evidenceNotes: ['供电引脚 VCC 连接 "+5V"'],
        },
      },
      {
        primitiveId: 'sim_24v_u3',
        sheetName: 'Demo24V',
        designator: 'U3',
        partName: 'OPA2333AIDR',
        footprint: 'SOIC-8',
        lcscId: 'C38370',
        pins: [],
        context: {
          detectedInputVoltageV: 5,
          isBatteryPowered: false,
          evidenceNotes: ['供电引脚 V+ 连接 "+5V"'],
        },
      },
    ];
  } else if (presetKey === 'case3_mos') {
    title = '样例3：3.3V STM32直驱IRF540N与半桥驱动板';
    demoParts = [
      {
        primitiveId: 'sim_mos_q1',
        sheetName: 'DemoMos',
        designator: 'Q1',
        partName: 'IRF540NPBF',
        footprint: 'TO-220-3',
        lcscId: 'C2590',
        pins: [],
        context: {
          detectedInputVoltageV: 12,
          detectedControlLogicV: 3.3,
          isBatteryPowered: false,
          evidenceNotes: ['跨器件网表追踪：栅极 G 经 "HEATER_PWM_SIG" 由 U1 (STM32F103C8T6, 3.3V IO) 驱动'],
        },
      },
      {
        primitiveId: 'sim_mos_u2',
        sheetName: 'DemoMos',
        designator: 'U2',
        partName: 'IR2104STRPBF',
        footprint: 'SOP-8',
        lcscId: 'C23612',
        pins: [],
        context: {
          detectedInputVoltageV: 12,
          isBatteryPowered: false,
          evidenceNotes: ['供电引脚 VCC 连接 "VIN_12V" (12V)'],
        },
      },
      {
        primitiveId: 'sim_mos_u3',
        sheetName: 'DemoMos',
        designator: 'U3',
        partName: 'INA199A1DCKR',
        footprint: 'SC-70-6',
        lcscId: 'C77928',
        pins: [],
        context: {
          detectedInputVoltageV: 3.3,
          isBatteryPowered: false,
          evidenceNotes: ['供电引脚 VCC 连接 "VCC_3V3" (3.3V)'],
        },
      },
    ];
  } else {
    title = '样例1：12V智能小车电源与双路电机控制板';
    demoParts = [
      {
        primitiveId: 'sim_c1_u1',
        sheetName: 'Demo12V',
        designator: 'U1',
        partName: 'TPS5430DDAR',
        footprint: 'SOIC-8-EP',
        lcscId: 'C9864',
        pins: [],
        context: {
          detectedInputVoltageV: 12,
          detectedOutputVoltageV: 5,
          isBatteryPowered: false,
          evidenceNotes: ['输入引脚 VIN 连接 "VIN_12V" (12V)'],
        },
      },
      {
        primitiveId: 'sim_c1_u3',
        sheetName: 'Demo12V',
        designator: 'U3',
        partName: 'DRV8833PWPR',
        footprint: 'HTSSOP-16-EP',
        lcscId: 'C50506',
        pins: [],
        context: {
          detectedInputVoltageV: 8.4,
          isBatteryPowered: false,
          evidenceNotes: ['电机供电 VM 连接 "2S_BAT" (8.4V)'],
        },
      },
      {
        primitiveId: 'sim_c1_u4',
        sheetName: 'Demo12V',
        designator: 'U4',
        partName: 'FT232RL-REEL',
        footprint: 'SSOP-28',
        lcscId: 'C8690',
        pins: [],
        context: {
          detectedInputVoltageV: 5,
          isBatteryPowered: false,
          evidenceNotes: ['USB 5V 供电'],
        },
      },
    ];
  }

  applyUiOverrides(demoParts);
  const report = analyzeProjectComponents(demoParts, {
    boardCount: currentBoardCount,
    includeSmtChangeoverFee: includeSmtFee,
    projectName: title,
    projectSource: 'preset-demo',
  });
  renderReportToPanel(report, title);
}

/** 初始化侧边栏事件绑定与嘉立创宿主连接探测 */
function bootstrapPanel(): void {
  const host = getEdaHost();
  const envBadge = document.getElementById('host-env-badge');
  if (envBadge) {
    if (host) {
      envBadge.textContent = '🟢 已连接嘉立创 EDA 画布';
      envBadge.className = 'env-badge env-live';
    } else {
      envBadge.textContent = '🖥️ 独立交互沙盒模式';
      envBadge.className = 'env-badge env-sandbox';
    }
  }

  // 监听来自顶部菜单栏的指令广播
  if (host?.sys_MessageBus?.subscribePublic) {
    try {
      host.sys_MessageBus.subscribePublic('jlc_cost_pilot:command', (payload) => {
        if (payload?.action === 'analyze_selected') {
          void runAnalyzeSelectedInHost(false);
        } else if (payload?.action === 'scan_all') {
          void runScanAllInHost();
        }
      });
    } catch {
      // 忽略订阅异常
    }
  }

  // 按钮绑定
  document.getElementById('btn-scan-selected')?.addEventListener('click', () => {
    void runAnalyzeSelectedInHost(false);
  });
  document.getElementById('btn-scan-all')?.addEventListener('click', () => {
    void runScanAllInHost();
  });

  const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
  const catSelect = document.getElementById('category-select') as HTMLSelectElement | null;

  const triggerFilter = (): void => {
    void runQuickQueryOrCategory(searchInput?.value || '', catSelect?.value || 'all');
  };

  document.getElementById('btn-do-search')?.addEventListener('click', triggerFilter);
  searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') triggerFilter();
  });
  catSelect?.addEventListener('change', triggerFilter);

  // 动态电路条件与板数变更即时重算
  ['sim-vin', 'sim-vout', 'sim-logic', 'sim-battery', 'opt-boards', 'opt-smt-fee'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => {
      const bVal = Number((document.getElementById('opt-boards') as HTMLSelectElement | null)?.value || '5');
      currentBoardCount = bVal > 0 ? bVal : 5;
      includeSmtFee = Boolean((document.getElementById('opt-smt-fee') as HTMLInputElement | null)?.checked);

      if (searchInput?.value || (catSelect && catSelect.value !== 'all')) {
        triggerFilter();
      } else if (host) {
        void runAnalyzeSelectedInHost(true);
      } else {
        loadPresetDemoBoard('case2_24v');
      }
    });
  });

  // 样例快捷切换按钮
  document.querySelectorAll<HTMLButtonElement>('.btn-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      if (catSelect) catSelect.value = 'all';
      loadPresetDemoBoard(btn.dataset.preset || 'case1');
    });
  });

  // 自动跟随画布选中开关
  const autoFollowChk = document.getElementById('chk-auto-follow') as HTMLInputElement | null;
  const setupAutoFollow = (): void => {
    if (autoFollowTimer) {
      clearInterval(autoFollowTimer);
      autoFollowTimer = null;
    }
    if (host && autoFollowChk?.checked) {
      autoFollowTimer = setInterval(() => {
        void runAnalyzeSelectedInHost(true);
      }, 750);
    }
  };
  autoFollowChk?.addEventListener('change', setupAutoFollow);
  setupAutoFollow();

  // 首次打开初始化视图
  if (host) {
    void runScanAllInHost();
  } else {
    loadPresetDemoBoard('case2_24v');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapPanel);
} else {
  bootstrapPanel();
}
