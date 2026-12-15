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
  /** 目标生产板数（默认嘉立创打样 5 片；≥50 片自动采用批量阶梯单价） */
  boardCount?: number;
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

/** 根据生产板数选择小批量单价或百片阶梯单价 */
function pickEffectiveUnitPrice(profile: PartSpecProfile, boardCount: number, qtyPerBoard: number): number {
  const totalPieces = boardCount * qtyPerBoard;
  return totalPieces >= 100 ? profile.bulkPriceRmb : profile.unitPriceRmb;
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
      `原器件最高耐压仅 ${profile.specs.maxVinV}V，低于当前电路识别到的 ${ctx.detectedInputVoltageV}V 供电网络，存在直接击穿烧板风险！`,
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
      `栅极驱动严重不足：当前控制信号电平为 ${ctx.detectedControlLogicV}V，而 ${profile.mpn} 需 ≥${profile.specs.minGateDriveV}V 栅极电压才能低阻完全导通，直接驱动将导致高内阻急剧发烫甚至烧毁 MOS 管！`,
    );
  }

  // 4. 电池供电场景下使用毫安级高静态功耗稳压器（如 AMS1117 Iq=5mA）
  if (
    ctx.isBatteryPowered &&
    profile.specs.quiescentCurrentUa !== undefined &&
    profile.specs.quiescentCurrentUa >= 1000
  ) {
    warnings.push(
      `电池续航刺客：检测到电池网络供电，但 ${profile.mpn} 静态电流高达 ${profile.specs.quiescentCurrentUa}uA (${(profile.specs.quiescentCurrentUa / 1000).toFixed(1)}mA)，待机状态会快速耗尽电池！`,
    );
  }

  // 5. 立创商城现货库存告急/断货预警（如现货仅剩个位数）
  if (profile.stockCount !== undefined && profile.stockCount < 20) {
    warnings.push(
      `立创商城库存告急：当前实时现货仅剩 ${profile.stockCount} 颗，存在断货无法贴片/采购风险，强烈建议评估下方高库存替代方案！`,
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
    // 对于贴片陶瓷电容 (MLCC)，工程规范要求额定电压至少留 1.5 倍余量（24V 母线不可用 25V MLCC）
    const isMlcc = candidate.functionalGroup.startsWith('mlcc_');
    const hardMinRequired = isMlcc ? vin * 1.3 : vin;
    const comfortableRequired = isMlcc ? vin * 1.8 : vin * 1.18;

    if (maxV < hardMinRequired) {
      safetyStatus = 'danger';
      if (isMlcc && maxV >= vin) {
        reasons.push(
          `电容耐压余量严重不足：额定 ${maxV}V 贴片电容直接用于 ${vin}V 输入电源轨易因浪涌与直流偏置击穿，严禁替换（请选 50V 规格）！`,
        );
      } else {
        reasons.push(
          `防烧板拦截：${candidate.mpn} 最高耐压仅 ${maxV}V，低于当前原理图电源网络 ${vin}V，替换后上电必烧毁！`,
        );
      }
    } else if (maxV < comfortableRequired) {
      if (safetyStatus === 'safe') {
        safetyStatus = 'warning';
      }
      reasons.push(`耐压余量偏紧：芯片上限 ${maxV}V，当前电路 ${vin}V，注意抑制电源热插拔尖峰`);
    } else {
      reasons.push(`耐压安全：上限 ${maxV}V > 当前电路 ${vin}V（余量充足）`);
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
        `驱动电平不足：当前 MCU 控制电平为 ${ctx.detectedControlLogicV}V，无法完全导通需 ≥${candidate.specs.minGateDriveV}V 驱动的 ${candidate.mpn}`,
      );
    } else {
      reasons.push(
        `电平完美兼容：支持 ${candidate.specs.minGateDriveV}V 低阈值开启，可由当前 ${ctx.detectedControlLogicV}V 信号直接可靠驱动`,
      );
    }
  }

  // 1.5 电流能力降级警告（例如原芯片 3A，候选仅 100mA~2A）
  if (
    safetyStatus !== 'danger' &&
    sourceProfile?.specs.maxCurrentA !== undefined &&
    candidate.specs.maxCurrentA !== undefined
  ) {
    if (candidate.specs.maxCurrentA < sourceProfile.specs.maxCurrentA * 0.5) {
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
      reasons.push(`超低静态电流 (${candidate.specs.quiescentCurrentUa}uA)，极佳适配当前电池供电场景`);
    }
  }

  // --------------------------------------------------------------------------
  // 2. 替换工程复杂度判定 (Pin-to-Pin vs 微调外围 vs 局部重绘)
  // --------------------------------------------------------------------------
  let difficulty: ReplacementDifficulty = 'redesign_circuit';
  const isPinCompatible =
    (sourceProfile &&
      candidate.pinCompatibleWith?.some(
        (m) => m.toLowerCase() === sourceProfile.mpn.toLowerCase(),
      )) ||
    candidate.category === 'smt_passive_diode';

  if (isPinCompatible) {
    difficulty = 'pin_to_pin';
  } else if (
    sourceInstance.footprint &&
    sourceInstance.footprint.replace(/[-_]/g, '').toUpperCase() ===
      candidate.packageName.replace(/[-_]/g, '').toUpperCase()
  ) {
    difficulty = 'minor_passive_tweak';
  }

  // 若外围需要改动但在安全范围内，对于已有老图改版给予温和提示，不把 safe 降成 danger
  if (reasons.length === 0) {
    reasons.push(
      difficulty === 'pin_to_pin'
        ? '封装与引脚定义直接兼容，可直接原位替换'
        : `常规电气参数匹配（${candidate.specs.keyParamSummary}）`,
    );
  }

  // --------------------------------------------------------------------------
  // 3. 综合省钱金额核算（单板物料差价 * 板数 + SMT 扩展库 ¥20 换料费减免）
  // --------------------------------------------------------------------------
  const candidatePrice = pickEffectiveUnitPrice(candidate, boardCount, quantityPerBoard);
  const unitMaterialSavingRmb = Number((sourceUnitPrice - candidatePrice).toFixed(4));
  const totalMaterialSaving = unitMaterialSavingRmb * quantityPerBoard * boardCount;

  let changeoverSaving = 0;
  if (includeSmtChangeoverFee) {
    const oldFee = hasExtendedChangeoverFee(sourceSmtTier) ? JLCPCB_EXTENDED_PART_FEE_RMB : 0;
    const newFee = hasExtendedChangeoverFee(candidate.smtTier) ? JLCPCB_EXTENDED_PART_FEE_RMB : 0;
    changeoverSaving = oldFee - newFee;
  }

  const totalEstimatedSavingRmb = Number((totalMaterialSaving + changeoverSaving).toFixed(2));

  // --------------------------------------------------------------------------
  // 4. 综合推荐度评分 (0 ~ 100)
  // --------------------------------------------------------------------------
  let score = 0;
  if (safetyStatus !== 'danger') {
    score = 50;
    if (safetyStatus === 'safe') {
      score += 18;
    }
    if (difficulty === 'pin_to_pin') {
      score += 15;
    } else if (difficulty === 'minor_passive_tweak') {
      score += 6;
    }
    if (candidate.smtTier === 'basic') {
      score += 10;
    } else if (candidate.smtTier === 'preferred') {
      score += 8;
    }
    if (totalEstimatedSavingRmb > 0) {
      score += Math.min(15, Math.round(totalEstimatedSavingRmb / 3));
    } else if (totalEstimatedSavingRmb < 0) {
      score -= 15;
    }
    score = Math.max(1, Math.min(99, score));
  }

  return {
    candidate,
    safetyStatus,
    safetyReason: reasons.join('；'),
    difficulty,
    unitMaterialSavingRmb,
    totalEstimatedSavingRmb,
    recommendationScore: score,
  };
}

/**
 * 对一组原理图器件实例执行整板 BOM 归并、成本刺客检测、防烧板平替比对与总节省金额精算
 */
export function analyzeProjectComponents(
  rawComponents: SchematicComponentInstance[],
  options: CostAnalysisOptions = {},
): ProjectCostReport {
  const boardCount = Math.max(1, options.boardCount ?? 5);
  const includeSmtChangeoverFee = options.includeSmtChangeoverFee ?? true;
  const components = options.onlyChipsAndPower
    ? rawComponents.filter((c) => isChipOrPowerSemiconductor(c))
    : rawComponents;

  // 1. 按 (lcscId || partName + value + footprint) 归并 BOM 行，同时合并最严格的电路电压上下文
  const groupedMap = new Map<
    string,
    {
      designators: string[];
      representative: SchematicComponentInstance;
    }
  >();

  for (const comp of components) {
    const groupKey = [
      (comp.lcscId || '').toUpperCase(),
      comp.partName.trim().toUpperCase(),
      (comp.value || '').trim().toUpperCase(),
      (comp.footprint || '').trim().toUpperCase(),
    ].join('::');

    const existing = groupedMap.get(groupKey);
    if (!existing) {
      // 深拷贝一份代表实例用于聚合最严苛的电压上下文
      groupedMap.set(groupKey, {
        designators: [comp.designator],
        representative: {
          ...comp,
          pins: [...comp.pins],
          context: {
            ...comp.context,
            evidenceNotes: [...comp.context.evidenceNotes],
          },
        },
      });
    } else {
      existing.designators.push(comp.designator);
      const repCtx = existing.representative.context;
      if (
        comp.context.detectedInputVoltageV !== undefined &&
        (repCtx.detectedInputVoltageV === undefined ||
          comp.context.detectedInputVoltageV > repCtx.detectedInputVoltageV)
      ) {
        repCtx.detectedInputVoltageV = comp.context.detectedInputVoltageV;
      }
      if (
        comp.context.detectedControlLogicV !== undefined &&
        (repCtx.detectedControlLogicV === undefined ||
          comp.context.detectedControlLogicV < repCtx.detectedControlLogicV)
      ) {
        repCtx.detectedControlLogicV = comp.context.detectedControlLogicV;
      }
      if (comp.context.isBatteryPowered) {
        repCtx.isBatteryPowered = true;
      }
      for (const note of comp.context.evidenceNotes) {
        if (!repCtx.evidenceNotes.includes(note)) {
          repCtx.evidenceNotes.push(note);
        }
      }
    }
  }

  const items: ComponentComparisonItem[] = [];
  const unmappedItems: ProjectCostReport['unmappedItems'] = [];

  let optimizableLines = 0;
  let safetyAlertsTriggered = 0;
  let originalTotalCostRmb = 0;
  let optimizedTotalCostRmb = 0;

  for (const group of groupedMap.values()) {
    const rep = group.representative;
    const qty = group.designators.length;

    // 2. 查找内置专家图谱 + 融合立创商城实时芯片全库检索结果
    const liveKeyA = (rep.lcscId || '').trim().toUpperCase();
    const liveKeyB = rep.partName.trim().toUpperCase();
    const liveBundle =
      (liveKeyA ? options.liveBundles?.get(liveKeyA) : undefined) ||
      options.liveBundles?.get(liveKeyB);
    const liveSrc = liveBundle?.sourceProfile;

    const byLcsc = findProfileByLcscId(rep.lcscId);
    const byName = !byLcsc ? findProfileByPartName(rep.partName) : undefined;
    // 若立创商城实时查到了原芯片确切规格与最新实时价格，优先用实时档案展示原芯片真实参数与库存，同时保留内置专家 functionalGroup 以召回跨品牌黄金神芯
    const curatedProfile = byLcsc || byName?.profile;
    const matchedProfile = liveSrc || curatedProfile;

    let matchConfidence: ComponentComparisonItem['matchConfidence'] = 'unmapped';
    let functionalGroup = '';
    let category: ComponentCategory = 'other';
    let sourceUnitPrice = 0;
    let sourceSmtTier: SmtLibraryTier = rep.declaredSmtTier || 'unknown';

    if (liveSrc) {
      matchConfidence = 'exact_lcsc';
      functionalGroup = curatedProfile?.functionalGroup || liveSrc.functionalGroup;
      category =
        curatedProfile && curatedProfile.category !== 'other'
          ? curatedProfile.category
          : liveSrc.category;
      sourceUnitPrice = pickEffectiveUnitPrice(liveSrc, boardCount, qty);
      sourceSmtTier =
        liveSrc.smtTier !== 'unknown'
          ? liveSrc.smtTier
          : rep.declaredSmtTier || curatedProfile?.smtTier || 'unknown';
    } else if (byLcsc) {
      matchConfidence = 'exact_lcsc';
      functionalGroup = byLcsc.functionalGroup;
      category = byLcsc.category;
      sourceUnitPrice = pickEffectiveUnitPrice(byLcsc, boardCount, qty);
      sourceSmtTier = rep.declaredSmtTier || byLcsc.smtTier;
    } else if (byName) {
      matchConfidence = byName.exact ? 'exact_mpn' : 'fuzzy_rule';
      functionalGroup = byName.profile.functionalGroup;
      category = byName.profile.category;
      sourceUnitPrice = pickEffectiveUnitPrice(byName.profile, boardCount, qty);
      sourceSmtTier = rep.declaredSmtTier || byName.profile.smtTier;
    } else {
      const passiveMatch = matchPassiveRuleGroup({
        designator: rep.designator,
        partName: rep.partName,
        value: rep.value,
        footprint: rep.footprint,
        lcscId: rep.lcscId,
        declaredSmtTier: rep.declaredSmtTier,
      });
      if (passiveMatch) {
        matchConfidence = 'fuzzy_rule';
        functionalGroup = passiveMatch.functionalGroup;
        category = passiveMatch.category;
        sourceUnitPrice = passiveMatch.estimatedUnitPrice;
        sourceSmtTier = passiveMatch.inferredTier;
      }
    }

    // 未命中任何库且无实时商城数据的纯自定义无编号符号：透明归入 unmappedItems
    if (matchConfidence === 'unmapped') {
      unmappedItems.push({
        designators: group.designators.sort(),
        partName: rep.partName,
        footprint: rep.footprint,
        reason: rep.lcscId
          ? `未能在当前网络环境下查到编号 ${rep.lcscId}（请确认嘉立创扩展已开启“允许外部交互”权限以实时查询立创商城全量芯片库）`
          : '缺失立创商城 C 编号且未匹配芯片型号，已安全跳过',
      });
      continue;
    }

    // 3. 检测原器件自身电气隐患与库存告急预警
    const originalCircuitWarning = detectOriginalPartHazard(matchedProfile, rep.context);
    if (originalCircuitWarning) {
      safetyAlertsTriggered += 1;
    }

    // 4. 合并“内置专家黄金平替候选” + “立创商城同二级类目实时在售芯片列表”（按 lcscId 去重）
    const candidateMap = new Map<string, PartSpecProfile>();
    const excludeCode = (rep.lcscId || matchedProfile?.lcscId || '').toUpperCase();
    const excludeMpn = (matchedProfile?.mpn || rep.partName).toLowerCase();

    if (curatedProfile) {
      for (const c of getCandidatesByFunctionalGroup(
        curatedProfile.functionalGroup,
        excludeCode,
        curatedProfile.mpn,
      )) {
        if (c.lcscId.toUpperCase() !== excludeCode && c.mpn.toLowerCase() !== excludeMpn) {
          candidateMap.set(c.lcscId.toUpperCase(), c);
        }
      }
    }
    if (liveBundle?.peerCandidates) {
      for (const liveCand of liveBundle.peerCandidates) {
        const codeKey = liveCand.lcscId.toUpperCase();
        if (codeKey === excludeCode || liveCand.mpn.toLowerCase() === excludeMpn) {
          continue;
        }
        const existingCurated = candidateMap.get(codeKey);
        if (existingCurated) {
          // 用实时商城最新价格与现货库存刷新内置黄金型号
          candidateMap.set(codeKey, {
            ...existingCurated,
            unitPriceRmb: liveCand.unitPriceRmb || existingCurated.unitPriceRmb,
            bulkPriceRmb: liveCand.bulkPriceRmb || existingCurated.bulkPriceRmb,
            stockCount: liveCand.stockCount,
            catalogName: liveCand.catalogName || existingCurated.catalogName,
          });
        } else {
          candidateMap.set(codeKey, liveCand);
        }
      }
    }

    const rawCandidates = [...candidateMap.values()];

    const evaluatedAlternatives = rawCandidates
      .map((cand) =>
        evaluateAlternativeForComponent({
          sourceInstance: rep,
          sourceProfile: matchedProfile,
          sourceUnitPrice,
          sourceSmtTier,
          candidate: cand,
          quantityPerBoard: qty,
          boardCount,
          includeSmtChangeoverFee,
        }),
      )
      .sort((a, b) => {
        if (b.recommendationScore !== a.recommendationScore) {
          return b.recommendationScore - a.recommendationScore;
        }
        return b.totalEstimatedSavingRmb - a.totalEstimatedSavingRmb;
      });

    const dangerBlockedCount = evaluatedAlternatives.filter(
      (alt) => alt.safetyStatus === 'danger',
    ).length;
    safetyAlertsTriggered += dangerBlockedCount;

    // 选出最优且非 danger 的推荐平替方案用于精算整板优化后总价
    const bestSafeAlt = evaluatedAlternatives.find(
      (alt) => alt.safetyStatus !== 'danger' && alt.totalEstimatedSavingRmb > 0,
    );
    // 若原器件本身有严重电气隐患（如 IRF540N 3.3V 推不动），即使平替略贵也优先推荐安全的方案
    const bestHazardFixAlt =
      !bestSafeAlt && originalCircuitWarning
        ? evaluatedAlternatives.find((alt) => alt.safetyStatus === 'safe')
        : undefined;

    const chosenAlt = bestSafeAlt || bestHazardFixAlt;

    const lineOriginalFee =
      includeSmtChangeoverFee && hasExtendedChangeoverFee(sourceSmtTier)
        ? JLCPCB_EXTENDED_PART_FEE_RMB
        : 0;
    const lineOriginalTotal = sourceUnitPrice * qty * boardCount + lineOriginalFee;
    originalTotalCostRmb += lineOriginalTotal;

    if (chosenAlt) {
      const candPrice = pickEffectiveUnitPrice(chosenAlt.candidate, boardCount, qty);
      const lineNewFee =
        includeSmtChangeoverFee && hasExtendedChangeoverFee(chosenAlt.candidate.smtTier)
          ? JLCPCB_EXTENDED_PART_FEE_RMB
          : 0;
      optimizedTotalCostRmb += candPrice * qty * boardCount + lineNewFee;
    } else {
      optimizedTotalCostRmb += lineOriginalTotal;
    }

    const isCostAssassin = Boolean(
      originalCircuitWarning || (bestSafeAlt && bestSafeAlt.totalEstimatedSavingRmb >= 3.0),
    );
    if (isCostAssassin) {
      optimizableLines += 1;
    }

    items.push({
      designators: group.designators.sort(),
      quantityPerBoard: qty,
      sourceInstance: rep,
      matchedSourceProfile: matchedProfile,
      category,
      matchConfidence,
      isCostAssassin,
      originalCircuitWarning,
      estimatedOriginalUnitPriceRmb: sourceUnitPrice,
      originalStockCount: liveSrc?.stockCount,
      catalogName: liveSrc?.catalogName,
      originalSmtTier: sourceSmtTier,
      alternatives: evaluatedAlternatives,
    });
  }

  // 按“有电路隐患优先 -> 可节省总金额从高到低”排序，让用户第一眼看到最贵/最危险的刺客
  items.sort((a, b) => {
    const aWarn = a.originalCircuitWarning ? 1 : 0;
    const bWarn = b.originalCircuitWarning ? 1 : 0;
    if (bWarn !== aWarn) {
      return bWarn - aWarn;
    }
    const aMaxSave = a.alternatives.find((x) => x.safetyStatus !== 'danger')?.totalEstimatedSavingRmb ?? 0;
    const bMaxSave = b.alternatives.find((x) => x.safetyStatus !== 'danger')?.totalEstimatedSavingRmb ?? 0;
    return bMaxSave - aMaxSave;
  });

  const origRounded = Number(originalTotalCostRmb.toFixed(2));
  const optRounded = Number(optimizedTotalCostRmb.toFixed(2));
  const totalSaving = Number(Math.max(0, origRounded - optRounded).toFixed(2));
  const savingPct = origRounded > 0 ? Number(((totalSaving / origRounded) * 100).toFixed(1)) : 0;

  return {
    projectName: options.projectName || 'UntitledProject',
    projectSource: options.projectSource || 'memory',
    generatedAt: new Date().toISOString(),
    boardCount,
    includeSmtChangeoverFee,
    summary: {
      totalComponents: components.length,
      uniqueBomLines: groupedMap.size,
      optimizableLines,
      safetyAlertsTriggered,
      unmappedLines: unmappedItems.length,
      originalTotalCostRmb: origRounded,
      optimizedTotalCostRmb: optRounded,
      estimatedTotalSavingRmb: totalSaving,
      savingPercentage: savingPct,
    },
    items,
    unmappedItems,
  };
}
