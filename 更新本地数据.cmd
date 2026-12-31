@echo off
chcp 65001 >nul
title LTX 本地版 - 手动更新数据
cd /d "%~dp0"

echo ============================================
echo   LTX 本地版 手动更新（从 GitHub 拉取最新数据）
echo ============================================
echo.

where git >nul 2>nul
if not %errorlevel%==0 (
  if exist "C:\Program Files\Git\cmd\git.exe" set "PATH=C:\Program Files\Git\cmd;%PATH%"
)

where git >nul 2>nul
if not %errorlevel%==0 (
  echo 未找到 git。请先安装 Git for Windows。
  pause
  exit /b 1
)

git pull --ff-only
if errorlevel 1 (
  echo.
  echo 更新失败：请检查网络连接（本仓库的 Git 代理：http://127.0.0.1:7897）。
  echo 本地版页面可以照常使用；修好网络后再重试。
  pause
  exit /b 1
)

echo.
echo 更新完成。回到本地版页面按 F5 刷新（或点页面右上角「更新」）。
echo.
pause
