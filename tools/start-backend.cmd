@echo off
setlocal
title Jarvis Backend Gateway - keep this window open
cd /d "%~dp0.."
set "ROOT=%CD%"
call "%ROOT%\tools\init-log-paths.cmd"
if errorlevel 1 exit /b 1
set "PORT=60444"
set "NODE_EXE=D:\tool\node\node.exe"

if not exist "%NODE_EXE%" if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

if not exist "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs" (
  echo Jarvis backend script is missing.
  echo Expected: "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs"
  pause
  exit /b 1
)

echo Starting Jarvis backend gateway...
echo URL: http://127.0.0.1:%PORT%/
echo Health: http://127.0.0.1:%PORT%/health
echo AI API: http://127.0.0.1:%PORT%/api/jarvis/ask-ai
echo Desktop API: http://127.0.0.1:%PORT%/api/jarvis/desktop/execute
echo Keep this window open while using Jarvis.
echo Logs:
echo   %PREVIEW_OUT_LOG%
echo   %PREVIEW_ERR_LOG%
echo.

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
"%NODE_EXE%" dist\server\preview-with-ai.mjs --strict-port > "%PREVIEW_OUT_LOG%" 2> "%PREVIEW_ERR_LOG%"

echo.
echo Jarvis backend gateway stopped or failed. Error log:
type "%PREVIEW_ERR_LOG%"
pause
exit /b 1
