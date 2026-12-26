/**
 * 综合成本核算（BOM 阶梯单价 + 嘉立创经济型 SMT ¥20 换料费）与防烧板红绿灯安全评估引擎
 */

import {
  findProfileByLcscId,
  findProfileByPartName,
  getCandidatesByFunctionalGroup,
  matchPassiveRuleGroup,
} from './knowledge-base';
import {
  isChipOrPowerSemiconductor,
  getTierPrice,
  LiveChipLookupBundle,
} from './live-lcsc-client';
import {
  CircuitElectricalContext,
  ComponentCategory,
  ComponentComparisonItem,
  EvaluatedAlternative,
  PartSpecProfile,
  ProjectCostReport,
  ReplacementDifficulty,
  SafetyStatus,
  SchematicComponentInstance,
  SmtLibraryTier,
} from './types';

/** 嘉立创经济型 SMT 扩展库单种物料标准换料费（人民币元） */
export const JLCPCB_EXTENDED_PART_FEE_RMB = 20.0;

/** 成本分析运行选项 */
export interface CostAnalysisOptions {
  /** 目标生产板数（默认 5 片，按实际订购量查阶梯价） */
  boardCount?: number;
  pinOnly?: boolean;
  notices?: string[];
  /** 是否计入嘉立创 SMT 扩展库换料费（默认 true） */
  includeSmtChangeoverFee?: boolean;
  /** 是否仅聚焦芯片与功率半导体（跳过排针/端子/零散无源杂项，默认 false 保持全量，插件全图模式默认开启） */
  onlyChipsAndPower?: boolean;
  /** 立创商城全量芯片实时检索返回的数据包映射（key 为大写 lcscId 或大写 partName） */
  liveBundles?: Map<string, LiveChipLookupBundle>;
  /** 工程名称覆盖 */
  projectName?: string;
  /** 工程路径或来源 */
  projectSource?: string;
}

/** 判断某 SMT 库别是否会产生扩展库换料费 */
export function hasExtendedChangeoverFee(tier: SmtLibraryTier): boolean {
  return tier === 'extended';
}


/**
 * 检查原器件本身在当前电路上下文中是否已存在致命设计隐患（如 3.3V 直推 IRF540N、电池待机用 AMS1117、耐压不足）
 */
export function detectOriginalPartHazard(
  profile: PartSpecProfile | undefined,
  ctx: CircuitElectricalContext,
): string | undefined {
  if (!profile) {
    return undefined;
  }

  const warnings: string[] = [];

  // 1. 输入耐压超限检查
  if (
    ctx.detectedInputVoltageV !== undefined &&
    profile.specs.maxVinV !== undefined &&
    ctx.detectedInputVoltageV > profile.specs.maxVinV
  ) {
    warnings.push(
      `原器件输入上限为 ${profile.specs.maxVinV}V，低于当前电路识别到的 ${ctx.detectedInputVoltageV}V 供电网络，存在直接击穿烧板风险！`,
    );
  }

  // 2. 最低工作电压不足检查（例如 3.3V 给仅支持 5V 的 MAX485 供电）
  if (
    ctx.detectedInputVoltageV !== undefined &&
    profile.specs.minVinV !== undefined &&
    ctx.detectedInputVoltageV < profile.specs.minVinV
  ) {
    warnings.push(
      `原器件最低工作电压需 ${profile.specs.minVinV}V，当前供电网络仅 ${ctx.detectedInputVoltageV}V，可能导致芯片欠压不工作！`,
    );
  }

  // 3. 3.3V MCU 直接驱动高开启阈值功率 MOS 管（如 IRF540N）
  if (
    ctx.detectedControlLogicV !== undefined &&
    profile.specs.minGateDriveV !== undefined &&
    ctx.detectedControlLogicV < profile.specs.minGateDriveV
  ) {
    warnings.push(
      `栅极驱动严重不足：当前控制信号电平为 ${ctx.detectedControlLogicV}V，而 ${profile.mpn} 的导通电阻测试栅压为 ${profile.specs.minGateDriveV}V。该电平下低阻导通无保证，请复核 VGS、驱动和温升。`,
    );
  }

  // 4. 电池供电场景下使用毫安级高静态功耗稳压器（如 AMS1117 Iq=5mA）
  if (
    ctx.isBatteryPowered &&
    profile.specs.quiescentCurrentUa !== undefined &&
    profile.specs.quiescentCurrentUa >= 1000
  ) {
    warnings.push(
      `电池待机功耗提示：检测到电池网络供电，但 ${profile.mpn} 静态电流高达 ${profile.specs.quiescentCurrentUa}uA (${(profile.specs.quiescentCurrentUa / 1000).toFixed(1)}mA)，待机状态会快速耗尽电池！`,
    );
  }

  // 5. 立创商城现货库存告急/断货预警（如现货仅剩个位数）
  if (profile.stockCount !== undefined && profile.stockCount < 20) {
    warnings.push(
      `立创商城库存告急：${profile.snapshotDate ? "目录快照" : "查询结果"}仅 ${profile.stockCount} 颗，存在断货无法贴片/采购风险，强烈建议评估下方高库存替代方案！`,
    );
  }

  return warnings.length > 0 ? warnings.join('；') : undefined;
}

/**
 * 核心防烧板引擎：结合当前电路电气上下文评估一颗候选平替器件的安全红绿灯与替换难度
 */
export function evaluateAlternativeForComponent(params: {
  sourceInstance: SchematicComponentInstance;
  sourceProfile?: PartSpecProfile;
  sourceUnitPrice: number;
  sourceSmtTier: SmtLibraryTier;
  candidate: PartSpecProfile;
  quantityPerBoard: number;
  boardCount: number;
  includeSmtChangeoverFee: boolean;
}): EvaluatedAlternative {
  const {
    sourceInstance,
    sourceProfile,
    sourceUnitPrice,
    sourceSmtTier,
    candidate,
    quantityPerBoard,
    boardCount,
    includeSmtChangeoverFee,
  } = params;

  const ctx = sourceInstance.context;
  let safetyStatus: SafetyStatus = 'safe';
  const reasons: string[] = [];

  // --------------------------------------------------------------------------
  // 1. 电气安全边界硬校验（红绿灯核心规则）
  // --------------------------------------------------------------------------

  // 1.1 输入最高耐压 vs 当前电路输入电压（防高压击穿炸板，包括 MLCC 24V 直流偏置余量校验）
  if (ctx.detectedInputVoltageV !== undefined && candidate.specs.maxVinV !== undefined) {
    const vin = ctx.detectedInputVoltageV;
    const maxV = candidate.specs.maxVinV;
    // 对于贴片陶瓷电容 (MLCC)，工具采用 1.3 / 1.8 倍两档筛选策略，非行业硬性标准（24V 母线不可用 25V MLCC）
    const isMlcc = candidate.functionalGroup.startsWith('mlcc_');
    const hardMinRequired = isMlcc ? vin * 1.3 : vin;
    const comfortableRequired = isMlcc ? vin * 1.8 : vin * 1.18;

    if (maxV < hardMinRequired) {
      safetyStatus = 'danger';
      if (isMlcc && maxV >= vin) {
        reasons.push(
          `电容耐压余量严重不足：额定 ${maxV}V 贴片电容未达到本工具 ${vin}V × 1.3 的设计余量要求，需复核直流偏压与浪涌。`,
        );
      } else {
        reasons.push(
          `防烧板拦截：${candidate.mpn} 最高耐压仅 ${maxV}V，低于当前原理图电源网络 ${vin}V，超出规则允许范围。`,
        );
      }
    } else if (maxV < comfortableRequired) {
      if (safetyStatus === 'safe') {
        safetyStatus = 'warning';
      }
      reasons.push(`耐压余量偏紧：芯片上限 ${maxV}V，当前电路 ${vin}V，注意抑制电源热插拔尖峰`);
    } else {
      reasons.push(`上限检查通过，上限 ${maxV}V > 当前电路 ${vin}V`);
    }
  }

  // 1.2 最低启动输入电压校验
  if (
    safetyStatus !== 'danger' &&
    ctx.detectedInputVoltageV !== undefined &&
    candidate.specs.minVinV !== undefined
  ) {
    if (ctx.detectedInputVoltageV < candidate.specs.minVinV) {
      safetyStatus = 'danger';
      reasons.push(
        `欠压无法工作：${candidate.mpn} 最低需 ${candidate.specs.minVinV}V 输入，而当前电路仅提供 ${ctx.detectedInputVoltageV}V`,
      );
    }
  }

  // 1.3 固定输出电压不匹配拦截（如电路需要 5V，候选固定输出 3.3V）
  if (
    safetyStatus !== 'danger' &&
    ctx.detectedOutputVoltageV !== undefined &&
    candidate.specs.fixedVoutV !== undefined
  ) {
    if (Math.abs(candidate.specs.fixedVoutV - ctx.detectedOutputVoltageV) > 0.25) {
      safetyStatus = 'danger';
      reasons.push(
        `输出电压不匹配：当前电路目标输出 ${ctx.detectedOutputVoltageV}V，而该型号为固定 ${candidate.specs.fixedVoutV}V 输出`,
      );
    }
  }

  // 1.4 控制端 / MOS 管栅极驱动逻辑电平匹配校验
  if (
    safetyStatus !== 'danger' &&
    ctx.detectedControlLogicV !== undefined &&
    candidate.specs.minGateDriveV !== undefined
  ) {
    if (ctx.detectedControlLogicV < candidate.specs.minGateDriveV) {
      safetyStatus = 'danger';
      reasons.push(
        `驱动电平不足：当前 MCU 控制电平为 ${ctx.detectedControlLogicV}V，低于 ${candidate.mpn} 的 RDS(on) 测试栅压 ${candidate.specs.minGateDriveV}V，低阻导通无保证`,
      );
    } else {
      reasons.push(
        `控制电平达到 RDS(on) 测试栅压 ${candidate.specs.minGateDriveV}V，仍需按实际栅源电压和电流核算`,
      );
    }
  }

  // 1.5 电流能力降级警告（例如原芯片 3A，候选仅 100mA~2A）
  if (
    safetyStatus !== 'danger' &&
    sourceProfile?.specs.maxCurrentA !== undefined &&
    candidate.specs.maxCurrentA !== undefined
  ) {
    if (candidate.specs.maxCurrentA < sourceProfile.specs.maxCurrentA) {
      if (safetyStatus === 'safe') {
        safetyStatus = 'warning';
      }
      reasons.push(
        `电流上限注意：最大输出 ${candidate.specs.maxCurrentA}A（原型号 ${sourceProfile.specs.maxCurrentA}A），请确认实际负载电流在此范围内`,
      );
    }
  }

  // 1.6 电池供电静态功耗惩罚/奖励说明
  if (safetyStatus !== 'danger' && ctx.isBatteryPowered && candidate.specs.quiescentCurrentUa !== undefined) {
    if (candidate.specs.quiescentCurrentUa >= 1000) {
      if (safetyStatus === 'safe') {
        safetyStatus = 'warning';
      }
      reasons.push(`静态功耗偏高 (${candidate.specs.quiescentCurrentUa}uA)，不建议电池长待机使用`);
    } else if (candidate.specs.quiescentCurrentUa <= 60) {
      reasons.push(`超低静态电流 (${candidate.specs.quiescentCurrentUa}uA)，需确认电池全电压范围`);
    }
  }

  const warn = (message: string) => {
    if (safetyStatus !== 'danger') safetyStatus = 'warning';
    reasons.push(message);
  };
  if (candidate.functionalGroup.startsWith('live_') || candidate.functionalGroup === 'eda_lib_peer_group') {
    warn('仅为同类检索结果，功能、引脚和拓扑尚未验证');
  }
  if (ctx.detectedInputVoltageV === undefined || candidate.specs.maxVinV === undefined) {
    warn('输入电压或器件上限未知');
  }
  if (candidate.category === 'power_mosfet' &&
      (ctx.detectedControlLogicV === undefined || candidate.specs.minGateDriveV === undefined)) {
    warn('缺少驱动电平或导通电阻测试条件');
  }
  const target = ctx.detectedOutputVoltageV ?? sourceProfile?.specs.fixedVoutV;
  if (candidate.functionalGroup === 'buck_step_down' || candidate.category === 'ldo_regulator') {
    if (target === undefined && candidate.specs.fixedVoutV !== undefined) warn('目标输出未知，不能确认固定电压版本');
    if (target !== undefined && ((ctx.detectedInputVoltageV ?? Infinity) <= target ||
        (candidate.specs.fixedVoutV !== undefined && Math.abs(candidate.specs.fixedVoutV - target) > 0.01))) {
      safetyStatus = 'danger';
      reasons.push('降压器输入须高于目标输出，固定电压版本还须与目标匹配');
    }
  }
  if (candidate.category === 'mcu_controller' || candidate.functionalGroup === 'magnetic_angle_encoder' ||
      candidate.functionalGroup === 'dual_opamp') warn('需复核接口、固件或模拟性能，暂不纳入试算');
  const normalized = (fp: string) => fp.toUpperCase().replace(/^([RC])(?=0\d{3}$)/, '').replace(/[-_ ]/g, '');
  const footprint = sourceInstance.footprint || sourceProfile?.packageName;
  const samePackage = Boolean(footprint && normalized(footprint) === normalized(candidate.packageName));
  const passive = candidate.category === 'smt_passive_diode';
  const compatible = passive || candidate.pinCompatibleWith?.includes(sourceProfile?.mpn || '');
  const difficulty: ReplacementDifficulty =
    samePackage ? (compatible ? 'pin_to_pin' : 'minor_passive_tweak') : 'redesign_circuit';
  if (passive && !samePackage) warn('封装尺寸不同，需重新校核焊盘');
  const needed = quantityPerBoard * boardCount;
  const quote = quoteOrder(candidate, needed, includeSmtChangeoverFee);
  if (candidate.stockCount !== undefined && candidate.stockCount < quote.quantity) {
    warn('库存不足，订购 ' + quote.quantity + ' 颗，' + (candidate.snapshotDate ? '快照库存 ' : '现货 ') + candidate.stockCount + ' 颗');
  }
  if (!quote.unit) warn('本批次无有效报价');
  if (includeSmtChangeoverFee && (candidate.smtTier === 'unknown' || sourceSmtTier === 'unknown')) {
    warn('SMT 库别不明，无法确认换料费');
  }
  const original = sourceProfile ? quoteOrder(sourceProfile, needed, false) : undefined;
  const originalFee = fee(sourceSmtTier, includeSmtChangeoverFee);
  const totalEstimatedSavingRmb = sourceUnitPrice && quote.unit
    ? cents((original?.material ?? sourceUnitPrice * needed) + originalFee - quote.total!) : 0;
  const unitMaterialSavingRmb = sourceUnitPrice && quote.unit ? Number((sourceUnitPrice - quote.unit).toFixed(5)) : 0;
  const recommendationScore = safetyStatus === 'danger' ? 0 :
    (safetyStatus === 'safe' ? 65 : 25) + (difficulty === 'pin_to_pin' ? 12 : 0)
    + Math.min(20, Math.max(0, Math.round(totalEstimatedSavingRmb)));
  return {
    candidate, safetyStatus, safetyReason: reasons.join('；') || '请复核器件参数与外围电路',
    difficulty, unitMaterialSavingRmb, totalEstimatedSavingRmb, recommendationScore,
    orderQuantity: quote.quantity, effectiveUnitPriceRmb: quote.unit,
    materialCostRmb: quote.material, feeRmb: quote.fee, includedInPlan: false,
  };
}

function cents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function fee(tier: SmtLibraryTier, enabled: boolean): number {
  return enabled && hasExtendedChangeoverFee(tier) ? JLCPCB_EXTENDED_PART_FEE_RMB : 0;
}

/** 先向上取整至可购买数量，再查对应价格。报价空档绝不按 0 元替代。 */
export function quoteOrder(part: PartSpecProfile, demand: number, includeFee: boolean) {
  const step = part.orderMultiple || 1;
  const quantity = Math.ceil(Math.max(demand, part.priceTiers?.[0]?.startNumber ?? 1) / step) * step;
  const unit = getTierPrice(part, quantity);
  const changeover = fee(part.smtTier, includeFee);
  const material = unit ? cents(quantity * unit) : undefined;
  return { quantity, unit, material, fee: changeover,
    total: material !== undefined ? cents(material + changeover) : undefined };
}

function sameIdentity(a: PartSpecProfile, b: PartSpecProfile): boolean {
  return a.lcscId.toUpperCase() === b.lcscId.toUpperCase() && a.mpn.toUpperCase() === b.mpn.toUpperCase();
}

/** 商品信息仅覆盖商业字段。不能因商城缺少电气参数而抹除本地边界。 */
function withMarketData(base: PartSpecProfile, observation?: PartSpecProfile): PartSpecProfile {
  if (!observation || observation.isLiveFromLcsc === false || !sameIdentity(base, observation) ||
      observation.functionalGroup === 'eda_lib_peer_group') return base;
  return {
    ...base, isLiveFromLcsc: true, snapshotDate: undefined,
    unitPriceRmb: observation.unitPriceRmb, bulkPriceRmb: observation.bulkPriceRmb,
    priceTiers: observation.priceTiers, orderMultiple: observation.orderMultiple,
    stockCount: observation.stockCount, smtTier: observation.smtTier,
    catalogName: observation.catalogName,
  };
}

export function analyzeProjectComponents(
  rawComponents: SchematicComponentInstance[], options: CostAnalysisOptions = {},
): ProjectCostReport {
  const boardCount = options.boardCount ?? 5;
  if (!Number.isSafeInteger(boardCount) || boardCount < 1 || boardCount > 1000000) {
    throw new Error('板数须为 1 至 1000000 的整数');
  }
  const includeSmtChangeoverFee = options.includeSmtChangeoverFee ?? true;
  const components = options.onlyChipsAndPower ? rawComponents.filter(isChipOrPowerSemiconductor) : rawComponents;
  const groups = new Map<string, SchematicComponentInstance[]>();
  for (const c of components) {
    const match = findProfileByPartName(c.partName);
    const exact = c.lcscId?.trim() || (match?.exact && match.profile.lcscId);
    const key = (exact || JSON.stringify([c.partName.trim(), c.value, c.footprint])).toUpperCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }
  const items: ComponentComparisonItem[] = [];
  const unmappedItems: ProjectCostReport['unmappedItems'] = [];
  const notices = [...(options.notices || [])];
  for (const [key, group] of groups) {
    const first = group[0];
    const rep = { ...first, context: { ...first.context, evidenceNotes: [...new Set(group.flatMap(c =>
      c.context.evidenceNotes.map(n => group.length > 1 ? c.designator + ' · ' + n : n)))] } };
    const designators = group.map(c => c.designator).sort();
    const bundle = options.liveBundles?.get((first.lcscId || first.partName).trim().toUpperCase());
    const live = bundle?.sourceProfile;
    const byId = findProfileByLcscId(first.lcscId);
    const byName = findProfileByPartName(first.partName);
    const local = byId ?? (first.lcscId ? undefined : byName?.profile);
    const conflicting = (local && live && !sameIdentity(local, live) && (byId || byName?.exact)) ||
      (live && first.lcscId && live.lcscId.toUpperCase() !== key) ||
      group.some(c => {
        const name = findProfileByPartName(c.partName);
        return c.lcscId && name?.exact && name.profile.lcscId !== c.lcscId.toUpperCase();
      });
    const curated = live ? (local && sameIdentity(local, live) ? local : undefined) : local;
    const source = curated ? withMarketData(curated, live) : live;
    const rule = source ? undefined : matchPassiveRuleGroup(first);
    if (conflicting || (!source && !rule)) {
      unmappedItems.push({ designators, partName: first.partName, footprint: first.footprint,
        reason: conflicting ? '型号与 C 编号冲突，需核对原器件' : '无精确档案，已从估算中排除' });
      continue;
    }
    const matchConfidence = first.lcscId && source ? 'exact_lcsc' :
      (live || byName?.exact) ? 'exact_mpn' : 'fuzzy_rule';
    const reviewNotes: string[] = [];
    const explicit = [...new Set(group.map(c => c.declaredSmtTier).filter(t => t && t !== 'unknown'))];
    const tier = source?.smtTier ?? rule?.inferredTier ?? 'unknown';
    if (explicit.length && (explicit.length > 1 || explicit[0] !== tier)) {
      reviewNotes.push('工程库别与目录不一致，按目录计算');
    }
    const needed = boardCount * group.length;
    const original = source && matchConfidence !== 'fuzzy_rule'
      ? quoteOrder(source, needed, includeSmtChangeoverFee) : undefined;
    if (!original?.unit) reviewNotes.push('匹配或报价不足，不计入金额');
    if (includeSmtChangeoverFee && tier === 'unknown') reviewNotes.push('原件库别未知，未计换料费');
    if ((source?.stockCount ?? Infinity) < (original?.quantity ?? needed)) reviewNotes.push('原件库存不足以覆盖本批次');
    const hazards = group.map(c => {
      const message = matchConfidence === 'fuzzy_rule' ? undefined : detectOriginalPartHazard(source, c.context);
      return message && (group.length > 1 ? c.designator + ' · ' : '') + message;
    }).filter(Boolean);
    const candidateMap = new Map<string, PartSpecProfile>();
    const functionKey = curated?.functionalGroup ?? rule?.functionalGroup;
    if (functionKey) {
      for (const c of getCandidatesByFunctionalGroup(functionKey, first.lcscId || source?.lcscId, source?.mpn)) {
        const observed = bundle?.peerObservations?.get(c.lcscId) ?? bundle?.peerCandidates.find(p => p.lcscId === c.lcscId);
        if (observed && !sameIdentity(c, observed)) {
          reviewNotes.push(c.lcscId + ' 在线型号冲突，已排除');
          continue;
        }
        candidateMap.set(c.lcscId, withMarketData(c, observed));
      }
    }
    for (const p of bundle?.peerCandidates ?? []) {
      if (p.lcscId === source?.lcscId || candidateMap.has(p.lcscId)) continue;
      const localPeer = findProfileByLcscId(p.lcscId);
      if (localPeer && !sameIdentity(localPeer, p)) continue;
      candidateMap.set(p.lcscId, { ...p, functionalGroup: 'live_peer' });
    }
    // 同料号只计一次费用，但每个位号独立判定。任一位号越界即排除整个候选。
    const alternatives = Array.from(candidateMap.values(), candidate => {
      const results = group.map(c => evaluateAlternativeForComponent({
        sourceInstance: c, sourceProfile: source, sourceUnitPrice: original?.unit ?? 0,
        sourceSmtTier: tier, candidate, quantityPerBoard: group.length, boardCount, includeSmtChangeoverFee,
      }));
      const worst = results.reduce((a, b) => a.recommendationScore <= b.recommendationScore ? a : b);
      if (group.length > 1) worst.safetyReason = results.map((r,i) => group[i].designator + ' · ' + r.safetyReason).join('；');
      if (results.some(r => r.difficulty !== 'pin_to_pin')) {
        worst.difficulty = results.some(r => r.difficulty === 'redesign_circuit') ? 'redesign_circuit' : 'minor_passive_tweak';
      }
      if (matchConfidence === 'fuzzy_rule' && worst.safetyStatus === 'safe') {
        worst.safetyStatus = 'warning';
        worst.safetyReason += '；原件仅为近似匹配';
        worst.recommendationScore = 20;
      }
      return worst;
    }).sort((a,b) => b.recommendationScore - a.recommendationScore || b.totalEstimatedSavingRmb - a.totalEstimatedSavingRmb);
    items.push({
      designators, sourceInstance: rep, quantityPerBoard: group.length, matchedSourceProfile: source,
      category: source?.category ?? rule!.category, matchConfidence, isCostAssassin: false,
      originalCircuitWarning: hazards.join('；') || undefined, estimatedOriginalUnitPriceRmb: original?.unit ?? 0,
      originalStockCount: source?.stockCount, catalogName: source?.catalogName, originalSmtTier: tier,
      alternatives, orderQuantity: original?.quantity ?? needed, originalMaterialCostRmb: original?.material,
      originalFeeRmb: original?.unit ? original.fee : 0, plannedCostRmb: original?.total, reviewNotes,
    });
  }
  // 保守避免跨行重复使用同一报价、库存和换料费。已有料号合单留给人工复核。
  const reserved = new Set(items.map(i => i.matchedSourceProfile?.lcscId).filter(Boolean));
  const available = (item: ComponentComparisonItem) => item.alternatives.filter(a =>
    a.safetyStatus === 'safe' && a.totalEstimatedSavingRmb > 0 && a.candidate.identityVerified &&
    (!options.pinOnly || a.difficulty === 'pin_to_pin') && !reserved.has(a.candidate.lcscId))
    .sort((a,b) => b.totalEstimatedSavingRmb - a.totalEstimatedSavingRmb);
  items.sort((a,b) => (available(b)[0]?.totalEstimatedSavingRmb ?? 0) - (available(a)[0]?.totalEstimatedSavingRmb ?? 0));
  let originalFeeRmb = 0, optimizedFeeRmb = 0, originalTotal = 0, optimizedTotal = 0, plannedLines = 0;
  for (const item of items) {
    const chosen = available(item)[0];
    if (chosen) {
      chosen.includedInPlan = true;
      reserved.add(chosen.candidate.lcscId);
      item.plannedCostRmb = cents(chosen.materialCostRmb! + chosen.feeRmb);
      plannedLines++;
    }
    item.isCostAssassin = Boolean(chosen || item.originalCircuitWarning);
    originalFeeRmb += item.originalFeeRmb;
    optimizedFeeRmb += chosen?.feeRmb ?? item.originalFeeRmb;
    originalTotal += (item.originalMaterialCostRmb ?? 0) + item.originalFeeRmb;
    optimizedTotal += item.plannedCostRmb ?? 0;
  }
  const originalAlerts = items.filter(i => i.originalCircuitWarning).length;
  const blockedCandidates = items.reduce((n,i) => n + i.alternatives.filter(a => a.safetyStatus === 'danger').length, 0);
  const saving = cents(originalTotal - optimizedTotal);
  const pricedLines = items.filter(i => i.originalMaterialCostRmb !== undefined).length;
  if (pricedLines < groups.size) notices.push('有 ' + (groups.size - pricedLines) + ' 行未计价，总额仅覆盖已报价物料。');
  return {
    projectName: options.projectName ?? 'UntitledProject', projectSource: options.projectSource ?? 'memory',
    generatedAt: new Date().toISOString(), boardCount, includeSmtChangeoverFee, pinOnly: options.pinOnly ?? false,
    items, unmappedItems, notices,
    summary: {
      totalComponents: components.length, uniqueBomLines: groups.size, pricedLines, plannedLines,
      optimizableLines: items.filter(i => i.isCostAssassin).length, safetyAlertsTriggered: originalAlerts + blockedCandidates,
      originalAlerts, blockedCandidates, unmappedLines: unmappedItems.length, originalFeeRmb, optimizedFeeRmb,
      originalTotalCostRmb: cents(originalTotal), optimizedTotalCostRmb: cents(optimizedTotal),
      estimatedTotalSavingRmb: saving, savingPercentage: originalTotal ? Number((100 * saving / originalTotal).toFixed(1)) : 0,
    },
  };
}
