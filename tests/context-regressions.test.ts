import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  enrichCrossComponentContext,
  inferSingleComponentContext,
  parseVoltageFromNetName,
} from '../src/core/circuit-context';
import { parseEprj3Project, parseEprj3Text, parseV3StreamContent } from '../src/core/eprj3-parser';
import { SchematicComponentInstance } from '../src/core/types';

function part(designator: string, partName: string, nets: Record<string, string>): SchematicComponentInstance {
  const pins = Object.entries(nets).map(([pinName, netName], index) => ({
    pinNumber: String(index + 1),
    pinName,
    netName,
  }));
  return {
    designator, partName, pins, sheetName: 'main', primitiveId: designator,
    context: inferSingleComponentContext(partName, pins),
  };
}

describe('电源与逻辑电平的推断边界', () => {
  it('识别连续前缀、两位小数和带串数的电池，排除负电源、交流、信号子串与混合电平', () => {
    const cases: [string, number][] = [
      ['DC24V', 24], ['VDD3V3', 3.3], ['VIN_+48VDC', 48], ['AVDD_1V25', 1.25],
      ['2S_LIPO', 8.4], ['VBAT_3S', 12.6], ['1S_BAT', 4.2],
    ];
    for (const [name, expected] of cases) assert.equal(parseVoltageFromNetName(name), expected, name);
    for (const name of ['-3V3', '-12V', '24VAC', 'U3V3', '5V_3V3', 'VBAT_LIPO', 'SPI2S']) {
      assert.equal(parseVoltageFromNetName(name), undefined, name);
    }
  });

  it('电池输入电压未知时，不把已知的输出电压拿来代替', () => {
    const ctx = part('U1', 'AMS1117-3.3', { VIN: 'VBAT_LIPO', VOUT: 'VCC_3V3' }).context;
    assert.equal(ctx.isBatteryPowered, true);
    assert.equal(ctx.detectedInputVoltageV, undefined);
    assert.equal(ctx.detectedOutputVoltageV, 3.3);
    const charger = part('U2', 'LTC4054-4.2', { VCC: 'USB_5V', BAT: 'VBAT_LIPO' });
    assert.equal(charger.context.isBatteryPowered, false);
  });

  it('不从栅极、开关节点、封装后缀和 I2S 信号推断供电', () => {
    const mos = part('Q1', 'NMOS', { G: 'PWM_3V3', D: 'PWR_UNKNOWN' });
    assert.equal(mos.context.detectedControlLogicV, 3.3);
    assert.equal(mos.context.detectedInputVoltageV, undefined);
    const ic = part('U1', 'CUSTOM-5', { SW: '+5V', SCK: 'I2S_SCK' });
    assert.equal(ic.context.detectedOutputVoltageV, undefined);
    assert.equal(ic.context.detectedInputVoltageV, undefined);
    assert.equal(ic.context.isBatteryPowered, false);
  });

  it('专用 IO 供电优先，只沿 GPIO 到控制脚传播，不用位号或引脚 1 猜测', () => {
    const mcu = part('U1', 'STM32F103', {
      VDD: '+3.3V', VDDIO: '1V8', 'PA8/TIM1_CH1': 'PWM', NRST: 'RESET',
    });
    const gate = part('Q1', 'NMOS', { G: 'PWM' });
    const drain = part('Q2', 'NMOS', { D: 'PWM', G: 'RESET' });
    const resistor = part('R1', '10k', { '1': 'PWM' });
    enrichCrossComponentContext([mcu, gate, drain, resistor]);
    assert.equal(gate.context.detectedControlLogicV, 1.8);
    assert.match(gate.context.evidenceNotes.join(' '), /U1\.PA8/);
    assert.equal(drain.context.detectedControlLogicV, undefined);
    assert.equal(resistor.context.detectedControlLogicV, undefined);
  });

  it('驱动来源供电缺失或不一致时留下人工复核依据，与器件顺序无关', () => {
    const mcuA = part('U1', 'STM32F103', { VDD: '3V3', PA8: 'PWM' });
    const mcuB = part('U2', 'ATMEGA328', { VCC: '5V', PB1: 'PWM' });
    const noSupply = part('U3', 'ESP32', { GPIO0: 'PWM' });
    for (const sources of [[mcuA, mcuB], [mcuB, mcuA], [noSupply]]) {
      const q = part('Q1', 'NMOS', { G: 'PWM' });
      enrichCrossComponentContext([...sources, q]);
      assert.equal(q.context.detectedControlLogicV, undefined);
      assert.match(q.context.evidenceNotes.join(' '), /人工核对/);
    }
  });
});

// 仅构造本用例所需原子，不依赖静态工程的随机 ID 或客户端。
function record(type: string, id: string | undefined, data: unknown, ticket = 1): string {
  return JSON.stringify({ type, id, ticket }) + '||' + JSON.stringify(data) + '|';
}

function header(docType: string, uuid: string, client = '1'): string {
  return record('DOCHEAD', undefined, { docType, uuid, client });
}

function attr(parentId: string, key: string, value: string): string {
  return record('ATTR', parentId + '_' + key, { parentId, key, value });
}

describe('V3 增量合并与电路导入', () => {
  it('删除的版本仍有效，旧记录不能复活；更高票号可重建，错误载荷不能删除', () => {
    const events = [
      header('DEVICE', 'd'),
      record('ATTR', 'a', '', 7),
      record('ATTR', 'a', { value: 'old' }, 5),
      '{"type":"ATTR","id":"b","ticket":8}|||',
      record('ATTR', 'b', { value: 'old' }, 6),
    ];
    let [doc] = parseV3StreamContent(events.join('\n'));
    assert.equal(doc.atoms.size, 0);
    events.push(record('ATTR', 'a', { value: 'new' }, 9), record('ATTR', 'a', null, 10));
    [doc] = parseV3StreamContent(events.join('\n'));
    assert.equal(doc.atoms.get('ATTR::a')?.data.value, 'new');
    events.push('{"type":"ATTR","id":"a","ticket":11}||');
    assert.equal(parseV3StreamContent(events.join('\n'))[0].atoms.size, 0);
  });

  it('同文档重复 DOCHEAD 根据 ticket、client 合并，DELETE_DOC 支持撤销', () => {
    const events = [
      header('SCH_PAGE', 'page', 'b'),
      record('COMPONENT', 'u', { x: 12 }, 3),
      header('SCH_PAGE', 'page', 'a'),
      record('COMPONENT', 'u', { x: 24 }, 3),
      record('DELETE_DOC', undefined, { isDelete: true }, 6),
      record('DELETE_DOC', undefined, { isDelete: false }, 4),
    ];
    assert.equal(parseV3StreamContent(events.join('\n')).length, 0);
    events.push(record('DELETE_DOC', undefined, { isDelete: false }, 7));
    const docs = parseV3StreamContent(events.join('\n'));
    assert.equal(docs.length, 1);
    assert.equal(docs[0].atoms.get('COMPONENT::u')?.data.x, 12);
  });

  it('从工程索引找到 sch 与 pcb，并与浏览器导入同一批文本的结果一致', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jlc-index-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const index = path.join(root, 'demo.eprj3');
    fs.writeFileSync(index, '{}');
    fs.mkdirSync(path.join(root, 'sch', 'power'), { recursive: true });
    fs.mkdirSync(path.join(root, 'pcb'));
    const main = [
      header('SCH_PAGE', 'page'),
      record('COMPONENT', 'u', { x: 0, y: 0 }),
      attr('u', 'Designator', 'U1'),
      attr('u', 'Name', 'LM2596S-5.0'),
      record('COMPONENT', 'dnp', { x: 0, y: 0 }),
      attr('dnp', 'Designator', 'U2'),
    ].join('\n');
    const delta = [header('SCH_PAGE', 'page'), attr('dnp', 'Add into BOM', 'false')].join('\n');
    const pcb = [
      header('PCB', 'pcb'),
      attr('comp', 'Designator', 'U1'),
      record('PAD_NET', JSON.stringify(['PAD_NET', 'comp', '1', 'pad']), { padNet: 'DC24V', padLen: 0 }),
    ].join('\n');
    fs.writeFileSync(path.join(root, 'sch', 'power', 'main.esch2'), main);
    fs.writeFileSync(path.join(root, 'sch', 'power', 'more.esch2'), delta);
    fs.writeFileSync(path.join(root, 'pcb', 'board.epcb2'), pcb);

    const disk = parseEprj3Project(index);
    const browser = parseEprj3Text([main, delta, pcb].join('\n'), 'demo.esch2');
    assert.equal(disk.documentCount, 2);
    assert.equal(disk.projectName, browser.projectName);
    assert.deepEqual(disk.components, browser.components);
    assert.equal(disk.components.length, 1);
    assert.equal(disk.components[0].context.detectedInputVoltageV, 24);
  });

  it('同一未命名导线可跨器件传递电平，识别旋转、多部件和混合坐标方向', () => {
    const text = [
      header('SYMBOL', 'mcu'),
      record('PIN', 'gpio', { partId: 'a', x: 0, y: -10, yAxisDirection: 'down' }),
      attr('gpio', 'Pin Name', 'PA8'),
      record('PIN', 'vdd', { partId: 'a', x: -10, y: 0 }),
      attr('vdd', 'Pin Name', 'VDD'),
      record('PIN', 'otherUnit', { partId: 'b', x: 0, y: 10, yAxisDirection: 'up' }),
      attr('otherUnit', 'Pin Name', 'VDDIO'),
      header('SYMBOL', 'mos'),
      record('PIN', 'gate', { x: 0, y: 0 }),
      attr('gate', 'Pin Name', 'G'),
      header('SCH_PAGE', 'page'),
      record('COMPONENT', 'u', { partId: 'a', x: 100, y: 100, rotation: 90, yAxisDirection: 'up' }),
      attr('u', 'Symbol', 'mcu'), attr('u', 'Name', 'STM32F103'), attr('u', 'Designator', 'U1'),
      record('COMPONENT', 'q', { x: 0, y: -100 }),
      attr('q', 'Symbol', 'mos'), attr('q', 'Name', 'IRF540N'), attr('q', 'Designator', 'Q1'),
      record('WIRE', 'signal', {}),
      record('LINE', 'a', { lineGroup: 'signal', startX: 0, startY: -100, endX: 90, endY: -100 }),
      record('WIRE', 'power', {}), attr('power', 'NET', '3V3'),
      record('LINE', 'b', { lineGroup: 'power', startX: 100, startY: -90, endX: 100, endY: -70 }),
    ].join('\n');
    const [mcu, mos] = parseEprj3Text(text, 'main.esch2').components;
    assert.equal(mcu.pins.length, 2);
    assert.equal(mos.pins[0].netName, mcu.pins.find((p) => p.pinName === 'PA8')?.netName);
    assert.equal(mos.context.detectedControlLogicV, 3.3);
  });
});
