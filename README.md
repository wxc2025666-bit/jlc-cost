# JLC-CostPilot 1.3 · 嘉立创 EDA 选型与成本审查

**同一张板，允许改版能省多少钱？如果只动同引脚器件呢？** 读入嘉立创 EDA 专业版原理图，先按网络电压、控制电平和器件参数筛选，再按实际订购量与换料费试算。在面板里选用自己的 AI 服务，让模型解释选型和改版代价，再由本地规则逐项检查。

[**下载完整体验包 ZIP**](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/release/JLC-CostPilot-v1.3.0.zip) · [下载独立面板](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/release/panel-preview.html) · [下载 EDA 插件](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/release/jlc-cost-pilot-v1.3.0.eext) · [42 秒精简版与 100 秒 AI 操作详解](docs/ai-video.md) · [82 秒横屏演示](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/docs/demo.webm) · [实测记录](docs/validation.md) · [AI 提案示例](docs/ai-review.md)

[![Windows 与 Linux 自动验收](https://github.com/wxc2025666-bit/jlc-cost/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/wxc2025666-bit/jlc-cost/actions/workflows/check.yml)　[MIT](LICENSE)　｜　默认离线，无需 API Key　｜　`#嘉立创EDA AI生态热身赛`

[▶ 42 秒看选型比价](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/docs/ai-short.webm)　[▶ 100 秒看完整操作与 AI 实测](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/docs/ai-vertical.webm)　[视频时间轴与字幕](docs/ai-video.md)

## 从芯片选贵了说起

上次我画完板子才发现，一颗芯片把成本抬高了。搜到便宜的型号，接着又得查电压、封装、库存，算小批量换料到底划不划算。我想在画图时就看到这些取舍，于是做了这个工具。

![24V 降压板。虚线标出当前输入电压，点击条形可定位候选及拦截依据。](docs/panel.png)

## 让 AI 分析手上的板子

解压完整体验包，双击 `panel-preview.html`，导入图页或保留示例。点 **AI 智能分析**，选择服务，填写自己的 API Key 和模型 ID。展开预览确认可发送的内容，再点 **发送并分析**。面板会把模型提案和本地默认方案放在一起对比，单独列出电气检查、差价和改版要点。没有合适的提案就不计收益。

- 可选 DeepSeek、通义千问、智谱 GLM、Kimi、Gemini、OpenAI、Claude，或本机 OpenAI 兼容服务。每次只请求所选服务。云端可能按量收费。模型 ID 可改。
- 遇到跨域限制，安装 Node.js 22+ 后双击包里的 `start-ai.cmd`，在自动打开的面板操作。也可把本机启动器显示的配对码填入 EDA 插件。
- 本地比价、离线核验均无需密钥。“核验 Codex 原答”是存档回放。使用实时分析不需要登录 Codex。

[配置、数据范围及实测记录](docs/live-ai.md) · [下载完整体验包](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/release/JLC-CostPilot-v1.3.0.zip)

![AI 智能分析，可以先检查发送内容，再选用云端或本机模型](docs/ai-panel.png)

## 一分钟离线体验

下载 [panel-preview.html](release/panel-preview.html)，用浏览器打开。如果浏览器显示源码，先另存为 HTML。面板包含四份原始 `.esch2` 样例，使用与 CLI 相同的解析器。

1. **给 AI 的降本建议做一次复核。** 保留默认的 24V 降压板和 5 片设置，点右上角“离线核验”。先点“核验 Codex 原答”，本地重算差额 ¥50.80。再点“试试越压反例”，查看 5.5V 器件为何被拦截。关闭窗口，切到 100 片复用原答，任务编号将不再匹配。
2. **看电压边界。** 点输入上限图中的 MT2492。16V 上限低于当前输入，对应操作被锁定。切到“拦截”还能检查 C1 的 25V 备选电容。
3. **看改版代价。** 切到 12V 电机控制板，先选 5 片，再勾选“仅同引脚候选”。预计节省从 ¥110.42 降到 ¥41.21。点开位号查看数量、单价和外围复核要求。
4. **追驱动来源。** 切到 3.3V 栅极驱动，查看 Q1 的信号网络和原件告警。将驱动电平模拟为 10V，对照结果变化。模拟只影响当前选中的物料组，不改写原理图。
5. **换成自己的图。** 导入同一工程的 `.esch2` 和相关符号文件，或用 CLI 扫整个目录。导出 CSV 清单交给采购，导出 JSON 保存核对依据。在线查询需主动点击，失败时保留能核对的本地资料。

## 可复现的验收结果

使用 Node.js 22 或更新版本，在仓库根目录执行。示例只需 CPU，不依赖模型账号。Windows 上也可在 PowerShell 中运行 `.\demo.ps1`。

```sh
npm ci
npm run build
npm test
npm run verify
```

`verify` 会尝试调用已安装的嘉立创 EDA 专业版 CLI。缺少客户端时明确显示跳过。要把官方格式校验作为必过条件，运行 `npm run verify -- --require-cli`。可用环境变量 `LCEDA_PRO_BIN` 指定可执行文件路径。

### 目标验收表

以下为 2026-12-26 快照，默认 5 片，允许改版，按每种扩展库物料 ¥20 试算。每条命令都可以单独运行。四份样例均由 [生成脚本](scripts/generate-examples.ts) 构造，用于测试解析、核价和异常处理。

| 场景与目标 | 运行命令 | 预期与本机实测结果 |
| --- | --- | --- |
| 01 电机板，核对起订量和换料费 | `npm run scan -- examples/case1-motor-power-board.eprj3` | 7 行计价，4 项计入。R1 买 100 颗，C1 买 20 颗，¥414.12 → ¥303.70 |
| 02 工业母线，排除越压候选 | `npm run scan -- examples/case2-24v-industrial-buck.eprj3` | 识别 VIN_24V，U1 拦截 SY8089AAAC 和 MT2492，C1 拦截 16V、25V 候选，50V 候选通过电压检查 |
| 03 跨器件追踪 MOS 驱动 | `npm run scan -- examples/case3-mcu-mosfet-driver.eprj3` | 沿 HEATER_PWM_SIG 推断 Q1 控制电平 3.3V。IRF540NPBF 原件告警，NCE6050KA 被拦截 |
| 04 电池供电与未知器件 | `npm run scan -- examples/case4-unmapped-custom-parts.eprj3` | AMS1117 待机电流提示，近似匹配的 LTC4054 不计价，连接器和天线各自列入未匹配清单 |
| 05 验证 AI 给出的 BOM 提案 | `node dist/src/cli/index.js review examples/case2-24v-industrial-buck.eprj3 --response docs/case2-codex.json` | 本地复核 U1 的候选 C9864，预计节省 ¥50.80。将回答文件换为 `docs/review-unsafe.json`，应退出 1，节省额为 null |

[查看样例 1 成本明细](docs/sample-report-case1.md) · [下载样例 2 可筛选报告](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/docs/sample-report-case2-24v.html) · [查看本机官方 CLI 输出](docs/official-validation.txt)

## 预算怎样变化

以样例 1 为例，改一个条件，重新扫描同一张图。

| 条件 | 原方案 | 试算后 | 差额 |
| --- | ---: | ---: | ---: |
| 5 片，允许改版 | ¥414.12 | ¥303.70 | ¥110.42 |
| 5 片，仅同引脚候选 `--pin-only` | ¥414.12 | ¥372.91 | ¥41.21 |
| 5 片，仅计物料 `--no-smt-fee` | ¥294.12 | ¥242.63 | ¥51.49 |
| 100 片，允许改版 `--boards 100` | ¥4,284.09 | ¥3,604.68 | ¥679.41 |

按 C 编号归并采购数量，对每个位号单独检查电气边界。按起订量和采购倍数向上取整后查价，单行物料金额四舍五入到分，再加一次换料费。未知原件价格不计入总额。候选须通过已覆盖的规则、有可用报价且能降低成本。仅有同类目录关系、余量不足、缺参数或库存不足的备选不会自动计入。

默认按逐行差额选择候选，已在原 BOM 中或被其他行选用的编号留待人工合单。改变换料费假设可能同时改变选型结果。采购倍数从报价末档的负数标记推算。请以实际下单页面为准。

## 工程扫描与选型

```sh
node dist/src/cli/index.js scan examples/case1-motor-power-board.eprj3 --boards 5 --pin-only
node dist/src/cli/index.js scan examples/case2-24v-industrial-buck.eprj3 --format html --out dist/review.html
node dist/src/cli/index.js compare C116713 --vin 24 --vout 5 --format json
node dist/src/cli/index.js compare IRF540NPBF --vin 12 --logic 3.3
node dist/src/cli/index.js compare C116713 --live --vin 24 --vout 5
```

支持 `text`、`md`、`html`、`json`。用 `--chips-only` 缩小扫描范围。CLI 和独立面板默认使用 [56 条器件档案与报价分档](src/core/catalog-snapshot.json)。`--live` 会把查询所需的器件型号或 C 编号发送至嘉立创，独立 HTML 下还可能受浏览器跨域限制。商城查价可能出现无结果、下架、库存变化、库别变化和服务中断，需查看报告中的来源和提示。

### AI 提案如何复核

`review` 从工程生成选型任务。使用 `--provider` 可直接分析，加 `--preview` 仅查看消息。[命令行接入方法](docs/live-ai.md#命令行)。也可以离线复核。把任务交给支持 JSON 的模型，将回答另存为文件，再交给本地程序核价。任务含位号、器件和网络证据，分享前请检查保密范围。程序不会将图纸自动发往模型。

```sh
node dist/src/cli/index.js review examples/case2-24v-industrial-buck.eprj3 --out dist/task.txt
node dist/src/cli/index.js review examples/case2-24v-industrial-buck.eprj3 --response docs/case2-codex.json
node dist/src/cli/index.js bench-models --response docs/model-codex.json
```

[两次 Codex 作答与本地核验](docs/validation.md)保留了题面、原始 JSON 和判定结果。[提案说明](docs/ai-review.md)另附手写正反例。任务编号随批次和相关数据变化，旧回答会被拒绝。程序核验结构化选择，不保证自然语言理由正确。

独立的 `bench-models` 命令也支持 Gemini、DeepSeek、Qwen、GLM、Kimi、OpenAI 和 Anthropic 接口。按 [.env.example](.env.example) 配置自己的密钥和可用模型 ID 后，用 `npm run bench:models -- --out dist/model-report.md` 向已配置厂商发出同一道基准题，可能产生费用。不带密钥可用 `--prompt` 导出题面。接口适配数量和实际通过厂商数分开记录，请勿提交密钥。

## EDA 插件

在嘉立创 EDA 专业版的扩展管理器导入 [jlc-cost-pilot-v1.3.0.eext](release/jlc-cost-pilot-v1.3.0.eext)，启用后打开原理图，通过“选型比价助手”进入面板。支持比对选中器件、扫描当前图页和跟随点选。联网查价与请求模型需要对应的外部交互权限。放置操作会再次比对系统库 UUID、C 编号和制造商型号，未唯一匹配时取消。仅绑定鼠标，最终落点由使用者确认。

本次验证覆盖官方 CLI、独立浏览器、安装包内容和模拟宿主接口。尚未在真实 EDA 画布完成导入与放置验收。

## 适用范围

- 电压来自网络名、引脚、拓扑与人工输入。未包含所有工况。驱动电平是估计值，需核对实际 VGS 和栅极驱动能力。
- MLCC 按额定值相对输入的 1.3 倍与 1.8 倍分档，这是工具的保守筛选策略。应另查偏压下有效容量、浪涌和环境温度。
- “初筛通过”只表示本轮规则未发现越界。同引脚候选仍需核对数据手册、封装尺寸和外围。差额未包含改板、配套物料变化、加工、损耗和验证成本。
- 示例为简化的文本测试工程，不能直接用作可生产设计。官方格式检查覆盖文本结构，不验证实物功能、电路安全或报价。

[开发与验收记录](docs/validation.md) · [视频简介与时间轴](docs/demo.md) · [赛事规则](https://activity.jlc-bbs.com/activity-detail/26120400562)
