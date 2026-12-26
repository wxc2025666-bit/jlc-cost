/**
 * 从命名电源轨和器件引脚提取电压约束。网络名只提供估计，证据随结果保留。
 */
import { CircuitElectricalContext, PinNetConnection, SchematicComponentInstance } from './types';

const GND_NET_REGEX = /^~?(GND|AGND|DGND|PGND|VSS|AVSS|COM|0V|EARTH)([_-]?\d*)?$/i;
const BATTERY_NET_REGEX = /(?:^|[^A-Z0-9])(?:VBAT\d*|BATT?(?:ERY)?|LI[_-]?ION|LIPO|[1-6]S(?:BAT|LIPO)?|CR2032|COIN[_-]?CELL)(?:$|[^A-Z0-9])/i;
const BATTERY_SERIES_REGEX = /(?:^|[_-])([1-6])S(?=[_-]|BAT|LIPO|$)/i;
const USB_ALIAS_REGEX = /^(VBUS|USB_VBUS|USB_PWR)$/i;

// 只对明确的输入/供电引脚解释 Vin。SW、PH、LX 等开关节点不代表滤波后的输出。
const SUPPLY_PIN_REGEX = /^(?:P?VIN|AVIN|SVIN|VM|VMOT|VBUS|VBAT|VSUP|V\+|HV|D|DRAIN|VCC|VDD|VDDA|AVDD|DVDD|VCCIO|VDDIO|IOVDD)(?:_?\d+)?$/i;
const OUTPUT_PIN_REGEX = /^(?:V?OUT|VO|REG|SYS)\d*$/i;
const CONTROL_PIN_REGEX = /^(?:G|GATE|IN[1-4AB]?|PWM[1-4AB]?|CTRL|DRV|DIR|STEP|EN|SHDN)$/i;
const PASSIVE_PIN_REGEX = /^(?:P?\d+|A|K|ANODE|CATHODE)?$/i;

const MCU_PART_REGEX = /^(STM32|GD32|CH32|APM32|AT32|ESP32|ESP8266|RP2040|RP2350|NRF52|MSP430|MM32|CW32|STC8|STC89|ATMEGA)/i;
const MCU_IO_SUPPLY_REGEX = /^(?:VDD_?IO|VCC_?IO|IOVDD)(?:_?\d+)?$/i;
const MCU_MAIN_SUPPLY_REGEX = /^(?:VDD|VCC)(?:_?\d+)?$/i;
const MCU_GPIO_REGEX = /^(?:P[A-K]\d{1,2}|P\d+\.\d+|GPIO_?\d+|IO\d+|GP\d+|PWM\d*)$/i;

/** 部分符号将引脚别名和复用功能合写，例如 PA8/TIM1_CH1 或 ~EN~。 */
function primaryPinName(pin: PinNetConnection): string {
  return pin.pinName.trim().split(/[/( \t]/, 1)[0].replace(/~/g, '');
}

/**
 * 解析直流电源命名，如 DC24V、VIN_24V、+3.3V、VDD3V3、1V25。
 * 只接受独立数值或已知电源前缀，不从 -3V3、U3V3、SPI2S 等信号截取片段。
 */
export function parseVoltageFromNetName(rawNetName: string): number | undefined {
  const net = rawNetName.trim();
  if (!net || isGroundNet(net)) return undefined;

  const rail = /(?:^|[_\s/])(?:(?:DC|VIN|PVIN|VOUT|AVDD|DVDD|VDD|VDDA|VCC|VDDIO|VCCIO|VBUS|VBAT|VMOT|PWR)[_-]?)?\+?(?:(\d{1,3})V(\d{1,3})|(\d{1,3}(?:\.\d{1,3})?)\s*V(?:DC|IN|OUT|CC|DD|BUS|BAT)?)(?=$|[_\s/-])/gi;
  let voltage: number | undefined;
  for (const match of net.matchAll(rail)) {
    const value = Number(match[3] ?? `${match[1]}.${match[2]}`);
    if (value <= 0 || (voltage !== undefined && value !== voltage)) return undefined;
    voltage = value;
  }
  if (voltage !== undefined) return voltage;

  if (USB_ALIAS_REGEX.test(net)) return 5;
  const cells = net.match(BATTERY_SERIES_REGEX);
  if (cells && /BAT|LI[_-]?ION|LIPO/i.test(net)) return (Number(cells[1]) * 42) / 10;
  // 单独的 VBAT / VBAT_LIPO 没有串数或电芯化学体系信息，保留未知。
  return undefined;
}

export function isGroundNet(netName: string): boolean {
  return GND_NET_REGEX.test(netName.trim());
}

export function inferSingleComponentContext(
  partName: string,
  pins: PinNetConnection[],
): CircuitElectricalContext {
  const evidenceNotes: string[] = [];
  const outputRails = new Set<number>();
  let maxInputV: number | undefined;
  let fallbackInputV: number | undefined;
  let controlV: number | undefined;
  let isBatteryPowered = false;
  const hasSupplyPin = pins.some((p) => SUPPLY_PIN_REGEX.test(primaryPinName(p)));

  for (const pin of pins) {
    const net = pin.netName.trim();
    if (!net || isGroundNet(net)) continue;
    const name = primaryPinName(pin);
    const voltage = parseVoltageFromNetName(net);
    // IN 既可能是 LDO 输入，也可能是驱动器控制脚。另有 VM/VCC 时不把 IN 当供电。
    const supply = SUPPLY_PIN_REGEX.test(name) || (!hasSupplyPin && /^IN$/i.test(name));
    const passive = !hasSupplyPin && PASSIVE_PIN_REGEX.test(name);

    if ((supply || passive) && BATTERY_NET_REGEX.test(net)) {
      isBatteryPowered = true;
      evidenceNotes.push(`引脚 ${name || pin.pinNumber} 连接电池网络 "${net}"，请核对串数、满充电压与静态电流`);
    }

    if (voltage === undefined) continue;
    if (USB_ALIAS_REGEX.test(net)) {
      evidenceNotes.push(`网络 "${net}" 按默认 USB 供电估计为 5V，快充协商电压需手动确认`);
    } else if (BATTERY_SERIES_REGEX.test(net) && /BAT|LI[_-]?ION|LIPO/i.test(net)) {
      evidenceNotes.push(`电池网络 "${net}" 含串数标注，未注明电压时按每节 4.2V 估算`);
    }

    if (supply) {
      maxInputV = Math.max(maxInputV ?? 0, voltage);
      evidenceNotes.push(`输入/供电引脚 ${name} 连接网络 "${net}" (${voltage}V)`);
    } else if (OUTPUT_PIN_REGEX.test(name)) {
      outputRails.add(voltage);
      evidenceNotes.push(`输出引脚 ${name} 连接网络 "${net}" (${voltage}V)`);
    } else if (CONTROL_PIN_REGEX.test(name)) {
      controlV = Math.min(controlV ?? Infinity, voltage);
      evidenceNotes.push(`控制引脚 ${name} 连接 "${net}"，估计驱动电平 ${voltage}V`);
    } else if (passive) {
      fallbackInputV = Math.max(fallbackInputV ?? 0, voltage);
      evidenceNotes.push(`依据引脚 ${name || pin.pinNumber} 所在网络 "${net}" 估计电压 ${voltage}V`);
    }
  }

  let outputV: number | undefined;
  if (outputRails.size === 1) {
    outputV = [...outputRails][0];
  } else if (outputRails.size > 1) {
    evidenceNotes.push('输出网络存在多个电压，需逐路核对');
  } else {
    const suffix = partName.match(/^(?:LM2596|(?:AMS|LM|LD|AP)1117|LP2985)[A-Z0-9]*[-_](3\.3|5\.0|5|12|1\.8|2\.5)(?:V|\b)/i);
    if (suffix) {
      outputV = Number(suffix[1]);
      evidenceNotes.push(`按稳压器型号后缀估计输出 ${outputV}V`);
    }
  }

  return {
    detectedInputVoltageV: maxInputV ?? fallbackInputV,
    detectedOutputVoltageV: outputV,
    detectedControlLogicV: controlV,
    isBatteryPowered,
    evidenceNotes,
  };
}

function isMcu(comp: SchematicComponentInstance): boolean {
  return MCU_PART_REGEX.test(comp.partName) ||
    (/^U/i.test(comp.designator) && /(MCU|CORTEX|RISC-V)/i.test(comp.value || ''));
}

/**
 * 仅沿可识别的 GPIO → 控制脚传播电平。专用 I/O 供电优先于 MCU 主电源，避免用
 * 其他信号、器件型号或封装脚号猜测缺失的驱动电压。
 */
export function enrichCrossComponentContext(components: SchematicComponentInstance[]): void {
  const signals = new Map<string, { voltage?: number; source: string }>();

  for (const comp of components) {
    if (!isMcu(comp)) continue;
    const ioSupply = comp.pins.filter((pin) => MCU_IO_SUPPLY_REGEX.test(primaryPinName(pin)));
    const supply = ioSupply.length ? ioSupply : comp.pins.filter((pin) => MCU_MAIN_SUPPLY_REGEX.test(primaryPinName(pin)));
    const voltages = new Set(supply.map((pin) => parseVoltageFromNetName(pin.netName)));
    const voltage = voltages.size === 1 ? [...voltages][0] : undefined;
    const vdd = voltage !== undefined && voltage <= 5.5 ? voltage : undefined;

    for (const p of comp.pins) {
      if (!MCU_GPIO_REGEX.test(primaryPinName(p))) continue;
      const net = p.netName.trim();
      if (!net || isGroundNet(net)) continue;
      const source = `${comp.designator}.${p.pinName} (${comp.partName})`;
      const prev = signals.get(net);
      if (!prev) {
        signals.set(net, { voltage: vdd, source });
      } else if (prev.voltage !== vdd) {
        signals.set(net, { source: prev.source + '、' + source });
      }
    }
  }

  for (const comp of components) {
    if (isMcu(comp)) continue;
    for (const p of comp.pins) {
      if (!CONTROL_PIN_REGEX.test(primaryPinName(p))) continue;
      const net = p.netName.trim();
      const driver = signals.get(net);
      if (!driver) continue;
      const note = `跨器件网表追踪：${p.pinName} 经 "${net}" 连接 ${driver.source}`;
      const namedLevel = parseVoltageFromNetName(net);
      if (driver.voltage === undefined || (namedLevel !== undefined && namedLevel !== driver.voltage)) {
        comp.context.detectedControlLogicV = undefined;
        comp.context.evidenceNotes.push(note + '，IO 供电不明或电平冲突，需人工核对');
        break;
      }
      comp.context.detectedControlLogicV = Math.min(comp.context.detectedControlLogicV ?? Infinity, driver.voltage);
      comp.context.evidenceNotes.push(note + `，由 IO 供电估计控制电平 ${driver.voltage}V`);
    }
  }
}
