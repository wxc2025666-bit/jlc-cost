# 图都画完了，才发现芯片选贵了！

[下载 92 秒竖屏视频](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/docs/vertical.webm) · [竖屏封面](vertical-cover.png) · [中文字幕](vertical.srt) · [82 秒横屏四案例演示](demo.md)

## 视频简介

#嘉立创EDA AI生态热身赛

上次画板子，图都画完了，我才发现芯片选贵了。想换个便宜的，又担心耐压不够。于是我做了 JLC-CostPilot，读入原理图，筛选替代器件，再把采购数量、阶梯价格和换料费一起算清楚。

拿电机板示例打样 5 片，允许改版时预计能省 110.42 元。勾上“仅同引脚候选”，预计还能省 41.21 元。换到 24V 降压板，输入上限只有 16V 的 MT2492 再便宜也会被拦截。在面板里还可以回放 Codex 的真实建议，看看本地规则怎么复核一份 AI 提案。

## 在电脑上试用

可直接[下载 1.3 体验包](https://raw.githubusercontent.com/wxc2025666-bit/jlc-cost/main/release/JLC-CostPilot-v1.3.0.zip)，解压后双击 `panel-preview.html`。视频录制于 1.2 版。1.3 的“AI 智能分析”可[实时请求自选模型](live-ai.md)，视频中的原答回放移至“离线核验”。也可以按视频演示下载整个仓库。

1. 打开 [GitHub 仓库](https://github.com/wxc2025666-bit/jlc-cost)，点击绿色 **Code**，选择 **Download ZIP**。也可以 [直接下载 ZIP](https://github.com/wxc2025666-bit/jlc-cost/archive/refs/heads/main.zip)。
2. 解压后打开 `jlc-cost-main/release`，双击 `panel-preview.html`，用浏览器离线体验。
3. 要在嘉立创 EDA 专业版中使用，可在扩展管理器中导入 `jlc-cost-pilot-v1.3.0.eext`。
4. 建议先用默认的示例 02 和 5 片设置，依次点击“离线核验”“核验 Codex 原答”“试试越压反例”。

| 时间 | 内容 |
| --- | --- |
| 00:00 | 选贵芯片后，能不能放心换一颗便宜的？ |
| 00:16 | 导入电机板图页，拆解 5 片打样的批次差价 |
| 00:34 | 限制候选范围，查看同引脚方案 |
| 00:41 | 查看 24V 输入和 16V 上限冲突的提示 |
| 00:52 | 回放 Codex 原答，复核手写的 5.5V 越压反例 |
| 01:10 | 下载、解压、打开网页或导入扩展 |

开头为原创三维芯片示意。工具画面来自独立面板操作，下载菜单来自项目公开仓库，文件位置使用图解。视频使用 AI 配音、原创电子配乐与音效，未录制 EDA 客户端画布。示例金额按 2026-12-26 目录快照和每种扩展库物料 20 元的换料费假设计算，未扣除改版与验证费用。更换器件前仍需核对数据手册、引脚及外围电路。详见[验收记录](validation.md)。
