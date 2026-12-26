/**
 * 2026-12-26 按 C 编号和制造商型号逐条核对的公开目录快照。
 * tiers 保存商城返回的 [起订数, 结束数量, 含税参考单价]。最后一个负数表示开放区间及订购步长。
 * specs 是初筛规则，不能替代数据手册。snapshotStock 不作为实时库存展示。
 */
import rows from './catalog-snapshot.json';
import { ComponentCategory, PartSpecProfile, SmtLibraryTier } from './types';

const checks: Record<string, string> = {
  buck_step_down: '重算反馈分压、电感饱和电流和输出纹波。核对续流路径、散热焊盘与开关回路布局。',
  ldo_3v3: '检查压差、使能脚、输出电容稳定区间与最高结温。',
  dual_dc_motor_driver: '核对堵转电流、控制真值表、死区和散热面积。',
  single_hv_motor_driver: '核实启动峰值、保护模式、电流采样和驱动逻辑。',
  half_bridge_gate_driver: '核对自举电源、死区、灌拉电流与关断逻辑。',
  usb_uart: '确认 DTR/RTS、下载时序、晶振、波特率和系统驱动。',
  rs485_transceiver: '复查收发使能、终端匹配、失效保护与总线负载。',
  can_transceiver: '检查 VIO、待机脚、终端匹配与共模范围。',
  nmos_power_switch: '按实际 VGS 下的 RDS(on) 核算损耗，并查安全工作区、温升和瞬态尖峰。',
  dual_opamp: '比较输入失调、漂移、噪声、带宽和输出摆幅。',
  current_sense_amp: '核对增益、参考端、分流压降和共模范围。',
  lipo_charger: '核对电池体系、终止电压、充电电流设置与温升。',
  schottky_3a_40v: '复核反向耐压、正向压降、方向和封装散热。',
  mlcc_10uf_0805: '按直流偏压曲线确认有效容量，并校核纹波与浪涌。',
  mlcc_100nf_0603: '核对温度系数、容差、直流偏压和自谐振频率。',
  res_10k_0603: '核对精度、温漂和功率。薄膜与厚膜的噪声特性不同。',
  mcu_lqfp48_general: '需移植固件，重新核对引脚复用、启动方式、下载器和时钟。',
  magnetic_angle_encoder: '确认磁铁安装、接口协议、分辨率和标定方式。',
};

export const PART_PROFILES_DB: PartSpecProfile[] = rows.map(row => {
  const priceTiers = row.tiers.map(([startNumber, end, price]) => ({
    startNumber, endNumber: end < 0 ? undefined : end, price,
  }));
  const lastEnd = row.tiers[row.tiers.length - 1][1];
  const guide = checks[row.functionalGroup] ?? '按数据手册复核协议、封装与外围电路。';
  const profile: PartSpecProfile = {
    mpn: row.mpn, brand: row.brand, lcscId: row.lcscId, category: row.category as ComponentCategory,
    functionalGroup: row.functionalGroup, packageName: row.packageName,
    smtTier: row.smtTier as SmtLibraryTier, identityVerified: true,
    snapshotDate: '2026-12-26', stockCount: row.snapshotStock,
    unitPriceRmb: priceTiers[0].price,
    bulkPriceRmb: priceTiers.find(t => t.startNumber <= 100 && (t.endNumber ?? Infinity) >= 100)?.price ?? 0,
    priceTiers, orderMultiple: lastEnd < 0 ? -lastEnd : 1,
    pinCompatibleWith: row.pinCompatibleWith,
    specs: { ...row.specs, keyParamSummary: '' },
    datasheetUrl: 'https://www.lcsc.com/datasheet/' + row.lcscId + '.pdf',
    fitScenarioSummary: guide, schematicChangeGuide: guide,
  };
  const label: Record<string, string> = {
    mlcc_10uf_0805: '10 μF ±10% X5R', mlcc_100nf_0603: '100 nF ±10% X7R',
    res_10k_0603: '10 kΩ ±1% 100 mW', schottky_3a_40v: '肖特基二极管',
  };
  const badges = getStructuredHighlightsForProfile(profile);
  if (label[row.functionalGroup]) badges.unshift({ label: '规格', value: label[row.functionalGroup] });
  if (profile.specs.syncRectifier !== undefined) {
    badges.push({ label: '整流', value: profile.specs.syncRectifier ? '同步' : '异步' });
  }
  profile.specs.paramHighlights = badges;
  profile.specs.keyParamSummary = badges.map(h => h.label + ' ' + h.value).join(' · ') || row.packageName;
  return profile;
});


const MPN_ALIAS_PREFIXES: Array<{ pattern: RegExp; canonicalMpn: string }> = [
  { pattern: /^TPS5430\b/i, canonicalMpn: 'TPS5430DDAR' },
  { pattern: /^LM2596[A-Z]*[-_]?5(\.0)?\b/i, canonicalMpn: 'LM2596S-5.0/NOPB' },
  { pattern: /^MP1584/i, canonicalMpn: 'MP1584EN-LF-Z' },
  { pattern: /^SCT2430/i, canonicalMpn: 'SCT2430STER' },
  { pattern: /^SCT2630/i, canonicalMpn: 'SCT2630STER' },
  { pattern: /^ETA2842/i, canonicalMpn: 'ETA2842S2G' },
  { pattern: /^MT2492/i, canonicalMpn: 'MT2492' },
  { pattern: /^SY8089/i, canonicalMpn: 'SY8089AAAC' },
  { pattern: /^LP2985.*3\.?3/i, canonicalMpn: 'LP2985AIM5-3.3/NOPB' },
  { pattern: /^AMS1117[-_]?3\.?3/i, canonicalMpn: 'AMS1117-3.3' },
  { pattern: /^ME6211.*33/i, canonicalMpn: 'ME6211C33M5G-N' },
  { pattern: /^XC6206.*33/i, canonicalMpn: 'XC6206P332MR-G' },
  { pattern: /^HT7533/i, canonicalMpn: 'HT7533-1' },
  { pattern: /^TB6612/i, canonicalMpn: 'TB6612FNG(O,C,8,EL' },
  { pattern: /^DRV8833/i, canonicalMpn: 'DRV8833PWPR' },
  { pattern: /^AT8833/i, canonicalMpn: 'AT8833CT' },
  { pattern: /^DRV8870/i, canonicalMpn: 'DRV8870DDAR' },
  { pattern: /^AT8236/i, canonicalMpn: 'AT8236' },
  { pattern: /^IR2104/i, canonicalMpn: 'IR2104STRPBF' },
  { pattern: /^EG2104/i, canonicalMpn: 'EG2104M' },
  { pattern: /^FT232R/i, canonicalMpn: 'FT232RL-REEL' },
  { pattern: /^CP2102/i, canonicalMpn: 'CP2102N-A02-GQFN28R' },
  { pattern: /^CH340G\b/i, canonicalMpn: 'CH340G' },
  { pattern: /^CH340C\b/i, canonicalMpn: 'CH340C' },
  { pattern: /^CH340N\b/i, canonicalMpn: 'CH340N' },
  { pattern: /^CH343/i, canonicalMpn: 'CH343P' },
  { pattern: /^MAX485/i, canonicalMpn: 'MAX485ESA+T' },
  { pattern: /^SIT3088/i, canonicalMpn: 'SIT3088EESA' },
  { pattern: /^TJA1050/i, canonicalMpn: 'TJA1050T/CM,118' },
  { pattern: /^SIT1051/i, canonicalMpn: 'SIT1051AT/3' },
  { pattern: /^IRF540/i, canonicalMpn: 'IRF540NPBF' },
  { pattern: /^SI2302/i, canonicalMpn: 'Si2302CDS-T1-GE3' },
  { pattern: /^CJ3400/i, canonicalMpn: 'CJ3400' },
  { pattern: /^NCE6050/i, canonicalMpn: 'NCE6050KA' },
  { pattern: /^OPA2333/i, canonicalMpn: 'OPA2333AIDR' },
  { pattern: /^RS8552/i, canonicalMpn: 'RS8552XK' },
  { pattern: /^LMV358/i, canonicalMpn: 'LMV358IDR' },
  { pattern: /^INA199A1/i, canonicalMpn: 'INA199A1DCKR' },
  { pattern: /^TP181A1/i, canonicalMpn: 'TP181A1-CR' },
  { pattern: /^LTC4054/i, canonicalMpn: 'LTC4054ES5-4.2#TRMPBF' },
  { pattern: /^LP4054HB/i, canonicalMpn: 'LP4054HB5F' },
  { pattern: /^FUSB302/i, canonicalMpn: 'FUSB302BMPX' },
  { pattern: /^CH224A/i, canonicalMpn: 'CH224A' },
  { pattern: /^STM32F103C8/i, canonicalMpn: 'STM32F103C8T6' },
  { pattern: /^CH32V203C8/i, canonicalMpn: 'CH32V203C8T6' },
  { pattern: /^AS5047/i, canonicalMpn: 'AS5047P-ATSM' },
  { pattern: /^MT6701/i, canonicalMpn: 'MT6701CT-STD-R' },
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

  inferredTier: SmtLibraryTier;
} | undefined {
  const combined = `${params.partName} ${params.value || ''} ${params.footprint || ''}`.toUpperCase();
  const fp = (params.footprint || combined).toUpperCase();

  // 1. SS34 / 3A 40V 肖特基二极管
  if (/\b(SS34|SK34|1N5822|MBRS340)\b/.test(combined)) {
    return {
      functionalGroup: 'schottky_3a_40v',
      category: 'smt_passive_diode',
      inferredTier: params.declaredSmtTier || 'unknown',
    };
  }

  // 2. 0805 10uF 陶瓷电容
  if (/((?<![.0-9])10\s*[UΜµ]F|106[KJM])/.test(combined) && fp.includes('0805')) {
    return {
      functionalGroup: 'mlcc_10uf_0805',
      category: 'smt_passive_diode',
      inferredTier: params.declaredSmtTier || 'unknown',
    };
  }

  // 3. 0603 100nF (0.1uF) 退耦电容
  if (/((?<![.0-9])100\s*NF|(?<![.0-9])0\.1\s*[UΜµ]F|104[KJM])/.test(combined) && fp.includes('0603')) {
    return {
      functionalGroup: 'mlcc_100nf_0603',
      category: 'smt_passive_diode',
      inferredTier: params.declaredSmtTier || 'unknown',
    };
  }

  // 4. 0603 10k 电阻
  if (params.designator.toUpperCase().startsWith('R') && /\b(10K|1002)\b/.test(combined) && fp.includes('0603')) {
    return {
      functionalGroup: 'res_10k_0603',
      category: 'smt_passive_diode',
      inferredTier: params.declaredSmtTier || 'unknown',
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
    pills.push({ label: 'RDS(on) 测试栅压', value: `≥${s.minGateDriveV}V` });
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
