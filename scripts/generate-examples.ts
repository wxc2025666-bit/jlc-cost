/**
 * 赛事验收测试工程生成器
 * 生成 4 组用于测试的 .eprj3 硬件原理图工程，覆盖：
 * - Case 1: 典型高价进口电源+电机驱动+串口+扩展库阻容控制板（实价与起订量核算）
 * - Case 2: 24V 工业宽压输入降压与 RS485 采集板（验证 40V 芯片推荐 vs 5.5V/16V 低压芯片与 25V 电容红灯防烧板拦截）
 * - Case 3: 3.3V STM32 单片机跨网表直驱功率 MOS 与无刷半桥板（验证 IRF540N 栅极欠压发热预警 + Pin-to-Pin 驱动/采样降本）
 * - Case 4: 电池供电漏电预警与缺失 C 编号/自定义符号边界工程（验证异常容错零幻觉）
 */

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { validateEprj3SourceWithOfficialCli } from '../src/core/lceda-cli-bridge';

/** 基于确定性种子生成标准 16 位小写十六进制 ID（保证每次生成幂等且符合 Git Diff 稳定） */
function hex16(seed: string): string {
  return crypto.createHash('md5').update(seed).digest('hex').slice(0, 16);
}

interface PinSpec {
  num: string;
  name: string;
  dx: number;
  dy: number;
  rot: number;
}

interface PlacedPartInput {
  key: string;
  designator: string;
  mpn: string;
  value?: string;
  footprint?: string;
  lcscId?: string;
  smtClass?: string;
  x: number;
  y: number;
  pins: Array<PinSpec & { net?: string }>;
}

/**
 * 构建单个完整合规的 V3 (.esch2) 记录流文本（内含 SYMBOL 定义文档与 SCH_PAGE 原理图页文档）
 */
function buildCompliantEsch2Stream(
  projectSeed: string,
  sheetTitle: string,
  parts: PlacedPartInput[],
): string {
  const clientUuid = hex16(`${projectSeed}:client`);
  const schUuid = hex16(`${projectSeed}:sch`);
  const pageUuid = hex16(`${projectSeed}:page`);

  const lines: string[] = [];
  let ticket = 1;

  const pushRecord = (
    outer: { type: string; ticket: number; id?: string },
    inner: Record<string, unknown>,
  ): void => {
    const outerObj: Record<string, unknown> = { type: outer.type, ticket: outer.ticket };
    if (outer.id !== undefined) {
      outerObj.id = outer.id;
    }
    lines.push(`${JSON.stringify(outerObj)}||${JSON.stringify(inner)}|`);
    if (outer.type === 'DOCHEAD') {
      pushRecord({ type: 'CANVAS', ticket: ticket++, id: 'CANVAS' }, { originX: 0, originY: 0 });
    }
  };

  // 1. 为每种元件生成对应的局部 SYMBOL 文档
  const partSymbolMeta = new Map<
    string,
    { symUuid: string; partId: string }
  >();

  for (const p of parts) {
    const symUuid = hex16(`${projectSeed}:sym:${p.key}`);
    const partId = hex16(`${projectSeed}:part:${p.key}`);
    partSymbolMeta.set(p.key, { symUuid, partId });

    pushRecord(
      { type: 'DOCHEAD', ticket: ticket++ },
      { docType: 'SYMBOL', uuid: symUuid, client: clientUuid },
    );
    pushRecord(
      { type: 'META', ticket: ticket++, id: 'META' },
      {
        title: p.mpn,
        description: `${p.mpn} symbol`,
        tags: [],
        source: '',
        docType: 2,
      },
    );
    pushRecord(
      { type: 'PART', ticket: ticket++, id: partId },
      { title: p.mpn },
    );

    for (const pin of p.pins) {
      const pinId = hex16(`${projectSeed}:pin:${p.key}:${pin.num}`);
      pushRecord(
        { type: 'PIN', ticket: ticket++, id: pinId },
        {
          partId,
          locked: false,
          zIndex: null,
          yAxisDirection: 'up',
          display: true,
          x: pin.dx,
          y: pin.dy,
          length: 10,
          rotation: pin.rot,
          color: null,
          pinShape: 'NONE',
        },
      );
      pushRecord(
        {
          type: 'ATTR',
          ticket: ticket++,
          id: hex16(`${projectSeed}:pin_name:${p.key}:${pin.num}`),
        },
        {
          zIndex: null,
          yAxisDirection: 'up',
          parentId: pinId,
          key: 'Pin Name',
          value: pin.name,
          keyVisible: false,
          valueVisible: true,
          x: pin.dx,
          y: pin.dy,
          rotation: 0,
          color: null,
          fillColor: null,
          fontFamily: null,
          fontSize: null,
          underline: null,
          italic: null,
          fontWeight: null,
          align: 'LEFT_MIDDLE',
        },
      );
      pushRecord(
        {
          type: 'ATTR',
          ticket: ticket++,
          id: hex16(`${projectSeed}:pin_num:${p.key}:${pin.num}`),
        },
        {
          zIndex: null,
          yAxisDirection: 'up',
          parentId: pinId,
          key: 'Pin Number',
          value: pin.num,
          keyVisible: false,
          valueVisible: true,
          x: pin.dx,
          y: pin.dy,
          rotation: 0,
          color: null,
          fillColor: null,
          fontFamily: null,
          fontSize: null,
          underline: null,
          italic: null,
          fontWeight: null,
          align: 'LEFT_MIDDLE',
        },
      );
    }
  }

  // 2. 生成 SCH_PAGE 原理图页文档
  pushRecord(
    { type: 'DOCHEAD', ticket: ticket++ },
    { docType: 'SCH_PAGE', uuid: pageUuid, client: clientUuid },
  );
  pushRecord(
    { type: 'META', ticket: ticket++, id: 'META' },
    { schematic: schUuid, title: sheetTitle, source: '', zIndex: 0 },
  );

  // 用于把同名网络的引脚连到同一网络导线上（支持跨器件连通，如 STM32 PA8 -> IRF540N G）
  const netEndpoints = new Map<string, Array<{ x: number; y: number }>>();

  for (const p of parts) {
    const meta = partSymbolMeta.get(p.key)!;
    const compId = hex16(`${projectSeed}:comp:${p.key}`);

    pushRecord(
      { type: 'COMPONENT', ticket: ticket++, id: compId },
      {
        zIndex: null,
        yAxisDirection: 'up',
        partId: meta.partId,
        x: p.x,
        y: p.y,
        rotation: 0,
        isMirror: false,
        attrs: {
          DeviceName: JSON.stringify({ uuid: '', name: p.mpn, source: '' }),
          Devices: '[]',
          FootprintName: JSON.stringify({ uuid: '', name: p.footprint || '', source: '' }),
          Footprints: '[]',
          SymbolName: JSON.stringify({ uuid: meta.symUuid, name: p.mpn, source: '' }),
          Symbols: '[]',
        },
      },
    );

    const attrPairs: Array<{ k: string; v: string; show: boolean; dy: number }> = [
      { k: 'Designator', v: p.designator, show: true, dy: 25 },
      { k: 'Name', v: p.mpn, show: true, dy: -25 },
      { k: 'Symbol', v: meta.symUuid, show: false, dy: 0 },
    ];
    if (p.value) {
      attrPairs.push({ k: 'Value', v: p.value, show: false, dy: 0 });
    }
    if (p.footprint) {
      attrPairs.push({ k: 'Origin Footprint', v: p.footprint, show: false, dy: 0 });
    }
    if (p.lcscId) {
      attrPairs.push({ k: 'Supplier Part', v: p.lcscId, show: false, dy: 0 });
    }
    if (p.smtClass) {
      attrPairs.push({ k: 'JLCPCB Part Class', v: p.smtClass, show: false, dy: 0 });
    }

    for (const ap of attrPairs) {
      pushRecord(
        {
          type: 'ATTR',
          ticket: ticket++,
          id: hex16(`${projectSeed}:cattr:${p.key}:${ap.k}`),
        },
        {
          zIndex: null,
          yAxisDirection: 'up',
          parentId: compId,
          key: ap.k,
          value: ap.v,
          keyVisible: false,
          valueVisible: ap.show,
          x: ap.show ? p.x : null,
          y: ap.show ? p.y + ap.dy : null,
          rotation: 0,
          color: null,
          fillColor: null,
          fontFamily: null,
          fontSize: null,
          underline: null,
          italic: null,
          fontWeight: null,
          align: 'LEFT_BOTTOM',
        },
      );
    }

    // 记录引脚接点坐标以生成真实导线 WIRE + LINE
    for (const pin of p.pins) {
      if (!pin.net) {
        continue;
      }
      const px = p.x + pin.dx;
      const py = p.y + pin.dy;
      const list = netEndpoints.get(pin.net) || [];
      list.push({ x: px, y: py });
      netEndpoints.set(pin.net, list);
    }
  }

  // 3. 为每条网络生成合规的 WIRE + LINE + ATTR(NET)
  for (const [netName, pts] of netEndpoints.entries()) {
    const wireId = hex16(`${projectSeed}:wire:${netName}`);
    pushRecord(
      { type: 'WIRE', ticket: ticket++, id: wireId },
      { zIndex: null, yAxisDirection: 'up' },
    );

    if (pts.length === 1) {
      const p0 = pts[0];
      pushRecord(
        { type: 'LINE', ticket: ticket++, id: hex16(`${projectSeed}:line:${netName}:0`) },
        {
          lineGroup: wireId,
          startX: p0.x,
          startY: p0.y,
          endX: p0.x - 20,
          endY: p0.y,
          yAxisDirection: 'up',
          strokeColor: null,
          strokeStyle: null,
          fillColor: null,
          strokeWidth: null,
          fillStyle: null,
        },
      );
    } else {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (a.x === b.x || a.y === b.y) {
          pushRecord(
            { type: 'LINE', ticket: ticket++, id: hex16(`${projectSeed}:line:${netName}:${i}`) },
            {
              lineGroup: wireId,
              startX: a.x,
              startY: a.y,
              endX: b.x,
              endY: b.y,
              yAxisDirection: 'up',
              strokeColor: null,
              strokeStyle: null,
              fillColor: null,
              strokeWidth: null,
              fillStyle: null,
            },
          );
        } else {
          // 折线两段正交走线
          const midX = b.x;
          const midY = a.y;
          pushRecord(
            { type: 'LINE', ticket: ticket++, id: hex16(`${projectSeed}:line:${netName}:${i}a`) },
            {
              lineGroup: wireId,
              startX: a.x,
              startY: a.y,
              endX: midX,
              endY: midY,
              yAxisDirection: 'up',
              strokeColor: null,
              strokeStyle: null,
              fillColor: null,
              strokeWidth: null,
              fillStyle: null,
            },
          );
          pushRecord(
            { type: 'LINE', ticket: ticket++, id: hex16(`${projectSeed}:line:${netName}:${i}b`) },
            {
              lineGroup: wireId,
              startX: midX,
              startY: midY,
              endX: b.x,
              endY: b.y,
              yAxisDirection: 'up',
              strokeColor: null,
              strokeStyle: null,
              fillColor: null,
              strokeWidth: null,
              fillStyle: null,
            },
          );
        }
      }
    }

    pushRecord(
      { type: 'ATTR', ticket: ticket++, id: hex16(`${projectSeed}:wnet:${netName}`) },
      {
        zIndex: null,
        yAxisDirection: 'up',
        parentId: wireId,
        key: 'NET',
        value: netName,
        keyVisible: false,
        valueVisible: true,
        x: pts[0].x,
        y: pts[0].y + 5,
        rotation: 0,
        color: null,
        fillColor: null,
        fontFamily: null,
        fontSize: null,
        underline: null,
        italic: null,
        fontWeight: null,
        align: 'LEFT_BOTTOM',
      },
    );
  }

  // 严格以 LF (\n) 结尾
  return lines.join('\n') + '\n';
}

export async function generateAllExamples(rootDir: string): Promise<void> {
  const examplesRoot = path.join(rootDir, 'examples');

  const cases: Array<{
    folderName: string;
    sheetTitle: string;
    parts: PlacedPartInput[];
  }> = [
    // ------------------------------------------------------------------------
    // Case 1: 12V 智能车电源与双路电机驱动控制板（典型新手高价 BOM + 扩展库刺客集合）
    // ------------------------------------------------------------------------
    {
      folderName: 'case1-motor-power-board.eprj3',
      sheetTitle: '12V_Motor_And_USB_Control',
      parts: [
        {
          key: 'u1',
          designator: 'U1',
          mpn: 'TPS5430DDAR',
          footprint: 'SOIC-8-EP',
          lcscId: 'C9864',
          smtClass: 'Basic Part',
          x: 100,
          y: 200,
          pins: [
            { num: '7', name: 'VIN', dx: -30, dy: 10, rot: 180, net: 'VIN_12V' },
            { num: '8', name: 'PH', dx: 30, dy: 10, rot: 0, net: '+5V' },
            { num: '6', name: 'GND', dx: 0, dy: -20, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'd1',
          designator: 'D1',
          mpn: 'MBRS340T3G',
          value: '40V 3A',
          footprint: 'SMC(DO-214AB)',
          lcscId: 'C40326',
          smtClass: 'Extended Part',
          x: 180,
          y: 160,
          pins: [
            { num: '1', name: 'K', dx: 0, dy: 15, rot: 90, net: '+5V' },
            { num: '2', name: 'A', dx: 0, dy: -15, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'u2',
          designator: 'U2',
          mpn: 'LP2985AIM5-3.3/NOPB',
          footprint: 'SOT-23-5',
          lcscId: 'C16085',
          smtClass: 'Extended Part',
          x: 280,
          y: 200,
          pins: [
            { num: '1', name: 'VIN', dx: -25, dy: 10, rot: 180, net: '+5V' },
            { num: '5', name: 'VOUT', dx: 25, dy: 10, rot: 0, net: 'VCC_3V3' },
            { num: '2', name: 'GND', dx: 0, dy: -20, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'u3',
          designator: 'U3',
          mpn: 'TB6612FNG(O,C,8,EL',
          footprint: 'SSOP-24',
          lcscId: 'C141517',
          smtClass: 'Extended Part',
          x: 420,
          y: 200,
          pins: [
            { num: '13', name: 'VM', dx: -30, dy: 15, rot: 180, net: 'VM_9V' },
            { num: '20', name: 'VCC', dx: -30, dy: -5, rot: 180, net: 'VCC_3V3' },
          ],
        },
        {
          key: 'u4',
          designator: 'U4',
          mpn: 'FT232RL-REEL',
          footprint: 'SSOP-28-208mil',
          lcscId: 'C8690',
          smtClass: 'Extended Part',
          x: 560,
          y: 200,
          pins: [
            { num: '20', name: 'VCC', dx: -30, dy: 10, rot: 180, net: 'USB_5V' },
            { num: '4', name: 'VCCIO', dx: 30, dy: 10, rot: 0, net: 'VCC_3V3' },
          ],
        },
        {
          key: 'c1',
          designator: 'C1',
          mpn: 'GRM21BR61C106KE15L',
          value: '10uF',
          footprint: '0805',
          lcscId: 'C77075',
          smtClass: 'Extended Part',
          x: 240,
          y: 120,
          pins: [
            { num: '1', name: '1', dx: 0, dy: 15, rot: 90, net: '+5V' },
            { num: '2', name: '2', dx: 0, dy: -15, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'r1',
          designator: 'R1',
          mpn: 'RC0603FR-0710KL',
          value: '10k 1%',
          footprint: '0603',
          lcscId: 'C98220',
          smtClass: 'Extended Part',
          x: 340,
          y: 120,
          pins: [
            { num: '1', name: '1', dx: 0, dy: 15, rot: 90, net: 'VCC_3V3' },
            { num: '2', name: '2', dx: 0, dy: -15, rot: 270, net: 'GND' },
          ],
        },
      ],
    },

    // ------------------------------------------------------------------------
    // Case 2: 24V 工业总线电源与传感器采集板（验证 24V 高压防烧板红灯拦截）
    // ------------------------------------------------------------------------
    {
      folderName: 'case2-24v-industrial-buck.eprj3',
      sheetTitle: '24V_Industrial_Gateway',
      parts: [
        {
          key: 'u1',
          designator: 'U1',
          mpn: 'LM2596S-5.0/NOPB',
          footprint: 'TO-263-5',
          lcscId: 'C116713',
          smtClass: 'Extended Part',
          x: 120,
          y: 220,
          pins: [
            { num: '1', name: 'VIN', dx: -30, dy: 10, rot: 180, net: 'VIN_24V' },
            { num: '2', name: 'OUT', dx: 30, dy: 10, rot: 0, net: '+5V' },
            { num: '3', name: 'GND', dx: 0, dy: -20, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'c_in',
          designator: 'C1',
          mpn: 'GRM21BR61H106KE43L',
          value: '10uF 50V',
          footprint: '0805',
          lcscId: 'C440198',
          smtClass: 'Basic Part',
          x: 60,
          y: 150,
          pins: [
            { num: '1', name: '1', dx: 0, dy: 15, rot: 90, net: 'VIN_24V' },
            { num: '2', name: '2', dx: 0, dy: -15, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'u2',
          designator: 'U2',
          mpn: 'MAX485ESA+T',
          footprint: 'SOIC-8',
          lcscId: 'C19738',
          smtClass: 'Extended Part',
          x: 280,
          y: 220,
          pins: [
            { num: '8', name: 'VCC', dx: -25, dy: 10, rot: 180, net: '+5V' },
            { num: '5', name: 'GND', dx: 0, dy: -20, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'u3',
          designator: 'U3',
          mpn: 'OPA2333AIDR',
          footprint: 'SOP-8',
          lcscId: 'C38732',
          smtClass: 'Extended Part',
          x: 420,
          y: 220,
          pins: [
            { num: '8', name: 'V+', dx: -25, dy: 10, rot: 180, net: '+5V' },
            { num: '4', name: 'V-', dx: 0, dy: -20, rot: 270, net: 'GND' },
          ],
        },
      ],
    },

    // ------------------------------------------------------------------------
    // Case 3: 3.3V STM32 单片机直驱 IRF540N 与无刷半桥驱动板（验证跨器件电平预警）
    // ------------------------------------------------------------------------
    {
      folderName: 'case3-mcu-mosfet-driver.eprj3',
      sheetTitle: 'STM32_MOSFET_And_BLDC',
      parts: [
        {
          key: 'u_mcu',
          designator: 'U1',
          mpn: 'STM32F103C8T6',
          footprint: 'LQFP-48(7x7)',
          lcscId: 'C8734',
          smtClass: 'Extended Part',
          x: 120,
          y: 200,
          pins: [
            { num: '24', name: 'VDD', dx: 0, dy: 30, rot: 90, net: 'VCC_3V3' },
            { num: '29', name: 'PA8', dx: 35, dy: 0, rot: 0, net: 'HEATER_PWM_SIG' },
            { num: '23', name: 'VSS', dx: 0, dy: -30, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'q1',
          designator: 'Q1',
          mpn: 'IRF540NPBF',
          footprint: 'TO-220AB',
          lcscId: 'C2566',
          smtClass: 'Extended Part',
          x: 260,
          y: 200,
          pins: [
            { num: '1', name: 'G', dx: -25, dy: 0, rot: 180, net: 'HEATER_PWM_SIG' },
            { num: '2', name: 'D', dx: 0, dy: 25, rot: 90, net: 'VIN_12V' },
            { num: '3', name: 'S', dx: 0, dy: -25, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'u2',
          designator: 'U2',
          mpn: 'IR2104STRPBF',
          footprint: 'SOIC-8',
          lcscId: 'C2960',
          smtClass: 'Extended Part',
          x: 380,
          y: 200,
          pins: [
            { num: '1', name: 'VCC', dx: -25, dy: 10, rot: 180, net: 'VIN_12V' },
            { num: '4', name: 'COM', dx: 0, dy: -20, rot: 270, net: 'GND' },
          ],
        },
        {
          key: 'u3',
          designator: 'U3',
          mpn: 'INA199A1DCKR',
          footprint: 'SOT-363(SC-70-6)',
          lcscId: 'C59135',
          smtClass: 'Extended Part',
          x: 500,
          y: 200,
          pins: [
            { num: '3', name: 'VCC', dx: -20, dy: 10, rot: 180, net: 'VCC_3V3' },
            { num: '2', name: 'GND', dx: 0, dy: -20, rot: 270, net: 'GND' },
          ],
        },
      ],
    },

    // ------------------------------------------------------------------------
    // Case 4: 电池供电低功耗预警 + 无商城编号模糊识别 + 自定义接插件容错边界工程
    // ------------------------------------------------------------------------
    {
      folderName: 'case4-unmapped-custom-parts.eprj3',
      sheetTitle: 'Battery_Node_And_Custom_Headers',
      parts: [
        {
          key: 'u_ldo',
          designator: 'U1',
          mpn: 'AMS1117-3.3',
          footprint: 'SOT-223',
          lcscId: 'C6186',
          smtClass: 'Basic Part',
          x: 120,
          y: 200,
          pins: [
            { num: '3', name: 'VIN', dx: -25, dy: 10, rot: 180, net: 'VBAT_LIPO' },
            { num: '2', name: 'VOUT', dx: 25, dy: 10, rot: 0, net: 'VCC_3V3' },
          ],
        },
        {
          key: 'u_chg',
          designator: 'U2',
          // 故意不提供 lcscId，测试按型号前缀模糊匹配 LTC4054
          mpn: 'LTC4054-4.2',
          footprint: 'SOT-23-5',
          x: 260,
          y: 200,
          pins: [
            { num: '4', name: 'VCC', dx: -25, dy: 10, rot: 180, net: 'USB_5V' },
            { num: '3', name: 'BAT', dx: 25, dy: 10, rot: 0, net: 'VBAT_LIPO' },
          ],
        },
        {
          key: 'j_custom',
          designator: 'J1',
          mpn: 'CUSTOM_POGO_MAGNETIC_6P',
          footprint: 'POGO_CONN_6P_USER',
          x: 400,
          y: 200,
          pins: [
            { num: '1', name: 'P1', dx: -20, dy: 10, rot: 180, net: 'USB_5V' },
          ],
        },
        {
          key: 'ant1',
          designator: 'ANT1',
          mpn: 'PCB_MEANDER_ANTENNA_2G4',
          footprint: 'ANT_2400MHZ_TRACE',
          x: 520,
          y: 200,
          pins: [
            { num: '1', name: 'FEED', dx: -20, dy: 0, rot: 180, net: 'RF_ANT' },
          ],
        },
      ],
    },
  ];

  for (const c of cases) {
    const projDir = path.join(examplesRoot, c.folderName);
    fs.mkdirSync(projDir, { recursive: true });
    const eschPath = path.join(projDir, 'schematic.esch2');
    const content = buildCompliantEsch2Stream(c.folderName, c.sheetTitle, c.parts);
    fs.writeFileSync(eschPath, content, 'utf8');

    const validation = await validateEprj3SourceWithOfficialCli(eschPath);
    if (validation.cliFound) {
      console.log(
        `[官方 CLI 格式校验] ${c.folderName}/schematic.esch2 -> ok=${validation.ok}, errors=${validation.errorCount}, warnings=${validation.warningCount}`,
      );
      if (!validation.ok) {
        console.error('校验详情:', validation.rawOutput);
        throw new Error(`生成的示例工程未通过嘉立创官方 format validate: ${c.folderName}`);
      }
    } else {
      console.log(`[生成完成] ${c.folderName}/schematic.esch2 (当前环境未启用本地客户端校验)`);
    }
  }
}

if (require.main === module) {
  generateAllExamples(path.resolve(__dirname, '../..')).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
