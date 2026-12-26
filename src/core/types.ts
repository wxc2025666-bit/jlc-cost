/**
 * jlc-cost-pilot 全局核心数据类型定义
 * 统一服务于：.eprj3 解析引擎、嘉立创 EDA 侧边栏插件与命令行批量审计工具
 */

/** 覆盖新手高频“买贵/踩坑”的十大元器件品类 */
export type ComponentCategory =
  | 'dcdc_regulator'      // 1. DC-DC 降压/升压稳压芯片
  | 'ldo_regulator'       // 2. LDO 线性稳压器
  | 'motor_gate_driver'   // 3. 有刷/步进电机驱动与半桥栅极驱动
  | 'usb_uart_bridge'     // 4. USB 转串口桥接芯片
  | 'bus_transceiver'     // 5. RS485 / CAN 总线收发器
  | 'power_mosfet'        // 6. 功率与小信号 MOS 管（NMOS / PMOS）
  | 'opamp_current_sense' // 7. 运算放大器 / 电压比较器 / 电流检测放大器
  | 'battery_pd_power'    // 8. 锂电池充放电管理与 Type-C PD 快充诱骗芯片
  | 'smt_passive_diode'   // 9. 阻容感 / 晶振 / 二极管（SMT 扩展库换料费重灾区）
  | 'mcu_controller'      // 10. 常用入门微控制器（MCU）
  | 'other';              // 其他未分类或自定义器件

/** 元器件品类的中文展示名称映射 */
export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  dcdc_regulator: 'DC-DC 开关稳压芯片',
  ldo_regulator: 'LDO 线性稳压器',
  motor_gate_driver: '电机 / 半桥栅极驱动',
  usb_uart_bridge: 'USB 转串口芯片',
  bus_transceiver: 'RS485 / CAN 收发器',
  power_mosfet: '功率 / 开关 MOS 管',
  opamp_current_sense: '运放 / 电流采样芯片',
  battery_pd_power: '锂电管理 / PD 诱骗',
  smt_passive_diode: '无源器件 / 二极管 / 晶振',
  mcu_controller: '微控制器 (MCU)',
  other: '其他 / 自定义器件',
};

/** 嘉立创 SMT 贴片库别（直接决定是否产生 ¥20/种 的扩展库换料费） */
export type SmtLibraryTier =
  | 'basic'     // 基础库（免换料费）
  | 'preferred' // 优选库（免换料费）
  | 'extended'  // 扩展库（经济型 SMT 通常加收约 ¥20/种 换料费）
  | 'unknown';  // 未标注或非贴片库器件

/** 替换工程复杂度评级 */
export type ReplacementDifficulty =
  | 'pin_to_pin'          // 🟢 同引脚候选，仍需按手册复核
  | 'minor_passive_tweak' // 🟡 同封装或近距替换，需微调反馈电阻/外围阻容
  | 'redesign_circuit';   // 🔵 不同封装或架构升级（如省去外部晶振/续流二极管），适合选型期重绘局部电路

/** 电路适用性与防烧板安全红绿灯状态 */
export type SafetyStatus =
  | 'safe'    // 🟢 通过已覆盖的规则，不能保证电路整体适用
  | 'warning' // 🟡 参数处于临界区或需人工确认外围电路改动
  | 'danger'; // 🔴 关键参数越界（如耐压低于当前输入网络电压、3.3V 推不动栅极），严禁替换以防烧板

/** 器件引脚与原理图网络的连接信息 */
export interface PinNetConnection {
  /** 引脚编号（如 "1"、"2"） */
  pinNumber: string;
  /** 引脚电气名称（如 "VIN"、"VCC"、"SW"、"G"、"GATE"） */
  pinName: string;
  /** 挂载的原理图网络名（如 "VIN_24V"、"+12V"、"MCU_PWM_3V3"、"GND"） */
  netName: string;
}

/** 从原理图网络名与周边拓扑推断出的电路电气上下文 */
export interface CircuitElectricalContext {
  /** 识别到的最高输入电源电压（单位 V，例如从 VIN_24V 提取出 24） */
  detectedInputVoltageV?: number;
  /** 识别到的目标输出电源电压（单位 V，例如从 +5V / VCC_3V3 提取出 5 / 3.3） */
  detectedOutputVoltageV?: number;
  /** 识别到的控制端/栅极驱动逻辑电平（单位 V，例如连接了 3.3V MCU 引脚则为 3.3） */
  detectedControlLogicV?: number;
  /** 是否存在电池供电网络特征（如 VBAT / BATT / LI_ION，对静态电流 Iq 敏感） */
  isBatteryPowered: boolean;
  /** 上下文推断依据说明（供面板与报告向用户解释） */
  evidenceNotes: string[];
}

/** 从 .eprj3 或嘉立创 EDA 画布提取出的单个器件实例 */
export interface SchematicComponentInstance {
  /** 画布图元唯一 ID 或文档记录 ID */
  primitiveId: string;
  /** 所在原理图页名称 */
  sheetName: string;
  /** 元件位号（如 "U1"、"Q1"、"C5"） */
  designator: string;
  /** 器件型号或名称（如 "TPS5430DDAR"、"10uF"） */
  partName: string;
  /** 元件值或规格描述（如 "10uF 25V X5R"、"10k 1%"） */
  value?: string;
  /** 封装名称（如 "SOIC-8_EP"、"R0603"、"C0805"） */
  footprint?: string;
  /** 立创商城编号（如 "C9864"） */
  lcscId?: string;
  /** 制造商名称 */
  manufacturer?: string;
  /** 工程内标注的 SMT 库别（若有） */
  declaredSmtTier?: SmtLibraryTier;
  /** 该器件所有引脚的网络连接列表 */
  pins: PinNetConnection[];
  /** 自动推断出的电路电气上下文 */
  context: CircuitElectricalContext;
}

/** 知识库或商城检索出的元器件详细规格与价格模型 */
export interface PartSpecProfile {
  /** 编号与制造商型号已交叉核对，不能据此推断可直接替换。 */
  identityVerified?: boolean;
  /** 商城以该数量的整数倍销售。 */
  orderMultiple?: number;
  snapshotDate?: string;
  /** 标准器件型号 */
  mpn: string;
  /** 品牌 / 厂商（如 "芯洲科技 (SCT)"、"沁恒 (WCH)"、"TI (德州仪器)"） */
  brand: string;
  /** 立创商城编号（以 C 开头） */
  lcscId: string;
  /** 所属十大品类 */
  category: ComponentCategory;
  /** 子功能组标识（同组芯片代表核心功能对标可比，如 "buck_step_down"、"half_bridge_driver"） */
  functionalGroup: string;
  /** 封装名称 */
  packageName: string;
  /** 嘉立创 SMT 贴片库别 */
  smtTier: SmtLibraryTier;
  /** 小批量参考单价（人民币元/颗） */
  unitPriceRmb: number;
  /** 百片批量阶梯单价（人民币元/颗） */
  bulkPriceRmb: number;
  /** 商城实际报价区间，按整批采购颗数查价。 */
  priceTiers?: Array<{ startNumber: number; endNumber?: number; price: number }>;
  /** 核心电气边界指标（用于自动防烧板与适用性比对） */
  specs: {
    /** 最低工作输入电压 (V) */
    minVinV?: number;
    /** 最高极限/推荐工作输入耐压 (V) */
    maxVinV?: number;
    /** 固定输出电压 (V，若可调则为空) */
    fixedVoutV?: number;
    /** 最大持续输出/导通电流 (A) */
    maxCurrentA?: number;
    /** 静态电流 (uA) */
    quiescentCurrentUa?: number;
    /** 用于核对低阻导通的 RDS(on) 测试栅压，非 Vgs(th) */
    minGateDriveV?: number;
    /** MOS 管导通内阻 Rds(on) (mΩ) */
    rdsOnMohm?: number;
    /** 开关频率 (kHz) 或带宽 */
    freqKhz?: number;
    /** 是否同步整流（省外部肖特基续流二极管） */
    syncRectifier?: boolean;
    /** 是否内置免外挂晶振 */
    builtInCrystal?: boolean;
    /** 运放是否支持轨到轨输出 */
    railToRail?: boolean;
    /** 简明关键参数摘要字符串（供 UI 表格横向一眼比对） */
    keyParamSummary: string;
    /** 结构化核心参比指标胶囊（如 [{label:"适用电压", value:"4.5V~36V"}, {label:"最大电流", value:"3A"}]） */
    paramHighlights?: Array<{ label: string; value: string }>;
  };
  /** 适用场景与优势一句话人话总结 */
  fitScenarioSummary: string;
  /** 不适用场景或短板提醒 */
  limitationNote?: string;
  /** 与同组基准老型号的 Pin-to-Pin 兼容映射说明 */
  pinCompatibleWith?: string[];
  /** 替换时的外围电路调整指引 */
  schematicChangeGuide: string;
  /** 库存量，由 snapshotDate 或 isLiveFromLcsc 区分来源 */
  stockCount?: number;
  /** 立创商城二级目录名称（如 "DC-DC电源芯片"、"有刷直流电机驱动芯片"） */
  catalogName?: string;
  /** 立创商城二级目录 ID */
  catalogId?: number;
  /** 数据手册 PDF 链接 */
  datasheetUrl?: string;
  /** 是否来自立创商城全量库实时检索 */
  isLiveFromLcsc?: boolean;
}

/** 单个候选平替方案相对于当前原器件的评估结果 */
export interface EvaluatedAlternative {
  /** 该批次实际购买颗数，包含起订量和倍数。 */
  orderQuantity: number;
  effectiveUnitPriceRmb?: number;
  materialCostRmb?: number;
  feeRmb: number;
  includedInPlan: boolean;
  /** 候选平替器件档案 */
  candidate: PartSpecProfile;
  /** 电路安全适用性红绿灯 */
  safetyStatus: SafetyStatus;
  /** 安全与适用性判定详细原因（如“耐压 40V > 当前 VIN_24V 网络 24V，余量充足”或“耐压仅 5.5V < 24V，严禁替换！”） */
  safetyReason: string;
  /** 替换工程复杂度 */
  difficulty: ReplacementDifficulty;
  /** 单颗物料差价节省（元，正数表示省钱） */
  unitMaterialSavingRmb: number;
  /** 按目标打样板数核算的整项综合节省（含物料差价 + SMT 扩展库 ¥20 换料费减免） */
  totalEstimatedSavingRmb: number;
  /** 综合推荐得分（0~100，danger 方案强制置 0 排在底部作警示） */
  recommendationScore: number;
}

/** 原理图中某类（按型号+封装聚合）器件的完整比对分析项 */
export interface ComponentComparisonItem {
  orderQuantity: number;
  originalMaterialCostRmb?: number;
  originalFeeRmb: number;
  plannedCostRmb?: number;
  reviewNotes: string[];
  /** 聚合的位号列表（如 ["U1", "U2"]） */
  designators: string[];
  /** 单板用量 */
  quantityPerBoard: number;
  /** 原始画布器件代表实例 */
  sourceInstance: SchematicComponentInstance;
  /** 匹配到的原器件标准档案（若在库中命中） */
  matchedSourceProfile?: PartSpecProfile;
  /** 识别到的品类 */
  category: ComponentCategory;
  /** 匹配置信度与来源（exact_lcsc / exact_mpn / fuzzy_value / unmapped） */
  matchConfidence: 'exact_lcsc' | 'exact_mpn' | 'fuzzy_rule' | 'llm_assisted' | 'unmapped';
  /** 是否被判定为“成本刺客”或存在电路适用性隐患 */
  isCostAssassin: boolean;
  /** 原器件本身在当前电路中是否已存在电气隐患（如 3.3V MCU 直接推 IRF540N） */
  originalCircuitWarning?: string;
  /** 原器件预估单价（元） */
  estimatedOriginalUnitPriceRmb: number;
  /** 原器件立创商城实时现货库存（若已联网查询） */
  originalStockCount?: number;
  /** 原器件所属立创商城类目名称 */
  catalogName?: string;
  /** 原器件 SMT 库别 */
  originalSmtTier: SmtLibraryTier;
  /** 评估排序后的候选平替列表（包含安全推荐项与被拦截的低耐压警示项） */
  alternatives: EvaluatedAlternative[];
}

/** 整板扫描与成本优化总报告 */
export interface ProjectCostReport {
  pinOnly: boolean;
  notices: string[];
  /** 工程名称 */
  projectName: string;
  /** 工程路径或来源标识 */
  projectSource: string;
  /** 扫描时间戳 (ISO) */
  generatedAt: string;
  /** 核算基准板数（默认嘉立创打样 5 片） */
  boardCount: number;
  /** 是否计入嘉立创经济型 SMT 扩展库换料费（¥20/种） */
  includeSmtChangeoverFee: boolean;
  /** 汇总统计指标 */
  summary: {
    pricedLines: number;
    plannedLines: number;
    originalFeeRmb: number;
    optimizedFeeRmb: number;
    originalAlerts: number;
    blockedCandidates: number;
    /** 扫描总元件数量 */
    totalComponents: number;
    /** 归并后的 BOM 物料种类数 */
    uniqueBomLines: number;
    /** 检出的高溢价/扩展库/隐患“刺客”物料种类数 */
    optimizableLines: number;
    /** 检出的原电路隐患或平替高危越界拦截次数 */
    safetyAlertsTriggered: number;
    /** 未识别/自定义跳过器件种类数 */
    unmappedLines: number;
    /** 优化前预估总成本（物料费 * 板数 + 扩展库换料费） */
    originalTotalCostRmb: number;
    /** 采纳安全推荐平替后的预估总成本 */
    optimizedTotalCostRmb: number;
    /** 预计综合立省总金额（元） */
    estimatedTotalSavingRmb: number;
    /** 预计综合降本比例 (%) */
    savingPercentage: number;
  };
  /** 逐项物料比对详情 */
  items: ComponentComparisonItem[];
  /** 未能映射的自定义/未知符号清单（满足赛事异常容错透明化要求） */
  unmappedItems: Array<{
    designators: string[];
    partName: string;
    footprint?: string;
    reason: string;
  }>;
}

/** 多模型厂商同一选型防呆任务兼容性实测记录 */
export interface ModelProviderBenchRecord {
  skipped?: boolean;
  /** 厂商显示名称（如 "Google"、"DeepSeek"、"阿里云 (Qwen)"、"智谱AI"） */
  providerName: string;
  /** 模型标识 */
  modelId: string;
  /** 调用是否成功返回并完成官方库编号格式校验 */
  passed: boolean;
  /** 响应耗时 (ms) */
  latencyMs: number;
  /** 推荐的高性价比立创商城编号列表 */
  recommendedLcscIds: string[];
  /** 是否正确识别并拦截了 24V 高压下的低耐压芯片风险 */
  caughtHighVoltageHazard: boolean;
  /** 简要评语或错误原因 */
  notes: string;
}
