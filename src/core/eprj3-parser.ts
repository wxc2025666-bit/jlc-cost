/**
 * 嘉立创 EDA 专业版 V3 (.eprj3) 纯文本离线工程解析器
 *
 * 严格遵循嘉立创 EDA V4.1+ 官方格式规范：
 * 1. 每行格式为 `outerJson||innerJson|`（LF 换行），支持单文件多 DOCHEAD 文档流与多文件工程目录；
 * 2. 完整实现最终一致性重放：同 (type, id) 取最大 ticket，`||""|` 与 `DELETE_DOC` 正确执行删除；
 * 3. 跨文档联动解析 `SCH_PAGE`、`SYMBOL`、`DEVICE`、`FOOTPRINT` 与 `PCB (PAD_NET)`；
 * 4. 通过符号引脚几何变换 + 导线组 (`WIRE` + `LINE` + `ATTR[key="NET"]`) + 网络标识 (`NETFLAG`) 还原引脚级网表连接。
 */

import * as fs from 'fs';
import * as path from 'path';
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
  let line = rawLine.trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) {
    return null;
  }
  // 剥离行尾结束符 `|`
  if (line.endsWith('|')) {
    line = line.slice(0, -1);
  }
  const sepIdx = line.indexOf('||');
  if (sepIdx === -1) {
    return null;
  }

  const outerStr = line.slice(0, sepIdx).trim();
  const innerStr = line.slice(sepIdx + 2).trim();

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
    if (parsedInner && typeof parsedInner === 'object') {
      return { outer, inner: parsedInner as Record<string, unknown> };
    }
    return { outer, inner: null };
  } catch {
    return null;
  }
}

/**
 * 将一段包含一个或多个 DOCHEAD 的 V3 文本流重放为最终一致性文档数组
 */
export function parseV3StreamContent(content: string): ParsedV3Document[] {
  const docs: ParsedV3Document[] = [];
  let currentDoc: ParsedV3Document | null = null;
  let seq = 0;

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const rec = parseV3RecordLine(rawLine);
    if (!rec) {
      continue;
    }
    seq += 1;
    const { outer, inner } = rec;

    if (outer.type === 'DOCHEAD' && inner && typeof inner === 'object') {
      const docType = String(inner.docType || 'UNKNOWN');
      const uuid = String(inner.uuid || `doc_${seq}`);
      const client = String(inner.client || '0000000000000000');
      currentDoc = {
        docType,
        uuid,
        client,
        deleted: false,
        atoms: new Map<string, AliveAtomRecord>(),
      };
      docs.push(currentDoc);
      continue;
    }

    if (!currentDoc) {
      continue;
    }

    if (outer.type === 'DELETE_DOC') {
      currentDoc.deleted = true;
      continue;
    }

    const atomId = outer.id !== undefined ? String(outer.id) : outer.type;
    const compositeKey = `${outer.type}::${atomId}`;
    const ticket = typeof outer.ticket === 'number' ? outer.ticket : seq;
    const existing = currentDoc.atoms.get(compositeKey);

    // 最终一致性：仅当新记录 ticket >= 既有记录 ticket 时才覆盖或删除
    if (existing && ticket < existing.ticket) {
      continue;
    }

    if (inner === '' || inner === null) {
      currentDoc.atoms.delete(compositeKey);
    } else {
      currentDoc.atoms.set(compositeKey, {
        type: outer.type,
        id: atomId,
        ticket,
        order: seq,
        data: inner,
      });
    }
  }

  return docs.filter((d) => !d.deleted);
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

/** 判断点 (px, py) 是否落在线段 (x1, y1)-(x2, y2) 上（允许 1.0 单位即 10mil 吸附容差） */
function isPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tolerance = 1.0,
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
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return [targetPath];
  }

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
          try {
            const fd = fs.openSync(fullPath, 'r');
            const buf = Buffer.alloc(256);
            const bytesRead = fs.readSync(fd, buf, 0, 256, 0);
            fs.closeSync(fd);
            const headStr = buf.subarray(0, bytesRead).toString('utf8');
            if (headStr.includes('"DOCHEAD"') && headStr.includes('||')) {
              results.push(fullPath);
            }
          } catch {
            // 忽略无法读取的文件
          }
        }
      }
    }
  };

  walk(targetPath);
  return results.sort();
}

/**
 * 解析完整的 .eprj3 工程目录（或单个 .esch2 文件），输出所有有效 BOM 器件及引脚电路上下文
 */
export function parseEprj3Project(projectPath: string): ParsedEprj3Project {
  if (!fs.existsSync(projectPath)) {
    throw new Error(`工程路径不存在: ${projectPath}`);
  }

  const files = collectProjectFiles(projectPath);
  const allDocs: ParsedV3Document[] = [];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const parsedDocs = parseV3StreamContent(content);
    allDocs.push(...parsedDocs);
  }

  // 1. 建立 SYMBOL / DEVICE / FOOTPRINT 跨文档索引（同 uuid 后出现的增量合并）
  const symbolMap = new Map<string, ParsedSymbolDoc>();
  const deviceMap = new Map<string, ParsedDeviceDoc>();
  const footprintTitleMap = new Map<string, string>();
  // PCB 侧 PAD_NET 兜底映射：key = `${designator}::${padNum}` -> netName
  const pcbPadNetMap = new Map<string, string>();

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
            x: Number(atom.data.x || 0),
            y: Number(atom.data.y || 0),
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
          const pId = String(atom.data.parentId || '');
          const des = compIdToDesignator.get(pId);
          const padNum = String(atom.data.padNumber ?? atom.data.number ?? '');
          const net = String(atom.data.net ?? '');
          if (des && padNum && net) {
            pcbPadNetMap.set(`${des}::${padNum}`, net);
          }
        }
      }
    }
  }

  // 2. 遍历所有 SCH_PAGE 原理图页，提取导线网络与实体元器件
  const extractedComponents: SchematicComponentInstance[] = [];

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
      wireId: string;
      netName: string;
      segments: Array<{ startX: number; startY: number; endX: number; endY: number }>;
    }
    const wireGroups = new Map<string, WireSegmentGroup>();
    for (const atom of doc.atoms.values()) {
      if (atom.type === 'WIRE') {
        const wAttrs = attrsByParent.get(atom.id) || {};
        wireGroups.set(atom.id, {
          wireId: atom.id,
          netName: wAttrs['NET'] || '',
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
            startY: Number(atom.data.startY || 0),
            endX: Number(atom.data.endX || 0),
            endY: Number(atom.data.endY || 0),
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
      const cy = Number(atom.data.y || 0);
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

    // 给定画布上的一个测试点列表，查找连接的导线网络名
    const findConnectedNetName = (pts: Array<{ x: number; y: number }>): string => {
      for (const wg of wireGroups.values()) {
        if (!wg.netName) {
          continue;
        }
        for (const seg of wg.segments) {
          for (const pt of pts) {
            if (isPointOnSegment(pt.x, pt.y, seg.startX, seg.startY, seg.endX, seg.endY)) {
              return wg.netName;
            }
          }
        }
      }
      return '';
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
      if ((cAttrs['Add into BOM'] || '').toLowerCase() === 'no') {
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
      const cy = Number(atom.data.y || 0);
      const rot = Number(atom.data.rotation || 0);
      const mir = Boolean(atom.data.isMirror);

      const pinConnections: PinNetConnection[] = [];
      if (symDoc && symDoc.pins.length > 0) {
        for (const p of symDoc.pins) {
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

          let connectedNet = findConnectedNetName(candidateTips);
          if (!connectedNet) {
            connectedNet = pcbPadNetMap.get(`${designator}::${p.pinNumber}`) || '';
          }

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
      if (pinConnections.length === 0 && pcbPadNetMap.size > 0) {
        const prefix = `${designator}::`;
        for (const [k, net] of pcbPadNetMap.entries()) {
          if (k.startsWith(prefix)) {
            const padNum = k.slice(prefix.length);
            pinConnections.push({
              pinNumber: padNum,
              pinName: padNum,
              netName: net,
            });
          }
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

  const baseName = path.basename(path.resolve(projectPath)).replace(/\.eprj3$/i, '');

  return {
    projectName: baseName,
    projectPath: path.resolve(projectPath),
    scannedFiles: files,
    documentCount: allDocs.length,
    components: extractedComponents,
  };
}
