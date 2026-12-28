@echo off
setlocal
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 22 ? 1 : 0)" >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 22 or later from https://nodejs.org/
  pause
  exit /b 1
)
chcp 65001 >nul
node "%~dp0ai-panel.cjs" --open
if errorlevel 1 pause
endlocal
