@echo off
chcp 65001 >nul
title LTX 本地版 - 缓存全部图片
cd /d "%~dp0"

echo ============================================================
echo   LTX 本地版 - 缓存全部封面 + 女优头像
echo   （需要先运行「启动本地版.cmd」，保持本地版在后台运行）
echo ============================================================
echo.

where py >nul 2>nul
if %errorlevel%==0 (
  py -3 "%~dp0local\prefetch_images.py" %*
  goto :done
)

where python >nul 2>nul
if %errorlevel%==0 (
  python "%~dp0local\prefetch_images.py" %*
  goto :done
)

if exist "C:\Program Files\Python314\python.exe" (
  "C:\Program Files\Python314\python.exe" "%~dp0local\prefetch_images.py" %*
  goto :done
)

echo 未找到 Python 3，请先安装 Python 3 后再运行。
echo 本机已知路径：C:\Program Files\Python314\python.exe

:done
echo.
echo 按任意键关闭这个窗口（缓存不会丢，图片都在 local\cache\img）。
pause >nul
