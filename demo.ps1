# 从仓库根目录执行 .\demo.ps1。首次运行需联网安装开发依赖。
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
function Invoke-CostPilotStep {
    param([string] $Program, [string[]] $Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "命令执行失败 ($LASTEXITCODE) · $Program $Arguments" }
}
try {
    Write-Host 'JLC-CostPilot  #嘉立创EDA AI生态热身赛' -ForegroundColor Cyan
    if (-not (Test-Path -LiteralPath 'node_modules/typescript/bin/tsc')) {
        Invoke-CostPilotStep 'npm.cmd' @('ci')
    }
    Invoke-CostPilotStep 'npm.cmd' @('run','build')
    $cli = 'dist/src/cli/index.js'
    $case1 = 'examples/case1-motor-power-board.eprj3'
    $case2 = 'examples/case2-24v-industrial-buck.eprj3'
    Write-Host '1 / 4  四组样例与本地 EDA 格式校验' -ForegroundColor Cyan
    Invoke-CostPilotStep 'node' @($cli,'verify')
    Write-Host '2 / 4  24V 输入，5V 输出' -ForegroundColor Cyan
    Invoke-CostPilotStep 'node' @($cli,'compare','C116713','--vin','24','--vout','5')
    Write-Host '3 / 4  本地复核示例提案' -ForegroundColor Cyan
    Invoke-CostPilotStep 'node' @($cli,'review',$case2,'--response','docs/review-valid.json')
    Write-Host '4 / 4  生成可筛选的 HTML 和 Markdown 明细' -ForegroundColor Cyan
    Invoke-CostPilotStep 'node' @($cli,'scan',$case1,'--format','md','--out','dist/demo/case1.md')
    Invoke-CostPilotStep 'node' @($cli,'scan',$case2,'--format','html','--out','dist/demo/case2.html')
    $version = (Get-Content -Raw -Encoding UTF8 'package.json' | ConvertFrom-Json).version
    Write-Host "安装包  release/jlc-cost-pilot-v$version.eext"
    Write-Host '交互面板  release/panel-preview.html'
    Write-Host '离线报告  dist/demo/case2.html'
} finally {
    Pop-Location
}
