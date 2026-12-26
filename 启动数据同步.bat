@echo off
chcp 65001 >nul
title 骑行年报 · 数据同步助手（顽鹿 / 黑鸟）
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo 未找到 Node.js。请先安装 Node.js（https://nodejs.org，选 LTS 版本），再双击本文件。
  echo.
  pause
  exit /b 1
)

if not exist "dist\index.html" (
  if not exist "骑行年报.html" (
    echo.
    echo 未找到页面文件，请先在 velo-yearbook 目录执行：npm install 然后 npm run build
    echo.
    pause
    exit /b 1
  )
)

echo.
echo 正在启动数据同步助手（顽鹿运动 / 黑鸟单车），浏览器会自动打开页面。
echo 使用期间请不要关闭这个黑色窗口；关闭窗口即停止同步并清空登录状态。
echo.
node "server\onelap-server.mjs" --open
echo.
echo 同步助手已停止。
pause
