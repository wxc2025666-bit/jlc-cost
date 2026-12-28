# JLC-CostPilot 验收记录

## 1.3.0 实时 AI 分析

[查看本机推理、模拟接口和浏览器验证记录](live-ai.md#实测记录)。保留下方历史基线，便于核对演示视频中的操作与数字。

1.3.0 发布文件校验值如下。

| 文件 | SHA-256 |
| --- | --- |
| [完整体验包](../release/JLC-CostPilot-v1.3.0.zip) | `075E0D4F589C633AB21359E4D66B7F79634E8AE9787E6EA0F5788DA359692004` |
| [EDA 扩展](../release/jlc-cost-pilot-v1.3.0.eext) | `3150E30D7BF6CC3D223578EA8C48FD865B8AE20E64ECDCB4877A9D1C0E639006` |

## 1.2.0 验收记录

2026-12-26，Windows 本机，Node.js 26.13.0、npm 11.20.0、JLCEDA Pro 4.1.126.e878aa07。使用仓库简化样例和同日目录快照。

## 回归结果

[GitHub Actions 运行记录](https://github.com/wxc2025666-bit/jlc-cost/actions/workflows/check.yml)包含 Windows 与 Ubuntu 两组 Node.js 22 检查。每次推送或提交合并请求都会重新安装依赖、编译、运行测试、复验示例、离线回放两份回答，并逐文件比较插件内容与面板。云端没有 EDA 客户端，官方格式验收在本机单独执行。

| 项目 | 覆盖内容 | 结果 |
| --- | --- | --- |
| 原版本复现 | 本地 14 项测试与独立的 `verify` 分别执行 | 原测试全过，但样例 1 只找到 4 个可优化项，样例 2 未召回电容 |
| 本版自动测试 | `npm test` | 22 组共 81 项通过，0 失败，0 跳过 |
| 浏览器复核提案 | 导出任务、导入真实回答、故意越压、改成 100 片后重放、损坏 JSON、超大文件 | 导出任务与 CLI 一致，原答通过，其余四种情况拒绝，编辑回答后立即清空上次结果 |
| 官方 CLI | `npm run verify -- --require-cli` | 四份独立文本均为 0 错误、0 警告。[原始终端输出](official-validation.txt) |
| 浏览器 | Chrome，1360、500、375 像素宽 | 样例切换、批量变化、拦截筛选、Q1 模拟、未匹配清单、图页导入与导出通过，未出现整页横向溢出 |
| 在线查价 | `node dist/src/cli/index.js compare C116713 --live --vin 24 --vout 5 --format json` | 返回 LM2596S-5.0/NOPB，原件标记为在线来源，合并后 17 个候选。线上结果会随时间变化 |
| 插件 | 构建 .eext 并检验压缩包路径，模拟读取图页、选中、定位、权限失败与错误库匹配 | 自动验证通过。实际 EDA 客户端内导入、点选和鼠标放置暂未实测 |

官方 `format validate` 针对单个文件检查，跨文件的上层原理图引用会产生 `REF_UNVERIFIABLE` 信息提示。其结果不能说明整板可以生产。校验代码检查进程退出状态、两层 ok 和错误/警告统计。没有客户端时，普通验收会标注跳过，严格模式失败。

## 两次可复查的模型作答

2026-12-26，以 1.2.0 CLI 导出下列两个任务，各交给一个没有项目历史上下文的独立 Codex 会话。每个会话只读本题文件并返回 JSON。保存回答后直接用 CLI 离线核验。下表只记录本次实际发生的两次作答。它们来自同一平台，不能当作两家厂商。未验证其余模型的在线服务、延迟或计费情况。

| 任务 | 完整材料 | 结果 |
| --- | --- | --- |
| 固定题 `buck-24v-v2-5f3608f1c1fd` | [题面](model-task.txt) · [回答](model-codex.json) · [判定](model-checked.json) | 要求同步整流、输入上限至少 36V、负载 2A。回答选择 SCT2430STER，并识别两种低压候选不能用于 24V |
| 工程题 `bom-v1-f256761dc4497ae7` | [题面](case2-task.txt) · [回答](case2-codex.json) · [判定](case2-checked.json) | 允许重新布局，未限定同步整流。U1 改选 TPS5430DDAR，单价差 ¥6.16 × 5，加 ¥20 换料费差额，共 ¥50.80 |

重新核验时不需要密钥。先在仓库根目录执行 `npm ci` 和 `npm run build`。

```sh
node dist/src/cli/index.js bench-models --prompt --out dist/model-task.txt
node dist/src/cli/index.js bench-models --response docs/model-codex.json
node dist/src/cli/index.js review examples/case2-24v-industrial-buck.eprj3 --out dist/case2-task.txt
node dist/src/cli/index.js review examples/case2-24v-industrial-buck.eprj3 --response docs/case2-codex.json
```

反例可使用 [手写越压提案](review-unsafe.json)，或将最后一条命令的板数改为 `--boards 100` 再用原回答。两种情况均应返回非零退出码。任务编号用于匹配题目，不提供模型来源认证。

## 数据修订依据

1. 逐一检索嘉立创 EDA 商城公开商品数据，按制造商型号和 C 编号核对，保留 [目录快照](../src/core/catalog-snapshot.json)。例如 [SCT2430STER](https://www.lcsc.com/product-detail/C509397.html) 为 C509397，[LM2596S-5.0/NOPB](https://www.lcsc.com/product-detail/C116713.html) 为 C116713。旧版快照中的编号、库别和估算金额不再适用。
2. 电容组核对容值、额定电压和封装。[C45783](https://jlcpcb.com/partdetail/CL21A226MAQNNNE/C45783) 为 22 μF、25V，已从 10 μF / 50V 候选中移除。样例 2 的 50V 备选使用 [C22367830](https://www.lcsc.com/product-detail/C22367830.html)。
3. [NCE6050KA 数据手册第 2 页](https://datasheet.lcsc.com/lcsc/1809042027_Wuxi-NCE-Power-Semiconductor-NCE6050KA_C96013.pdf#page=2)在 10V 栅源电压下列出导通电阻，不能从阈值电压推断 3.3V 下的低阻性能。现在遇到低于所用测试条件的驱动会拦截，实际应用还需检查栅源电压、负载、开关损耗和温升。
4. `tiers` 每行依次存储起点、终点、人民币参考单价。末档负终点按开放区间处理，绝对值作为估算采购步长。库存与库别仅代表该次查询。电气参数是供规则初筛的部分字段，未逐项完成原厂手册签核。

## 复验插件

在测试工程中打开面板，先比对选中，再扫描图页。选择单个器件，核对位号和原理图网络提示。未授予外部交互权限时检查回退提示。点击一个允许放置的候选，验证其 C 编号、型号和封装，取消放置。红色和待复核候选应锁定。此清单用于客户端实机验收，不计入上面的自动测试。

本地构建的 `jlc-cost-pilot-v1.2.0.eext` SHA-256 为 `E3DB1341BC9C79D200DB30F77FBBBF45649183357E8362FED36FA02FEF3217F3`。
