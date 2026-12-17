@echo off
setlocal
title Jarvis Preview - keep this window open
cd /d "%~dp0.."
set "ROOT=%CD%"
call "%ROOT%\tools\init-log-paths.cmd"
if errorlevel 1 exit /b 1
set "PORT=3000"
set "NODE_EXE=D:\tool\node\node.exe"

if not exist "%NODE_EXE%" set "NODE_EXE=%ROOT%\node_modules\.bin\node.exe"
if not exist "%NODE_EXE%" if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
where node >nul 2>nul
if not exist "%NODE_EXE%" if not errorlevel 1 set "NODE_EXE=node"

if not exist "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs" (
  echo Jarvis preview script is missing.
  echo Expected: "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs"
  pause
  exit /b 1
)

echo Starting Jarvis preview with AI gateway...
echo URL: http://127.0.0.1:%PORT%/ (will use the next available port if this one is blocked)
echo Desktop API: http://127.0.0.1:%PORT%/api/jarvis/desktop/execute
echo Keep this window open while using the browser page.
echo Logs:
echo   %PREVIEW_OUT_LOG%
echo   %PREVIEW_ERR_LOG%
echo.
type nul > "%PREVIEW_OUT_LOG%"
type nul > "%PREVIEW_ERR_LOG%"
cd /d "%ROOT%\apps\desktop"
"%NODE_EXE%" "%ROOT%\node_modules\vite\bin\vite.js" build --outDir dist/renderer --emptyOutDir --base ./
if errorlevel 1 (
  echo Renderer build failed.
  pause
  exit /b 1
)

"%NODE_EXE%" scripts\build-preview-gateway.mjs
if errorlevel 1 (
  echo Preview gateway build failed.
  pause
  exit /b 1
)

set "JARVIS_DESKTOP_ROOT=%ROOT%\apps\desktop"
"%NODE_EXE%" dist\server\preview-with-ai.mjs > "%PREVIEW_OUT_LOG%" 2> "%PREVIEW_ERR_LOG%"

echo.
echo Jarvis preview stopped or failed. Error log:
type "%PREVIEW_ERR_LOG%"
pause
exit /b 1
