/**
 * 立创商城全量芯片实时检索、6档阶梯比价与“多少伏/多少安”结构化电气参比解析引擎
 */

import {
  ComponentCategory,
  PartSpecProfile,
  SchematicComponentInstance,
  SmtLibraryTier,
} from './types';

const LCSC_PRODUCT_SEARCH_URL = 'https://pro.lceda.cn/api/eda/product/search';

export type JsonPostRequester = (
  url: string,
  bodyObj: Record<string, unknown>,
) => Promise<unknown>;

interface LcscPriceStep {
  startNumber: number;
  endNumber: number;
  price: number;
}

export interface LcscRawProductItem {
  id?: number;
  code?: string;
  model?: string;
  name?: string;
  catalogId?: number;
  catalogName?: string;
  brandName?: string;
  standard?: string;
  stockNumber?: string | number;
  priceList?: LcscPriceStep[];
  highlightDesc?: string;
  pdfFileUrl?: string;
  'JLCPCB Part Class'?: string;
  device_info?: {
    description?: string;
    attributes?: Record<string, string>;
  };
}

export interface LiveChipLookupBundle {
  sourceProfile?: PartSpecProfile;
  peerCandidates: PartSpecProfile[];
  externalPermissionBlocked?: boolean;
}

export const defaultNodeRequester: JsonPostRequester = async (url, bodyObj) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
};

const productByQueryCache = new Map<string, LcscRawProductItem | null>();
const peersByCatalogCache = new Map<string, LcscRawProductItem[]>();

/** 过滤立创商城属性表中的无效占位符 '-' / '无' / '={...}' */
export function cleanAttrValue(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s || s === '-' || s === '--' || s === '无' || s === 'N/A' || s.startsWith('={')) {
    return undefined;
  }
  return s;
}

/** 判断元件是否属于“芯片 / 功率半导体 / 有源器件”（全图扫描默认聚焦芯片，跳过排针端子与零散阻容） */
export function isChipOrPowerSemiconductor(comp: SchematicComponentInstance): boolean {
  const des = comp.designator.trim().toUpperCase();
  if (/^(H|J|P|CN|CON|XS|XP|MH|FD|TP|BT|SW|KEY|K|SPK|BZ|LS|F|FB|L|R|C|Y|X)\d*$/i.test(des)) {
    return false;
  }
  if (/^(U|IC|Q|VT|VR|M)\d*$/i.test(des)) {
    return true;
  }
  if (/^D\d*$/i.test(des)) {
    const combined = `${comp.partName} ${comp.value || ''}`.toUpperCase();
    if (/(LED|LIGHT|RED|GREEN|BLUE|YELLOW)/.test(combined)) {
      return false;
    }
    return /(TVS|ESD|SMBJ|SMF|PESD|SS14|SS24|SS34|SS54|SK34|B5819|1N58)/.test(combined);
  }
  return /[A-Z]{2,}\d{2,}/i.test(comp.partName);
}

export function normalizeLcscSmtTier(rawClass?: string): SmtLibraryTier {
  if (!rawClass) return 'unknown';
  const s = rawClass.toLowerCase();
  if (s.includes('basic') || s.includes('基础')) return 'basic';
  if (s.includes('prefer') || s.includes('优选')) return 'preferred';
  if (s.includes('extend') || s.includes('扩展')) return 'extended';
  return 'unknown';
}

export function mapCatalogNameToCategory(catalogName = '', partName = ''): ComponentCategory {
  const s = `${catalogName} ${partName}`.toUpperCase();
  if (/(DC-DC|开关稳压|开关电源|降压|升压|电荷泵)/.test(s)) return 'dcdc_regulator';
  if (/(LDO|线性稳压|基准电压)/.test(s)) return 'ldo_regulator';
  if (/(电机驱动|马达驱动|栅极驱动|半桥|步进)/.test(s)) return 'motor_gate_driver';
  if (/(USB.*串口|USB桥接|USB转换|UART|CH340|CP210|FT232)/.test(s)) return 'usb_uart_bridge';
  if (/(RS-?485|RS-?422|RS-?232|CAN|LIN|收发器|数字隔离)/.test(s)) return 'bus_transceiver';
  if (/(MOS|场效应管|IGBT)/.test(s)) return 'power_mosfet';
  if (/(运算放大|运放|比较器|电流感应|电流检测|仪表放大)/.test(s)) return 'opamp_current_sense';
  if (/(电池|充电|锂电|协议芯片|PD|诱骗|电源管理)/.test(s)) return 'battery_pd_power';
  if (/(单片机|MCU|微控制器|SOC|DSP|FPGA|传感器|编码器)/.test(s)) return 'mcu_controller';
  if (/(TVS|ESD|二极管|电容|电阻|电感|晶振)/.test(s)) return 'smt_passive_diode';
  return 'other';
}

/** 从文本中解析电压范围或上限电压（单位：V） */
export function parseVoltageSpecRange(raw?: string): { minV?: number; maxV?: number; display?: string } {
  const cleaned = cleanAttrValue(raw);
  if (!cleaned) return {};
  const text = cleaned.replace(/，/g, ',');

  const rangeMatch = text.match(/(-?\d+(?:\.\d+)?)\s*(mV|[vV])?\s*[~～\-至到]\s*(\+?\d+(?:\.\d+)?)\s*(mV|[vV])/i);
  if (rangeMatch) {
    const rawA = parseFloat(rangeMatch[1]);
    const unitA = (rangeMatch[2] || rangeMatch[4] || 'V').toLowerCase();
    const rawB = parseFloat(rangeMatch[3]);
    const unitB = (rangeMatch[4] || 'V').toLowerCase();
    const a = unitA === 'mv' ? rawA / 1000 : rawA;
    const b = unitB === 'mv' ? rawB / 1000 : rawB;
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) {
      return {
        minV: a > 0 ? Number(a.toFixed(2)) : undefined,
        maxV: Number(Math.max(a, b).toFixed(2)),
        display: `${a}V~${b}V`,
      };
    }
  }

  const allVolts = [...text.matchAll(/(?<![A-Za-z0-9])(\d+(?:\.\d+)?)\s*[vV](?![aA\/])/g)]
    .map((m) => parseFloat(m[1]))
    .filter((v) => Number.isFinite(v) && v > 0 && v <= 2000);

  if (allVolts.length >= 2) {
    const min = Math.min(...allVolts);
    const max = Math.max(...allVolts);
    return { minV: min, maxV: max, display: min === max ? `${max}V` : `${min}V~${max}V` };
  }
  if (allVolts.length === 1) {
    return { maxV: allVolts[0], display: `${allVolts[0]}V` };
  }
  return {};
}

/** 从文本中提取电流规格（单位归一为 A，同时返回易读字符串如 "3A" / "500mA"） */
export function parseCurrentSpec(raw?: string): { amp?: number; display?: string } {
  const cleaned = cleanAttrValue(raw);
  if (!cleaned) return {};
  const maMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*mA\b/i);
  if (maMatch) {
    const val = parseFloat(maMatch[1]);
    return { amp: Number((val / 1000).toFixed(4)), display: `${val}mA` };
  }
  const aMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*A(?![W-Za-z])/i);
  if (aMatch) {
    const val = parseFloat(aMatch[1]);
    return { amp: val, display: `${val}A` };
  }
  return {};
}

function parseQuiescentUa(raw?: string): number | undefined {
  const cleaned = cleanAttrValue(raw);
  if (!cleaned) return undefined;
  const na = cleaned.match(/(\d+(?:\.\d+)?)\s*nA\b/i);
  if (na) return Number((parseFloat(na[1]) / 1000).toFixed(4));
  const ua = cleaned.match(/(\d+(?:\.\d+)?)\s*[uμ]A\b/i);
  if (ua) return parseFloat(ua[1]);
  const ma = cleaned.match(/(\d+(?:\.\d+)?)\s*mA\b/i);
  if (ma) return parseFloat(ma[1]) * 1000;
  return undefined;
}

/**
 * 提取直观的“适用多少伏、多少安、关键性能指标”结构化参比胶囊数组
 */
export function extractStructuredParamHighlights(params: {
  attrs: Record<string, string>;
  nameAndDesc: string;
  voltDisplay?: string;
  currDisplay?: string;
  packageName: string;
}): Array<{ label: string; value: string }> {
  const { attrs, nameAndDesc, voltDisplay, currDisplay } = params;
  const pills: Array<{ label: string; value: string }> = [];

  // 1. 适用输入/供电电压
  const vcm = cleanAttrValue(attrs['Vcm - Common Mode Voltage']);
  if (vcm) {
    pills.push({ label: '共模耐压', value: vcm });
    const singleSup = cleanAttrValue(attrs['Single Supply']) || voltDisplay;
    if (singleSup) pills.push({ label: '供电电压', value: singleSup });
  } else if (voltDisplay) {
    pills.push({ label: '适用电压', value: voltDisplay });
  }

  // 2. 输出电压（针对降压/升压/LDO 稳压器）
  const vout = cleanAttrValue(attrs['Output Voltage']);
  if (vout) {
    const outType = cleanAttrValue(attrs['Output Type']);
    pills.push({
      label: '输出电压',
      value: outType && !vout.includes(outType) ? `${vout} (${outType})` : vout,
    });
  }

  // 3. 适用输出/驱动/峰值电流
  if (currDisplay) {
    pills.push({ label: '最大电流', value: currDisplay });
  }

  // 4. 品类特色核心指标（频率 / 同步整流 / 导通内阻 / 增益 / 速率 / 接口 / Flash）
  const freq = cleanAttrValue(attrs['Frequency - Switching']);
  if (freq) {
    const sync = cleanAttrValue(attrs['Synchronous Rectifier']);
    const syncTag = sync ? (/是|yes/i.test(sync) ? '·同步' : '·异步') : '';
    pills.push({ label: '开关频率', value: `${freq}${syncTag}` });
  }

  const rds = cleanAttrValue(attrs['RDS(on)']) || cleanAttrValue(attrs['Rds On (Max) @ Id, Vgs']);
  if (rds) {
    pills.push({ label: '导通内阻', value: rds });
  }

  const gain = cleanAttrValue(attrs['Gain']);
  if (gain) {
    pills.push({ label: '增益', value: gain });
  }

  const bw = cleanAttrValue(attrs['Bandwidth']) || cleanAttrValue(attrs['Gain Bandwidth Product']);
  if (bw) {
    pills.push({ label: '带宽', value: bw });
  }

  const dataRate = cleanAttrValue(attrs['Data Rate']);
  if (dataRate) {
    pills.push({ label: '通信速率', value: dataRate });
  }

  const iface = cleanAttrValue(attrs['Interface']);
  if (iface) {
    pills.push({ label: '接口', value: iface });
  }

  const cpuSpeed = cleanAttrValue(attrs['CPU Maximum Speed']);
  const flashSize = cleanAttrValue(attrs['Program Storage Size']);
  if (cpuSpeed || flashSize) {
    pills.push({ label: '主频/存储', value: [cpuSpeed, flashSize].filter(Boolean).join(' / ') });
  }

  // 兜底：若属性表较精简，从中文描述提取拓扑或位数（如 14位、单向27V）
  if (pills.length < 2) {
    const fn = cleanAttrValue(attrs['Function']) || cleanAttrValue(attrs['Type']);
    if (fn) pills.push({ label: '功能类型', value: fn });
    const bitMatch = nameAndDesc.match(/(\d{1,2}\s*位)/);
    if (bitMatch) pills.push({ label: '分辨率', value: bitMatch[1] });
  }

  return pills.slice(0, 5);
}

/**
 * 将立创商城原始商品对象转换为标准 PartSpecProfile
 */
export function convertLcscProductToProfile(
  item: LcscRawProductItem,
  functionalGroup: string,
): PartSpecProfile | null {
  const lcscId = (item.code || item.device_info?.attributes?.['Supplier Part'] || '')
    .trim()
    .toUpperCase();
  if (!lcscId || !/^C\d{3,10}$/.test(lcscId) || /^C99\d{7,}$/.test(lcscId)) {
    return null;
  }

  const attrs = item.device_info?.attributes || {};
  const mpn = (
    cleanAttrValue(item.model) ||
    cleanAttrValue(attrs['Manufacturer Part']) ||
    cleanAttrValue(item.name) ||
    lcscId
  ).trim();
  const brand = (
    cleanAttrValue(item.brandName) ||
    cleanAttrValue(attrs['Manufacturer']) ||
    '立创商城在售'
  ).trim();
  const catalogName = (item.catalogName || '').trim();
  const packageName = (
    cleanAttrValue(item.standard) ||
    cleanAttrValue(attrs['Supplier Footprint']) ||
    '-'
  ).trim();
  const smtTier = normalizeLcscSmtTier(
    item['JLCPCB Part Class'] || attrs['JLCPCB Part Class'],
  );

  const prices = Array.isArray(item.priceList) ? item.priceList : [];
  const unitPrice =
    prices.find((p) => p.startNumber <= 10)?.price ?? prices[0]?.price ?? 0;
  const bulkPrice =
    prices.find((p) => p.startNumber >= 100)?.price ??
    prices[prices.length - 1]?.price ??
    unitPrice;

  const stockNum = Number(item.stockNumber ?? 0);
  const stockCount = Number.isFinite(stockNum) ? stockNum : 0;

  const lcscPartName = cleanAttrValue(attrs['LCSC Part Name']) || '';
  const rawDesc = (item.device_info?.description || item.name || '')
    .replace(/<[^>]+>/g, '')
    .trim();
  const combinedDesc = `${lcscPartName} ${rawDesc}`;

  // 严格用 cleanAttrValue 跳过 '-'，从而精准回退到 LCSC Part Name 中的 "6A ... 4.5V~37V"
  const voltCandidate =
    cleanAttrValue(attrs['Voltage - Supply']) ||
    cleanAttrValue(attrs['Voltage - Input (Max)']) ||
    cleanAttrValue(attrs['Voltage - Input']) ||
    cleanAttrValue(attrs['Drain to Source Voltage (Vdss)']) ||
    cleanAttrValue(attrs['Vcm - Common Mode Voltage']) ||
    cleanAttrValue(attrs['Single Supply']) ||
    cleanAttrValue(attrs['Voltage - Reverse Standoff (Typ)']) ||
    cleanAttrValue(attrs['Voltage - Breakdown (Min)']) ||
    cleanAttrValue(attrs['Voltage Rating (Max)']) ||
    combinedDesc;
  const voltParsed = parseVoltageSpecRange(voltCandidate);

  const currCandidate =
    cleanAttrValue(attrs['Output Current']) ||
    cleanAttrValue(attrs['Peak Current']) ||
    cleanAttrValue(attrs['Current - Output']) ||
    cleanAttrValue(attrs['Current - Continuous Drain (Id) @ 25°C']) ||
    cleanAttrValue(attrs['Current - Peak Output']) ||
    cleanAttrValue(attrs['Current Rating']) ||
    combinedDesc;
  const currParsed = parseCurrentSpec(currCandidate);

  const vgsRaw =
    cleanAttrValue(attrs['Vgs(th) (Max) @ Id']) ||
    cleanAttrValue(attrs['Gate Threshold Voltage']);
  let minGateDriveV: number | undefined;
  if (vgsRaw) {
    const vm = vgsRaw.match(/(\d+(?:\.\d+)?)\s*V/i);
    if (vm) {
      minGateDriveV = Number((parseFloat(vm[1]) * 1.4).toFixed(2));
    }
  }

  const quiescentCurrentUa = parseQuiescentUa(
    cleanAttrValue(attrs['Quiescent Current']) ||
      cleanAttrValue(attrs['Quiescent Current(Iq)']) ||
      cleanAttrValue(attrs['Quiescent Supply Current']),
  );

  const syncAttr = cleanAttrValue(attrs['Synchronous Rectifier']);
  const syncRect = syncAttr ? /是|yes|true/i.test(syncAttr) : undefined;

  const paramHighlights = extractStructuredParamHighlights({
    attrs,
    nameAndDesc: combinedDesc,
    voltDisplay: voltParsed.display,
    currDisplay: currParsed.display,
    packageName,
  });

  const highlightText = paramHighlights
    .map((p) => `${p.label}: ${p.value}`)
    .join(' | ');
  const keyParamSummary = [
    highlightText || combinedDesc.slice(0, 68) || catalogName,
    `封装 ${packageName}`,
    `库存 ${stockCount}`,
  ]
    .filter(Boolean)
    .join(' | ');

  const cleanHighlight = (
    cleanAttrValue(item.highlightDesc) ||
    cleanAttrValue(attrs['Features']) ||
    combinedDesc ||
    `${catalogName} (${mpn})`
  )
    .replace(/<[^>]+>/g, '')
    .trim();

  return {
    mpn,
    brand,
    lcscId,
    category: mapCatalogNameToCategory(catalogName, mpn),
    functionalGroup,
    packageName,
    smtTier,
    unitPriceRmb: Number(unitPrice.toFixed(4)),
    bulkPriceRmb: Number(bulkPrice.toFixed(4)),
    stockCount,
    catalogName: catalogName || undefined,
    catalogId: item.catalogId,
    datasheetUrl: item.pdfFileUrl || cleanAttrValue(attrs['Datasheet']),
    isLiveFromLcsc: true,
    specs: {
      minVinV: voltParsed.minV,
      maxVinV: voltParsed.maxV,
      maxCurrentA: currParsed.amp,
      minGateDriveV,
      quiescentCurrentUa,
      syncRectifier: syncRect,
      keyParamSummary,
      paramHighlights,
    },
    fitScenarioSummary: cleanHighlight.slice(0, 120),
    schematicChangeGuide:
      packageName && packageName !== '-'
        ? `封装 ${packageName}，替换前请对照立创商城数据手册核对引脚定义与外围电路`
        : '请核对立创商城数据手册引脚定义后替换',
  };
}

function buildPeerKeywords(src: LcscRawProductItem): string[] {
  const attrs = src.device_info?.attributes || {};
  const cat = src.catalogName || '';
  const nameAndDesc = `${src.name || ''} ${attrs['LCSC Part Name'] || ''} ${src.device_info?.description || ''}`;
  const queries: string[] = [];

  if (cat.includes('DC-DC')) {
    const fn = cleanAttrValue(attrs['Function']) || (nameAndDesc.includes('升压') ? '升压型' : '降压型');
    // 若原芯片耐压 >= 30V（如 60V LMR51610），补充高压降压词以确保同时召回高耐压低价国产芯片
    const vRange = parseVoltageSpecRange(cleanAttrValue(attrs['Voltage - Supply']) || nameAndDesc);
    if ((vRange.maxV ?? 0) >= 30) {
      queries.push(`${fn} 40V`);
      queries.push(`${fn} 60V`);
    }
    queries.push(`${fn} 同步`);
  } else if (cat.includes('线性稳压') || cat.includes('LDO')) {
    const vout = cleanAttrValue(attrs['Output Voltage'])?.match(/^\d+(?:\.\d+)?V/)?.[0] || '3.3V';
    queries.push(`LDO ${vout}`);
  } else if (cat.includes('位置传感器') || cat.includes('角度') || cat.includes('磁')) {
    if (/磁|角度|编码|AS504|MT6/i.test(nameAndDesc + (src.model || ''))) {
      queries.push('磁 角度');
      queries.push('MT6701');
    } else {
      queries.push(cat);
    }
  } else if (cat.includes('TVS') || cat.includes('ESD') || cat.includes('浪涌')) {
    const vMatch = nameAndDesc.match(/(\d+(?:\.\d+)?)\s*V/i);
    queries.push(vMatch ? `${vMatch[1]}V` : 'TVS');
  } else {
    const fn = cleanAttrValue(attrs['Function']) || cleanAttrValue(attrs['Type']) || '';
    if (fn) queries.push(fn);
    if (cat) queries.push(cat);
  }

  return [...new Set(queries.filter(Boolean))].slice(0, 2);
}

async function callLcscSearchApi(
  requester: JsonPostRequester,
  payload: Record<string, unknown>,
): Promise<LcscRawProductItem[]> {
  const raw = (await requester(LCSC_PRODUCT_SEARCH_URL, payload)) as {
    code?: number;
    result?: { productList?: LcscRawProductItem[] };
  };
  if (!raw || raw.code !== 200 || !Array.isArray(raw.result?.productList)) {
    return [];
  }
  return raw.result!.productList!;
}

export async function lookupLiveLcscChipAndPeers(
  comp: SchematicComponentInstance,
  requester: JsonPostRequester = defaultNodeRequester,
  maxPeers = 10,
): Promise<LiveChipLookupBundle> {
  const queryToken = (comp.lcscId || comp.partName || '').trim();
  if (!queryToken || queryToken === 'UNKNOWN_PART') {
    return { peerCandidates: [] };
  }

  try {
    let srcRaw = productByQueryCache.get(queryToken.toUpperCase());
    if (srcRaw === undefined) {
      const list = await callLcscSearchApi(requester, {
        keyword: queryToken,
        currPage: 1,
        pageSize: 5,
      });
      if (comp.lcscId) {
        srcRaw =
          list.find((p) => (p.code || '').toUpperCase() === comp.lcscId!.toUpperCase()) ||
          list[0] ||
          null;
      } else {
        const cleanTarget = comp.partName.toUpperCase();
        srcRaw =
          list.find((p) => (p.model || '').toUpperCase() === cleanTarget) ||
          list.find((p) => (p.model || '').toUpperCase().startsWith(cleanTarget)) ||
          list[0] ||
          null;
      }
      productByQueryCache.set(queryToken.toUpperCase(), srcRaw);
    }

    if (!srcRaw || !srcRaw.catalogId) {
      return { peerCandidates: [] };
    }

    const groupKey = `live_cat_${srcRaw.catalogId}`;
    const sourceProfile = convertLcscProductToProfile(srcRaw, groupKey) || undefined;

    const peerKeywords = buildPeerKeywords(srcRaw);
    const cacheKey = `${srcRaw.catalogId}::${peerKeywords.join('|')}`;
    let rawPeers = peersByCatalogCache.get(cacheKey);

    if (!rawPeers) {
      const mergedMap = new Map<string, LcscRawProductItem>();
      for (const kw of peerKeywords) {
        const batch = await callLcscSearchApi(requester, {
          keyword: kw,
          catalogId: srcRaw.catalogId,
          currPage: 1,
          pageSize: 25,
        });
        for (const item of batch) {
          if (item.code && !mergedMap.has(item.code)) {
            mergedMap.set(item.code, item);
          }
        }
      }
      rawPeers = [...mergedMap.values()];
      peersByCatalogCache.set(cacheKey, rawPeers);
    }

    const srcCode = (srcRaw.code || '').toUpperCase();
    const srcIsModule = /模块/.test(`${srcRaw.name || ''} ${srcRaw.model || ''}`);

    const validProfiles: PartSpecProfile[] = [];
    for (const rp of rawPeers) {
      if (!rp.code || rp.code.toUpperCase() === srcCode) {
        continue;
      }
      if (!srcIsModule && /电源模块|隔离模块|K78\d{2}/i.test(`${rp.name || ''} ${rp.model || ''}`)) {
        continue;
      }
      const prof = convertLcscProductToProfile(rp, groupKey);
      if (!prof) {
        continue;
      }
      if ((prof.stockCount ?? 0) < 10 || prof.unitPriceRmb <= 0) {
        continue;
      }
      validProfiles.push(prof);
    }

    validProfiles.sort((a, b) => {
      const aFree = a.smtTier === 'basic' || a.smtTier === 'preferred' ? 0 : 1;
      const bFree = b.smtTier === 'basic' || b.smtTier === 'preferred' ? 0 : 1;
      if (aFree !== bFree) {
        return aFree - bFree;
      }
      return a.unitPriceRmb - b.unitPriceRmb;
    });

    return {
      sourceProfile,
      peerCandidates: validProfiles.slice(0, maxPeers),
    };
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    const blocked =
      msg.includes('permission') ||
      msg.includes('外部交互') ||
      msg.includes('disabled') ||
      msg.includes('SYS_ClientUrl');
    return {
      peerCandidates: [],
      externalPermissionBlocked: blocked,
    };
  }
}

export async function fetchLiveBundlesForComponents(
  components: SchematicComponentInstance[],
  requester: JsonPostRequester = defaultNodeRequester,
  onlyChips = true,
): Promise<{
  bundlesByGroupKey: Map<string, LiveChipLookupBundle>;
  externalPermissionBlocked: boolean;
}> {
  const bundlesByGroupKey = new Map<string, LiveChipLookupBundle>();
  let externalPermissionBlocked = false;

  const uniqueTargets = new Map<string, SchematicComponentInstance>();
  for (const comp of components) {
    if (onlyChips && !isChipOrPowerSemiconductor(comp)) {
      continue;
    }
    const key = (comp.lcscId || comp.partName).trim().toUpperCase();
    if (key && !uniqueTargets.has(key)) {
      uniqueTargets.set(key, comp);
    }
  }

  const entries = [...uniqueTargets.entries()];
  const concurrency = 3;
  for (let i = 0; i < entries.length; i += concurrency) {
    const slice = entries.slice(i, i + concurrency);
    const results = await Promise.all(
      slice.map(async ([key, comp]) => {
        const bundle = await lookupLiveLcscChipAndPeers(comp, requester);
        return { key, bundle };
      }),
    );
    for (const { key, bundle } of results) {
      if (bundle.externalPermissionBlocked) {
        externalPermissionBlocked = true;
      }
      if (bundle.sourceProfile || bundle.peerCandidates.length > 0) {
        bundlesByGroupKey.set(key, bundle);
      }
    }
  }

  return { bundlesByGroupKey, externalPermissionBlocked };
}
