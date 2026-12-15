# JLC-CostPilot 一键全流程验收与录屏演示脚本 (Windows PowerShell)
# 用法: 在 PowerShell 中执行 .\demo.ps1

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "`n================================================================================" -ForegroundColor Cyan
Write-Host " 🚀 JLC-CostPilot 嘉立创 EDA 选型平替比价与防烧板助手 - 全链路演示" -ForegroundColor Cyan
Write-Host "    #嘉立创EDA AI生态热身赛" -ForegroundColor Yellow
Write-Host "================================================================================`n" -ForegroundColor Cyan

Write-Host "[1/4] 编译项目并打包嘉立创 EDA 专业版 .eext 扩展包..." -ForegroundColor Green
npm run build

Write-Host "`n[2/4] 执行 4 组真实 .eprj3 硬件工程闭环验收 (联动本地嘉立创 CLI format validate)..." -ForegroundColor Green
node ./dist/src/cli/index.js verify

Write-Host "`n[3/4] 现场演示：24V 工业输入下自动推荐 40V 宽压国产平替并红灯拦截 5.5V/16V 低耐压芯片..." -ForegroundColor Green
node ./dist/src/cli/index.js compare LM2596S-5.0 --vin 24 --vout 5

Write-Host "`n[4/4] 导出样例 1 Markdown 报告与样例 2 可视化 HTML 审查报告..." -ForegroundColor Green
node ./dist/src/cli/index.js scan ./examples/case1-motor-power-board.eprj3 --format md --out ./docs/sample-report-case1.md
node ./dist/src/cli/index.js scan ./examples/case2-24v-industrial-buck.eprj3 --format html --out ./docs/sample-report-case2-24v.html

Write-Host "`n🎉 演示执行完毕！" -ForegroundColor Cyan
Write-Host "  • 嘉立创 EDA 插件包: $PSScriptRoot\release\jlc-cost-pilot-v1.1.0.eext"
Write-Host "  • 侧边栏交互预览页 : $PSScriptRoot\release\panel-preview.html"
Write-Host "  • 24V防烧板HTML报告: $PSScriptRoot\docs\sample-report-case2-24v.html`n"
