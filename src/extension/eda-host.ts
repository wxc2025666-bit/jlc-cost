/** 嘉立创 EDA 画布、系统库与商城适配。导入模块不访问宿主，不注册事件。 */
import { enrichCrossComponentContext, inferSingleComponentContext } from '../core/circuit-context';
import {
  cleanAttrValue,
  convertLcscProductToProfile,
  defaultNodeRequester,
  fetchLiveBundlesForComponents,
  JsonPostRequester,
  LiveChipLookupBundle,
  LiveLookupIssue,
  normalizeLcscSmtTier,
} from '../core/live-lcsc-client';
import { PartSpecProfile, PinNetConnection, SchematicComponentInstance } from '../core/types';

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

export interface EdaHostBridge {
  sch_ManufactureData?: {
    getNetlistFile?: (type: 'JLCEDA') => Promise<Blob | undefined>;
  };
  sch_Netlist?: {
    getNetlist?: (type: 'JLCEDA') => Promise<string>;
  };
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
  getState_AddIntoBom?: () => boolean;
  getState_ComponentType?: () => string;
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
  getState_NoConnected?: () => boolean;
  pinNumber?: string;
  pinName?: string;
  name?: string;
  net?: string;
  netName?: string;
  getState_Net?: () => string;
  getState_PinName?: () => string;
  getState_PinNumber?: () => string;
}

export function getEdaHost(): EdaHostBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { eda?: EdaHostBridge; parent?: { eda?: EdaHostBridge } };
  try {
    return w.eda ?? w.parent?.eda;
  } catch {
    // 独立预览在跨域 iframe 中可能无权读取父窗口。
    return undefined;
  }
}

function selectedIds(list: EdaPrimitiveObj[]): string[] {
  return [...new Set(list.map((p) => p.getState_PrimitiveId?.()).filter((x): x is string => Boolean(x)))].sort();
}

/** 轮询时只读取选择集，不逐帧请求引脚或商城。 */
export async function selectionSignature(): Promise<string> {
  const list = await getEdaHost()?.sch_SelectControl?.getAllSelectedPrimitives?.();
  return Array.isArray(list) ? selectedIds(list).join(',') : '';
}

export async function locatePrimitive(id: string): Promise<void> {
  const selection = getEdaHost()?.sch_SelectControl;
  if (!id.trim() || !selection?.doSelectPrimitives) throw new Error('请打开原理图图页后再定位器件');
  if (await selection.doSelectPrimitives([id]) === false) throw new Error('当前图页未找到该器件，请重新扫描');
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

// 部分客户端的 Pin 对象仅提供脚号与名称。使用一次只读网表补全，按位号和脚号关联。
// 同一位号、脚号出现不同网络时保持未知，不取最后一条。
async function readNetlist(host: EdaHostBridge): Promise<Map<string, string>> {
  const lookup = new Map<string, string>();
  try {
    const file = await host.sch_ManufactureData?.getNetlistFile?.('JLCEDA');
    const text = (await file?.text()) || await host.sch_Netlist?.getNetlist?.('JLCEDA');
    if (!text) return lookup;
    const { components } = JSON.parse(text.replace(/^\uFEFF/, ''));
    for (const [key, raw] of Object.entries(object(components))) {
      const comp = object(raw);
      const des = cleanAttrValue(comp.designator) ?? cleanAttrValue(object(comp.props).Designator)
        ?? cleanAttrValue(object(comp.attributes).Designator) ?? (Array.isArray(components) ? undefined : key);
      if (!des) continue;
      for (const [pinKey, value] of Object.entries(object(comp.pins))) {
        const pin = object(value);
        const num = pin.pinNumber ?? pin.number ?? (Array.isArray(comp.pins) ? undefined : pinKey);
        const net = cleanAttrValue(pin.net) ?? cleanAttrValue(pin.netName) ?? cleanAttrValue(value);
        if (num === undefined || !net) continue;
        const id = des + ':' + num;
        lookup.set(id, lookup.has(id) && lookup.get(id) !== net ? '' : net);
      }
    }
  } catch {
    // 生成网表可能因图页未完成而失败，保留直接从引脚读取的网络。
  }
  return lookup;
}

async function readPart(
  host: EdaHostBridge, prim: EdaPrimitiveObj, netlist: Map<string, string>,
): Promise<SchematicComponentInstance | undefined> {
  const primitiveId = prim.getState_PrimitiveId?.();
  const designator = cleanAttrValue(prim.getState_Designator?.());
  const props = prim.getState_OtherProperty?.() ?? {};
  if (!primitiveId || !designator || (prim.getState_ComponentType?.() ?? 'part') !== 'part' ||
      prim.getState_AddIntoBom?.() === false || /^(no|false|0|否)$/i.test(String(props['Add into BOM']))) {
    return undefined;
  }

  const value = cleanAttrValue(props.Value);
  const partName = cleanAttrValue(prim.getState_ManufacturerId?.()) ?? cleanAttrValue(props['Manufacturer Part'])
    ?? cleanAttrValue(prim.getState_Name?.()) ?? value ?? cleanAttrValue(props['LCSC Part Name']) ?? 'UNKNOWN_PART';
  const supplier = (cleanAttrValue(prim.getState_SupplierId?.()) ?? cleanAttrValue(props['Supplier Part'])
    ?? cleanAttrValue(props['LCSC Part']) ?? '').toUpperCase();
  const fp = prim.getState_Footprint?.();
  const footprint = cleanAttrValue(props['Supplier Footprint']) ?? cleanAttrValue(props['Origin Footprint'])
    ?? cleanAttrValue(fp) ?? cleanAttrValue(object(fp).name) ?? cleanAttrValue(object(fp).title);
  const tier = normalizeLcscSmtTier(String(props['JLCPCB Part Class'] ?? props['LCSC Part Class'] ?? ''));
  const pins: PinNetConnection[] = [];
  try {
    const raw = await host.sch_PrimitiveComponent?.getAllPinsByPrimitiveId?.(primitiveId);
    for (const p of raw ?? []) {
      if (p.getState_NoConnected?.()) continue;
      const pinNumber = String(p.pinNumber ?? p.getState_PinNumber?.() ?? '').trim();
      const pinName = String(p.pinName ?? p.getState_PinName?.() ?? p.name ?? '').trim();
      const netName = cleanAttrValue(p.net) ?? cleanAttrValue(p.netName) ?? cleanAttrValue(p.getState_Net?.())
        ?? netlist.get(designator + ':' + pinNumber);
      if (netName) pins.push({ pinNumber, pinName, netName });
    }
  } catch {
    // 部分自定义符号不开放引脚查询，留在 BOM 中供手工校核。
  }
  const context = inferSingleComponentContext(partName, pins);
  if (!pins.length) context.evidenceNotes.push('未读取到引脚网络，需手动核对电源及驱动电平');
  return {
    primitiveId, designator, partName, pins, context, value, footprint, sheetName: 'ActiveSheet',
    manufacturer: cleanAttrValue(prim.getState_Manufacturer?.()) ?? cleanAttrValue(props.Manufacturer),
    lcscId: /^C\d{3,10}$/.test(supplier) ? supplier : undefined,
    declaredSmtTier: tier === 'unknown' ? undefined : tier,
  };
}

export async function readCanvas(selected: boolean): Promise<SchematicComponentInstance[]> {
  const host = getEdaHost();
  if (!host?.sch_PrimitiveComponent?.getAll) throw new Error('请先在嘉立创 EDA 中打开原理图图页');
  const selection = selected ? await host.sch_SelectControl?.getAllSelectedPrimitives?.() : [];
  const ids = new Set(selectedIds(selection ?? []));
  if (selected && !ids.size) throw new Error('请先在原理图中选中一个或多个器件');

  const all = await host.sch_PrimitiveComponent.getAll('part');
  const nets = await readNetlist(host);
  const instances: SchematicComponentInstance[] = [];
  // 分批读取，在大图页中限制同时发往宿主的请求数。
  for (let i = 0; i < all.length; i += 8) {
    const batch = await Promise.all(all.slice(i, i + 8).map((p) => readPart(host, p, nets)));
    for (const inst of batch) if (inst) instances.push(inst);
  }
  enrichCrossComponentContext(instances);
  const targets = selected ? instances.filter((item) => ids.has(item.primitiveId)) : instances;
  if (!targets.length) throw new Error(selected ? '所选图元不含可计入 BOM 的器件' : '当前图页未找到可计入 BOM 的器件');
  return targets;
}

type Library = NonNullable<EdaHostBridge['lib_Device']>;

function validCode(code: string): boolean {
  return /^C\d{3,10}$/.test(code) && !/^C99\d{7,}$/.test(code);
}

/** 统一处理单对象、数组和按编号索引的查询响应，最终仍以器件自身字段复核身份。 */
function devices(raw: unknown): EdaDeviceSearchItem[] {
  const rows = Array.isArray(raw) ? raw : object(raw).uuid ? [raw] : Object.values(object(raw)).flat();
  return rows.filter((v): v is EdaDeviceSearchItem => Boolean(cleanAttrValue(object(v).uuid)));
}

function field(d: EdaDeviceSearchItem, name: 'manufacturerId' | 'supplierId'): string | undefined {
  const key = name === 'manufacturerId' ? 'Manufacturer Part' : 'Supplier Part';
  const direct = cleanAttrValue(d[name])?.toUpperCase();
  const prop = cleanAttrValue(d.otherProperty?.[key])?.toUpperCase();
  if (direct && prop && direct !== prop) return undefined;
  return direct ?? prop;
}

async function findUniqueDevice(
  lib: Library, code: string | undefined, mpn: string | undefined,
): Promise<EdaDeviceSearchItem | undefined> {
  if ((!code && !mpn) || (code && !validCode(code))) return undefined;
  const requests: Array<() => Promise<unknown>> = [];
  if (code && lib.getByLcscIds) requests.push(() => lib.getByLcscIds!(code, undefined, true));
  if (lib.searchByProperties) {
    requests.push(() => lib.searchByProperties!(code ? { supplierId: code } : { manufacturerId: mpn! }));
  }
  if (lib.search) requests.push(() => lib.search!(code ?? mpn!, undefined, undefined, 2, 15, 1));

  for (const request of requests) {
    let rows: EdaDeviceSearchItem[];
    try {
      rows = devices(await request());
    } catch {
      continue; // 客户端版本或库权限不同，尝试下一个只读检索入口。
    }
    const matches = rows.filter((d) => {
      const c = field(d, 'supplierId');
      const model = field(d, 'manufacturerId');
      return c && validCode(c) && model && model !== c && (!code || code === c) && (!mpn || mpn === model);
    });
    if (!matches.length) continue;
    const ids = new Set(matches.map((d) => [d.uuid, field(d, 'supplierId'), field(d, 'manufacturerId')].join('|')));
    return ids.size === 1 ? matches[0] : undefined;
  }
  return undefined;
}

export async function placePart(lcscId: string, mpn: string): Promise<void> {
  const host = getEdaHost();
  if (!host?.lib_Device || !host.sch_PrimitiveComponent?.placeComponentWithMouse) {
    throw new Error('请打开嘉立创 EDA 原理图后再放置');
  }
  const code = lcscId.trim().toUpperCase();
  const model = cleanAttrValue(mpn)?.toUpperCase();
  if (!validCode(code) || !model || code === model) throw new Error('缺少有效的 C 编号或制造商型号，已取消放置');
  const exact = await findUniqueDevice(host.lib_Device, code, model);
  if (!exact) throw new Error('综合库未找到 C 编号和制造商型号均一致的唯一器件，已取消放置');
  if (!await host.sch_PrimitiveComponent.placeComponentWithMouse(exact)) {
    throw new Error('未进入放置状态，请检查当前原理图图页');
  }
}

function classificationKey(raw: unknown): string | undefined {
  if (Array.isArray(raw)) return raw.length && raw.every((x) => cleanAttrValue(x)) ? raw.join('/') : undefined;
  const cls = object(raw);
  return cleanAttrValue(cls.secondaryClassificationUuid);
}

function libraryProfile(d: EdaDeviceSearchItem): PartSpecProfile | undefined {
  const code = field(d, 'supplierId');
  const model = field(d, 'manufacturerId');
  if (!code || !model || code === model) return undefined;
  const attributes: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.otherProperty ?? {})) {
    if (v != null) attributes[k] = String(v);
  }
  const profile = convertLcscProductToProfile({
    code, model, brandName: d.manufacturer, standard: d.footprint?.name ?? d.footprintName,
    catalogName: Array.isArray(d.classification) ? d.classification.join('/') : undefined,
    device_info: { attributes, description: d.description },
  }, 'eda_lib_peer_group');
  if (!profile) return undefined;
  // 综合库只提供规格。空阶梯使 getTierPrice 返回 undefined，绝不将未报价当作免费。
  return { ...profile, isLiveFromLcsc: false, priceTiers: [], schematicChangeGuide: '综合库仅提供规格，请另行确认报价与现货' };
}

async function libraryLookup(lib: Library, inst: SchematicComponentInstance): Promise<LiveChipLookupBundle | undefined> {
  const name = cleanAttrValue(inst.partName)?.toUpperCase();
  const code = inst.lcscId?.trim().toUpperCase() || (name && validCode(name) ? name : undefined);
  const model = name === code || name === 'UNKNOWN_PART' ? undefined : name;
  const device = await findUniqueDevice(lib, code, model);
  if (!device) return undefined;
  const sourceProfile = libraryProfile(device);
  if (!sourceProfile) return undefined;
  const result: LiveChipLookupBundle = { sourceProfile, peerCandidates: [], externalPermissionBlocked: true };
  const cls = classificationKey(device.classification);
  if (!cls || !lib.search) return result;

  const keyword = cleanAttrValue(device.otherProperty?.Function) ?? cleanAttrValue(device.otherProperty?.Type) ?? '';
  try {
    const rows = devices(await lib.search(keyword, undefined, device.classification, 2, 15, 1));
    const seen = new Set([sourceProfile.lcscId]);
    for (const row of rows) {
      if (classificationKey(row.classification) !== cls) continue;
      const peer = libraryProfile(row);
      if (!peer || seen.has(peer.lcscId) || peer.mpn === sourceProfile.mpn) continue;
      seen.add(peer.lcscId);
      result.peerCandidates.push(peer);
      if (result.peerCandidates.length === 10) break;
    }
  } catch {
    // 同类检索失败时仍保留已匹配的原件规格。
  }
  return result;
}

const requesters = new WeakMap<EdaHostBridge, JsonPostRequester>();

function panelRequester(host?: EdaHostBridge): JsonPostRequester {
  if (!host) return defaultNodeRequester;
  const existing = requesters.get(host);
  if (existing) return existing;
  const request: JsonPostRequester = async (url, body) => {
    const resp = await host.sys_ClientUrl?.request?.(url, 'POST', JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json' },
    });
    if (!resp || resp.status === 403) throw new Error('外部交互权限不可用');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    return resp.json();
  };
  requesters.set(host, request);
  return request;
}

const issueText: Record<LiveLookupIssue, string> = {
  permission: '商城外部交互权限受限',
  no_exact_match: '商城未精确匹配',
  ambiguous_match: '商城匹配不唯一',
  request_failed: '商城请求失败',
  invalid_response: '商城响应格式异常',
};

export async function lookupForPanel(instances: SchematicComponentInstance[]): Promise<{
  bundles: Map<string, LiveChipLookupBundle>;
  notices: string[];
}> {
  const host = getEdaHost();
  const { bundlesByGroupKey: bundles, issuesByGroupKey: issues } = await fetchLiveBundlesForComponents(
    instances, panelRequester(host), false,
  );
  const notices: string[] = [];
  const counts = new Map<LiveLookupIssue, number>();
  const targets = new Map(instances.map((inst) => [(inst.lcscId || inst.partName).trim().toUpperCase(), inst]));
  let fallbackCount = 0;
  for (const [key, issue] of issues) {
    counts.set(issue, (counts.get(issue) ?? 0) + 1);
    const inst = targets.get(key);
    // 只回退未命中的受限项，保留成功报价和同类检索部分失败时已经查到的原件。
    if (!host?.lib_Device || !inst || issue !== 'permission' || bundles.has(key)) continue;
    const fallback = await libraryLookup(host.lib_Device, inst);
    if (fallback) {
      bundles.set(key, fallback);
      fallbackCount++;
    }
  }
  for (const [issue, count] of counts) notices.push(issueText[issue] + '（' + count + ' 项）');
  if (fallbackCount) notices.push('综合库补充了 ' + fallbackCount + ' 项规格，未提供实时报价与库存');
  return { bundles, notices };
}
