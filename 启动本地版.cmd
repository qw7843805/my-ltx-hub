@echo off
chcp 65001 >nul
title LTX 本地版
cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (
  py -3 "%~dp0local\server.py" %*
  goto :eof
)

where python >nul 2>nul
if %errorlevel%==0 (
  python "%~dp0local\server.py" %*
  goto :eof
)

if exist "C:\Program Files\Python314\python.exe" (
  "C:\Program Files\Python314\python.exe" "%~dp0local\server.py" %*
  goto :eof
)

echo.
echo 未找到 Python 3，请先安装 Python 3 后再运行。
echo 本机已知路径：C:\Program Files\Python314\python.exe
pause
