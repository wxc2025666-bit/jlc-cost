/**
 * 立创商城检索、按本次数量选价与电气参数提取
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
  startNumber: number | string;
  endNumber?: number | string | null;
  price: number | string;
}

type PriceTier = NonNullable<PartSpecProfile['priceTiers']>[number];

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

export type LiveLookupIssue =
  | 'no_exact_match'
  | 'ambiguous_match'
  | 'permission'
  | 'request_failed'
  | 'invalid_response';

export interface LiveChipLookupBundle {
  sourceProfile?: PartSpecProfile;
  peerCandidates: PartSpecProfile[];
  /** 同目录完整观测结果，供本地候选刷新库存。缺货或无报价也要保留。 */
  peerObservations?: Map<string, PartSpecProfile>;
  externalPermissionBlocked?: boolean;
  /** 同类商品接口失败时仍可返回精确命中的原件。 */
  lookupIssue?: LiveLookupIssue;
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

// 同一请求器共享短期结果与进行中的请求。切换宿主或权限时不跨请求器复用。
const SEARCH_CACHE_TTL_MS = 60_000;
const SEARCH_CACHE_LIMIT = 128;
const searchCaches = new WeakMap<JsonPostRequester, Map<string, {
  expires: number;
  result: Promise<LcscRawProductItem[]>;
}>>();

/** 数字字符串在商城响应中很常见。空字符串、null、NaN 均不可当成 0。 */
function numericField(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return undefined;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function wholeCount(value: unknown): number | undefined {
  const n = numericField(value);
  return n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function normalizePriceTiers(rows: LcscRawProductItem['priceList']): {
  priceTiers: PriceTier[];
  orderMultiple?: number;
} {
  if (!Array.isArray(rows)) return { priceTiers: [] };
  const priceTiers: PriceTier[] = [];
  let highestStart = 0;
  let orderMultiple: number | undefined;
  for (const row of rows) {
    const startNumber = wholeCount(row?.startNumber);
    const price = numericField(row?.price);
    if (!startNumber || !price || price < 0) continue;
    // 商城末档以 -1、-5、-10 等负数表示无上界，绝对值作为包装倍数估计。
    const negativeEnd = /^-\d+$/.test(String(row.endNumber).trim());
    const open = row.endNumber == null || negativeEnd;
    const end = open ? 0 : wholeCount(row.endNumber);
    if (end === undefined || (end !== 0 && end < startNumber)) continue;
    if (startNumber > highestStart || (startNumber === highestStart && negativeEnd)) {
      highestStart = startNumber;
      orderMultiple = negativeEnd ? wholeCount(-Number(row.endNumber)) || undefined : undefined;
    }
    priceTiers.push({ startNumber, endNumber: end || undefined, price });
  }
  priceTiers.sort((a, b) => a.startNumber - b.startNumber);
  return { priceTiers, orderMultiple };
}

function lookupTier(tiers: PriceTier[], pieces: number): number | undefined {
  let matched: PriceTier | undefined;
  for (let i = tiers.length - 1; i >= 0; i--) {
    const tier = tiers[i];
    if (tier.startNumber > pieces) continue;
    if (matched && matched.startNumber !== tier.startNumber) break;
    if (tier.endNumber !== undefined && pieces > tier.endNumber) continue;
    // 个别商品的限量档和末档起点相同，冲突区间等待确认，不擅自选最低价。
    if (matched && matched.price !== tier.price) return undefined;
    matched = tier;
  }
  return matched?.price;
}

/** 依实际采购颗数命中商城阶梯。没有阶梯表的本地图谱仍使用原有两档参考价。 */
export function getTierPrice(profile: PartSpecProfile, pieces: number): number | undefined {
  if (!Number.isSafeInteger(pieces) || pieces < 1) return undefined;
  if (profile.priceTiers) return lookupTier(profile.priceTiers, pieces);
  const price = pieces >= 100 ? profile.bulkPriceRmb : profile.unitPriceRmb;
  return Number.isFinite(price) && price > 0 ? price : undefined;
}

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
  if (typeof rawClass !== 'string') return 'unknown';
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
  if (/[；;]/.test(text)) return { display: text };

  const rangeMatch = text.match(/(-?\d+(?:\.\d+)?)\s*(mV|V)?\s*[~～\-–—至到]\s*(\+?\d+(?:\.\d+)?)\s*(mV|V)/i);
  if (rangeMatch) {
    const rawA = parseFloat(rangeMatch[1]);
    const unitA = (rangeMatch[2] || rangeMatch[4] || 'V').toLowerCase();
    const rawB = parseFloat(rangeMatch[3]);
    const unitB = (rangeMatch[4] || 'V').toLowerCase();
    const a = unitA === 'mv' ? rawA / 1000 : rawA;
    const b = unitB === 'mv' ? rawB / 1000 : rawB;
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0 && b >= a) {
      return {
        minV: a > 0 ? a : undefined,
        maxV: b,
        display: `${a}V~${b}V`,
      };
    }
    return {};
  }

  const allVolts = [...text.matchAll(/(?<![A-Za-z0-9.\-±])(\d+(?:\.\d+)?)\s*(mV|V)(?![A-Za-z/])/gi)]
    .map((m) => parseFloat(m[1]) / (m[2].toLowerCase() === 'mv' ? 1000 : 1))
    .filter((v) => Number.isFinite(v) && v > 0 && v <= 2000);

  // “3.3V / 5V” 只能证明有两种标称值，不能推断为连续输入范围。
  if (new Set(allVolts).size === 1) {
    return { maxV: allVolts[0], display: `${allVolts[0]}V` };
  }
  return {};
}

/** 从文本中提取电流规格（单位归一为 A，同时返回易读字符串如 "3A" / "500mA"） */
export function parseCurrentSpec(raw?: string): { amp?: number; display?: string } {
  const cleaned = cleanAttrValue(raw);
  if (!cleaned) return {};
  const m = cleaned.match(/(?<![A-Za-z0-9.\-])(\d+(?:\.\d+)?)\s*([mμµu]?)A\b/i);
  if (!m) return {};
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return {};
  const prefix = m[2].toLowerCase();
  const scale = !prefix ? 1 : prefix === 'm' ? 1_000 : 1_000_000;
  return { amp: val / scale, display: `${val}${prefix}A` };
}

function parseQuiescentUa(raw?: string): number | undefined {
  const cleaned = cleanAttrValue(raw);
  if (!cleaned) return undefined;
  const na = cleaned.match(/(\d+(?:\.\d+)?)\s*nA\b/i);
  if (na) return Number((parseFloat(na[1]) / 1000).toFixed(4));
  const ua = cleaned.match(/(\d+(?:\.\d+)?)\s*[uμµ]A\b/i);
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
  const peak = cleanAttrValue(attrs['Peak Current']) || cleanAttrValue(attrs['Current - Peak Output']);
  if (peak) pills.push({ label: '峰值电流', value: peak });
  const threshold = cleanAttrValue(attrs['Vgs(th) (Max) @ Id']) || cleanAttrValue(attrs['Gate Threshold Voltage']);
  if (threshold) pills.push({ label: '栅极阈值', value: threshold });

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

function supplierCode(item: LcscRawProductItem): string {
  const code = cleanAttrValue(item.code) || cleanAttrValue(item.device_info?.attributes?.['Supplier Part']);
  return code?.toUpperCase() || '';
}

function manufacturerPart(item: LcscRawProductItem): string | undefined {
  return cleanAttrValue(item.model) || cleanAttrValue(item.device_info?.attributes?.['Manufacturer Part']);
}

/** 输入范围优先读供电字段，避免把共模范围或输出电压当成供电上限。 */
function inputVoltage(attrs: Record<string, string>, description: string) {
  for (const key of ['Motor Drive Voltage(Vm)', 'Voltage - Supply', 'Voltage - Input', 'Single Supply']) {
    const parsed = parseVoltageSpecRange(attrs[key]);
    if (parsed.display !== undefined) return parsed;
  }
  const minV = parseVoltageSpecRange(attrs['Voltage - Input (Min)']).maxV;
  const maxV = parseVoltageSpecRange(attrs['Voltage - Input (Max)']).maxV;
  if (minV !== undefined && maxV !== undefined) {
    return minV <= maxV ? { minV, maxV, display: minV + 'V~' + maxV + 'V' } : {};
  }
  if (maxV !== undefined) return { maxV, display: '≤' + maxV + 'V' };
  if (minV !== undefined) return { minV, display: '≥' + minV + 'V' };
  for (const key of ['Drain to Source Voltage (Vdss)', 'Voltage - Reverse Standoff (Typ)', 'Voltage Rating (Max)']) {
    const parsed = parseVoltageSpecRange(attrs[key]);
    if (parsed.maxV !== undefined) return parsed;
  }
  if (cleanAttrValue(attrs['Vcm - Common Mode Voltage']) || cleanAttrValue(attrs['Output Voltage'])) return {};
  // 仅接受描述中显式写出的区间，孤立的电压值可能是输出、击穿或钳位电压。
  const fallback = parseVoltageSpecRange(description);
  return fallback.minV !== undefined ? fallback : {};
}

/** 将立创商城原始商品对象转换为标准 PartSpecProfile。 */
export function convertLcscProductToProfile(
  item: LcscRawProductItem,
  functionalGroup: string,
): PartSpecProfile | null {
  const lcscId = supplierCode(item);
  if (!/^C\d{3,10}$/.test(lcscId) || /^C99\d{7,}$/.test(lcscId)) return null;

  const attrs = item.device_info?.attributes || {};
  const model = manufacturerPart(item);
  const mpn = model || cleanAttrValue(item.name) || lcscId;
  // 搜索响应与随附器件库属性不一致时不混用两个商品的电气参数和报价。
  const attrCode = cleanAttrValue(attrs['Supplier Part']);
  const attrMpn = cleanAttrValue(attrs['Manufacturer Part']);
  if (attrCode && attrCode.toUpperCase() !== lcscId) return null;
  if (attrMpn && attrMpn.toUpperCase() !== mpn.toUpperCase()) return null;
  const brand = cleanAttrValue(item.brandName) || cleanAttrValue(attrs.Manufacturer) || '厂商未标注';
  const catalogName = cleanAttrValue(item.catalogName) || '';
  const packageName = cleanAttrValue(item.standard) || cleanAttrValue(attrs['Supplier Footprint']) || '-';
  const smtTier = normalizeLcscSmtTier(
    item['JLCPCB Part Class'] || attrs['JLCPCB Part Class'],
  );

  const { priceTiers, orderMultiple } = normalizePriceTiers(item.priceList);
  const stockCount = wholeCount(item.stockNumber);
  const lcscPartName = cleanAttrValue(attrs['LCSC Part Name']) || '';
  const rawDesc = cleanAttrValue(item.device_info?.description) || cleanAttrValue(item.name) || '';
  const combinedDesc = (lcscPartName + ' ' + rawDesc).replace(/<[^>]+>/g, '').trim();
  const voltParsed = inputVoltage(attrs, combinedDesc);
  const vout = cleanAttrValue(attrs['Output Voltage']);
  const outputType = cleanAttrValue(attrs['Output Type']) || '';
  const fixedVoutV = vout && /^\d+(?:\.\d+)?\s*m?V$/i.test(vout) && /^(?:fixed|固定|固定型)$/i.test(outputType)
    ? parseVoltageSpecRange(vout).maxV : undefined;

  // 峰值电流和 Vgs(th) 仅展示原值，不推算持续电流或低阻导通所需的栅极电压。
  const currCandidate =
    cleanAttrValue(attrs['Output Current']) ||
    cleanAttrValue(attrs['Current - Output']) ||
    cleanAttrValue(attrs['Current - Continuous Drain (Id) @ 25°C']) ||
    cleanAttrValue(attrs['Current Rating']);
  const currParsed = parseCurrentSpec(currCandidate);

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
    stockCount === undefined ? '库存未知' : `库存 ${stockCount}`,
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

  const datasheet = cleanAttrValue(item.pdfFileUrl) || cleanAttrValue(attrs['Datasheet']);
  return {
    mpn,
    identityVerified: Boolean(model && model.toUpperCase() !== lcscId),
    brand,
    lcscId,
    category: mapCatalogNameToCategory(catalogName, mpn),
    functionalGroup,
    packageName,
    smtTier,
    unitPriceRmb: priceTiers[0]?.price ?? 0,
    bulkPriceRmb: lookupTier(priceTiers, 100) ?? 0,
    priceTiers,
    orderMultiple,
    stockCount,
    catalogName: catalogName || undefined,
    catalogId: wholeCount(item.catalogId) || undefined,
    datasheetUrl: datasheet && /^https?:\/\/[^\s]+$/i.test(datasheet) ? datasheet : undefined,
    isLiveFromLcsc: true,
    specs: {
      minVinV: voltParsed.minV,
      maxVinV: voltParsed.maxV,
      maxCurrentA: currParsed.amp,
      fixedVoutV,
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
  const cat = cleanAttrValue(src.catalogName) || '';
  const nameAndDesc = `${src.name || ''} ${attrs['LCSC Part Name'] || ''} ${src.device_info?.description || ''}`;
  const queries: string[] = [];

  if (cat.includes('DC-DC')) {
    const fn = cleanAttrValue(attrs['Function']) || nameAndDesc.match(/升降压|升压|降压/)?.[0] || cat;
    // 若原芯片耐压 >= 30V（如 60V LMR51610），补充高压降压词以确保同时召回高耐压低价国产芯片
    const vRange = parseVoltageSpecRange(cleanAttrValue(attrs['Voltage - Supply']) || nameAndDesc);
    if ((vRange.maxV ?? 0) >= 30) {
      queries.push(`${fn} 40V`);
      queries.push(`${fn} 60V`);
    }
    queries.push(`${fn} 同步`);
  } else if (cat.includes('线性稳压') || cat.includes('LDO')) {
    const vout = cleanAttrValue(attrs['Output Voltage'])?.match(/^\d+(?:\.\d+)?V$/)?.[0];
    queries.push(vout ? `LDO ${vout}` : cat);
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

class InvalidSearchResponse extends Error {}

function lookupIssue(err: unknown): LiveLookupIssue {
  if (err instanceof InvalidSearchResponse || err instanceof SyntaxError) return 'invalid_response';
  const message = String(err instanceof Error ? err.message : err);
  return /permission|外部交互|无权限|未授权|disabled|sys_clienturl/i.test(message)
    ? 'permission' : 'request_failed';
}

async function requestProductList(
  requester: JsonPostRequester,
  payload: Record<string, unknown>,
): Promise<LcscRawProductItem[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // EDA 的请求器不一定支持 AbortSignal，避免宿主无响应时阻塞整图扫描。
    const raw = (await Promise.race([
      requester(LCSC_PRODUCT_SEARCH_URL, payload),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('商城请求超时')), 10_000);
      }),
    ])) as { code?: unknown; result?: { productList?: unknown } };
    const list = raw?.result?.productList;
    if (numericField(raw?.code) !== 200 || !Array.isArray(list)) throw new InvalidSearchResponse();
    const items = list.filter((item): item is LcscRawProductItem =>
      item !== null && typeof item === 'object' && Boolean(supplierCode(item)),
    );
    if (list.length && !items.length) throw new InvalidSearchResponse();
    return items;
  } finally {
    clearTimeout(timer);
  }
}

async function callLcscSearchApi(
  requester: JsonPostRequester,
  payload: Record<string, unknown>,
): Promise<LcscRawProductItem[]> {
  let cache = searchCaches.get(requester);
  if (!cache) {
    cache = new Map();
    searchCaches.set(requester, cache);
  }
  const key = JSON.stringify(payload);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.result;
  if (cache.size >= SEARCH_CACHE_LIMIT) cache.delete(cache.keys().next().value!);

  const result = requestProductList(requester, payload);
  cache.set(key, { expires: Date.now() + SEARCH_CACHE_TTL_MS, result });
  let keep = false;
  try {
    const list = await result;
    keep = list.length > 0;
    return list;
  } finally {
    if (!keep && cache.get(key)?.result === result) cache.delete(key);
  }
}

function queryKey(comp: SchematicComponentInstance): string {
  return (cleanAttrValue(comp.lcscId) || cleanAttrValue(comp.partName) || '').toUpperCase();
}

export async function lookupLiveLcscChipAndPeers(
  comp: SchematicComponentInstance,
  requester: JsonPostRequester = defaultNodeRequester,
  maxPeers = 10,
): Promise<LiveChipLookupBundle> {
  const query = queryKey(comp);
  if (!query || query === 'UNKNOWN_PART') return { peerCandidates: [], lookupIssue: 'no_exact_match' };

  let list: LcscRawProductItem[];
  try {
    list = await callLcscSearchApi(requester, { keyword: query, currPage: 1, pageSize: 10 });
  } catch (err) {
    const issue = lookupIssue(err);
    return { peerCandidates: [], lookupIssue: issue, externalPermissionBlocked: issue === 'permission' };
  }

  // 首条搜索结果可能是相似型号、另一种输出电压或不同封装。只接受唯一确定的商品编号。
  const byCode = Boolean(cleanAttrValue(comp.lcscId)) || /^C\d{3,10}$/.test(query);
  const matches = list.filter((item) =>
    byCode ? supplierCode(item) === query : manufacturerPart(item)?.toUpperCase() === query,
  );
  if (!matches.length) return { peerCandidates: [], lookupIssue: 'no_exact_match' };
  if (new Set(matches.map(supplierCode)).size !== 1) {
    return { peerCandidates: [], lookupIssue: 'ambiguous_match' };
  }

  const src = matches[0];
  const catalogId = wholeCount(src.catalogId);
  const groupKey = 'live_cat_' + (catalogId || 'unknown');
  const sourceProfile = convertLcscProductToProfile(src, groupKey);
  if (!sourceProfile) return { peerCandidates: [], lookupIssue: 'invalid_response' };
  if (!catalogId || maxPeers <= 0) return { sourceProfile, peerCandidates: [] };

  let issue: LiveLookupIssue | undefined;
  const peerObservations = new Map<string, PartSpecProfile>();
  const srcIsModule = /模块/.test((src.name || '') + sourceProfile.mpn);
  for (const keyword of buildPeerKeywords(src)) {
    let peers: LcscRawProductItem[];
    try {
      peers = await callLcscSearchApi(requester, { keyword, catalogId, currPage: 1, pageSize: 25 });
    } catch (err) {
      issue = lookupIssue(err);
      if (issue === 'permission') break;
      continue;
    }
    for (const item of peers) {
      const code = supplierCode(item);
      if (wholeCount(item.catalogId) !== catalogId || code === sourceProfile.lcscId || peerObservations.has(code)) continue;
      if (!srcIsModule && /模块|K78\d{2}/i.test((item.name || '') + (item.model || ''))) continue;
      const peer = convertLcscProductToProfile(item, groupKey);
      if (!peer || peer.mpn.toUpperCase() === sourceProfile.mpn.toUpperCase()) continue;
      peerObservations.set(code, peer);
    }
  }

  const peerCandidates = [...peerObservations.values()]
    .filter((p) => (p.stockCount ?? 0) > 0 && p.unitPriceRmb > 0)
    .sort((a, b) => {
      const aFree = a.smtTier === 'basic' || a.smtTier === 'preferred' ? 0 : 1;
      const bFree = b.smtTier === 'basic' || b.smtTier === 'preferred' ? 0 : 1;
      return aFree - bFree || a.unitPriceRmb - b.unitPriceRmb || a.lcscId.localeCompare(b.lcscId);
    })
    .slice(0, maxPeers);

  return { sourceProfile, peerCandidates, peerObservations, lookupIssue: issue, externalPermissionBlocked: issue === 'permission' };
}

export async function fetchLiveBundlesForComponents(
  components: SchematicComponentInstance[],
  requester: JsonPostRequester = defaultNodeRequester,
  onlyChips = true,
): Promise<{
  bundlesByGroupKey: Map<string, LiveChipLookupBundle>;
  issuesByGroupKey: Map<string, LiveLookupIssue>;
  externalPermissionBlocked: boolean;
}> {
  const bundlesByGroupKey = new Map<string, LiveChipLookupBundle>();
  const issuesByGroupKey = new Map<string, LiveLookupIssue>();
  let externalPermissionBlocked = false;

  const uniqueTargets = new Map<string, SchematicComponentInstance>();
  for (const comp of components) {
    if (onlyChips && !isChipOrPowerSemiconductor(comp)) {
      continue;
    }
    const key = queryKey(comp);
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
      if (bundle.lookupIssue) issuesByGroupKey.set(key, bundle.lookupIssue);
      if (bundle.externalPermissionBlocked) {
        externalPermissionBlocked = true;
      }
      if (bundle.sourceProfile || bundle.peerCandidates.length > 0) {
        bundlesByGroupKey.set(key, bundle);
      }
    }
  }

  return { bundlesByGroupKey, issuesByGroupKey, externalPermissionBlocked };
}
