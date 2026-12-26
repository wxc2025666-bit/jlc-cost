/**
 * 嘉立创 EDA 专业版 V3 (.eprj3) 纯文本离线工程解析器
 *
 * 嘉立创 EDA V4.1+ 项目静态快照读取：
 * 1. 每行格式为 `outerJson||innerJson|`（LF 换行），支持单文件多 DOCHEAD 文档流与多文件工程目录；
 * 2. 跨文件重放 (type, id) 的 ticket 与 client，保留删除版本，支持 DELETE_DOC 撤销；
 * 3. 跨文档联动解析 `SCH_PAGE`、`SYMBOL`、`DEVICE`、`FOOTPRINT` 与 `PCB (PAD_NET)`；
 * 4. 通过符号引脚几何变换 + 导线组 (`WIRE` + `LINE` + `ATTR[key="NET"]`) + 网络标识 (`NETFLAG`) 还原引脚级网表连接。
 */

import {
  enrichCrossComponentContext,
  inferSingleComponentContext,
} from './circuit-context';
import {
  PinNetConnection,
  SchematicComponentInstance,
  SmtLibraryTier,
} from './types';

/** V3 日志单行外层元数据 */
interface V3OuterRecord {
  type: string;
  id?: string;
  ticket?: number;
}

/** 经最终一致性合并后的存活记录 */
interface AliveAtomRecord {
  type: string;
  id: string;
  ticket: number;
  order: number;
  data: Record<string, unknown>;
}

/** 解析后的单个逻辑文档块 */
interface ParsedV3Document {
  docType: string;
  uuid: string;
  client: string;
  deleted: boolean;
  atoms: Map<string, AliveAtomRecord>;
}

/** 符号库引脚模板 */
interface SymbolPinTemplate {
  id: string;
  partId: string;
  x: number;
  y: number;
  length: number;
  rotation: number;
  pinName: string;
  pinNumber: string;
}

/** 解析后的符号文档摘要 */
interface ParsedSymbolDoc {
  uuid: string;
  title: string;
  /** 2=普通元件, 18=网络标识(NETFLAG), 19=网络端口, 20=图纸符号, 21=无电气符号 */
  symbolDocType: number;
  pins: SymbolPinTemplate[];
}

/** 解析后的器件库文档摘要 */
interface ParsedDeviceDoc {
  uuid: string;
  title: string;
  attributes: Record<string, string>;
}

/** 解析后的整个 .eprj3 工程结果 */
export interface ParsedEprj3Project {
  projectName: string;
  projectPath: string;
  scannedFiles: string[];
  documentCount: number;
  components: SchematicComponentInstance[];
}

/** 支持扫描的文本源文件扩展名（兼容 .eprj3 目录下的各类拆分文件） */
const EPRJ3_TEXT_EXTENSIONS = new Set([
  '.esch2',
  '.esym2',
  '.edev2',
  '.efoo2',
  '.epcb2',
  '.eprj3',
  '.log',
  '.txt',
]);

/**
 * 解析单行 V3 记录：`{"type":"...","ticket":1,"id":"..."}||{...}|`
 */
export function parseV3RecordLine(rawLine: string): {
  outer: V3OuterRecord;
  inner: Record<string, unknown> | '' | null;
} | null {
  const line = rawLine.trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) {
    return null;
  }
  const sepIdx = line.indexOf('||');
  if (sepIdx === -1) {
    return null;
  }

  const outerStr = line.slice(0, sepIdx).trim();
  // 最后一条删除记录可能省略结束符。仅从载荷剥离终止的 |，保留分隔符本身。
  const innerStr = line.slice(sepIdx + 2).replace(/\|$/, '').trim();

  try {
    const outer = JSON.parse(outerStr) as V3OuterRecord;
    if (!outer || typeof outer.type !== 'string') {
      return null;
    }
    if (innerStr === '""' || innerStr === '') {
      return { outer, inner: '' };
    }
    const parsedInner = JSON.parse(innerStr);
    if (parsedInner === '') {
      return { outer, inner: '' };
    }
    if (parsedInner && typeof parsedInner === 'object' && !Array.isArray(parsedInner)) {
      return { outer, inner: parsedInner as Record<string, unknown> };
    }
    return null; // 损坏的记录不可视为合法删除指令
  } catch {
    return null;
  }
}

/** 公开的单文件入口与工程目录共用同一套重放逻辑。 */
export function parseV3StreamContent(content: string): ParsedV3Document[] {
  return replayV3Streams([content]);
}

interface DocumentReplay {
  doc: ParsedV3Document;
  versions: Map<string, { ticket: number; client: string }>;
}

/**
 * 同一图页或库文档可分布在多处 DOCHEAD。按 3.0 格式说明，同票号取字典序较大的 client。
 * https://github.com/easyeda/easyeda-format-skill/blob/main/skill_zh-cn/SKILL.md
 * 删除也保存版本，防止离线合并时迟到的旧记录复活已删元件。
 */
function replayV3Streams(streams: Iterable<string>): ParsedV3Document[] {
  const documents = new Map<string, DocumentReplay>();
  let seq = 0;

  for (const content of streams) {
    let current: DocumentReplay | undefined;
    let client = '';
    for (const rawLine of content.split(/\r?\n/)) {
      const rec = parseV3RecordLine(rawLine);
      if (!rec) continue;
      seq += 1;
      const { outer, inner } = rec;

      if (outer.type === 'DOCHEAD') {
        current = undefined;
        if (!inner) continue;
        const docType = String(inner.docType || 'UNKNOWN');
        const uuid = String(inner.uuid || `doc_${seq}`);
        client = String(inner.client || '0000000000000000');
        const key = `${docType}::${uuid}`;
        current = documents.get(key);
        if (!current) {
          current = {
            doc: { docType, uuid, client, deleted: false, atoms: new Map() },
            versions: new Map(),
          };
          documents.set(key, current);
        }
        continue;
      }
      if (!current || inner === null) continue;

      const isDocMarker = outer.type === 'DELETE_DOC';
      const atomId = isDocMarker ? outer.type : String(outer.id ?? outer.type);
      const key = `${outer.type}::${atomId}`;
      const ticket = typeof outer.ticket === 'number' ? outer.ticket : seq;
      const prev = current.versions.get(key);
      if (prev && (ticket < prev.ticket || (ticket === prev.ticket && client < prev.client))) {
        continue;
      }
      current.versions.set(key, { ticket, client });

      if (isDocMarker) {
        current.doc.deleted = inner !== '' && (inner.isDelete === true || inner.isDelete === 1);
      } else if (inner === '') {
        current.doc.atoms.delete(key);
      } else {
        current.doc.atoms.set(key, { type: outer.type, id: atomId, ticket, order: seq, data: inner });
      }
    }
  }

  return Array.from(documents.values(), ({ doc }) => doc).filter((doc) => !doc.deleted);
}

/** 尝试安全解析 `TMSchComponent.attrs` 内的 `{uuid, name, source}` JSON 字符串 */
function parseNameUuidJson(raw: unknown): { uuid?: string; name?: string } {
  if (!raw) {
    return {};
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return {
      uuid: typeof obj.uuid === 'string' ? obj.uuid : undefined,
      name: typeof obj.name === 'string' ? obj.name : undefined,
    };
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        uuid: typeof parsed.uuid === 'string' ? parsed.uuid : undefined,
        name: typeof parsed.name === 'string' ? parsed.name : undefined,
      };
    } catch {
      return { name: raw };
    }
  }
  return {};
}

/** 将器件属性中的库类型文本归一为标准 SmtLibraryTier */
function parseSmtTierString(raw?: string): SmtLibraryTier | undefined {
  if (!raw) {
    return undefined;
  }
  const val = raw.trim().toLowerCase();
  if (val.includes('basic') || val.includes('基础')) {
    return 'basic';
  }
  if (val.includes('prefer') || val.includes('优选')) {
    return 'preferred';
  }
  if (val.includes('extend') || val.includes('扩展')) {
    return 'extended';
  }
  return undefined;
}

/** V3 PAD_NET 把元件 ID 和焊盘号编码在外层 id 的 JSON 数组中，网络名在 padNet。 */
function parsePadNet(atom: AliveAtomRecord) {
  let componentId = String(atom.data.componentId ?? atom.data.parentId ?? '');
  let padNumber = String(atom.data.padNum ?? atom.data.padNumber ?? atom.data.number ?? '');
  if (atom.id.startsWith('[')) {
    try {
      const key: unknown = JSON.parse(atom.id);
      if (Array.isArray(key) && key[0] === 'PAD_NET') {
        componentId = String(key[1] ?? '');
        padNumber = String(key[2] ?? '');
      }
    } catch {
      // 旧版非复合 id 仍可从内层字段读取。
    }
  }
  return { componentId, padNumber, netName: String(atom.data.padNet ?? atom.data.net ?? '').trim() };
}

/** 统一为 Y 轴向上的工程坐标系。未标记的旧记录与 down 使用屏幕坐标。 */
function sheetY(data: Record<string, unknown>, key = 'y'): number {
  const y = Number(data[key] ?? 0);
  return data.yAxisDirection === 'up' ? y : -y;
}

/** 仅容忍坐标舍入误差，避免距导线一个小栅格的悬空引脚被当作短接。 */
function isPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tolerance = 0.01,
): boolean {
  const minX = Math.min(x1, x2) - tolerance;
  const maxX = Math.max(x1, x2) + tolerance;
  const minY = Math.min(y1, y2) - tolerance;
  const maxY = Math.max(y1, y2) + tolerance;
  if (px < minX || px > maxX || py < minY || py > maxY) {
    return false;
  }
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return Math.hypot(px - x1, py - y1) <= tolerance;
  }
  const cross = Math.abs((px - x1) * dy - (py - y1) * dx) / Math.sqrt(lenSq);
  return cross <= tolerance;
}

/**
 * 将符号局部坐标 (lx, ly) 依据图页元件实例的 (cx, cy, rotationDeg, isMirror) 变换到图页全局坐标
 */
function transformSymbolPointToSheet(
  lx: number,
  ly: number,
  cx: number,
  cy: number,
  rotationDeg: number,
  isMirror: boolean,
): { x: number; y: number } {
  const mx = isMirror ? -lx : lx;
  const my = ly;
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = Math.round((mx * cos - my * sin + cx) * 100) / 100;
  const ry = Math.round((mx * sin + my * cos + cy) * 100) / 100;
  return { x: rx, y: ry };
}

/** 递归收集目录下所有可能是 V3 日志流的文本文件 */
function collectProjectFiles(targetPath: string): string[] {
  const fs: typeof import('fs') = require('fs');
  const path: typeof import('path') = require('path');
  const stat = fs.statSync(targetPath);
  if (stat.isFile() && !/\.eprj3$/i.test(targetPath)) return [targetPath];

  const results: string[] = [];
  const walk = (dir: string): void => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (EPRJ3_TEXT_EXTENSIONS.has(ext) || ext === '') {
          // 快速嗅探文件头是否包含 DOCHEAD
          const fd = fs.openSync(fullPath, 'r');
          try {
            const buf = Buffer.alloc(4096);
            const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
            const headStr = buf.subarray(0, bytesRead).toString('utf8');
            if (headStr.includes('"DOCHEAD"') && headStr.includes('||')) {
              results.push(fullPath);
            }
          } finally {
            fs.closeSync(fd);
          }
        }
      }
    }
  };

  if (stat.isFile()) {
    // 标准 .eprj3 是索引文件，图页位于同目录的 sch/，不能扫描其余兄弟工程。
    // 同时允许直接以 .eprj3 为扩展名的 V3 文本流。
    results.push(targetPath);
    for (const subfolder of ['sch', 'pcb']) {
      const dir = path.join(path.dirname(targetPath), subfolder);
      if (fs.existsSync(dir) && fs.lstatSync(dir).isDirectory()) walk(dir);
    }
  } else {
    walk(targetPath);
  }
  return results.sort();
}

/**
 * 解析完整的 .eprj3 工程目录（或单个 .esch2 文件），输出所有有效 BOM 器件及引脚电路上下文
 */
export function parseEprj3Project(projectPath: string): ParsedEprj3Project {
  const fs: typeof import('fs') = require('fs');
  const path: typeof import('path') = require('path');
  if (!fs.existsSync(projectPath)) {
    throw new Error(`工程路径不存在: ${projectPath}`);
  }

  const files = collectProjectFiles(projectPath);
  function* fileStreams() {
    for (const file of files) yield fs.readFileSync(file, 'utf8');
  }
  return buildProject(replayV3Streams(fileStreams()), path.resolve(projectPath), files);
}

/** 浏览器本地导入入口，只使用调用方传入的文本和文件名，不读取磁盘或请求网络。 */
export function parseEprj3Text(content: string, name: string): ParsedEprj3Project {
  return buildProject(parseV3StreamContent(content), name, [name]);
}

function buildProject(
  allDocs: ParsedV3Document[],
  projectPath: string,
  files: string[],
): ParsedEprj3Project {
  // 1. 建立 SYMBOL / DEVICE / FOOTPRINT 跨文档索引（同 uuid 后出现的增量合并）
  const symbolMap = new Map<string, ParsedSymbolDoc>();
  const deviceMap = new Map<string, ParsedDeviceDoc>();
  const footprintTitleMap = new Map<string, string>();
  // 不同 PCB 的同位号同焊盘若网络冲突，保留 null，避免最后读取的板子覆盖其他板子。
  const pcbPadNetMap = new Map<string, Map<string, string | null>>();

  for (const doc of allDocs) {
    if (doc.docType === 'FOOTPRINT') {
      const meta = doc.atoms.get('META::META');
      if (meta && typeof meta.data.title === 'string') {
        footprintTitleMap.set(doc.uuid, meta.data.title);
      }
    } else if (doc.docType === 'DEVICE') {
      const meta = doc.atoms.get('META::META');
      const attrs =
        meta && meta.data.attributes && typeof meta.data.attributes === 'object'
          ? (meta.data.attributes as Record<string, string>)
          : {};
      deviceMap.set(doc.uuid, {
        uuid: doc.uuid,
        title: meta && typeof meta.data.title === 'string' ? meta.data.title : doc.uuid,
        attributes: attrs,
      });
    } else if (doc.docType === 'SYMBOL') {
      const meta = doc.atoms.get('META::META');
      const symbolDocType = meta && typeof meta.data.docType === 'number' ? meta.data.docType : 2;
      const title = meta && typeof meta.data.title === 'string' ? meta.data.title : doc.uuid;

      // 收集符号内的 ATTR（按 parentId 归组，用于提取 PIN 的 Pin Name 与 Pin Number）
      const attrsByParent = new Map<string, Record<string, string>>();
      for (const atom of doc.atoms.values()) {
        if (atom.type === 'ATTR') {
          const pId = String(atom.data.parentId || '');
          const k = String(atom.data.key || '');
          const v = String(atom.data.value ?? '');
          if (pId && k) {
            const bag = attrsByParent.get(pId) || {};
            bag[k] = v;
            attrsByParent.set(pId, bag);
          }
        }
      }

      const pins: SymbolPinTemplate[] = [];
      for (const atom of doc.atoms.values()) {
        if (atom.type === 'PIN') {
          const pinAttrs = attrsByParent.get(atom.id) || {};
          pins.push({
            id: atom.id,
            partId: String(atom.data.partId ?? ''),
            x: Number(atom.data.x || 0),
            y: sheetY(atom.data),
            length: Number(atom.data.length || 0),
            rotation: Number(atom.data.rotation || 0),
            pinName: pinAttrs['Pin Name'] || pinAttrs['Name'] || '',
            pinNumber: pinAttrs['Pin Number'] || pinAttrs['Number'] || atom.id,
          });
        }
      }

      symbolMap.set(doc.uuid, {
        uuid: doc.uuid,
        title,
        symbolDocType,
        pins,
      });
    } else if (doc.docType === 'PCB') {
      // 提取 PCB 内的元件位号与 PAD_NET（若工程包含 PCB 可提供额外网表交叉印证）
      const compIdToDesignator = new Map<string, string>();
      for (const atom of doc.atoms.values()) {
        if (atom.type === 'ATTR' && atom.data.key === 'Designator') {
          compIdToDesignator.set(String(atom.data.parentId || ''), String(atom.data.value || ''));
        }
      }
      for (const atom of doc.atoms.values()) {
        if (atom.type === 'PAD_NET') {
          const { componentId, padNumber, netName } = parsePadNet(atom);
          const des = compIdToDesignator.get(componentId)?.trim();
          if (des && padNumber && netName) {
            const pads = pcbPadNetMap.get(des) ?? new Map<string, string | null>();
            const prev = pads.get(padNumber);
            pads.set(padNumber, prev === undefined || prev === netName ? netName : null);
            pcbPadNetMap.set(des, pads);
          }
        }
      }
    }
  }

  // 2. 遍历所有 SCH_PAGE 原理图页，提取导线网络与实体元器件
  const extractedComponents: SchematicComponentInstance[] = [];
  let wireSerial = 0;

  for (const doc of allDocs) {
    if (doc.docType !== 'SCH_PAGE') {
      continue;
    }

    const meta = doc.atoms.get('META::META');
    const sheetName = meta && typeof meta.data.title === 'string' ? meta.data.title : doc.uuid;

    // 2.1 归组本页所有 ATTR
    const attrsByParent = new Map<string, Record<string, string>>();
    for (const atom of doc.atoms.values()) {
      if (atom.type === 'ATTR') {
        const pId = String(atom.data.parentId ?? '');
        const k = String(atom.data.key ?? '');
        const v = String(atom.data.value ?? '');
        if (k) {
          const bag = attrsByParent.get(pId) || {};
          bag[k] = v;
          attrsByParent.set(pId, bag);
        }
      }
    }

    // 2.2 组装所有 WIRE 导线组及其几何线段 LINE
    interface WireSegmentGroup {
      localName: string;
      netName: string;
      segments: Array<{ startX: number; startY: number; endX: number; endY: number }>;
    }
    const wireGroups = new Map<string, WireSegmentGroup>();
    for (const atom of doc.atoms.values()) {
      if (atom.type === 'WIRE') {
        const wAttrs = attrsByParent.get(atom.id) || {};
        wireGroups.set(atom.id, {
          localName: `@未命名导线#${++wireSerial}`,
          netName: (wAttrs['NET'] || '').trim(),
          segments: [],
        });
      }
    }
    for (const atom of doc.atoms.values()) {
      if (atom.type === 'LINE') {
        const groupId = String(atom.data.lineGroup || '');
        const group = wireGroups.get(groupId);
        if (group) {
          group.segments.push({
            startX: Number(atom.data.startX || 0),
            startY: sheetY(atom.data, 'startY'),
            endX: Number(atom.data.endX || 0),
            endY: sheetY(atom.data, 'endY'),
          });
        }
      }
    }

    // 2.3 先扫描一遍网络标识符号（NETFLAG / NETPORT，如 +24V、GND、VCC_3V3），给相连但未命名的 WIRE 补全网络名
    for (const atom of doc.atoms.values()) {
      if (atom.type !== 'COMPONENT') {
        continue;
      }
      const cAttrs = attrsByParent.get(atom.id) || {};
      const inlineAttrs = (atom.data.attrs as Record<string, unknown>) || {};
      const symRef = parseNameUuidJson(inlineAttrs.SymbolName);
      const symUuid = cAttrs['Symbol'] || symRef.uuid || '';
      const symDoc = symbolMap.get(symUuid);

      const isNetFlag =
        (symDoc && (symDoc.symbolDocType === 18 || symDoc.symbolDocType === 19)) ||
        Boolean(cAttrs['Global Net Name']) ||
        Boolean(cAttrs['_NETLABEL_']);

      if (!isNetFlag) {
        continue;
      }

      const flagNetName =
        cAttrs['Global Net Name'] || cAttrs['_NETLABEL_'] || cAttrs['Name'] || symDoc?.title || '';
      if (!flagNetName) {
        continue;
      }

      const cx = Number(atom.data.x || 0);
      const cy = sheetY(atom.data);
      const rot = Number(atom.data.rotation || 0);
      const mir = Boolean(atom.data.isMirror);

      // 收集网络符号自身的触点（包含原点及符号内的 PIN 端点）
      const probePoints: Array<{ x: number; y: number }> = [{ x: cx, y: cy }];
      if (symDoc) {
        for (const p of symDoc.pins) {
          probePoints.push(transformSymbolPointToSheet(p.x, p.y, cx, cy, rot, mir));
          const rad1 = (p.rotation * Math.PI) / 180;
          probePoints.push(
            transformSymbolPointToSheet(
              p.x + p.length * Math.cos(rad1),
              p.y + p.length * Math.sin(rad1),
              cx,
              cy,
              rot,
              mir,
            ),
          );
        }
      }

      for (const wg of wireGroups.values()) {
        if (wg.netName) {
          continue;
        }
        const hit = wg.segments.some((seg) =>
          probePoints.some((pt) =>
            isPointOnSegment(pt.x, pt.y, seg.startX, seg.startY, seg.endX, seg.endY),
          ),
        );
        if (hit) {
          wg.netName = flagNetName;
        }
      }
    }

    // 只在同一个 WIRE 内共享匿名连接。先看实际引脚位置，避免较早写入的邻近线抢占它。
    const findConnectedNetName = (
      pts: Array<{ x: number; y: number }>,
      pcbNet: string | null | undefined,
    ): string => {
      const endpoints = new Set<string>();
      const crossings = new Set<string>();
      const fallback = new Set<string>();
      const [pin, ...ends] = pts;
      for (const wg of wireGroups.values()) {
        const net = wg.netName || pcbNet || wg.localName;
        for (const seg of wg.segments) {
          if (
            (pin.x === seg.startX && pin.y === seg.startY) ||
            (pin.x === seg.endX && pin.y === seg.endY)
          ) {
            endpoints.add(net);
          } else if (isPointOnSegment(pin.x, pin.y, seg.startX, seg.startY, seg.endX, seg.endY)) {
            crossings.add(net);
          } else if (!endpoints.size && !crossings.size && ends.some(({ x, y }) =>
            (x === seg.startX && y === seg.startY) || (x === seg.endX && y === seg.endY),
          )) {
            fallback.add(net);
          }
        }
      }
      const direct = endpoints.size ? endpoints : crossings;
      if (direct.size === 1) return [...direct][0];
      if (pcbNet) return pcbNet;
      return !direct.size && fallback.size === 1 ? [...fallback][0] : '';
    };

    // 2.4 提取所有真实的电路 BOM 元器件
    for (const atom of doc.atoms.values()) {
      if (atom.type !== 'COMPONENT') {
        continue;
      }

      const cAttrs = attrsByParent.get(atom.id) || {};
      // 过滤图纸图框（Title Block）与显式排除 BOM 的辅助图形
      if (cAttrs['Title Block'] !== undefined || cAttrs['Border'] !== undefined) {
        continue;
      }
      if (/^(?:no|false|0|否)$/i.test((cAttrs['Add into BOM'] || '').trim())) {
        continue;
      }

      const inlineAttrs = (atom.data.attrs as Record<string, unknown>) || {};
      const devRef = parseNameUuidJson(inlineAttrs.DeviceName);
      const symRef = parseNameUuidJson(inlineAttrs.SymbolName);
      const fpRef = parseNameUuidJson(inlineAttrs.FootprintName);

      const symUuid = cAttrs['Symbol'] || symRef.uuid || '';
      const symDoc = symbolMap.get(symUuid);
      // 过滤网络标识、端口、图页符、无电气符号、短接符
      if (symDoc && [18, 19, 20, 21, 22].includes(symDoc.symbolDocType)) {
        continue;
      }
      if (!cAttrs['Designator'] && (cAttrs['Global Net Name'] || cAttrs['_NETLABEL_'])) {
        continue;
      }

      const devUuid = cAttrs['Device'] || devRef.uuid || '';
      const devDoc = deviceMap.get(devUuid);
      const devAttrs = devDoc?.attributes || {};

      // 属性优先级：图页实例 ATTR > DEVICE 库属性 > COMPONENT 内联名称
      const designator = (cAttrs['Designator'] || devAttrs['Designator'] || '').trim();
      if (!designator) {
        continue;
      }

      const partName = (
        cAttrs['Manufacturer Part'] ||
        cAttrs['LCSC Part Name'] ||
        cAttrs['Name'] ||
        devAttrs['Manufacturer Part'] ||
        devAttrs['LCSC Part Name'] ||
        devRef.name ||
        devDoc?.title ||
        symRef.name ||
        symDoc?.title ||
        ''
      ).trim();

      const value = (cAttrs['Value'] || devAttrs['Value'] || '').trim() || undefined;
      const fpUuid = cAttrs['Footprint'] || fpRef.uuid || '';
      const footprint =
        (
          cAttrs['Origin Footprint'] ||
          fpRef.name ||
          footprintTitleMap.get(fpUuid) ||
          devAttrs['Footprint'] ||
          ''
        ).trim() || undefined;

      const rawLcsc = (
        cAttrs['Supplier Part'] ||
        cAttrs['LCSC Part'] ||
        devAttrs['Supplier Part'] ||
        devAttrs['LCSC Part'] ||
        ''
      ).trim();
      const lcscMatch = rawLcsc.match(/\b(C\d{3,10})\b/i);
      const lcscId = lcscMatch ? lcscMatch[1].toUpperCase() : undefined;

      const manufacturer =
        (cAttrs['Manufacturer'] || devAttrs['Manufacturer'] || '').trim() || undefined;

      const declaredSmtTier = parseSmtTierString(
        cAttrs['JLCPCB Part Class'] ||
          cAttrs['LCSC Part Class'] ||
          cAttrs['SMT Tier'] ||
          devAttrs['JLCPCB Part Class'] ||
          devAttrs['LCSC Part Class'],
      );

      // 2.5 还原该器件的引脚网络连接
      const cx = Number(atom.data.x || 0);
      const cy = sheetY(atom.data);
      const rot = Number(atom.data.rotation || 0);
      const mir = Boolean(atom.data.isMirror);

      const pinConnections: PinNetConnection[] = [];
      const pcbPads = pcbPadNetMap.get(designator);
      if (symDoc && symDoc.pins.length > 0) {
        for (const p of symDoc.pins) {
          if (atom.data.partId && p.partId && p.partId !== atom.data.partId) continue;
          // 兼顾 PIN (x, y) 为外侧接线端或内侧根部两种旋转约定（文件 rotation 与模型相差 +180）
          const radA = (p.rotation * Math.PI) / 180;
          const radB = ((p.rotation + 180) * Math.PI) / 180;
          const candidateTips = [
            transformSymbolPointToSheet(p.x, p.y, cx, cy, rot, mir),
            transformSymbolPointToSheet(
              p.x + p.length * Math.cos(radA),
              p.y + p.length * Math.sin(radA),
              cx,
              cy,
              rot,
              mir,
            ),
            transformSymbolPointToSheet(
              p.x + p.length * Math.cos(radB),
              p.y + p.length * Math.sin(radB),
              cx,
              cy,
              rot,
              mir,
            ),
          ];

          const connectedNet = findConnectedNetName(candidateTips, pcbPads?.get(p.pinNumber));

          if (connectedNet) {
            pinConnections.push({
              pinNumber: p.pinNumber,
              pinName: p.pinName,
              netName: connectedNet,
            });
          }
        }
      }

      // 补充：若存在 PCB PAD_NET 但没有内置局部 SYMBOL 文档（如纯外部云库引用），从 PAD_NET 补齐
      if (!symDoc?.pins.length && pcbPads) {
        for (const [padNum, net] of pcbPads) {
          if (net) pinConnections.push({ pinNumber: padNum, pinName: padNum, netName: net });
        }
      }

      const context = inferSingleComponentContext(partName || value || designator, pinConnections);

      extractedComponents.push({
        primitiveId: atom.id,
        sheetName,
        designator,
        partName: partName || value || 'UNKNOWN_PART',
        value,
        footprint,
        lcscId,
        manufacturer,
        declaredSmtTier,
        pins: pinConnections,
        context,
      });
    }
  }

  // 3. 跨器件全图信号电平追踪（例如 3.3V STM32 GPIO -> 功率 MOS 栅极）
  enrichCrossComponentContext(extractedComponents);

  const baseName = projectPath.replace(/^.*[\\/]/, '').replace(/\.(?:eprj3|esch2)$/i, '');

  return {
    projectName: baseName,
    projectPath,
    scannedFiles: files,
    documentCount: allDocs.length,
    components: extractedComponents,
  };
}
