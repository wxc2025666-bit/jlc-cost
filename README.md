# JLC-CostPilot —— 嘉立创 EDA 实时元器件平替比价与电路适用性防坑助手

`#嘉立创EDA AI生态热身赛`

> **让每一次原理图选型都省下真金白银，同时守住电路耐压与驱动电平的安全底线。**

`JLC-CostPilot`（命令行工具名 `jlc-cost`）是一款面向 **嘉立创 EDA 专业版（V4.1.70+）** 与 **`.eprj3` 纯文本硬件工程** 的“一核双端”选型降本与电路适用性核验工具。

它直击硬件新手与中小开发者画板时的三大核心痛点：
1. **盲目沿用高价老型号**：照搬老旧教程选用 `TPS5430`、`LM2596`、`DRV8833`、`TB6612`、`FT232RL`、`OPA2333` 等进口高溢价器件，单颗成本往往是国产成熟平替芯片的 **5 ~ 15 倍**；
2. **忽视嘉立创 SMT 换料费隐形成本**：未区分嘉立创 SMT **基础库 / 优选库（免换料费）** 与 **扩展库（约 +¥20/种 换料费）**，仅因几颗阻容二极管选入扩展库就白交上百元换料费；
3. **盲目低价替换引发烧板事故**：脱离原理图上下文乱换便宜芯片（例如在 `24V` 工业供电总线上误换 `5.5V` 耐压的 `SY8089` 或 `16V` 的 `MT2492`，或用 `3.3V` STM32 引脚直驱需 `10V` 开启的 `IRF540N`），导致上电击穿或急剧发热损毁。

---

## 一、 核心功能与差异化亮点

* **🌐 立创商城全量芯片实时检索 + 专家精选图谱双核驱动（V1.1 重磅能力）**
  不再局限于固定型号列表：无论原理图中使用的是哪款冷门 IC，均自动按立创商城**官方芯片二级分类目录（`catalogId`）**实时拉取在售现货同类芯片的 **6 档实时阶梯价格、实时现货库存（低于 20 颗自动触发断货预警）** 与详细电气参数表；即使未开启外部网络权限，亦可无缝回退至嘉立创免权限 `eda.lib_Device` 系统综合库列举同类芯片。
* **📐 直观的“适用多少伏、多少安”结构化参比胶囊**
  自动从商城属性表中提炼每颗原芯片与候选芯片的核心工程指标（如 **`适用电压: 4.5V~48V`**、**`最大电流: 4.1A`**、**`输出电压`**、**`导通内阻`**、**`开关频率·同步`**、**`共模耐压`**、**`通信速率`**），上下并排对照一目了然；全图扫描默认聚焦芯片与功率管（自动跳过排针端子杂项）。
* **💰 物料阶梯单价 + 嘉立创 SMT 换料费综合精算**
  覆盖新手高频踩坑的 **十大元器件品类**（DC-DC 降压/升压、LDO、电机/半桥栅极驱动、USB 转串口、RS485/CAN 收发器、功率 MOS 管、运放/电流采样、锂电管理/PD 快充诱骗、SMT 基础库阻容二极管、入门 32 位 MCU），支持按 `5 片打样 / 20 片 / 100 片` 自动核算物料差价与基础库免换料费总收益。
* **🛡️ 电路上下文感知的“防烧板安全红绿灯”（核心差异点）**
  自动解析 `.eprj3` 网表或嘉立创画布器件引脚关联的电源网络（如 `VIN_24V`、`+12V`、`VCC_3V3`、`VBAT_LIPO`），并支持**跨器件网表逻辑电平追踪**（例如自动识别 `3.3V` 供电的 `STM32F103` 通过信号线驱动 `IRF540N` 栅极），输出三级安全判定：
  * `🟢 安全适用`：耐压、电流、驱动电平余量充足（标明是否支持 `Pin-to-Pin 原位直替`）；
  * `🟡 注意边界`：同功能可用，但存在电流降额或需微调外围反馈电阻；
  * `🔴 严禁替换(防烧板)`：耐压低于当前网络电压（包括 24V 总线上的 25V 欠余量 MLCC 电容拦截）或驱动电平不足，强制置零分并锁定放置按钮。
* **🎯 画图实时侧边栏插件（`.eext`）与一键鼠标放置**
  基于嘉立创官方扩展 API（`eda.sys_IFrame` 非模态窗口 + `eda.sch_SelectControl` + `eda.lib_Device` + `eda.sch_PrimitiveComponent.placeComponentWithMouse`），画图时点选芯片右侧即时弹出横向对比卡，点击 **【🎯 放置到原理图】** 即可将立创商城真实库器件直接吸附到鼠标光标放置上板。
* **🌐 全球多模型厂商兼容推理与官方库二次防幻觉核验**
  内置统一多模型适配评测层（原生兼容 `Google Gemini`、`DeepSeek`、`阿里云 Qwen`、`智谱 GLM`、`Moonshot Kimi`、`OpenAI`、`Anthropic Claude`），模型输出强制经过立创 `C` 编号与耐压边界二次核验，且**在未配置任何 API Key 时核心确定性引擎亦可 100% 离线零幻觉运行**。

---

## 二、 系统架构

```mermaid
flowchart LR
    subgraph Input["双端输入源"]
        A["嘉立创 EDA 原理图画布<br/>(点选器件 / 全图扫描)"]
        B[".eprj3 纯文本工程目录<br/>(V3 双 JSON 最终一致性日志)"]
    end

    subgraph Engine["JLC-CostPilot 同源核心引擎 (TypeScript)"]
        C["电路网络电压 & 跨器件 MCU 电平推理器"]
        D["十大品类高性价比平替知识图谱"]
        E["防烧板红绿灯边界校验器 & SMT 换料费精算器"]
        F["多模型厂商统一适配与二次核验层 (可选增强)"]
    end

    subgraph JLC["嘉立创官方能力底座"]
        G["eda.lib_Device 系统综合库检索<br/>eda.sch_PrimitiveComponent 鼠标放置"]
        H["lceda-pro CLI<br/>(format validate / headless / doc)"]
    end

    subgraph Deliverables["交付产物"]
        I["嘉立创扩展包 (.eext)<br/>release/jlc-cost-pilot-v1.1.0.eext"]
        J["命令行与 CI 审计工具 (jlc-cost)<br/>终端 / Markdown / HTML / JSON 报告"]
    end

    A --> C
    B --> C
    C --> E
    D --> E
    F --> E
    G --> I
    H --> J
    E --> I
    E --> J
```

---

## 三、 快速开始与评委一键复现指南

### 环境要求
* `Node.js` >= 18（实测通过 Node v20 / v22 / v26）
* **嘉立创 EDA 专业版桌面客户端** >= `V4.1.70`（实测对齐 `JLCEDA Pro 4.1.126`）

### 1. 安装与编译打包

```bash
npm install
npm run build
npm test
```

构建完成后自动产出：
* 嘉立创 EDA 专业版插件安装包：`release/jlc-cost-pilot-v1.1.0.eext`
* 独立单文件可视化交互预览面板：`release/panel-preview.html`（可直接用浏览器打开体验动态调压防烧板红绿灯交互）

### 2. 一键运行 4 组真实 `.eprj3` 工程闭环验收（强烈推荐评委首先运行）

```bash
npm run verify
```

该命令将自动联动本地安装的 `lceda-pro` 官方 CLI 对随仓的 4 组 `.eprj3` 工程逐一执行 `lceda-pro format validate` 原厂结构校验，并验证整板降本率、24V 高压拦截、跨器件 3.3V MOS 欠压预警与异常容错指标。

### 3. 命令行扫描任意 `.eprj3` 工程或单芯片快速比价

```bash
# 扫描 12V 电机电源控制板（默认按 5 片打样 + 计入嘉立创经济型 SMT ¥20 换料费核算）
npx jlc-cost scan ./examples/case1-motor-power-board.eprj3 --boards 5

# 扫描 24V 工业网关板并导出独立可视化 HTML 审查报告
npx jlc-cost scan ./examples/case2-24v-industrial-buck.eprj3 --format html --out ./docs/sample-report-case2-24v.html

# 无需打开工程，实时检索立创商城任意芯片（即使不在本地图谱内）的同类价格、库存与电压/电流参比
npx jlc-cost compare C1855818 --vin 24 --live
npx jlc-cost compare ISO7741 --vin 5

# 测试 24V 输入下 LM2596S-5.0 的平替与低耐压拦截
npx jlc-cost compare LM2596S-5.0 --vin 24 --vout 5

# 测试 3.3V 单片机驱动 IRF540N 的适用性告警与逻辑电平 MOS 平替
npx jlc-cost compare IRF540N --vin 12 --logic 3.3
```

---

## 四、 在嘉立创 EDA 专业版中安装使用插件

1. 打开 **嘉立创 EDA 专业版（V4.1.70 及以上）**；
2. 点击顶部菜单栏 **【高级】（或【设置】） -> 【扩展管理器】 -> 【导入】**，选择本仓库下的 `release/jlc-cost-pilot-v1.1.0.eext` 并启用；
3. 打开任意原理图（可直接打开本仓库 `examples/` 下的任一 `.eprj3` 工程），点击顶部菜单栏新增的 **【选型比价助手】 -> 【打开实时平替比价侧边栏】**：
   * 勾选 **“自动跟随点选”** 后，在画布上用鼠标点击任意芯片，右侧面板即刻刷新同功能平替价格、SMT 基础库免换料费收益及防烧板安全红绿灯；
   * 点击候选卡片上的 **【🎯 放置到原理图】**，对应立创商城 `C` 编号器件立即吸附至鼠标光标，点击画布即可完成放置！

---

## 五、 赛事目标验收对照表（Target Acceptance Matrix）

本仓库在 `examples/` 下随附 **4 组完整可打开且 100% 通过嘉立创官方 `lceda-pro format validate`（0 错误、0 警告）的 `.eprj3` 工程**，实测验收指标如下：

| 验收编号 | 测试工程路径 | 场景类型与验证目标 | 官方 `format validate` | 核心验收断言与实测结果 | 状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Case 1** | `examples/case1-motor-power-board.eprj3` | **正常降本场景**：含 `TPS5430`、`LP2985-3.3`、`TB6612FNG`、`FT232RL` 及扩展库肖特基/阻容的 12V 控制板 | `ok=true, errors=0` | 7 种高溢价/扩展库物料全数命中；5 片打样综合成本从 **¥311.90 降至 ¥15.98（立省 ¥295.92，-94.9%）** | ✅ 通过 |
| **Case 2** | `examples/case2-24v-industrial-buck.eprj3` | **高压防烧板场景**：`VIN_24V` 工业母线下的 `LM2596S-5.0`、24V 滤波电容、`MAX485` 与 `OPA2333` | `ok=true, errors=0` | 自动提取 `24V` 上下文；推荐 40V `SCT2430STER (safe)` 与 50V 电容，**强制红灯拦截 5.5V `SY8089`、16V `MT2492` 与 25V 欠余量电容 (`danger`)** | ✅ 通过 |
| **Case 3** | `examples/case3-mcu-mosfet-driver.eprj3` | **跨器件电平防呆场景**：`3.3V` 供电的 `STM32F103` 经 `HEATER_PWM_SIG` 直驱 `IRF540N` + `IR2104` + `INA199` | `ok=true, errors=0` | 跨网表自动推导 Q1 栅极控制电平为 `3.3V`，触发 **栅极欠压高阻发烫风险预警**；推荐 `NCE6050KA` 及 Pin-to-Pin 平替 `EG2104M` / `TP181A1` | ✅ 通过 |
| **Case 4** | `examples/case4-unmapped-custom-parts.eprj3` | **异常与边界容错场景**：锂电池网络 `VBAT_LIPO` 接 `AMS1117-3.3` + 无 `C` 编号芯片 + 2 个纯自定义接插件/PCB 天线 | `ok=true, errors=0` | 检出 `AMS1117` 5mA 电池待机漏电隐患；无编号 `LTC4054-4.2` 模糊归一命中；2 个未知自定义器件零崩溃归入 `unmappedItems` 透明跳过，绝不捏造型号 | ✅ 通过 |

---

## 六、 全球多模型厂商兼容性实测说明

为验证多模型推理层对不同全球大模型厂商的协议兼容性与防幻觉核验一致性：
1. 将根目录 `.env.example` 复制为 `.env`（已被 `.gitignore` 保护，严禁提交密钥）；
2. 按需填入任一或多家厂商的 API Key（支持 `Google Gemini`、`DeepSeek`、`阿里云通义千问 Qwen`、`智谱 GLM`、`Moonshot Kimi`、`OpenAI`、`Anthropic Claude`）；
3. 运行同一选型防烧板基准任务并导出实测验证记录表：

```bash
npm run bench:models -- --out ./docs/model-compatibility-report.md
```

---

## 七、 目录结构

```text
jlc-cost/
├── src/
│   ├── core/
│   │   ├── types.ts             # 全局核心数据结构与十大品类模型
│   │   ├── eprj3-parser.ts      # 嘉立创 V3 (.eprj3) 双 JSON 最终一致性工程解析器
│   │   ├── circuit-context.ts   # 电源网络电压解析与跨器件 MCU 逻辑电平传播引擎
│   │   ├── knowledge-base.ts    # 十大高频踩坑品类平替图谱与 SMT 基础库规则库
│   │   ├── cost-engine.ts       # 阶梯单价 + SMT ¥20 换料费精算与防烧板红绿灯引擎
│   │   ├── lceda-cli-bridge.ts  # 本地嘉立创 lceda-pro CLI 管道桥接与官方格式校验器
│   │   └── llm-providers.ts     # 全球多模型厂商统一适配与官方库二次核验层
│   ├── cli/
│   │   ├── index.ts             # jlc-cost 命令行入口 (scan / compare / verify / bench-models)
│   │   └── reporter.ts          # 终端 / Markdown / 独立可视化 HTML 报告渲染器
│   └── extension/
│       ├── extension.json       # 嘉立创 EDA 专业版扩展清单 (home / sch / pcb 顶栏菜单)
│       ├── index.ts             # 插件宿主沙盒入口 (edaEsbuildExportName)
│       ├── panel-app.ts         # 侧边栏实时比对与鼠标一键放置前端控制器
│       ├── ui/panel-template.html
│       └── pack-eext.ts         # 跨平台 PKZIP (.eext) 自动打包脚本
├── examples/                    # 4 组通过官方 format validate 的真实 .eprj3 测试工程
├── release/                     # 构建输出的 .eext 插件安装包与独立预览页
├── tests/                       # 全套自动化单元测试与端到端验收测试
└── demo.ps1                     # 一键终端演示与录屏辅助脚本
```

## 开源许可

本项目基于 [MIT License](./LICENSE) 开源发布。 `#嘉立创EDA AI生态热身赛`
