/**
 * 十大高频“买贵/踩坑”元器件平替工程知识图谱与嘉立创 SMT 基础库对齐数据库
 *
 * 设计原则：
 * 1. 收录新手最常从老旧教程照搬的高溢价型号，以及经过市场大规模量产验证的国产高性价比型号；
 * 2. 完整标注耐压、电流、静态功耗、栅极开启阈值、轨到轨、内置晶振及嘉立创 SMT 基础库/优选库/扩展库等级；
 * 3. 支持无源器件（电阻/电容/二极管）按“封装+规格值+电路工作电压”自动对齐嘉立创 SMT 基础库以省去 ¥20/种 换料费。
 */

import { ComponentCategory, PartSpecProfile, SmtLibraryTier } from './types';

/** 核心元器件档案数据库 */
export const PART_PROFILES_DB: PartSpecProfile[] = [
  // ==========================================================================
  // 1. DC-DC 降压稳压芯片 (functionalGroup: buck_step_down)
  // ==========================================================================
  {
    mpn: 'TPS5430DDAR',
    brand: 'TI (德州仪器)',
    lcscId: 'C9864',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'SOIC-8-EP',
    smtTier: 'extended',
    unitPriceRmb: 7.8,
    bulkPriceRmb: 5.9,
    specs: {
      minVinV: 5.5,
      maxVinV: 36,
      maxCurrentA: 3.0,
      quiescentCurrentUa: 18,
      freqKhz: 500,
      syncRectifier: false,
      keyParamSummary: '5.5~36V 输入 | 3A | 500kHz | 异步(需外部肖特基)',
    },
    fitScenarioSummary: '电赛传统老教程常用宽压降压芯片，可靠性高但溢价明显，且需外接肖特基续流二极管并属 SMT 扩展库。',
    limitationNote: '单价高、需外置续流肖特基二极管、贴片需加收扩展库换料费。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'LM2596S-5.0',
    brand: 'TI / 通用老架构',
    lcscId: 'C29781',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'TO-263-5',
    smtTier: 'extended',
    unitPriceRmb: 4.5,
    bulkPriceRmb: 3.4,
    specs: {
      minVinV: 4.5,
      maxVinV: 40,
      fixedVoutV: 5.0,
      maxCurrentA: 3.0,
      quiescentCurrentUa: 5000,
      freqKhz: 150,
      syncRectifier: false,
      keyParamSummary: '4.5~40V 输入 | 固定 5V/3A | 150kHz | TO-263 大体积异步',
    },
    fitScenarioSummary: '二十年前经典异步降压方案，开关频率仅 150kHz，必须搭配大体积电感、大电解电容和肖特基二极管。',
    limitationNote: '占板面积极大、转换效率偏低（约 75%~80%）、综合外围 BOM 成本高且属 SMT 扩展库。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'MP1584EN-LF-Z',
    brand: 'MPS (芯源系统)',
    lcscId: 'C14259',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'SOIC-8-EP',
    smtTier: 'extended',
    unitPriceRmb: 3.9,
    bulkPriceRmb: 2.9,
    specs: {
      minVinV: 4.5,
      maxVinV: 28,
      maxCurrentA: 3.0,
      quiescentCurrentUa: 100,
      freqKhz: 1500,
      syncRectifier: false,
      keyParamSummary: '4.5~28V 输入 | 3A | 高频可调 | 异步(需肖特基)',
    },
    fitScenarioSummary: '常见航模降压模块主控，高频小电感，但单价仍偏高且异步架构需要续流二极管。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'SCT2430STER',
    brand: '芯洲科技 (SCT)',
    lcscId: 'C500765',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'ESOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 0.85,
    bulkPriceRmb: 0.62,
    specs: {
      minVinV: 3.8,
      maxVinV: 40,
      maxCurrentA: 3.5,
      quiescentCurrentUa: 25,
      freqKhz: 570,
      syncRectifier: true,
      keyParamSummary: '3.8~40V 宽压 | 3.5A | 570kHz | 同步整流(免肖特基)',
    },
    fitScenarioSummary: '24V/12V 工业与机器人供电国产王牌平替！耐压高达 40V，内置下管省去一颗肖特基二极管，属 SMT 优选库免换料费。',
    schematicChangeGuide: 'ESOP-8 封装，重新连接反馈分压电阻（Vref=0.8V），可直接省掉原异步电路的外部续流肖特基二极管。',
  },
  {
    mpn: 'SCT2630STER',
    brand: '芯洲科技 (SCT)',
    lcscId: 'C2837955',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'ESOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 1.45,
    bulkPriceRmb: 1.12,
    specs: {
      minVinV: 4.5,
      maxVinV: 60,
      maxCurrentA: 3.0,
      quiescentCurrentUa: 25,
      freqKhz: 570,
      syncRectifier: true,
      keyParamSummary: '4.5~60V 超宽高压输入 | 3A | 570kHz | 平替 LMR51610/TPS54360',
    },
    fitScenarioSummary: '36V/48V 电池组与高压电机母线降压首选国产 60V 高耐压降压芯片，高性价比替代 TI 60V LMR51610 / TPS54360 系列。',
    schematicChangeGuide: 'ESOP-8 散热焊盘封装，核对反馈分压电阻（Vref=0.8V）。',
  },
  {
    mpn: 'ETA2842S2G',
    brand: '钰泰半导体 (ETA)',
    lcscId: 'C268715',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'SOT-23-6',
    smtTier: 'preferred',
    unitPriceRmb: 0.78,
    bulkPriceRmb: 0.56,
    specs: {
      minVinV: 4.5,
      maxVinV: 38,
      maxCurrentA: 3.0,
      quiescentCurrentUa: 200,
      freqKhz: 600,
      syncRectifier: true,
      keyParamSummary: '4.5~38V 宽压 | 3A | SOT-23-6 超小封装 | 同步整流',
    },
    fitScenarioSummary: '高耐压（38V）小体积 3A 同步降压，适合空间受限的 12V/24V 控制板降压到 5V 或 3.3V。',
    schematicChangeGuide: '改用紧凑 SOT-23-6 封装，省去续流二极管，搭配 4.7uH~10uH 小贴片功率电感即可。',
  },
  {
    mpn: 'MT2492',
    brand: '航天民芯 ( Xi’an Aerosemi )',
    lcscId: 'C89358',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'SOT-23-6',
    smtTier: 'basic',
    unitPriceRmb: 0.32,
    bulkPriceRmb: 0.22,
    specs: {
      minVinV: 4.5,
      maxVinV: 16,
      maxCurrentA: 2.0,
      quiescentCurrentUa: 200,
      freqKhz: 600,
      syncRectifier: true,
      keyParamSummary: '4.5~16V 输入(上限16V!) | 2A | 同步整流 | SMT 基础库',
    },
    fitScenarioSummary: '12V/9V 输入转 5V/3.3V 极致省钱神器，属于嘉立创 SMT 基础库，单价仅三毛钱。',
    limitationNote: '最高输入耐压仅 16V，严禁用于 20V PD 或 24V 工业电源总线！',
    schematicChangeGuide: '仅限 ≤12V 系统使用（Vref=0.6V），外围仅需电感、自举电容与两颗反馈电阻。',
  },
  {
    mpn: 'SY8089AAAC',
    brand: '矽力杰 (Silergy)',
    lcscId: 'C78988',
    category: 'dcdc_regulator',
    functionalGroup: 'buck_step_down',
    packageName: 'SOT-23-5',
    smtTier: 'basic',
    unitPriceRmb: 0.28,
    bulkPriceRmb: 0.19,
    specs: {
      minVinV: 2.7,
      maxVinV: 5.5,
      maxCurrentA: 2.0,
      quiescentCurrentUa: 55,
      freqKhz: 1500,
      syncRectifier: true,
      keyParamSummary: '2.7~5.5V 低压输入(上限5.5V!) | 2A | 1.5MHz | SMT 基础库',
    },
    fitScenarioSummary: 'USB 5V 或单节锂电池高效转 3.3V/1.8V 黄金型号（效率 >92%，远优于 AMS1117 发热方案），SMT 基础库。',
    limitationNote: '极限耐压仅 5.5V~6V，绝对不可接入 9V/12V/24V 电源，否则上电瞬间击穿！',
    schematicChangeGuide: 'SOT-23-5 极简外围（2.2uH 小电感 + 22uF 陶瓷电容），无需自举电容。',
  },

  // ==========================================================================
  // 2. LDO 线性稳压器 (functionalGroup: ldo_3v3)
  // ==========================================================================
  {
    mpn: 'LP2985AIM5-3.3/NOPB',
    brand: 'TI (德州仪器)',
    lcscId: 'C9250',
    category: 'ldo_regulator',
    functionalGroup: 'ldo_3v3',
    packageName: 'SOT-23-5',
    smtTier: 'extended',
    unitPriceRmb: 3.1,
    bulkPriceRmb: 2.3,
    specs: {
      minVinV: 3.8,
      maxVinV: 16,
      fixedVoutV: 3.3,
      maxCurrentA: 0.15,
      quiescentCurrentUa: 95,
      keyParamSummary: '最高 16V 输入 | 3.3V/150mA | Iq=95uA | SOT-23-5',
    },
    fitScenarioSummary: '早期 Arduino/开源飞控原理图常抄的进口 SOT-23-5 3.3V LDO，价格贵且属扩展库。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'AMS1117-3.3',
    brand: 'AMS / 通用',
    lcscId: 'C6186',
    category: 'ldo_regulator',
    functionalGroup: 'ldo_3v3',
    packageName: 'SOT-223',
    smtTier: 'basic',
    unitPriceRmb: 0.32,
    bulkPriceRmb: 0.21,
    specs: {
      minVinV: 4.5,
      maxVinV: 15,
      fixedVoutV: 3.3,
      maxCurrentA: 0.8,
      quiescentCurrentUa: 5000,
      keyParamSummary: '4.5~15V 输入 | 3.3V/800mA | 压差高达 1.2V | Iq=5000uA(耗电大!)',
    },
    fitScenarioSummary: 'USB 5V 常电开发板最普及的基础库 LDO，便宜好焊，但压差大、静态功耗高达 5mA。',
    limitationNote: '严禁用于单节锂电池低功耗待机设备（4.2V 放电到 3.8V 就会因压差不足掉电，且 5mA 待机电流会迅速耗光电池）。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'ME6211C33M5G-N',
    brand: '南京微盟 (Microne)',
    lcscId: 'C82942',
    category: 'ldo_regulator',
    functionalGroup: 'ldo_3v3',
    packageName: 'SOT-23-5',
    smtTier: 'basic',
    unitPriceRmb: 0.22,
    bulkPriceRmb: 0.15,
    specs: {
      minVinV: 3.5,
      maxVinV: 6.0,
      fixedVoutV: 3.3,
      maxCurrentA: 0.5,
      quiescentCurrentUa: 40,
      keyParamSummary: '3.5~6.0V 输入 | 3.3V/500mA | 低压差 | Iq=40uA | SMT 基础库',
    },
    fitScenarioSummary: '5V 或单节锂电池转 3.3V 国民级基础库 LDO，体积小、纹波低、带 EN 使能脚。',
    limitationNote: '最高输入耐压 6.0V，不可直接接 9V/12V/24V！',
    pinCompatibleWith: ['LP2985AIM5-3.3/NOPB'],
    schematicChangeGuide: 'SOT-23-5 标准引脚（1-VIN, 2-GND, 3-EN, 4-NC/BP, 5-VOUT），可平替 LP2985-3.3（仅限 ≤5.5V 输入）。',
  },
  {
    mpn: 'XC6206P332MR',
    brand: '特瑞仕 / 国产通用',
    lcscId: 'C5446',
    category: 'ldo_regulator',
    functionalGroup: 'ldo_3v3',
    packageName: 'SOT-23',
    smtTier: 'basic',
    unitPriceRmb: 0.12,
    bulkPriceRmb: 0.08,
    specs: {
      minVinV: 3.5,
      maxVinV: 6.0,
      fixedVoutV: 3.3,
      maxCurrentA: 0.2,
      quiescentCurrentUa: 1.0,
      keyParamSummary: '3.5~6.0V 输入 | 3.3V/200mA | Iq=1uA 超低静态电流 | SMT 基础库',
    },
    fitScenarioSummary: '锂电池/纽扣电池低功耗传感器节点首选，静态电流仅 1uA，单价仅一毛二且属基础库！',
    limitationNote: '耐压 6.0V 上限，输出电流 200mA（带 Wi-Fi 射频大峰值电流时建议改用 ME6211 或 SY8089）。',
    schematicChangeGuide: '3 脚 SOT-23 极简封装，前后各配一颗 1uF~10uF 陶瓷电容即可稳定工作。',
  },
  {
    mpn: 'HT7533-1',
    brand: '合泰 (Holtek) / 国产通用',
    lcscId: 'C14289',
    category: 'ldo_regulator',
    functionalGroup: 'ldo_3v3',
    packageName: 'SOT-89-3',
    smtTier: 'preferred',
    unitPriceRmb: 0.28,
    bulkPriceRmb: 0.19,
    specs: {
      minVinV: 3.6,
      maxVinV: 30,
      fixedVoutV: 3.3,
      maxCurrentA: 0.1,
      quiescentCurrentUa: 2.5,
      keyParamSummary: '3.6~30V 高耐压输入 | 3.3V/100mA | Iq=2.5uA | SMT 优选库',
    },
    fitScenarioSummary: '9V/12V/24V 高压总线直接给低功耗单片机稳压 3.3V 的省钱利器，耐压达 30V 且静态电流仅 2.5uA！',
    limitationNote: '最大电流 100mA，高压差大电流时请注意线性发热功率 P=(Vin-3.3)*I。',
    schematicChangeGuide: 'SOT-89-3 封装，注意引脚顺序（1-GND, 2-VIN, 3-VOUT）需按符号核对连线。',
  },

  // ==========================================================================
  // 3. 电机驱动与半桥栅极驱动 (dual_dc_motor_driver / single_motor_driver / half_bridge_gate)
  // ==========================================================================
  {
    mpn: 'TB6612FNG,C,8,EL',
    brand: '东芝 (Toshiba)',
    lcscId: 'C82933',
    category: 'motor_gate_driver',
    functionalGroup: 'dual_dc_motor_driver',
    packageName: 'SSOP-24',
    smtTier: 'extended',
    unitPriceRmb: 7.9,
    bulkPriceRmb: 6.2,
    specs: {
      minVinV: 2.5,
      maxVinV: 13.5,
      maxCurrentA: 1.2,
      keyParamSummary: 'VM 2.5~13.5V | 双路有刷 1.2A(峰值3.2A) | SSOP-24 引脚繁多',
    },
    fitScenarioSummary: '智能车教程最常抄的双路电机驱动，价格长期偏高、引脚多占空间且属扩展库。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'DRV8833PWPR',
    brand: 'TI (德州仪器)',
    lcscId: 'C50506',
    category: 'motor_gate_driver',
    functionalGroup: 'dual_dc_motor_driver',
    packageName: 'HTSSOP-16-EP',
    smtTier: 'extended',
    unitPriceRmb: 4.2,
    bulkPriceRmb: 3.1,
    specs: {
      minVinV: 2.7,
      maxVinV: 10.8,
      maxCurrentA: 1.5,
      keyParamSummary: 'VM 2.7~10.8V | 双路有刷/单步进 1.5A | HTSSOP-16',
    },
    fitScenarioSummary: 'TI 经典低压双路 H 桥驱动，性能好但进口原装价格较高且属扩展库。',
    limitationNote: '最高耐压仅 10.8V，不可接 12V 满电锂电组或 24V 电机。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'AT8833',
    brand: '中微爱芯 (AiP)',
    lcscId: 'C2837959',
    category: 'motor_gate_driver',
    functionalGroup: 'dual_dc_motor_driver',
    packageName: 'ETSSOP-16',
    smtTier: 'preferred',
    unitPriceRmb: 1.1,
    bulkPriceRmb: 0.82,
    specs: {
      minVinV: 2.7,
      maxVinV: 11.0,
      maxCurrentA: 1.5,
      keyParamSummary: 'VM 2.7~11V | 双路 H 桥 1.5A | Pin-to-Pin 直替 DRV8833',
    },
    fitScenarioSummary: '国产成熟 Pin-to-Pin 原位平替 DRV8833（亦可替代 ≤10V 场景的 TB6612），单价立降 75% 且属优选库！',
    limitationNote: 'VM 上限 11V，若电机母线为 12V~24V 请改用两颗 AT8236 或 RZ7899。',
    pinCompatibleWith: ['DRV8833PWPR'],
    schematicChangeGuide: '与 DRV8833PWPR 引脚完全一致，可直接原位替换；替代 TB6612 时可省去独立逻辑供电脚 VCC。',
  },
  {
    mpn: 'DRV8870DDAR',
    brand: 'TI (德州仪器)',
    lcscId: 'C86588',
    category: 'motor_gate_driver',
    functionalGroup: 'single_hv_motor_driver',
    packageName: 'HSOP-8',
    smtTier: 'extended',
    unitPriceRmb: 4.8,
    bulkPriceRmb: 3.6,
    specs: {
      minVinV: 6.5,
      maxVinV: 45,
      maxCurrentA: 3.6,
      keyParamSummary: 'VM 6.5~45V | 单路 H 桥峰值 3.6A | 带电流斩波限流',
    },
    fitScenarioSummary: 'TI 12V/24V/36V 直流有刷电机驱动，进口单价较高且属扩展库。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'AT8236',
    brand: '中微爱芯 (AiP)',
    lcscId: 'C2920046',
    category: 'motor_gate_driver',
    functionalGroup: 'single_hv_motor_driver',
    packageName: 'ESOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 1.15,
    bulkPriceRmb: 0.88,
    specs: {
      minVinV: 5.5,
      maxVinV: 40,
      maxCurrentA: 4.0,
      keyParamSummary: 'VM 5.5~40V | 单路 H 桥峰值 6A(持续4A) | Pin-to-Pin 兼容 DRV8870',
    },
    fitScenarioSummary: '12V/24V 机器人大电流有刷电机驱动性价比之王，Pin-to-Pin 平替 DRV8870，优选库免换料费！',
    pinCompatibleWith: ['DRV8870DDAR'],
    schematicChangeGuide: 'ESOP-8 引脚与 DRV8870 完全兼容，核对 ISEN 采样限流电阻阈值即可原位替换。',
  },
  {
    mpn: 'IR2104STRPBF',
    brand: 'Infineon (英飞凌)',
    lcscId: 'C23612',
    category: 'motor_gate_driver',
    functionalGroup: 'half_bridge_gate_driver',
    packageName: 'SOP-8',
    smtTier: 'extended',
    unitPriceRmb: 5.6,
    bulkPriceRmb: 4.3,
    specs: {
      minVinV: 10,
      maxVinV: 20,
      maxCurrentA: 0.21,
      keyParamSummary: 'VCC 10~20V | 600V 高压侧自举半桥驱动 | 内置死区 | SOP-8',
    },
    fitScenarioSummary: '无刷电机（BLDC）与同步 Buck 最经典的半桥 MOS 驱动器，但进口英飞凌单价高（三相需 3 颗就要 ¥16.8）。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'EG2104M',
    brand: '屹晶微 (EGmicro)',
    lcscId: 'C256065',
    category: 'motor_gate_driver',
    functionalGroup: 'half_bridge_gate_driver',
    packageName: 'SOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 0.78,
    bulkPriceRmb: 0.55,
    specs: {
      minVinV: 10,
      maxVinV: 20,
      maxCurrentA: 0.6,
      keyParamSummary: 'VCC 10~20V | 600V 半桥自举驱动 | 驱动电流更大 | Pin-to-Pin 直替 IR2104',
    },
    fitScenarioSummary: '国内电源与无刷电调出货量极大的国产经典芯片，SOP-8 原位直替 IR2104，3 颗立省 ¥14.5 + 免 ¥20 换料费！',
    pinCompatibleWith: ['IR2104STRPBF'],
    schematicChangeGuide: 'SOP-8 引脚定义（VCC/IN/~SD/COM/LO/VS/HO/VB）与 IR2104 100% 一致，直接原位替换。',
  },

  // ==========================================================================
  // 4. USB 转串口芯片 (functionalGroup: usb_uart)
  // ==========================================================================
  {
    mpn: 'FT232RL-REEL',
    brand: 'FTDI',
    lcscId: 'C8690',
    category: 'usb_uart_bridge',
    functionalGroup: 'usb_uart',
    packageName: 'SSOP-28',
    smtTier: 'extended',
    unitPriceRmb: 14.5,
    bulkPriceRmb: 11.8,
    specs: {
      minVinV: 3.3,
      maxVinV: 5.5,
      builtInCrystal: true,
      keyParamSummary: 'USB2.0 转全功能 UART | 最高 3Mbps | 独立 VIO | SSOP-28',
    },
    fitScenarioSummary: '工业级老牌进口串口桥接芯片，驱动稳定但价格极贵（单颗抵一整块 MCU 开发板）。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'CP2102N-A02-GQFN28',
    brand: 'Silicon Labs',
    lcscId: 'C969171',
    category: 'usb_uart_bridge',
    functionalGroup: 'usb_uart',
    packageName: 'QFN-28',
    smtTier: 'extended',
    unitPriceRmb: 7.8,
    bulkPriceRmb: 6.1,
    specs: {
      minVinV: 3.0,
      maxVinV: 5.5,
      builtInCrystal: true,
      keyParamSummary: 'USB 转 UART | 3Mbps | QFN-28 体积小但手焊困难 | 扩展库',
    },
    fitScenarioSummary: 'ESP32 官方开发板常用串口芯片，单价较贵且 QFN-28 新手手焊返修较难。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'CH340G',
    brand: '沁恒微电子 (WCH)',
    lcscId: 'C14267',
    category: 'usb_uart_bridge',
    functionalGroup: 'usb_uart',
    packageName: 'SOP-16',
    smtTier: 'basic',
    unitPriceRmb: 1.85,
    bulkPriceRmb: 1.55,
    specs: {
      minVinV: 3.3,
      maxVinV: 5.5,
      builtInCrystal: false,
      keyParamSummary: 'USB 转 UART | 2Mbps | 必须外接 12MHz 晶振 + 2 颗谐振电容',
    },
    fitScenarioSummary: '早期最普及的国产串口芯片，但必须外挂 12MHz 晶振和两颗 22pF 电容，既多花元件钱又可能因晶振虚焊不识别。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'CH340C',
    brand: '沁恒微电子 (WCH)',
    lcscId: 'C84681',
    category: 'usb_uart_bridge',
    functionalGroup: 'usb_uart',
    packageName: 'SOP-16',
    smtTier: 'basic',
    unitPriceRmb: 1.88,
    bulkPriceRmb: 1.58,
    specs: {
      minVinV: 3.3,
      maxVinV: 5.5,
      builtInCrystal: true,
      keyParamSummary: 'USB 转 UART | 内置时钟免外挂晶振 | Pin-to-Pin 兼容 CH340G(保留DTR/RTS)',
    },
    fitScenarioSummary: '需要一键自动下载电路（用到 DTR/RTS，如 ESP32/STM32 ISP）的首选，原位替代 CH340G 并直接删掉外部晶振和匹配电容！',
    pinCompatibleWith: ['CH340G'],
    schematicChangeGuide: '与 CH340G 引脚完全一致，直接删掉 7/8 脚外接的 12MHz 晶振与两颗匹配电容悬空即可。',
  },
  {
    mpn: 'CH340N',
    brand: '沁恒微电子 (WCH)',
    lcscId: 'C2977778',
    category: 'usb_uart_bridge',
    functionalGroup: 'usb_uart',
    packageName: 'SOP-8',
    smtTier: 'basic',
    unitPriceRmb: 1.35,
    bulkPriceRmb: 1.12,
    specs: {
      minVinV: 3.3,
      maxVinV: 5.5,
      builtInCrystal: true,
      keyParamSummary: 'USB 转纯 TX/RX | SOP-8 极小封装 | 内置晶振 | SMT 基础库',
    },
    fitScenarioSummary: '仅需 TXD/RXD 调试打印时的极致省钱极简方案，仅 8 个引脚、内置晶振、基础库免换料费！',
    limitationNote: '无 DTR/RTS 流控引脚，若需 ESP32 自动复位下载请选 CH340C 或 CH343P。',
    schematicChangeGuide: 'SOP-8 极简电路，外围仅需两颗退耦电容。',
  },
  {
    mpn: 'CH343P',
    brand: '沁恒微电子 (WCH)',
    lcscId: 'C2897471',
    category: 'usb_uart_bridge',
    functionalGroup: 'usb_uart',
    packageName: 'EMSOP-10',
    smtTier: 'preferred',
    unitPriceRmb: 2.1,
    bulkPriceRmb: 1.75,
    specs: {
      minVinV: 3.0,
      maxVinV: 5.5,
      builtInCrystal: true,
      keyParamSummary: '高达 6Mbps 高速 UART | 独立 VIO(支持1.8V/3.3V/5V IO) | 带 DTR/RTS | 内置晶振',
    },
    fitScenarioSummary: '全面平替高价 FT232RL 与 CP2102N！支持 6Mbps 高波特率与 1.8V~5V 独立 IO 电平，成本直降 85%。',
    schematicChangeGuide: '将 VIO 脚接到目标 MCU 的 VDD（如 3.3V 或 1.8V），即可实现无电平转换直连并保留自动下载功能。',
  },

  // ==========================================================================
  // 5. RS485 / CAN 总线收发器 (rs485_transceiver / can_transceiver)
  // ==========================================================================
  {
    mpn: 'MAX485ESA+T',
    brand: 'ADI / Maxim',
    lcscId: 'C19738',
    category: 'bus_transceiver',
    functionalGroup: 'rs485_transceiver',
    packageName: 'SOP-8',
    smtTier: 'extended',
    unitPriceRmb: 5.8,
    bulkPriceRmb: 4.5,
    specs: {
      minVinV: 4.75,
      maxVinV: 5.25,
      keyParamSummary: '仅支持 5V 供电(3.3V不工作!) | 半双工 RS485 | 2.5Mbps | SOP-8',
    },
    fitScenarioSummary: '老教材标配 RS485 芯片，不仅进口正品贵，而且只支持 5V 供电，直接接 3.3V 单片机存在电平隐患。',
    limitationNote: '3.3V 供电下无法正常工作！',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'SIT3088EESA',
    brand: '芯力特 (SIT)',
    lcscId: 'C284086',
    category: 'bus_transceiver',
    functionalGroup: 'rs485_transceiver',
    packageName: 'SOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 0.65,
    bulkPriceRmb: 0.46,
    specs: {
      minVinV: 3.0,
      maxVinV: 5.5,
      keyParamSummary: '3.0~5.5V 宽压兼容(3.3V/5V通吃) | ±15kV ESD | Pin-to-Pin 直替 MAX485/3485',
    },
    fitScenarioSummary: '国产工业级宽供电 RS485 收发器，3.3V 和 5V 系统通用，SOP-8 原位直替 MAX485，单价仅六毛五！',
    pinCompatibleWith: ['MAX485ESA+T'],
    schematicChangeGuide: 'SOP-8 引脚（RO/~RE/DE/DI/GND/A/B/VCC）与 MAX485/MAX3485 100% 一致，可直接原位替换。',
  },
  {
    mpn: 'TJA1050T/CM,118',
    brand: 'NXP (恩智浦)',
    lcscId: 'C8714',
    category: 'bus_transceiver',
    functionalGroup: 'can_transceiver',
    packageName: 'SOP-8',
    smtTier: 'extended',
    unitPriceRmb: 3.6,
    bulkPriceRmb: 2.8,
    specs: {
      minVinV: 4.75,
      maxVinV: 5.25,
      keyParamSummary: '5V 供电 CAN 收发器 | 1Mbps | SOP-8 | 扩展库',
    },
    fitScenarioSummary: '传统汽车/机器人教程常用 CAN 收发器，需 5V 供电，进口件成本偏高。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'SIT1051T/3',
    brand: '芯力特 (SIT)',
    lcscId: 'C2689050',
    category: 'bus_transceiver',
    functionalGroup: 'can_transceiver',
    packageName: 'SOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 0.85,
    bulkPriceRmb: 0.62,
    specs: {
      minVinV: 4.5,
      maxVinV: 5.5,
      keyParamSummary: '支持 5Mbps CAN FD | 5脚自带 VIO 支持 3.3V MCU 电平直连 | SOP-8',
    },
    fitScenarioSummary: '国产高性价比 CAN / CAN FD 收发器，第 5 脚接 3.3V 即可与 STM32 无缝电平匹配，单价不到一块钱！',
    pinCompatibleWith: ['TJA1050T/CM,118'],
    schematicChangeGuide: 'SOP-8 引脚高度兼容 TJA1050，建议将 Pin 5 (VIO) 连接至 MCU 的 3.3V 电源以获得最佳逻辑电平匹配。',
  },

  // ==========================================================================
  // 6. 功率与小信号 MOS 管 (functionalGroup: nmos_power_switch)
  // ==========================================================================
  {
    mpn: 'IRF540NPBF',
    brand: 'Infineon (英飞凌)',
    lcscId: 'C2590',
    category: 'power_mosfet',
    functionalGroup: 'nmos_power_switch',
    packageName: 'TO-220-3',
    smtTier: 'extended',
    unitPriceRmb: 3.8,
    bulkPriceRmb: 2.9,
    specs: {
      maxVinV: 100,
      maxCurrentA: 33,
      minGateDriveV: 6.5,
      rdsOnMohm: 44,
      keyParamSummary: '100V/33A | 标准栅极(需 10V 驱动! 3.3V 下无法完全导通) | TO-220 插件',
    },
    fitScenarioSummary: '新手最爱从模电课本搬上电路板的 NMOS，但开启阈值 Vgs(th) 高达 2~4V（完全导通需 10V），用 3.3V 单片机 IO 直推会处于半导通高阻态急剧发热烧管！',
    limitationNote: '严禁使用 3.3V GPIO 直接驱动栅极带大负载！且 TO-220 需人工手焊。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'SI2302CDS-T1-GE3',
    brand: 'Vishay (威世)',
    lcscId: 'C10487',
    category: 'power_mosfet',
    functionalGroup: 'nmos_power_switch',
    packageName: 'SOT-23',
    smtTier: 'extended',
    unitPriceRmb: 0.85,
    bulkPriceRmb: 0.62,
    specs: {
      maxVinV: 20,
      maxCurrentA: 2.8,
      minGateDriveV: 2.5,
      rdsOnMohm: 57,
      keyParamSummary: '20V/2.8A | 支持 2.5V/3.3V 驱动 | 进口 SOT-23 扩展库',
    },
    fitScenarioSummary: '进口低压小信号 NMOS，单价贵且属扩展库，用国产基础库型号可直接省钱+免换料费。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'CJ3400',
    brand: '长晶科技 (JSCJ)',
    lcscId: 'C20917',
    category: 'power_mosfet',
    functionalGroup: 'nmos_power_switch',
    packageName: 'SOT-23',
    smtTier: 'basic',
    unitPriceRmb: 0.14,
    bulkPriceRmb: 0.09,
    specs: {
      maxVinV: 30,
      maxCurrentA: 5.8,
      minGateDriveV: 2.5,
      rdsOnMohm: 26.5,
      keyParamSummary: '30V/5.8A | Vgs=2.5V/3.3V 低阻完全导通(26.5mΩ) | SMT 基础库!',
    },
    fitScenarioSummary: '3.3V 单片机直驱电磁阀/灯带/继电器/小电机的国民级 SMT 基础库 NMOS，30V 耐压覆盖 12V/24V 负载，单价仅一毛四！',
    limitationNote: '最高漏源耐压 Vds=30V（驱动 24V 感性负载务必并联续流二极管防反电动势击穿；超 10A 持续大电流请选 NCE6050KA）。',
    pinCompatibleWith: ['SI2302CDS-T1-GE3'],
    schematicChangeGuide: 'SOT-23 标准引脚（1-G, 2-S, 3-D），建议栅极串联 22R~100R 电阻并加 10k 下拉电阻防上电误导通。',
  },
  {
    mpn: 'NCE6050KA',
    brand: '新洁能 (NCEPOWER)',
    lcscId: 'C161809',
    category: 'power_mosfet',
    functionalGroup: 'nmos_power_switch',
    packageName: 'TO-252-2',
    smtTier: 'preferred',
    unitPriceRmb: 0.95,
    bulkPriceRmb: 0.72,
    specs: {
      maxVinV: 60,
      maxCurrentA: 50,
      minGateDriveV: 3.0,
      rdsOnMohm: 13,
      keyParamSummary: '60V/50A 大功率 | Logic-Level 低开启阈值(支持 3.3V/4.5V 直驱) | 贴片 TO-252',
    },
    fitScenarioSummary: '大电流加热棒/直流大负载平替 IRF540N 的国产逻辑电平贴片 MOS，解决了 3.3V/5V 单片机直驱不导通发烫的致命痛点！',
    schematicChangeGuide: 'TO-252 贴片封装（免人工插件），高频 PWM 开关时建议搭配栅极驱动芯片以减小开关损耗。',
  },

  // ==========================================================================
  // 7. 运算放大器与电流检测放大器 (dual_opamp / current_sense_amp)
  // ==========================================================================
  {
    mpn: 'OPA2333AIDR',
    brand: 'TI (德州仪器)',
    lcscId: 'C38370',
    category: 'opamp_current_sense',
    functionalGroup: 'dual_opamp',
    packageName: 'SOIC-8',
    smtTier: 'extended',
    unitPriceRmb: 11.5,
    bulkPriceRmb: 8.9,
    specs: {
      minVinV: 1.8,
      maxVinV: 5.5,
      quiescentCurrentUa: 34,
      railToRail: true,
      keyParamSummary: '1.8~5.5V | 零漂移微伏级精密轨到轨双运放 | SOIC-8',
    },
    fitScenarioSummary: 'TI 顶级零漂移精密双运放，一般传感器放大用它属于性能过剩，单颗超 11 元。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'RS8552XK',
    brand: '润石科技 (RUNIC)',
    lcscId: 'C255568',
    category: 'opamp_current_sense',
    functionalGroup: 'dual_opamp',
    packageName: 'SOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 1.35,
    bulkPriceRmb: 0.98,
    specs: {
      minVinV: 2.5,
      maxVinV: 5.5,
      quiescentCurrentUa: 130,
      railToRail: true,
      keyParamSummary: '2.5~5.5V | 自稳零超低失调轨到轨双运放 | Pin-to-Pin 直替 OPA2333',
    },
    fitScenarioSummary: '国产零漂移精密轨到轨双运放，SOP-8 原位直替 OPA2333，单颗立省 ¥10+ 且属 SMT 优选库！',
    pinCompatibleWith: ['OPA2333AIDR'],
    schematicChangeGuide: '标准双运放 SOP-8 引脚，可直接 Pin-to-Pin 原位替换（注意供电上限 5.5V）。',
  },
  {
    mpn: 'LMV358IDR',
    brand: '通用 / 国产轨到轨',
    lcscId: 'C7972',
    category: 'opamp_current_sense',
    functionalGroup: 'dual_opamp',
    packageName: 'SOIC-8',
    smtTier: 'basic',
    unitPriceRmb: 0.26,
    bulkPriceRmb: 0.18,
    specs: {
      minVinV: 2.7,
      maxVinV: 5.5,
      quiescentCurrentUa: 140,
      railToRail: true,
      keyParamSummary: '2.7~5.5V | 轨到轨输出通用双运放 | SMT 基础库!',
    },
    fitScenarioSummary: '3.3V/5V 单电源常规信号调理极高性价比基础库双运放（克服传统 LM358 在 3.3V 下最高只能输出 1.8V 的死区缺陷）。',
    limitationNote: '最高供电 5.5V（若运放由 12V/24V 直接供电则不可使用！）；微伏级电桥精密测量请选 RS8552XK。',
    pinCompatibleWith: ['OPA2333AIDR'],
    schematicChangeGuide: '标准双运放 SOP-8 引脚，适用于 ≤5.5V 单电源普通模拟采样电路。',
  },
  {
    mpn: 'INA199A1DCKR',
    brand: 'TI (德州仪器)',
    lcscId: 'C77928',
    category: 'opamp_current_sense',
    functionalGroup: 'current_sense_amp',
    packageName: 'SC-70-6',
    smtTier: 'extended',
    unitPriceRmb: 3.9,
    bulkPriceRmb: 2.9,
    specs: {
      minVinV: 2.7,
      maxVinV: 26,
      keyParamSummary: '共模耐压 -0.3~26V | 50V/V 增益双向电流检测放大器 | SC-70-6',
    },
    fitScenarioSummary: '电机 FOC 与电源高边/低边采样常用进口电流放大器，多相采样用 3 颗成本高。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'TP181A1-CR',
    brand: '思瑞浦 (3PEAK)',
    lcscId: 'C268536',
    category: 'opamp_current_sense',
    functionalGroup: 'current_sense_amp',
    packageName: 'SC-70-6',
    smtTier: 'preferred',
    unitPriceRmb: 0.68,
    bulkPriceRmb: 0.49,
    specs: {
      minVinV: 2.7,
      maxVinV: 26,
      keyParamSummary: '共模耐压 26V(兼容36V型号可选) | 50V/V 增益 | Pin-to-Pin 直替 INA199A1',
    },
    fitScenarioSummary: '思瑞浦成熟车规/工业级电流检测放大器，SC-70-6 原位直替 INA199A1，单价直降 82% 且属优选库！',
    pinCompatibleWith: ['INA199A1DCKR'],
    schematicChangeGuide: 'SC-70-6 引脚与增益倍数（50V/V）与 INA199A1 完全一致，直接原位替换。',
  },

  // ==========================================================================
  // 8. 锂电充放电管理与 Type-C PD 快充诱骗 (lipo_charger / usb_pd_sink)
  // ==========================================================================
  {
    mpn: 'LTC4054ES5-4.2#TRMPBF',
    brand: 'ADI / Linear',
    lcscId: 'C9508',
    category: 'battery_pd_power',
    functionalGroup: 'lipo_charger',
    packageName: 'TSOT-23-5',
    smtTier: 'extended',
    unitPriceRmb: 9.8,
    bulkPriceRmb: 7.5,
    specs: {
      minVinV: 4.25,
      maxVinV: 6.5,
      fixedVoutV: 4.2,
      maxCurrentA: 0.8,
      keyParamSummary: '5V 输入 | 4.2V 单节锂电充电最大 800mA | SOT-23-5',
    },
    fitScenarioSummary: '国外开源便携设备原理图最常见的 SOT-23-5 充电芯片，ADI 原厂件近 10 元一颗。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'LP4054HSPF',
    brand: '微源半导体 (LowPowerSemi)',
    lcscId: 'C90967',
    category: 'battery_pd_power',
    functionalGroup: 'lipo_charger',
    packageName: 'SOT-23-5',
    smtTier: 'preferred',
    unitPriceRmb: 0.25,
    bulkPriceRmb: 0.17,
    specs: {
      minVinV: 4.0,
      maxVinV: 6.5,
      fixedVoutV: 4.2,
      maxCurrentA: 0.5,
      keyParamSummary: '输入耐压高达 28V OVP 保护 | 4.2V 锂电充电 | Pin-to-Pin 直替 LTC4054',
    },
    fitScenarioSummary: '自带输入过压保护的国产 SOT-23-5 充电 IC，Pin-to-Pin 原位直替 LTC4054，成本从 ¥9.8 降到 ¥0.25！',
    pinCompatibleWith: ['LTC4054ES5-4.2#TRMPBF'],
    schematicChangeGuide: 'SOT-23-5 引脚一致，核对 PROG 脚电流设定电阻公式（Ibat = 1000V / Rprog）。',
  },
  {
    mpn: 'FUSB302BMPX',
    brand: 'onsemi (安森美)',
    lcscId: 'C132291',
    category: 'battery_pd_power',
    functionalGroup: 'usb_pd_sink',
    packageName: 'MLP-14',
    smtTier: 'extended',
    unitPriceRmb: 3.8,
    bulkPriceRmb: 2.9,
    specs: {
      minVinV: 2.7,
      maxVinV: 5.5,
      keyParamSummary: 'USB PD PHY 层芯片 | 需外部 MCU 通过 I2C 跑完整 PD 协议栈 | QFN 小间距难焊',
    },
    fitScenarioSummary: '仅做 PD 物理层收发，新手若只想从 Type-C 充电头诱骗 12V/20V 供电，用它不仅贵还要手写上千行 PD 固件。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'CH224K',
    brand: '沁恒微电子 (WCH)',
    lcscId: 'C970725',
    category: 'battery_pd_power',
    functionalGroup: 'usb_pd_sink',
    packageName: 'ESSOP-10',
    smtTier: 'preferred',
    unitPriceRmb: 1.15,
    bulkPriceRmb: 0.88,
    specs: {
      minVinV: 4.0,
      maxVinV: 22,
      keyParamSummary: '单芯片硬件诱骗 PD3.0/QC 5V/9V/12V/15V/20V | 仅需 1 颗配置电阻免写代码!',
    },
    fitScenarioSummary: '需要从 Type-C 快充头取 9V/12V/20V 供电时的神器！无需 MCU 介入写固件，一颗电阻配置目标电压，优选库仅 ¥1.15。',
    schematicChangeGuide: '直接连接 Type-C 母座 CC1/CC2 引脚，通过 CFG1 引脚对地接单颗指定阻值电阻即可锁定 9V/12V/15V/20V。',
  },

  // ==========================================================================
  // 9. SMT 基础库黄金无源件与二极管（免除 ¥20/种 扩展库换料费）
  // ==========================================================================
  {
    mpn: 'SS34_BASIC',
    brand: '长晶 / 嘉立创基础库',
    lcscId: 'C8678',
    category: 'smt_passive_diode',
    functionalGroup: 'schottky_3a_40v',
    packageName: 'SMA(DO-214AC)',
    smtTier: 'basic',
    unitPriceRmb: 0.14,
    bulkPriceRmb: 0.09,
    specs: {
      maxVinV: 40,
      maxCurrentA: 3.0,
      keyParamSummary: '40V / 3A 肖特基二极管 | SMA 封装 | 嘉立创 SMT 基础库(免 ¥20 换料费)',
    },
    fitScenarioSummary: '嘉立创 SMT 基础库常备 SS34 肖特基二极管，替换误选的扩展库冷门肖特基可直接省下 ¥20 换料费。',
    schematicChangeGuide: 'SMA (DO-214AC) 标准封装原位无损替换，注意阴极色环丝印方向。',
  },
  {
    mpn: 'CL21A106KAYNNNE',
    brand: '三星 (Samsung) / 嘉立创基础库',
    lcscId: 'C15850',
    category: 'smt_passive_diode',
    functionalGroup: 'mlcc_10uf_0805',
    packageName: 'C0805',
    smtTier: 'basic',
    unitPriceRmb: 0.06,
    bulkPriceRmb: 0.04,
    specs: {
      maxVinV: 25,
      keyParamSummary: '10uF | 25V 耐压(注意 24V 总线建议用 50V 款!) | X5R | 0805 | SMT 基础库',
    },
    fitScenarioSummary: '嘉立创 SMT 基础库 0805 10uF/25V 滤波电容，适合 3.3V/5V/12V 电源滤波，免 ¥20 换料费。',
    limitationNote: '额定耐压 25V，考虑到 MLCC 直流偏置降额与上电浪涌，严禁直接挂在 24V 输入母线上！',
    schematicChangeGuide: '0805 标准封装原位替换（仅限 ≤16V 工作电压网络）。',
  },
  {
    mpn: 'CL21B106KBQNNNE_50V',
    brand: '三星 / 国巨 50V 高压规格',
    lcscId: 'C45783',
    category: 'smt_passive_diode',
    functionalGroup: 'mlcc_10uf_0805',
    packageName: 'C0805',
    smtTier: 'preferred',
    unitPriceRmb: 0.15,
    bulkPriceRmb: 0.11,
    specs: {
      maxVinV: 50,
      keyParamSummary: '10uF | 50V 高耐压 | X7R/X5R | 0805 | SMT 优选库(免换料费)',
    },
    fitScenarioSummary: '专为 24V 工业输入端准备的 50V 耐压 0805 10uF 优选库电容，既免换料费又留足 2 倍耐压安全余量！',
    schematicChangeGuide: '0805 标准封装原位替换，适配 24V 输入总线去耦。',
  },
  {
    mpn: 'CL10B104KB8NNNC',
    brand: '三星 (Samsung) / 嘉立创基础库',
    lcscId: 'C1591',
    category: 'smt_passive_diode',
    functionalGroup: 'mlcc_100nf_0603',
    packageName: 'C0603',
    smtTier: 'basic',
    unitPriceRmb: 0.015,
    bulkPriceRmb: 0.008,
    specs: {
      maxVinV: 50,
      keyParamSummary: '100nF (0.1uF) | 50V | X7R | 0603 | 嘉立创 SMT 基础库',
    },
    fitScenarioSummary: '全板用量最大的芯片退耦电容（0603 100nF 50V），统一对齐基础库 C1591 可彻底避免误付扩展库换料费。',
    schematicChangeGuide: '0603 标准封装原位无损替换。',
  },
  {
    mpn: '0603WAF1002T5E',
    brand: '厚声 (UNI-ROYAL) / 嘉立创基础库',
    lcscId: 'C25804',
    category: 'smt_passive_diode',
    functionalGroup: 'res_10k_0603',
    packageName: 'R0603',
    smtTier: 'basic',
    unitPriceRmb: 0.006,
    bulkPriceRmb: 0.004,
    specs: {
      maxVinV: 50,
      keyParamSummary: '10kΩ ±1% | 1/10W | 0603 | 嘉立创 SMT 基础库',
    },
    fitScenarioSummary: '嘉立创 SMT 基础库 0603 10k 1% 贴片电阻，替换误选的进口精密扩展库电阻直接省 ¥20 换料费。',
    schematicChangeGuide: '0603 标准封装原位无损替换。',
  },

  // ==========================================================================
  // 10. 入门 32 位微控制器 MCU 横向性价比对标 (mcu_lqfp48_general)
  // ==========================================================================
  {
    mpn: 'STM32F103C8T6',
    brand: 'ST (意法半导体)',
    lcscId: 'C8734',
    category: 'mcu_controller',
    functionalGroup: 'mcu_lqfp48_general',
    packageName: 'LQFP-48',
    smtTier: 'basic',
    unitPriceRmb: 6.8,
    bulkPriceRmb: 5.6,
    specs: {
      minVinV: 2.0,
      maxVinV: 3.6,
      keyParamSummary: 'Cortex-M3 72MHz | 64KB Flash / 20KB RAM | 3.3V | LQFP-48 基础库',
    },
    fitScenarioSummary: '生态教程最全的入门 32 位单片机且属基础库，但在批量成本敏感场景下国产同封装 MCU 可降本 50%~65%。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'CH32V203C8T6',
    brand: '沁恒微电子 (WCH)',
    lcscId: 'C2930990',
    category: 'mcu_controller',
    functionalGroup: 'mcu_lqfp48_general',
    packageName: 'LQFP-48',
    smtTier: 'preferred',
    unitPriceRmb: 2.5,
    bulkPriceRmb: 1.98,
    specs: {
      minVinV: 2.5,
      maxVinV: 3.6,
      keyParamSummary: 'RISC-V 144MHz 高主频 | 64KB Flash / 20KB RAM | 双 USB 接口 | Pin-to-Pin 兼容 F103',
    },
    fitScenarioSummary: '主频翻倍至 144MHz 且多一路 USB Host/Device，LQFP-48 硬件引脚直接兼容 STM32F103C8T6，单价仅 ¥2.5！',
    pinCompatibleWith: ['STM32F103C8T6'],
    schematicChangeGuide: '硬件引脚与电源分布同 STM32F103C8T6 高度兼容（需使用 WCH-Link 两线调试及沁恒 SDK 重新编译固件）。',
  },
  {
    mpn: 'AS5047P-ATSM',
    brand: 'ams (艾迈斯半导体)',
    lcscId: 'C962063',
    category: 'mcu_controller',
    functionalGroup: 'magnetic_angle_encoder',
    packageName: 'TSSOP-14',
    smtTier: 'extended',
    unitPriceRmb: 29.76,
    bulkPriceRmb: 24.5,
    specs: {
      minVinV: 3.0,
      maxVinV: 5.5,
      keyParamSummary: '3.0~5.5V | 14位高速磁旋转编码器 | SPI/ABI/UVW 输出 | TSSOP-14',
    },
    fitScenarioSummary: 'FOC 云台与伺服电机经典进口磁编码器，但单颗接近 30 元，占整块电机驱动板一半以上成本。',
    schematicChangeGuide: '原器件基准',
  },
  {
    mpn: 'MT6701CT-STD',
    brand: '麦歌恩 (MagnTek)',
    lcscId: 'C2856757',
    category: 'mcu_controller',
    functionalGroup: 'magnetic_angle_encoder',
    packageName: 'SOP-8',
    smtTier: 'preferred',
    unitPriceRmb: 4.2,
    bulkPriceRmb: 3.3,
    specs: {
      minVinV: 3.0,
      maxVinV: 5.5,
      keyParamSummary: '3.0~5.5V | 14位高速磁角度编码器(最高55000rpm) | I2C/SSI/ABZ/PWM | SOP-8',
    },
    fitScenarioSummary: '开源 FOC（SimpleFOC/ODrive 国产改版）大规模采用的国产 14 位磁编码器神芯，单颗立省 ¥25+ 且属优选库！',
    schematicChangeGuide: '改用更易焊接的 SOP-8 封装，支持 SSI 高速数字读取与 ABZ 增量脉冲。',
  },
];

/** 器件型号别名与前缀模糊归一索引（兼容不同尾缀包装码，如 TPS5430 / TPS5430DDA / LM2596-5.0） */
const MPN_ALIAS_PREFIXES: Array<{ pattern: RegExp; canonicalMpn: string }> = [
  { pattern: /^TPS5430\b/i, canonicalMpn: 'TPS5430DDAR' },
  { pattern: /^LMR516/i, canonicalMpn: 'TPS5430DDAR' },
  { pattern: /^LM2596[A-Z]*[-_]?5(\.0)?\b/i, canonicalMpn: 'LM2596S-5.0' },
  { pattern: /^MP1584/i, canonicalMpn: 'MP1584EN-LF-Z' },
  { pattern: /^SCT2430/i, canonicalMpn: 'SCT2430STER' },
  { pattern: /^SCT2630/i, canonicalMpn: 'SCT2630STER' },
  { pattern: /^ETA2842/i, canonicalMpn: 'ETA2842S2G' },
  { pattern: /^MT2492/i, canonicalMpn: 'MT2492' },
  { pattern: /^SY8089/i, canonicalMpn: 'SY8089AAAC' },
  { pattern: /^LP2985.*3\.?3/i, canonicalMpn: 'LP2985AIM5-3.3/NOPB' },
  { pattern: /^AMS1117[-_]?3\.?3/i, canonicalMpn: 'AMS1117-3.3' },
  { pattern: /^ME6211.*33/i, canonicalMpn: 'ME6211C33M5G-N' },
  { pattern: /^XC6206.*33/i, canonicalMpn: 'XC6206P332MR' },
  { pattern: /^HT7533/i, canonicalMpn: 'HT7533-1' },
  { pattern: /^TB6612/i, canonicalMpn: 'TB6612FNG,C,8,EL' },
  { pattern: /^DRV8833/i, canonicalMpn: 'DRV8833PWPR' },
  { pattern: /^AT8833/i, canonicalMpn: 'AT8833' },
  { pattern: /^DRV887[04]/i, canonicalMpn: 'DRV8870DDAR' },
  { pattern: /^AT8236/i, canonicalMpn: 'AT8236' },
  { pattern: /^IR2104/i, canonicalMpn: 'IR2104STRPBF' },
  { pattern: /^EG2104/i, canonicalMpn: 'EG2104M' },
  { pattern: /^FT232R/i, canonicalMpn: 'FT232RL-REEL' },
  { pattern: /^CP2102/i, canonicalMpn: 'CP2102N-A02-GQFN28' },
  { pattern: /^CH340G\b/i, canonicalMpn: 'CH340G' },
  { pattern: /^CH340C\b/i, canonicalMpn: 'CH340C' },
  { pattern: /^CH340N\b/i, canonicalMpn: 'CH340N' },
  { pattern: /^CH343/i, canonicalMpn: 'CH343P' },
  { pattern: /^MAX485/i, canonicalMpn: 'MAX485ESA+T' },
  { pattern: /^SIT3088/i, canonicalMpn: 'SIT3088EESA' },
  { pattern: /^(TJA1050|TCAN341|SN65HVD23)/i, canonicalMpn: 'TJA1050T/CM,118' },
  { pattern: /^SIT1051/i, canonicalMpn: 'SIT1051T/3' },
  { pattern: /^IRF540/i, canonicalMpn: 'IRF540NPBF' },
  { pattern: /^SI2302/i, canonicalMpn: 'SI2302CDS-T1-GE3' },
  { pattern: /^AO3400|^CJ3400/i, canonicalMpn: 'CJ3400' },
  { pattern: /^NCE6050/i, canonicalMpn: 'NCE6050KA' },
  { pattern: /^OPA2333/i, canonicalMpn: 'OPA2333AIDR' },
  { pattern: /^RS8552/i, canonicalMpn: 'RS8552XK' },
  { pattern: /^LMV358/i, canonicalMpn: 'LMV358IDR' },
  { pattern: /^(INA199|INA240|INA180)/i, canonicalMpn: 'INA199A1DCKR' },
  { pattern: /^TP181A1/i, canonicalMpn: 'TP181A1-CR' },
  { pattern: /^LTC4054/i, canonicalMpn: 'LTC4054ES5-4.2#TRMPBF' },
  { pattern: /^LP4054/i, canonicalMpn: 'LP4054HSPF' },
  { pattern: /^FUSB302/i, canonicalMpn: 'FUSB302BMPX' },
  { pattern: /^CH224K/i, canonicalMpn: 'CH224K' },
  { pattern: /^STM32F103C8/i, canonicalMpn: 'STM32F103C8T6' },
  { pattern: /^CH32V203C8/i, canonicalMpn: 'CH32V203C8T6' },
  { pattern: /^AS5047/i, canonicalMpn: 'AS5047P-ATSM' },
  { pattern: /^MT6701/i, canonicalMpn: 'MT6701CT-STD' },
];

/** 按立创商城 C 编号精确查找档案 */
export function findProfileByLcscId(lcscId?: string): PartSpecProfile | undefined {
  if (!lcscId) {
    return undefined;
  }
  const normalized = lcscId.trim().toUpperCase();
  return PART_PROFILES_DB.find((p) => p.lcscId.toUpperCase() === normalized);
}

/** 按型号名称精确或前缀归一查找档案 */
export function findProfileByPartName(partName?: string): {
  profile: PartSpecProfile;
  exact: boolean;
} | undefined {
  if (!partName) {
    return undefined;
  }
  const clean = partName.trim();
  if (!clean) {
    return undefined;
  }

  const exactHit = PART_PROFILES_DB.find(
    (p) => p.mpn.toLowerCase() === clean.toLowerCase(),
  );
  if (exactHit) {
    return { profile: exactHit, exact: true };
  }

  for (const alias of MPN_ALIAS_PREFIXES) {
    if (alias.pattern.test(clean)) {
      const target = PART_PROFILES_DB.find((p) => p.mpn === alias.canonicalMpn);
      if (target) {
        return { profile: target, exact: false };
      }
    }
  }
  return undefined;
}

/**
 * 针对扩展库无源器件（电阻 / 电容 / 肖特基二极管）执行“封装+数值”智能规则匹配，
 * 以便将误选的扩展库阻容二极管对齐到嘉立创 SMT 基础库并核算免除的 ¥20 换料费。
 */
export function matchPassiveRuleGroup(params: {
  designator: string;
  partName: string;
  value?: string;
  footprint?: string;
  lcscId?: string;
  declaredSmtTier?: SmtLibraryTier;
}): {
  functionalGroup: string;
  category: ComponentCategory;
  estimatedUnitPrice: number;
  inferredTier: SmtLibraryTier;
} | undefined {
  const combined = `${params.partName} ${params.value || ''} ${params.footprint || ''}`.toUpperCase();
  const fp = (params.footprint || combined).toUpperCase();

  // 1. SS34 / 3A 40V 肖特基二极管
  if (/\b(SS34|SK34|1N5822|MBRS340)\b/.test(combined)) {
    const isAlreadyBasic = params.lcscId === 'C8678' || params.declaredSmtTier === 'basic';
    return {
      functionalGroup: 'schottky_3a_40v',
      category: 'smt_passive_diode',
      estimatedUnitPrice: isAlreadyBasic ? 0.14 : 0.65,
      inferredTier: params.declaredSmtTier || (isAlreadyBasic ? 'basic' : 'extended'),
    };
  }

  // 2. 0805 10uF 陶瓷电容
  if (/(10UF|106[KJM])/.test(combined) && fp.includes('0805')) {
    const isBasicKnown =
      params.lcscId === 'C15850' ||
      params.lcscId === 'C45783' ||
      params.declaredSmtTier === 'basic' ||
      params.declaredSmtTier === 'preferred';
    return {
      functionalGroup: 'mlcc_10uf_0805',
      category: 'smt_passive_diode',
      estimatedUnitPrice: isBasicKnown ? 0.08 : 0.35,
      inferredTier: params.declaredSmtTier || (isBasicKnown ? 'basic' : 'extended'),
    };
  }

  // 3. 0603 100nF (0.1uF) 退耦电容
  if (/(100NF|0\.1UF|104[KJM])/.test(combined) && fp.includes('0603')) {
    const isBasicKnown = params.lcscId === 'C1591' || params.declaredSmtTier === 'basic';
    return {
      functionalGroup: 'mlcc_100nf_0603',
      category: 'smt_passive_diode',
      estimatedUnitPrice: isBasicKnown ? 0.015 : 0.12,
      inferredTier: params.declaredSmtTier || (isBasicKnown ? 'basic' : 'extended'),
    };
  }

  // 4. 0603 10k 电阻
  if (params.designator.toUpperCase().startsWith('R') && /\b(10K|1002)\b/.test(combined) && fp.includes('0603')) {
    const isBasicKnown = params.lcscId === 'C25804' || params.declaredSmtTier === 'basic';
    return {
      functionalGroup: 'res_10k_0603',
      category: 'smt_passive_diode',
      estimatedUnitPrice: isBasicKnown ? 0.006 : 0.08,
      inferredTier: params.declaredSmtTier || (isBasicKnown ? 'basic' : 'extended'),
    };
  }

  return undefined;
}

/** 获取同一功能组下的所有候选替代器件（排除原型号自身） */
export function getCandidatesByFunctionalGroup(
  functionalGroup: string,
  excludeLcscId?: string,
  excludeMpn?: string,
): PartSpecProfile[] {
  return PART_PROFILES_DB.filter((p) => {
    if (p.functionalGroup !== functionalGroup) {
      return false;
    }
    if (excludeLcscId && p.lcscId.toUpperCase() === excludeLcscId.toUpperCase()) {
      return false;
    }
    if (excludeMpn && p.mpn.toLowerCase() === excludeMpn.toLowerCase()) {
      return false;
    }
    return true;
  });
}

/**
 * 为内置或动态芯片档案统一生成直观的“多少伏、多少安、关键性能”结构化参比胶囊
 */
export function getStructuredHighlightsForProfile(
  profile: PartSpecProfile,
): Array<{ label: string; value: string }> {
  if (profile.specs.paramHighlights && profile.specs.paramHighlights.length > 0) {
    return profile.specs.paramHighlights;
  }

  const s = profile.specs;
  const pills: Array<{ label: string; value: string }> = [];

  if (s.minVinV !== undefined && s.maxVinV !== undefined) {
    pills.push({ label: '适用电压', value: `${s.minVinV}V~${s.maxVinV}V` });
  } else if (s.maxVinV !== undefined) {
    pills.push({
      label: profile.category === 'power_mosfet' ? '耐压 Vds' : '最高耐压',
      value: `${s.maxVinV}V`,
    });
  }

  if (s.fixedVoutV !== undefined) {
    pills.push({ label: '输出电压', value: `固定 ${s.fixedVoutV}V` });
  } else if (profile.category === 'dcdc_regulator') {
    pills.push({ label: '输出电压', value: '可调输出' });
  }

  if (s.maxCurrentA !== undefined) {
    const currStr =
      s.maxCurrentA < 1 ? `${Math.round(s.maxCurrentA * 1000)}mA` : `${s.maxCurrentA}A`;
    pills.push({ label: '最大电流', value: currStr });
  }

  if (s.minGateDriveV !== undefined) {
    pills.push({ label: '开启栅压', value: `≥${s.minGateDriveV}V` });
  }
  if (s.rdsOnMohm !== undefined) {
    pills.push({ label: '导通内阻', value: `${s.rdsOnMohm}mΩ` });
  }
  if (s.freqKhz !== undefined) {
    const syncTag =
      s.syncRectifier === true ? '·同步' : s.syncRectifier === false ? '·异步' : '';
    pills.push({ label: '开关频率', value: `${s.freqKhz}kHz${syncTag}` });
  }
  if (s.quiescentCurrentUa !== undefined && profile.category === 'ldo_regulator') {
    pills.push({
      label: '静态功耗',
      value:
        s.quiescentCurrentUa >= 1000
          ? `${(s.quiescentCurrentUa / 1000).toFixed(1)}mA`
          : `${s.quiescentCurrentUa}uA`,
    });
  }
  if (s.builtInCrystal !== undefined) {
    pills.push({ label: '外部晶振', value: s.builtInCrystal ? '免晶振(内置)' : '需外挂12MHz' });
  }
  if (s.railToRail !== undefined) {
    pills.push({ label: '输出摆幅', value: s.railToRail ? '轨到轨输出' : '非轨到轨' });
  }

  return pills.slice(0, 5);
}
