/**
 * 电路电气上下文与跨器件网络电平智能推理引擎
 * 核心作用：从原理图网络连接中自动提取供电电压轨、输出电压轨、电池供电特征与 MCU 控制逻辑电平，
 * 为后续“防烧板安全红绿灯”提供真实的电路物理约束，而非脱离原理图的静态商城比价。
 */

import {
  CircuitElectricalContext,
  PinNetConnection,
  SchematicComponentInstance,
} from './types';

/** 接地网络识别正则 */
const GND_NET_REGEX = /^(~)?(GND|AGND|DGND|PGND|VSS|AVSS|COM|0V|EARTH)([_-]?\d*)?$/i;

/** 电池供电网络识别正则 */
const BATTERY_NET_REGEX = /(VBAT|BATT|BATTERY|LI[_-]?ION|LIPO|1S|2S|3S|CR2032|COIN[_-]?CELL)/i;

/** 输入电源引脚名称特征 */
const INPUT_PIN_REGEX = /^(V?IN\d*|PVIN|AVIN|SVIN|VM|VMOT|VBUS|VSUP|V\+|HV|D|DRAIN|VCC|VDD)$/i;

/** 输出电源引脚名称特征 */
const OUTPUT_PIN_REGEX = /^(V?OUT\d*|SW|LX|PH|PHASE|VO|REG|SYS)$/i;

/** 控制 / 栅极驱动引脚名称特征 */
const CONTROL_PIN_REGEX = /^(G|GATE|IN[1-4AB]?|PWM[1-4AB]?|CTRL|DRV|DIR|STEP|EN|SHDN|GPIO\d*|P[A-I]\d{1,2})$/i;

/** MCU 器件型号常见前缀特征（用于跨器件追踪 GPIO 输出逻辑电平） */
const MCU_PART_REGEX = /^(STM32|GD32|CH32|APM32|AT32|ESP32|ESP8266|RP2040|RP2350|NRF52|MSP430|MM32|CW32|STC8|ATMEGA)/i;

/**
 * 从网络名称中解析出明确的电压数值（单位：V）
 * 支持常见工程命名：
 * - "VIN_24V" / "+24V" / "DC24V" / "24V_PWR" -> 24
 * - "3V3" / "VCC_3V3" / "+3.3V" / "VDD3V3" -> 3.3
 * - "1V8" / "1.8V" -> 1.8
 * - "5V0" / "USB_5V" / "VBUS" -> 5
 */
export function parseVoltageFromNetName(rawNetName: string): number | undefined {
  const net = rawNetName.trim();
  if (!net || GND_NET_REGEX.test(net)) {
    return undefined;
  }

  // 1. 匹配形如 3V3、1V8、5V0、12V5 的硬件标准简写（注意边界，避免把 U3V 等误判）
  const vNotationMatch = net.match(/(?:^|[^A-Za-z0-9])(\d{1,2})[vV](\d)(?:[^A-Za-z0-9]|$)/);
  if (vNotationMatch) {
    const intPart = parseInt(vNotationMatch[1], 10);
    const decPart = parseInt(vNotationMatch[2], 10);
    const val = intPart + decPart / 10;
    if (val > 0 && val <= 100) {
      return val;
    }
  }

  // 2. 匹配形如 +24V、VIN_12V、3.3V、DC48V、+5.0V、PD_20V
  const standardVoltMatch = net.match(/(?:^|[^A-Za-z0-9+.-])\+?(?<volt>\d{1,2}(?:\.\d{1,2})?)\s*[vV](?:DC|AC|IN|OUT|CC|DD|BUS|BAT|_|$)/i);
  if (standardVoltMatch?.groups?.volt) {
    const val = parseFloat(standardVoltMatch.groups.volt);
    if (val > 0 && val <= 100) {
      return val;
    }
  }

  // 3. 常见约定俗成网络别名兜底
  if (/^(VBUS|USB_VBUS|USB_PWR)$/i.test(net)) {
    return 5.0;
  }
  if (/\b2S[_-]?(BAT|LIPO)\b/i.test(net)) {
    return 8.4;
  }
  if (/\b3S[_-]?(BAT|LIPO)\b/i.test(net)) {
    return 12.6;
  }
  if (/^(VBAT|BATT|LIPO|LI_ION)$/i.test(net)) {
    return 4.2;
  }

  return undefined;
}

/** 判断网络是否为地网络 */
export function isGroundNet(netName: string): boolean {
  return GND_NET_REGEX.test(netName.trim());
}

/**
 * 为单个器件依据其自身引脚连接的网络构建初始电气上下文
 */
export function inferSingleComponentContext(
  partName: string,
  pins: PinNetConnection[],
): CircuitElectricalContext {
  const evidenceNotes: string[] = [];
  let maxInputV: number | undefined;
  let outputV: number | undefined;
  let controlV: number | undefined;
  let isBatteryPowered = false;

  // 第一遍：检查所有关联网络是否含电池特征，并收集所有识别出的电压轨
  const netVoltages: Array<{ pin: PinNetConnection; voltage: number }> = [];

  for (const pin of pins) {
    if (!pin.netName || isGroundNet(pin.netName)) {
      continue;
    }

    if (BATTERY_NET_REGEX.test(pin.netName)) {
      isBatteryPowered = true;
      evidenceNotes.push(`引脚 ${pin.pinName || pin.pinNumber} 连接电池网络 "${pin.netName}"（对静态功耗 Iq 敏感）`);
    }

    const v = parseVoltageFromNetName(pin.netName);
    if (v !== undefined) {
      netVoltages.push({ pin, voltage: v });
    }

    // 若控制引脚网络名自带 3V3 / 5V 提示（如 MCU_3V3_PWM）
    if (CONTROL_PIN_REGEX.test(pin.pinName)) {
      if (v !== undefined && v <= 5.5) {
        controlV = v;
        evidenceNotes.push(`控制引脚 ${pin.pinName} 连接 "${pin.netName}"，识别驱动电平 ${v}V`);
      } else if (/(STM32|ESP32|RP2040|3V3)/i.test(pin.netName)) {
        controlV = 3.3;
        evidenceNotes.push(`控制引脚 ${pin.pinName} 连接 "${pin.netName}"，按 3.3V MCU 逻辑电平推断`);
      }
    }
  }

  // 第二遍：结合引脚电气名称分配输入电压与输出电压
  for (const { pin, voltage } of netVoltages) {
    const pName = (pin.pinName || '').trim();
    if (OUTPUT_PIN_REGEX.test(pName)) {
      outputV = voltage;
      evidenceNotes.push(`输出引脚 ${pName} 连接网络 "${pin.netName}" (${voltage}V)`);
    } else if (INPUT_PIN_REGEX.test(pName)) {
      if (maxInputV === undefined || voltage > maxInputV) {
        maxInputV = voltage;
      }
      evidenceNotes.push(`输入/供电引脚 ${pName} 连接网络 "${pin.netName}" (${voltage}V)`);
    }
  }

  // 第三遍：当自定义符号引脚名仅为数字（如 "1"、"2"、"3"）未标 VIN/VOUT 时，采用电压高低拓扑回退推断
  if (netVoltages.length > 0 && maxInputV === undefined) {
    const sorted = [...netVoltages].sort((a, b) => b.voltage - a.voltage);
    maxInputV = sorted[0].voltage;
    evidenceNotes.push(`从关联电源网络 "${sorted[0].pin.netName}" 推断最高工作电压 ${maxInputV}V`);
    if (outputV === undefined && sorted.length >= 2 && sorted[sorted.length - 1].voltage < maxInputV) {
      outputV = sorted[sorted.length - 1].voltage;
      evidenceNotes.push(`从关联低压网络 "${sorted[sorted.length - 1].pin.netName}" 推断次级/输出电压 ${outputV}V`);
    }
  }

  // 针对经典 85V/5V 固定尾缀型号（如 LM2596S-5.0、AMS1117-3.3）补充输出电压预期
  if (outputV === undefined) {
    const fixedSuffix = partName.match(/[-_](3\.3|5\.0|5|12|1\.8|2\.5)(?:\b|V)/i);
    if (fixedSuffix) {
      outputV = parseFloat(fixedSuffix[1]);
    }
  }

  return {
    detectedInputVoltageV: maxInputV,
    detectedOutputVoltageV: outputV,
    detectedControlLogicV: controlV,
    isBatteryPowered,
    evidenceNotes,
  };
}

/**
 * 跨器件全图网表传播推理：
 * 例如 3.3V 供电的 STM32 引脚通过网络 "PWM_DRV" 连接到 MOS 管 Q1 的栅极 "G"，
 * 即使 "PWM_DRV" 网络名不含电压数字，也能自动沿着网表推理出 Q1 的栅极驱动电平为 3.3V！
 */
export function enrichCrossComponentContext(components: SchematicComponentInstance[]): void {
  // 1. 找出图中所有 MCU 及其供电电压（默认现代 32 位 MCU 若无 5V 供电则按 3.3V 计）
  const netToLogicVoltage = new Map<string, { voltage: number; sourceDesc: string }>();

  for (const comp of components) {
    const isMcu =
      MCU_PART_REGEX.test(comp.partName) ||
      (comp.designator.startsWith('U') && /(MCU|CORTEX|RISC-V)/i.test(comp.value || ''));

    if (!isMcu) {
      continue;
    }

    // 确定该 MCU 的主供电电压
    let mcuVdd = comp.context.detectedInputVoltageV;
    if (mcuVdd === undefined || mcuVdd > 5.5) {
      // 检查是否有 3.3V 或 5V 引脚
      for (const p of comp.pins) {
        const v = parseVoltageFromNetName(p.netName);
        if (v !== undefined && v >= 1.8 && v <= 5.5) {
          mcuVdd = v;
          break;
        }
      }
    }
    if (mcuVdd === undefined) {
      // ATMEGA / STC8 默认常见 5V，STM32/ESP32/CH32/GD32 默认 3.3V
      mcuVdd = /^(ATMEGA|STC89)/i.test(comp.partName) ? 5.0 : 3.3;
    }

    // 将该 MCU 除电源和地以外的信号网络登记为该逻辑电平驱动源
    for (const p of comp.pins) {
      if (!p.netName || isGroundNet(p.netName)) {
        continue;
      }
      if (parseVoltageFromNetName(p.netName) !== undefined) {
        continue; // 电源轨本身不是 GPIO 信号线
      }
      netToLogicVoltage.set(p.netName, {
        voltage: mcuVdd,
        sourceDesc: `${comp.designator} (${comp.partName}, ${mcuVdd}V IO)`,
      });
    }
  }

  if (netToLogicVoltage.size === 0) {
    return;
  }

  // 2. 将信号网络的控制电平传播给被驱动的功率 MOS 管、驱动芯片或收发器
  for (const comp of components) {
    if (comp.context.detectedControlLogicV !== undefined) {
      continue;
    }
    if (MCU_PART_REGEX.test(comp.partName)) {
      continue;
    }

    for (const p of comp.pins) {
      const driverInfo = netToLogicVoltage.get(p.netName);
      if (!driverInfo) {
        continue;
      }
      const isControlPin =
        CONTROL_PIN_REGEX.test(p.pinName) ||
        comp.designator.startsWith('Q') || // 三极管 / MOS 管信号脚
        p.pinNumber === '1';               // SOT-23 MOS 管常见 Pin 1 为 Gate

      if (isControlPin) {
        comp.context.detectedControlLogicV = driverInfo.voltage;
        comp.context.evidenceNotes.push(
          `跨器件网表追踪：引脚 ${p.pinName || p.pinNumber} 经网络 "${p.netName}" 由 ${driverInfo.sourceDesc} 驱动，控制电平 ${driverInfo.voltage}V`,
        );
        break;
      }
    }
  }
}
