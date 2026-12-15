/**
 * 嘉立创 EDA 侧边栏 IFrame 交互前端主程序 (V1.1 全量立创商城芯片实时比价 & 电压电流参比升级版)
 *
 * 核心能力：
 * 1. 支持立创商城全量芯片实时比价：
 *    - 优先通过官方 `eda.sys_ClientUrl.request`（或独立预览下的 fetch）实时获取任意芯片的 6 档阶梯价格、现货库存与同类在售芯片；
 *    - 若扩展尚未开启“允许外部交互”权限，自动无缝回退至免权限的 `eda.lib_Device.getByLcscIds` + `eda.lib_Device.search(..., classification)`，
 *      依然按立创商城官方二级目录列举同类芯片与“适用多少伏、多少安”参数对照！
 * 2. 原芯片与候选芯片均醒目展示结构化参比胶囊（适用电压 V、最大电流 A、输出电压、频率/内阻/增益/速率、现货库存）；
 * 3. 全图扫描默认开启“仅看芯片/功率器件”（自动跳过 H/J 排针端子与零散无源杂项），并自动修复嘉立创 `={Value}` 模板属性名。
 */

import {
  enrichCrossComponentContext,
  inferSingleComponentContext,
} from '../core/circuit-context';
import { analyzeProjectComponents } from '../core/cost-engine';
import {
  getStructuredHighlightsForProfile,
  PART_PROFILES_DB,
} from '../core/knowledge-base';
import {
  cleanAttrValue,
  extractStructuredParamHighlights,
  fetchLiveBundlesForComponents,
  isChipOrPowerSemiconductor,
  JsonPostRequester,
  LiveChipLookupBundle,
  lookupLiveLcscChipAndPeers,
  mapCatalogNameToCategory,
  normalizeLcscSmtTier,
  parseCurrentSpec,
  parseVoltageSpecRange,
} from '../core/live-lcsc-client';
import {
  CATEGORY_LABELS,
  ComponentCategory,
  ComponentComparisonItem,
  PartSpecProfile,
  PinNetConnection,
  ProjectCostReport,
  SchematicComponentInstance,
  SmtLibraryTier,
} from '../core/types';

interface EdaDeviceSearchItem {
  uuid?: string;
  name?: string;
  supplierId?: string;
  manufacturer?: string;
  manufacturerId?: string;
  description?: string;
  classification?: unknown;
  footprint?: { name?: string };
  footprintName?: string;
  otherProperty?: Record<string, unknown>;
}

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
    ) => Promise<EdaDeviceSearchItem[]>;
    search?: (
      key: string,
      libUuid?: string,
      cls?: unknown,
      symType?: number,
      items?: number,
      page?: number,
    ) => Promise<EdaDeviceSearchItem[]>;
  };
  sys_ClientUrl?: {
    request?: (
      url: string,
      method?: 'GET' | 'POST',
      data?: string,
      options?: { headers?: Record<string, string> },
    ) => Promise<Response>;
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
  getState_Designator?: () => string;
  getState_Name?: () => string;
  getState_ManufacturerId?: () => string;
  getState_Manufacturer?: () => string;
  getState_SupplierId?: () => string;
  getState_Footprint?: () => unknown;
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
    // 忽略跨域访问异常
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
    // 忽略宿主通知差异
  }
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 构造适用于当前环境的立创商城 API 请求器（优先走官方 eda.sys_ClientUrl.request） */
function createHostLcscRequester(): JsonPostRequester | undefined {
  const host = getEdaHost();
  if (host?.sys_ClientUrl?.request) {
    return async (url, bodyObj) => {
      const resp = await host.sys_ClientUrl!.request!(
        url,
        'POST',
        JSON.stringify(bodyObj),
        { headers: { 'Content-Type': 'application/json' } },
      );
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      return await resp.json();
    };
  }
  if (!host && typeof fetch === 'function') {
    return async (url, bodyObj) => {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      return await resp.json();
    };
  }
  return undefined;
}

/**
 * 免权限回退通道：当用户尚未在扩展管理器开启“允许外部交互”时，
 * 直接通过免权限的 `eda.lib_Device` 官方综合库接口按二级分类 `classification` 列举同类芯片与电压电流参数！
 */
async function fallbackLookupViaEdaLibDevice(
  host: EdaHostBridge,
  comp: SchematicComponentInstance,
): Promise<LiveChipLookupBundle> {
  if (!host.lib_Device) {
    return { peerCandidates: [], externalPermissionBlocked: true };
  }

  try {
    let srcDevice: EdaDeviceSearchItem | undefined;
    if (comp.lcscId && host.lib_Device.getByLcscIds) {
      const res = await host.lib_Device.getByLcscIds(comp.lcscId);
      if (res && typeof res === 'object') {
        const obj = res as Record<string, unknown>;
        srcDevice = obj.uuid ? (obj as unknown as EdaDeviceSearchItem) : (Object.values(obj)[0] as EdaDeviceSearchItem);
      }
    }
    if (!srcDevice && host.lib_Device.search) {
      const list = await host.lib_Device.search(comp.lcscId || comp.partName, undefined, undefined, 2, 5, 1);
      srcDevice = list?.[0];
    }
    if (!srcDevice) {
      return { peerCandidates: [], externalPermissionBlocked: true };
    }

    const convertLibItem = (d: EdaDeviceSearchItem, groupKey: string): PartSpecProfile | null => {
      const props: Record<string, string> = {};
      for (const [k, v] of Object.entries(d.otherProperty || {})) {
        if (v !== undefined && v !== null) props[k] = String(v);
      }
      const lcsc = (d.supplierId || props['Supplier Part'] || '').trim().toUpperCase();
      if (!lcsc || !/^C\d{3,10}$/.test(lcsc) || /^C99\d{7,}$/.test(lcsc)) {
        return null;
      }
      const mpn = cleanAttrValue(d.manufacturerId) || cleanAttrValue(props['Manufacturer Part']) || cleanAttrValue(d.name) || lcsc;
      const brand = cleanAttrValue(d.manufacturer) || cleanAttrValue(props['Manufacturer']) || '立创综合库';
      const pkg = cleanAttrValue(props['Supplier Footprint']) || cleanAttrValue(d.footprint?.name) || cleanAttrValue(d.footprintName) || '-';
      const tier = normalizeLcscSmtTier(props['JLCPCB Part Class']);
      const clsText = Array.isArray(d.classification) ? d.classification.join('/') : '';
      const combinedDesc = `${cleanAttrValue(props['LCSC Part Name']) || ''} ${d.description || ''}`.trim();

      const voltCand =
        cleanAttrValue(props['Voltage - Supply']) ||
        cleanAttrValue(props['Voltage - Input (Max)']) ||
        cleanAttrValue(props['Vcm - Common Mode Voltage']) ||
        cleanAttrValue(props['Single Supply']) ||
        cleanAttrValue(props['Drain to Source Voltage (Vdss)']) ||
        cleanAttrValue(props['Voltage Rating (Max)']) ||
        combinedDesc;
      const vParsed = parseVoltageSpecRange(voltCand);

      const currCand =
        cleanAttrValue(props['Output Current']) ||
        cleanAttrValue(props['Peak Current']) ||
        cleanAttrValue(props['Current Rating']) ||
        combinedDesc;
      const cParsed = parseCurrentSpec(currCand);

      const paramHighlights = extractStructuredParamHighlights({
        attrs: props,
        nameAndDesc: combinedDesc,
        voltDisplay: vParsed.display,
        currDisplay: cParsed.display,
        packageName: pkg,
      });

      return {
        mpn,
        brand,
        lcscId: lcsc,
        category: mapCatalogNameToCategory(clsText || combinedDesc, mpn),
        functionalGroup: groupKey,
        packageName: pkg,
        smtTier: tier,
        unitPriceRmb: 0,
        bulkPriceRmb: 0,
        catalogName: Array.isArray(d.classification) ? String(d.classification[d.classification.length - 1] || '') : undefined,
        isLiveFromLcsc: true,
        specs: {
          minVinV: vParsed.minV,
          maxVinV: vParsed.maxV,
          maxCurrentA: cParsed.amp,
          keyParamSummary: paramHighlights.map((p) => `${p.label}: ${p.value}`).join(' | ') || combinedDesc || mpn,
          paramHighlights,
        },
        fitScenarioSummary: cleanAttrValue(props['Features']) || combinedDesc || '嘉立创官方综合库同分类器件',
        schematicChangeGuide: `封装 ${pkg}（开启插件“外部交互”权限后可同步显示实时人民币单价与现货库存）`,
      };
    };

    const groupKey = 'eda_lib_peer_group';
    const sourceProfile = convertLibItem(srcDevice, groupKey) || undefined;
    const srcProps = (srcDevice.otherProperty || {}) as Record<string, string>;
    const kw =
      cleanAttrValue(srcProps['Function']) ||
      cleanAttrValue(srcProps['Type']) ||
      cleanAttrValue(srcProps['LCSC Part Name'])?.split(/\s+/)[0] ||
      '';

    const rawPeers =
      (await host.lib_Device.search?.(kw, undefined, srcDevice.classification, 2, 15, 1)) || [];
    const peers: PartSpecProfile[] = [];
    const excludeCode = (comp.lcscId || sourceProfile?.lcscId || '').toUpperCase();
    for (const rp of rawPeers) {
      const converted = convertLibItem(rp, groupKey);
      if (converted && converted.lcscId !== excludeCode) {
        peers.push(converted);
      }
    }

    // 优先把基础库/优选库排在前面
    peers.sort((a, b) => {
      const af = a.smtTier === 'basic' || a.smtTier === 'preferred' ? 0 : 1;
      const bf = b.smtTier === 'basic' || b.smtTier === 'preferred' ? 0 : 1;
      return af - bf;
    });

    return {
      sourceProfile,
      peerCandidates: peers.slice(0, 10),
      externalPermissionBlocked: true,
    };
  } catch {
    return { peerCandidates: [], externalPermissionBlocked: true };
  }
}

/** 统一获取一组器件的立创商城实时比价与同类芯片数据包（自动兼容外部交互权限与免权限系统库） */
async function resolveLiveBundlesInPanel(
  instances: SchematicComponentInstance[],
  onlyChips: boolean,
): Promise<Map<string, LiveChipLookupBundle>> {
  const host = getEdaHost();
  const requester = createHostLcscRequester();
  const permBanner = document.getElementById('perm-hint-banner');

  if (requester) {
    const res = await fetchLiveBundlesForComponents(instances, requester, onlyChips);
    if (!res.externalPermissionBlocked && res.bundlesByGroupKey.size > 0) {
      if (permBanner) permBanner.style.display = 'none';
      return res.bundlesByGroupKey;
    }
    if (res.externalPermissionBlocked && host) {
      if (permBanner) permBanner.style.display = 'block';
      const fallbackMap = new Map<string, LiveChipLookupBundle>();
      for (const inst of instances) {
        if (onlyChips && !isChipOrPowerSemiconductor(inst)) continue;
        const key = (inst.lcscId || inst.partName).trim().toUpperCase();
        if (!key || fallbackMap.has(key)) continue;
        fallbackMap.set(key, await fallbackLookupViaEdaLibDevice(host, inst));
      }
      return fallbackMap;
    }
  }

  return new Map();
}

/** 从嘉立创画布图元对象提取标准器件实例（严格跳过 `={Value}` 等模板占位表达式） */
async function convertEdaPrimitiveToInstance(
  host: EdaHostBridge,
  prim: EdaPrimitiveObj,
): Promise<SchematicComponentInstance | null> {
  const primitiveId = prim.getState_PrimitiveId?.() || '';
  const designator = (prim.getState_Designator?.() || '').trim();
  const otherProps = prim.getState_OtherProperty?.() || {};

  const value = cleanAttrValue(otherProps['Value']);
  const rawName = (
    cleanAttrValue(prim.getState_ManufacturerId?.()) ||
    cleanAttrValue(otherProps['Manufacturer Part']) ||
    cleanAttrValue(prim.getState_Name?.()) ||
    value ||
    cleanAttrValue(otherProps['LCSC Part Name']) ||
    ''
  ).trim();

  if (!designator && !rawName) {
    return null;
  }

  const rawSupplier = (
    cleanAttrValue(prim.getState_SupplierId?.()) ||
    cleanAttrValue(otherProps['Supplier Part']) ||
    cleanAttrValue(otherProps['LCSC Part']) ||
    ''
  ).trim();
  const lcscMatch = rawSupplier.match(/\b(C\d{3,10})\b/i);
  const lcscId = lcscMatch ? lcscMatch[1].toUpperCase() : undefined;

  const rawFp = prim.getState_Footprint?.();
  let footprint: string | undefined = cleanAttrValue(otherProps['Supplier Footprint']) || cleanAttrValue(otherProps['Origin Footprint']);
  if (!footprint) {
    if (typeof rawFp === 'string') {
      footprint = cleanAttrValue(rawFp);
    } else if (rawFp && typeof rawFp === 'object') {
      footprint = cleanAttrValue((rawFp as Record<string, unknown>).name || (rawFp as Record<string, unknown>).title);
    }
  }

  const declaredSmtTier = normalizeLcscSmtTier(
    String(otherProps['JLCPCB Part Class'] || otherProps['LCSC Part Class'] || ''),
  );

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

  const partName = rawName || designator;
  const context = inferSingleComponentContext(partName, pins);

  return {
    primitiveId,
    sheetName: 'ActiveSheet',
    designator: designator || 'U?',
    partName,
    value,
    footprint,
    lcscId,
    manufacturer: cleanAttrValue(prim.getState_Manufacturer?.()),
    declaredSmtTier: declaredSmtTier !== 'unknown' ? declaredSmtTier : undefined,
    pins,
    context,
  };
}

// ============================================================================
// 界面状态与渲染器
// ============================================================================

let autoFollowTimer: ReturnType<typeof setInterval> | null = null;
let lastSelectedSignature = '';
let currentBoardCount = 5;
let includeSmtFee = true;
let onlyChipsMode = true;

function getManualVoltageOverrides(): {
  vin?: number;
  logic?: number;
  battery: boolean;
} {
  const vinVal = (document.getElementById('sim-vin') as HTMLSelectElement | null)?.value || '';
  const logicVal = (document.getElementById('sim-logic') as HTMLSelectElement | null)?.value || '';
  const batEl = document.getElementById('sim-battery') as HTMLInputElement | null;

  return {
    vin: vinVal ? Number(vinVal) : undefined,
    logic: logicVal ? Number(logicVal) : undefined,
    battery: Boolean(batEl?.checked),
  };
}

/** 渲染“适用多少伏、多少安、频率/内阻/速率”结构化参比胶囊条 */
function renderSpecPillsBar(profile: PartSpecProfile | undefined, isSource = false): string {
  if (!profile) return '';
  const pills = getStructuredHighlightsForProfile(profile);
  const items: string[] = pills.map(
    (p) =>
      `<span class="spec-pill ${isSource ? 'spec-pill-src' : ''}"><em>${escapeHtml(p.label)}:</em> <strong>${escapeHtml(p.value)}</strong></span>`,
  );

  if (profile.packageName && profile.packageName !== '-') {
    items.push(
      `<span class="spec-pill ${isSource ? 'spec-pill-src' : ''}"><em>封装:</em> <strong>${escapeHtml(profile.packageName)}</strong></span>`,
    );
  }
  if (profile.stockCount !== undefined) {
    const lowStock = profile.stockCount < 20;
    items.push(
      `<span class="spec-pill ${lowStock ? 'spec-pill-lowstock' : isSource ? 'spec-pill-src' : ''}"><em>现货:</em> <strong>${profile.stockCount}${lowStock ? ' ⚠️告急' : ''}</strong></span>`,
    );
  }

  if (items.length === 0) return '';
  return `<div class="spec-pills-wrap">${items.join('')}</div>`;
}

function formatTierChip(tier: SmtLibraryTier): string {
  if (tier === 'basic') return `<span class="chip chip-basic">基础库·免换料费</span>`;
  if (tier === 'preferred') return `<span class="chip chip-pref">优选库·免换料费</span>`;
  if (tier === 'extended') return `<span class="chip chip-ext">扩展库 +¥20</span>`;
  return `<span class="chip chip-unk">标准商城件</span>`;
}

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
          <div class="k-lbl">当前芯片预估总价</div>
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

  if (!listBox) return;

  if (report.items.length === 0 && report.unmappedItems.length === 0) {
    listBox.innerHTML = `<div class="empty-tip">未找到芯片或功率器件。请在原理图点击芯片、点上方【全图芯片体检】或在搜索框输入任意芯片型号/立创C编号。</div>`;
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
        <div class="card-head">ℹ️ 未绑定立创编号的自定义器件 (${report.unmappedItems.length} 种)</div>
        ${unmappedRows}
      </div>
    `);
  }

  listBox.innerHTML = htmlParts.join('\n');

  listBox.querySelectorAll<HTMLButtonElement>('.btn-place-part').forEach((btn) => {
    btn.addEventListener('click', () => {
      void placePartOntoSchematic(btn.dataset.lcsc || '', btn.dataset.mpn || '');
    });
  });

  listBox.querySelectorAll<HTMLButtonElement>('.btn-locate-prim').forEach((btn) => {
    btn.addEventListener('click', () => {
      void locatePrimitiveOnCanvas(btn.dataset.primId || '');
    });
  });
}

function renderSingleItemCard(
  item: ComponentComparisonItem,
  boardCount: number,
  inEdaHost: boolean,
): string {
  const rep = item.sourceInstance;
  const ctxBadges: string[] = [];
  if (rep.context.detectedInputVoltageV !== undefined) {
    ctxBadges.push(`电路输入 Vin=${rep.context.detectedInputVoltageV}V`);
  }
  if (rep.context.detectedOutputVoltageV !== undefined) {
    ctxBadges.push(`目标输出 Vout=${rep.context.detectedOutputVoltageV}V`);
  }
  if (rep.context.detectedControlLogicV !== undefined) {
    ctxBadges.push(`控制电平=${rep.context.detectedControlLogicV}V`);
  }
  if (rep.context.isBatteryPowered) {
    ctxBadges.push(`🔋 电池供电`);
  }

  const locateBtn =
    inEdaHost && rep.primitiveId && !rep.primitiveId.startsWith('sim_')
      ? `<button class="btn-mini btn-locate-prim" data-prim-id="${escapeHtml(rep.primitiveId)}" title="在原理图中高亮定位该芯片">定位</button>`
      : '';

  const priceDisplay =
    item.estimatedOriginalUnitPriceRmb > 0
      ? `¥${item.estimatedOriginalUnitPriceRmb.toFixed(2)}`
      : '待开外部交互查价';

  const catTitle = item.catalogName || CATEGORY_LABELS[item.category];
  const srcSpecBar = renderSpecPillsBar(item.matchedSourceProfile, true);

  const warnBox = item.originalCircuitWarning
    ? `<div class="orig-hazard">⚠️ <strong>原芯片预警：</strong>${escapeHtml(item.originalCircuitWarning)}</div>`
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
            ? '🟡 注意参数边界'
            : '🟢 电气适用';
      const diffText =
        alt.difficulty === 'pin_to_pin'
          ? 'Pin-to-Pin 直替'
          : alt.difficulty === 'minor_passive_tweak'
            ? '同封装核对引脚'
            : '异封装核对引脚';

      const candPriceText =
        c.unitPriceRmb > 0
          ? `单价 <strong>¥${c.unitPriceRmb.toFixed(2)}</strong> <small>(百片¥${c.bulkPriceRmb.toFixed(2)})</small>`
          : `立创综合库同类芯片`;

      let saveBadge = '';
      if (alt.safetyStatus === 'danger') {
        saveBadge = `<span class="save-danger">参数越界禁替</span>`;
      } else if (c.unitPriceRmb > 0 && item.estimatedOriginalUnitPriceRmb > 0) {
        saveBadge =
          alt.totalEstimatedSavingRmb >= 0
            ? `<span class="save-good">${boardCount}片省 ¥${alt.totalEstimatedSavingRmb.toFixed(2)}</span>`
            : `<span class="save-neutral">差额 ¥${Math.abs(alt.totalEstimatedSavingRmb).toFixed(2)}</span>`;
      }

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
              ${c.isLiveFromLcsc ? '<span class="live-tag">商城实时</span>' : '<span class="curated-tag">精选平替</span>'}
            </div>
            <div>${saveBadge}</div>
          </div>
          <div class="alt-price-bar">
            <span>${candPriceText}</span>
            <span>${formatTierChip(c.smtTier)}</span>
            <span class="chip chip-diff">${diffText}</span>
          </div>
          ${renderSpecPillsBar(c, false)}
          <div class="alt-reason">🛡️ <strong>参比核验：</strong>${escapeHtml(alt.safetyReason)}</div>
          <div class="alt-fit">💡 <strong>功能说明：</strong>${escapeHtml(c.fitScenarioSummary)}</div>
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
          <strong>${priceDisplay}</strong> ×${item.quantityPerBoard} ${formatTierChip(item.originalSmtTier)}
        </div>
      </div>
      <div class="sub-meta">
        <span class="cat-badge">${escapeHtml(catTitle)}</span>
        ${rep.lcscId ? `<span>立创 <strong>${escapeHtml(rep.lcscId)}</strong></span>` : ''}
        ${ctxBadges.map((b) => `<span class="ctx-pill">${escapeHtml(b)}</span>`).join('')}
      </div>
      ${srcSpecBar}
      ${warnBox}
      <div class="alt-list">
        ${altCards || '<div class="already-best">✅ 当前芯片在同分类在售现货中已处于极高性价比档位</div>'}
      </div>
    </div>
  `;
}

async function locatePrimitiveOnCanvas(primitiveId: string): Promise<void> {
  const host = getEdaHost();
  if (!host?.sch_SelectControl?.doSelectPrimitives || !primitiveId) return;
  try {
    await host.sch_SelectControl.doSelectPrimitives([primitiveId]);
    showToast('已在原理图中高亮选中该器件');
  } catch (err) {
    showToast(`定位失败: ${(err as Error).message}`);
  }
}

async function placePartOntoSchematic(lcscId: string, mpn: string): Promise<void> {
  const host = getEdaHost();
  if (!host?.lib_Device || !host?.sch_PrimitiveComponent?.placeComponentWithMouse) {
    try {
      await navigator.clipboard.writeText(lcscId);
      showToast(`已复制立创商城编号 ${lcscId} (${mpn})！`);
    } catch {
      showToast(`推荐型号: ${mpn} (${lcscId})`);
    }
    return;
  }

  showToast(`正在从嘉立创综合库调取 ${mpn} (${lcscId})...`);
  try {
    let targetDevice: unknown;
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
    if (!targetDevice && host.lib_Device.getByLcscIds) {
      const byId = await host.lib_Device.getByLcscIds(lcscId);
      if (byId && typeof byId === 'object') {
        const obj = byId as Record<string, unknown>;
        targetDevice = obj.uuid ? obj : Object.values(obj)[0];
      }
    }
    if (!targetDevice && host.lib_Device.search) {
      const searchRes = await host.lib_Device.search(lcscId, undefined, undefined, 2, 5, 1);
      if (Array.isArray(searchRes) && searchRes.length > 0) {
        targetDevice =
          searchRes.find((d) => (d.supplierId || '').toUpperCase() === lcscId.toUpperCase()) ||
          searchRes[0];
      }
    }

    if (!targetDevice) {
      showToast(`未在当前客户端库中找到 ${lcscId}，请确认嘉立创处于在线或半离线模式`);
      return;
    }

    const ok = await host.sch_PrimitiveComponent.placeComponentWithMouse(targetDevice);
    if (ok) {
      showToast(`✅ ${mpn} (${lcscId}) 已吸附到鼠标！移到原理图画布左键点击即可放置`);
    } else {
      showToast('请先切换到一张打开的原理图图页窗口再执行放置');
    }
  } catch (err) {
    showToast(`放置器件异常: ${(err as Error).message}`);
  }
}

function applyUiOverrides(instances: SchematicComponentInstance[]): void {
  const ov = getManualVoltageOverrides();
  for (const inst of instances) {
    if (ov.vin !== undefined) {
      inst.context.detectedInputVoltageV = ov.vin;
      inst.context.evidenceNotes.push(`面板设定电压 Vin=${ov.vin}V`);
    }
    if (ov.logic !== undefined) {
      inst.context.detectedControlLogicV = ov.logic;
      inst.context.evidenceNotes.push(`面板设定控制电平=${ov.logic}V`);
    }
    if (ov.battery) {
      inst.context.isBatteryPowered = true;
      inst.context.evidenceNotes.push('电池低功耗待机场景');
    }
  }
}

/** 分析当前画布选中的元器件（支持立创商城任意芯片实时拉取同类比价！） */
async function runAnalyzeSelectedInHost(silentIfEmpty = false): Promise<void> {
  const host = getEdaHost();
  if (!host?.sch_SelectControl?.getAllSelectedPrimitives) {
    if (!silentIfEmpty) showToast('当前为独立预览模式，可在上方搜索框输入任意立创商城芯片体验');
    return;
  }

  try {
    const selected = await host.sch_SelectControl.getAllSelectedPrimitives();
    if (!Array.isArray(selected) || selected.length === 0) {
      if (!silentIfEmpty) showToast('请先在原理图画布上点选一颗芯片');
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

    const allPrims = (await host.sch_PrimitiveComponent?.getAll?.('part')) || selected;
    const allInstances: SchematicComponentInstance[] = [];
    for (const p of allPrims) {
      const inst = await convertEdaPrimitiveToInstance(host, p);
      if (inst) allInstances.push(inst);
    }
    enrichCrossComponentContext(allInstances);

    const selectedIdSet = new Set(
      selected.map((p) => p.getState_PrimitiveId?.() || '').filter(Boolean),
    );
    const targetInstances = allInstances.filter((inst) => selectedIdSet.has(inst.primitiveId));
    if (targetInstances.length === 0) {
      for (const p of selected) {
        const inst = await convertEdaPrimitiveToInstance(host, p);
        if (inst) targetInstances.push(inst);
      }
    }

    applyUiOverrides(targetInstances);
    // 单点选中时不过滤类型（用户点哪颗查哪颗），并实时检索立创商城同类列表
    const liveBundles = await resolveLiveBundlesInPanel(targetInstances, false);

    const report = analyzeProjectComponents(targetInstances, {
      boardCount: currentBoardCount,
      includeSmtChangeoverFee: includeSmtFee,
      onlyChipsAndPower: false,
      liveBundles,
      projectName: '画布选中器件',
      projectSource: 'eda-selection',
    });
    renderReportToPanel(report, `选中芯片实时比对 (${targetInstances.length} 颗)`);
  } catch (err) {
    if (!silentIfEmpty) {
      showToast(`读取选中芯片失败: ${(err as Error).message}`);
    }
  }
}

/** 扫描当前原理图全图所有芯片并实时拉取立创商城全库同类价格与参数对比 */
async function runScanAllInHost(): Promise<void> {
  const host = getEdaHost();
  if (!host?.sch_PrimitiveComponent?.getAll) {
    loadPresetDemoBoard('case2_24v');
    return;
  }

  const listBox = document.getElementById('results-container');
  if (listBox) {
    listBox.innerHTML = `<div class="empty-tip">⏳ 正在读取原理图芯片并实时检索立创商城同类芯片价格、库存与电压电流参数...</div>`;
  }

  try {
    const allPrims = await host.sch_PrimitiveComponent.getAll('part');
    const instances: SchematicComponentInstance[] = [];
    for (const p of allPrims || []) {
      const inst = await convertEdaPrimitiveToInstance(host, p);
      if (inst) instances.push(inst);
    }
    enrichCrossComponentContext(instances);
    applyUiOverrides(instances);

    const liveBundles = await resolveLiveBundlesInPanel(instances, onlyChipsMode);

    const report = analyzeProjectComponents(instances, {
      boardCount: currentBoardCount,
      includeSmtChangeoverFee: includeSmtFee,
      onlyChipsAndPower: onlyChipsMode,
      liveBundles,
      projectName: '当前原理图全图',
      projectSource: 'eda-active-sheet',
    });
    renderReportToPanel(
      report,
      onlyChipsMode
        ? `全图芯片实时比价 (${report.summary.totalComponents} 颗核心芯片)`
        : `全图全器件体检 (${report.summary.totalComponents} 颗)`,
    );
    showToast(
      `扫描完成：共比对 ${report.items.length} 种芯片，预计立省 ¥${report.summary.estimatedTotalSavingRmb.toFixed(2)}`,
    );
  } catch (err) {
    showToast(`全图扫描失败: ${(err as Error).message}`);
  }
}

/** 搜索框主动搜任意芯片型号 / 立创 C 编号 / 十大品类 */
async function runQuickQueryOrCategory(queryText: string, categoryFilter: string): Promise<void> {
  const q = queryText.trim();
  const ov = getManualVoltageOverrides();

  // 若用户输入了具体型号或立创 C 编号，不仅查内置库，还直接实时查立创商城全量芯片库拉取同类比价！
  if (q) {
    const listBox = document.getElementById('results-container');
    if (listBox) {
      listBox.innerHTML = `<div class="empty-tip">🔍 正在立创商城检索 "${escapeHtml(q)}" 及其同目录可替代芯片的价格与电压/电流规格...</div>`;
    }

    const isLcsc = /^C\d{3,10}$/i.test(q);
    const queryInst: SchematicComponentInstance = {
      primitiveId: 'sim_search_1',
      sheetName: 'Search',
      designator: '选型',
      partName: q,
      lcscId: isLcsc ? q.toUpperCase() : undefined,
      pins: [],
      context: {
        detectedInputVoltageV: ov.vin,
        detectedControlLogicV: ov.logic,
        isBatteryPowered: ov.battery,
        evidenceNotes: ov.vin ? [`设定输入电压 Vin=${ov.vin}V`] : [],
      },
    };

    const requester = createHostLcscRequester();
    const host = getEdaHost();
    const liveBundles = new Map<string, LiveChipLookupBundle>();

    if (requester) {
      const b = await lookupLiveLcscChipAndPeers(queryInst, requester, 12);
      if (b.externalPermissionBlocked && host) {
        const permBanner = document.getElementById('perm-hint-banner');
        if (permBanner) permBanner.style.display = 'block';
        liveBundles.set(q.toUpperCase(), await fallbackLookupViaEdaLibDevice(host, queryInst));
      } else if (b.sourceProfile || b.peerCandidates.length > 0) {
        liveBundles.set(q.toUpperCase(), b);
      }
    }

    const report = analyzeProjectComponents([queryInst], {
      boardCount: currentBoardCount,
      includeSmtChangeoverFee: includeSmtFee,
      liveBundles,
      projectName: `芯片搜索 (${q})`,
      projectSource: 'live-search',
    });

    if (report.items.length > 0) {
      renderReportToPanel(report, `芯片选型与同类参比: "${q}"`);
      return;
    }
  }

  // 按十大高频品类浏览内置经典对比组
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
        p.fitScenarioSummary.toUpperCase().includes(upper) ||
        CATEGORY_LABELS[p.category].toUpperCase().includes(upper),
    );
  }

  const anchorByGroup = new Map<string, (typeof PART_PROFILES_DB)[number]>();
  for (const p of matchedProfiles) {
    const cur = anchorByGroup.get(p.functionalGroup);
    if (!cur || p.unitPriceRmb > cur.unitPriceRmb) {
      anchorByGroup.set(p.functionalGroup, p);
    }
  }

  const simInstances: SchematicComponentInstance[] = [];
  let idx = 1;
  for (const anchor of anchorByGroup.values()) {
    simInstances.push({
      primitiveId: `sim_${idx}`,
      sheetName: 'Selector',
      designator: `品类${idx}`,
      partName: anchor.mpn,
      footprint: anchor.packageName,
      lcscId: anchor.lcscId,
      declaredSmtTier: anchor.smtTier,
      pins: [],
      context: {
        detectedInputVoltageV: ov.vin,
        detectedControlLogicV: ov.logic,
        isBatteryPowered: ov.battery,
        evidenceNotes: ov.vin ? [`试算输入电压 Vin=${ov.vin}V`] : [],
      },
    });
    idx += 1;
  }

  const report = analyzeProjectComponents(simInstances, {
    boardCount: currentBoardCount,
    includeSmtChangeoverFee: includeSmtFee,
    projectName: CATEGORY_LABELS[categoryFilter as ComponentCategory] || '十大品类平替图谱',
    projectSource: 'category-browser',
  });
  renderReportToPanel(report, '十大高频品类价格与参数比对');
}

function loadPresetDemoBoard(presetKey: string): void {
  let demoParts: SchematicComponentInstance[] = [];
  let title = '';

  if (presetKey === 'case2_24v') {
    title = '样例：24V工业降压与RS485板（电压/电流参比与防烧板拦截）';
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
          evidenceNotes: ['输入 VIN 连接 "VIN_24V" (24V)', '输出 OUT 连接 "+5V"'],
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
          evidenceNotes: ['供电 VCC 连接 "+5V"'],
        },
      },
    ];
  } else if (presetKey === 'case3_mos') {
    title = '样例：3.3V STM32直驱IRF540N与无刷半桥驱动板';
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
          evidenceNotes: ['跨网表追踪：栅极 G 由 3.3V STM32F103 IO 直驱'],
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
          evidenceNotes: ['供电 VCC=12V'],
        },
      },
    ];
  } else {
    title = '样例：12V电机控制与传感器板';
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
          evidenceNotes: ['输入 VIN=12V'],
        },
      },
      {
        primitiveId: 'sim_c1_u3',
        sheetName: 'Demo12V',
        designator: 'U3',
        partName: 'AS5047P-ATSM',
        footprint: 'TSSOP-14',
        lcscId: 'C962063',
        pins: [],
        context: {
          detectedInputVoltageV: 5,
          isBatteryPowered: false,
          evidenceNotes: ['5V 供电磁编码器'],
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

function bootstrapPanel(): void {
  const host = getEdaHost();
  const envBadge = document.getElementById('host-env-badge');
  if (envBadge) {
    if (host) {
      envBadge.textContent = '🟢 已连接嘉立创 & 立创商城库';
      envBadge.className = 'env-badge env-live';
    } else {
      envBadge.textContent = '🖥️ 独立交互沙盒模式';
      envBadge.className = 'env-badge env-sandbox';
    }
  }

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
      // 忽略
    }
  }

  document.getElementById('btn-scan-selected')?.addEventListener('click', () => {
    lastSelectedSignature = '';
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

  [
    'sim-vin',
    'sim-logic',
    'sim-battery',
    'opt-boards',
    'opt-smt-fee',
    'opt-only-chips',
  ].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => {
      const bVal = Number(
        (document.getElementById('opt-boards') as HTMLSelectElement | null)?.value || '5',
      );
      currentBoardCount = bVal > 0 ? bVal : 5;
      includeSmtFee = Boolean(
        (document.getElementById('opt-smt-fee') as HTMLInputElement | null)?.checked,
      );
      onlyChipsMode = Boolean(
        (document.getElementById('opt-only-chips') as HTMLInputElement | null)?.checked,
      );

      if (searchInput?.value || (catSelect && catSelect.value !== 'all')) {
        triggerFilter();
      } else if (host) {
        void runScanAllInHost();
      } else {
        loadPresetDemoBoard('case2_24v');
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.btn-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      if (catSelect) catSelect.value = 'all';
      loadPresetDemoBoard(btn.dataset.preset || 'case1');
    });
  });

  const autoFollowChk = document.getElementById('chk-auto-follow') as HTMLInputElement | null;
  const setupAutoFollow = (): void => {
    if (autoFollowTimer) {
      clearInterval(autoFollowTimer);
      autoFollowTimer = null;
    }
    if (host && autoFollowChk?.checked) {
      autoFollowTimer = setInterval(() => {
        void runAnalyzeSelectedInHost(true);
      }, 900);
    }
  };
  autoFollowChk?.addEventListener('change', setupAutoFollow);
  setupAutoFollow();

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
