/**
 * .eprj3 解析引擎与电路电压上下文推理单元测试
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { parseVoltageFromNetName } from '../src/core/circuit-context';
import { parseEprj3Project, parseV3StreamContent } from '../src/core/eprj3-parser';

describe('电路网络名电压提取测试', () => {
  it('能够准确解析各种硬件工程师常用的电源网络命名格式', () => {
    assert.equal(parseVoltageFromNetName('VIN_24V'), 24);
    assert.equal(parseVoltageFromNetName('+12V'), 12);
    assert.equal(parseVoltageFromNetName('VCC_3V3'), 3.3);
    assert.equal(parseVoltageFromNetName('VDD_1V8'), 1.8);
    assert.equal(parseVoltageFromNetName('USB_5V'), 5);
    assert.equal(parseVoltageFromNetName('VBUS'), 5);
    assert.equal(parseVoltageFromNetName('GND'), undefined);
    assert.equal(parseVoltageFromNetName('PWM_MOTOR'), undefined);
  });
});

describe('.eprj3 V3 日志流最终一致性与跨器件电平追踪测试', () => {
  it('正确处理 ticket 增量覆盖与空串删除语义', () => {
    const stream = [
      '{"type":"DOCHEAD","ticket":1}||{"docType":"DEVICE","uuid":"dev0000000000001","client":"c100000000000001"}|',
      '{"type":"META","ticket":2,"id":"META"}||{"title":"OldName","source":"","tags":[],"images":[],"attributes":{"Supplier Part":"C1111"}}|',
      '{"type":"META","ticket":5,"id":"META"}||{"title":"TPS5430DDAR","source":"","tags":[],"images":[],"attributes":{"Supplier Part":"C9864"}}|',
      '{"type":"ATTR","ticket":3,"id":"temp1"}||{"key":" obsolete","value":"1"}|',
      '{"type":"ATTR","ticket":6,"id":"temp1"}||""|',
    ].join('\n');

    const docs = parseV3StreamContent(stream);
    assert.equal(docs.length, 1);
    const meta = docs[0].atoms.get('META::META');
    assert.ok(meta);
    assert.equal(meta.data.title, 'TPS5430DDAR');
    assert.equal(docs[0].atoms.has('ATTR::temp1'), false);
  });

  it('从完整原理图流中还原器件引脚网络、24V 输入电压及 STM32 3.3V 跨器件栅极电平', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jlc-cost-test-'));
    const eschFile = path.join(tmpDir, 'main.esch2');

    // 构造包含 SYMBOL (Buck + MCU + NMOS) + SCH_PAGE (导线连接 VIN_24V 和 STM32 驱动的 GATE_PWM)
    const lines = [
      // 1. 降压芯片符号
      '{"type":"DOCHEAD","ticket":1}||{"docType":"SYMBOL","uuid":"sym_buck_0000001","client":"0000000000000001"}|',
      '{"type":"META","ticket":2,"id":"META"}||{"title":"LM2596S-5.0","description":"","tags":[],"source":"","docType":2}|',
      '{"type":"PART","ticket":3,"id":"part1"}||{"title":"LM2596S-5.0"}|',
      '{"type":"PIN","ticket":4,"id":"p_vin"}||{"partId":"part1","locked":false,"zIndex":null,"yAxisDirection":"up","display":true,"x":-20,"y":10,"length":10,"rotation":180,"color":null,"pinShape":"NONE"}|',
      '{"type":"ATTR","ticket":5,"id":"a_pvin_n"}||{"zIndex":null,"yAxisDirection":"up","parentId":"p_vin","key":"Pin Name","value":"VIN","keyVisible":false,"valueVisible":true,"x":-15,"y":10,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_MIDDLE"}|',
      '{"type":"ATTR","ticket":6,"id":"a_pvin_num"}||{"zIndex":null,"yAxisDirection":"up","parentId":"p_vin","key":"Pin Number","value":"1","keyVisible":false,"valueVisible":true,"x":-25,"y":10,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_MIDDLE"}|',

      // 2. MCU 符号
      '{"type":"DOCHEAD","ticket":10}||{"docType":"SYMBOL","uuid":"sym_mcu_00000001","client":"0000000000000001"}|',
      '{"type":"META","ticket":11,"id":"META"}||{"title":"STM32F103C8T6","description":"","tags":[],"source":"","docType":2}|',
      '{"type":"PART","ticket":12,"id":"part_mcu"}||{"title":"STM32F103C8T6"}|',
      '{"type":"PIN","ticket":13,"id":"p_vdd"}||{"partId":"part_mcu","locked":false,"zIndex":null,"yAxisDirection":"up","display":true,"x":0,"y":20,"length":10,"rotation":90,"color":null,"pinShape":"NONE"}|',
      '{"type":"ATTR","ticket":14,"id":"a_pvdd_n"}||{"zIndex":null,"yAxisDirection":"up","parentId":"p_vdd","key":"Pin Name","value":"VDD","keyVisible":false,"valueVisible":true,"x":0,"y":15,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_MIDDLE"}|',
      '{"type":"PIN","ticket":15,"id":"p_pa8"}||{"partId":"part_mcu","locked":false,"zIndex":null,"yAxisDirection":"up","display":true,"x":20,"y":0,"length":10,"rotation":0,"color":null,"pinShape":"NONE"}|',
      '{"type":"ATTR","ticket":16,"id":"a_ppa8_n"}||{"zIndex":null,"yAxisDirection":"up","parentId":"p_pa8","key":"Pin Name","value":"PA8","keyVisible":false,"valueVisible":true,"x":15,"y":0,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_MIDDLE"}|',

      // 3. NMOS 符号
      '{"type":"DOCHEAD","ticket":20}||{"docType":"SYMBOL","uuid":"sym_mos_00000001","client":"0000000000000001"}|',
      '{"type":"META","ticket":21,"id":"META"}||{"title":"IRF540N","description":"","tags":[],"source":"","docType":2}|',
      '{"type":"PART","ticket":22,"id":"part_mos"}||{"title":"IRF540N"}|',
      '{"type":"PIN","ticket":23,"id":"p_gate"}||{"partId":"part_mos","locked":false,"zIndex":null,"yAxisDirection":"up","display":true,"x":-10,"y":0,"length":10,"rotation":180,"color":null,"pinShape":"NONE"}|',
      '{"type":"ATTR","ticket":24,"id":"a_pgate_n"}||{"zIndex":null,"yAxisDirection":"up","parentId":"p_gate","key":"Pin Name","value":"G","keyVisible":false,"valueVisible":true,"x":-5,"y":0,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_MIDDLE"}|',

      // 4. 原理图页
      '{"type":"DOCHEAD","ticket":30}||{"docType":"SCH_PAGE","uuid":"page_main_000001","client":"0000000000000001"}|',
      '{"type":"META","ticket":31,"id":"META"}||{"schematic":"sch_root_0000001","title":"MainPowerAndDrive","source":"","zIndex":0}|',

      // U1: LM2596S-5.0 放置在 (100, 100)，其 VIN 引脚在 (80, 110) / (70, 110)
      '{"type":"COMPONENT","ticket":32,"id":"comp_u1_00000001"}||{"zIndex":null,"yAxisDirection":"up","partId":"part1","x":100,"y":100,"rotation":0,"isMirror":false,"attrs":{"DeviceName":"{\\"uuid\\":\\"\\",\\"name\\":\\"LM2596S-5.0\\"}","Devices":"[]","FootprintName":"{\\"uuid\\":\\"\\",\\"name\\":\\"TO-263-5\\"}","Footprints":"[]","SymbolName":"{\\"uuid\\":\\"sym_buck_0000001\\",\\"name\\":\\"LM2596S-5.0\\"}","Symbols":"[]"}}|',
      '{"type":"ATTR","ticket":33,"id":"attr_u1_des"}||{"zIndex":null,"yAxisDirection":"up","parentId":"comp_u1_00000001","key":"Designator","value":"U1","keyVisible":false,"valueVisible":true,"x":100,"y":120,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_BOTTOM"}|',
      '{"type":"ATTR","ticket":34,"id":"attr_u1_sup"}||{"zIndex":null,"yAxisDirection":"up","parentId":"comp_u1_00000001","key":"Supplier Part","value":"C29781","keyVisible":false,"valueVisible":false,"x":null,"y":null,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_BOTTOM"}|',

      // U2: STM32F103C8T6 放置在 (200, 100)，VDD 在 (200, 120)，PA8 在 (220, 100)
      '{"type":"COMPONENT","ticket":35,"id":"comp_u2_00000001"}||{"zIndex":null,"yAxisDirection":"up","partId":"part_mcu","x":200,"y":100,"rotation":0,"isMirror":false,"attrs":{"DeviceName":"{\\"uuid\\":\\"\\",\\"name\\":\\"STM32F103C8T6\\"}","Devices":"[]","FootprintName":"{\\"uuid\\":\\"\\",\\"name\\":\\"LQFP-48\\"}","Footprints":"[]","SymbolName":"{\\"uuid\\":\\"sym_mcu_00000001\\",\\"name\\":\\"STM32F103C8T6\\"}","Symbols":"[]"}}|',
      '{"type":"ATTR","ticket":36,"id":"attr_u2_des"}||{"zIndex":null,"yAxisDirection":"up","parentId":"comp_u2_00000001","key":"Designator","value":"U2","keyVisible":false,"valueVisible":true,"x":200,"y":130,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_BOTTOM"}|',

      // Q1: IRF540N 放置在 (300, 100)，Gate 在 (290, 100)
      '{"type":"COMPONENT","ticket":37,"id":"comp_q1_00000001"}||{"zIndex":null,"yAxisDirection":"up","partId":"part_mos","x":300,"y":100,"rotation":0,"isMirror":false,"attrs":{"DeviceName":"{\\"uuid\\":\\"\\",\\"name\\":\\"IRF540N\\"}","Devices":"[]","FootprintName":"{\\"uuid\\":\\"\\",\\"name\\":\\"TO-220-3\\"}","Footprints":"[]","SymbolName":"{\\"uuid\\":\\"sym_mos_00000001\\",\\"name\\":\\"IRF540N\\"}","Symbols":"[]"}}|',
      '{"type":"ATTR","ticket":38,"id":"attr_q1_des"}||{"zIndex":null,"yAxisDirection":"up","parentId":"comp_q1_00000001","key":"Designator","value":"Q1","keyVisible":false,"valueVisible":true,"x":300,"y":120,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_BOTTOM"}|',

      // 导线 1: VIN_24V 连接到 U1.VIN (80, 110)
      '{"type":"WIRE","ticket":40,"id":"wire_24v_0000001"}||{"zIndex":null,"yAxisDirection":"up"}|',
      '{"type":"LINE","ticket":41,"id":"line_24v_0000001"}||{"lineGroup":"wire_24v_0000001","startX":40,"startY":110,"endX":80,"endY":110,"yAxisDirection":"up","strokeColor":null,"strokeStyle":null,"fillColor":null,"strokeWidth":null,"fillStyle":null}|',
      '{"type":"ATTR","ticket":42,"id":"attr_w24_net"}||{"zIndex":null,"yAxisDirection":"up","parentId":"wire_24v_0000001","key":"NET","value":"VIN_24V","keyVisible":false,"valueVisible":true,"x":50,"y":110,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_BOTTOM"}|',

      // 导线 2: VCC_3V3 连接到 U2.VDD (200, 120)
      '{"type":"WIRE","ticket":43,"id":"wire_3v3_0000001"}||{"zIndex":null,"yAxisDirection":"up"}|',
      '{"type":"LINE","ticket":44,"id":"line_3v3_0000001"}||{"lineGroup":"wire_3v3_0000001","startX":200,"startY":120,"endX":200,"endY":150,"yAxisDirection":"up","strokeColor":null,"strokeStyle":null,"fillColor":null,"strokeWidth":null,"fillStyle":null}|',
      '{"type":"ATTR","ticket":45,"id":"attr_w33_net"}||{"zIndex":null,"yAxisDirection":"up","parentId":"wire_3v3_0000001","key":"NET","value":"VCC_3V3","keyVisible":false,"valueVisible":true,"x":200,"y":140,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_BOTTOM"}|',

      // 导线 3: MOTOR_PWM_SIG（网络名不含电压字样）连接 U2.PA8 (220, 100) 到 Q1.G (290, 100)
      '{"type":"WIRE","ticket":46,"id":"wire_pwm_0000001"}||{"zIndex":null,"yAxisDirection":"up"}|',
      '{"type":"LINE","ticket":47,"id":"line_pwm_0000001"}||{"lineGroup":"wire_pwm_0000001","startX":220,"startY":100,"endX":290,"endY":100,"yAxisDirection":"up","strokeColor":null,"strokeStyle":null,"fillColor":null,"strokeWidth":null,"fillStyle":null}|',
      '{"type":"ATTR","ticket":48,"id":"attr_wpwm_net"}||{"zIndex":null,"yAxisDirection":"up","parentId":"wire_pwm_0000001","key":"NET","value":"MOTOR_PWM_SIG","keyVisible":false,"valueVisible":true,"x":250,"y":100,"rotation":0,"color":null,"fillColor":null,"fontFamily":null,"fontSize":null,"underline":null,"italic":null,"fontWeight":null,"align":"LEFT_BOTTOM"}|',
    ];

    fs.writeFileSync(eschFile, lines.join('\n') + '\n', 'utf8');

    const project = parseEprj3Project(tmpDir);
    assert.equal(project.components.length, 3);

    const u1 = project.components.find((c) => c.designator === 'U1');
    assert.ok(u1);
    assert.equal(u1.partName, 'LM2596S-5.0');
    assert.equal(u1.lcscId, 'C29781');
    assert.equal(u1.context.detectedInputVoltageV, 24);
    assert.equal(u1.context.detectedOutputVoltageV, 5);

    const q1 = project.components.find((c) => c.designator === 'Q1');
    assert.ok(q1);
    assert.equal(q1.partName, 'IRF540N');
    assert.equal(q1.context.detectedControlLogicV, 3.3);
  });
});
