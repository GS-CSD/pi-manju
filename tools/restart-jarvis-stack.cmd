@echo off
setlocal
title Restart Jarvis Stack
cd /d "%~dp0.."
set "ROOT=%CD%"
call "%ROOT%\tools\init-log-paths.cmd"
if errorlevel 1 exit /b 1
set "FRONTEND_PORT=3000"
set "FALLBACK_PREVIEW_PORT=60444"
set "NODE_EXE=D:\tool\node\node.exe"
if not exist "%NODE_EXE%" if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"

if not exist "%NODE_EXE%" set "NODE_EXE=node"
set "JARVIS_NODE_EXE=%NODE_EXE%"
if not exist "%ROOT%\node_modules\vite\bin\vite.js" (
  echo Vite is missing. Run pnpm install from the project root first.
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

if not exist "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs" (
  echo Jarvis preview script is missing.
  echo Expected: "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs"
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

if not exist "%ROOT%\tools\run-stack-preview.cmd" (
  echo Jarvis preview runner is missing.
  echo Expected: "%ROOT%\tools\run-stack-preview.cmd"
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

if not exist "%ROOT%\tools\stop-jarvis-ports.ps1" (
  echo Jarvis port cleanup script is missing.
  echo Expected: "%ROOT%\tools\stop-jarvis-ports.ps1"
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

if not exist "%ROOT%\tools\start-jarvis-service.ps1" (
  echo Jarvis service launcher is missing.
  echo Expected: "%ROOT%\tools\start-jarvis-service.ps1"
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

echo Restarting Jarvis stack...
echo Frontend: http://127.0.0.1:%FRONTEND_PORT%/
echo.

echo Stopping old processes on occupied Jarvis ports...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\tools\stop-jarvis-ports.ps1" -Ports %FRONTEND_PORT%,%FALLBACK_PREVIEW_PORT%

type nul > "%PREVIEW_OUT_LOG%"
type nul > "%PREVIEW_ERR_LOG%"

echo Building latest renderer...
cd /d "%ROOT%\apps\desktop"
"%NODE_EXE%" "%ROOT%\node_modules\vite\bin\vite.js" build --outDir dist/renderer --emptyOutDir --base ./
if errorlevel 1 (
  echo Renderer build failed.
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

echo Building preview gateway bundle...
"%NODE_EXE%" scripts\build-preview-gateway.mjs
if errorlevel 1 (
  echo Preview gateway build failed.
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

echo Starting preview gateway...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\tools\start-jarvis-service.ps1" -Name "Jarvis Preview Gateway" -WorkingDirectory "%ROOT%\apps\desktop" -Executable "%NODE_EXE%" -Arguments "dist\server\preview-with-ai.mjs --strict-port" -OutLog "%PREVIEW_OUT_LOG%" -ErrLog "%PREVIEW_ERR_LOG%" "PORT=%FRONTEND_PORT%" "JARVIS_DESKTOP_ROOT=%ROOT%\apps\desktop"

echo Waiting for preview health...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ok=$false; for ($i=0; $i -lt 20; $i++) { try { $r=Invoke-RestMethod -Uri 'http://127.0.0.1:%FRONTEND_PORT%/health' -TimeoutSec 2; if ($r.ok) { $ok=$true; break } } catch { Start-Sleep -Seconds 1 } }; if ($ok) { Write-Host 'Jarvis stack is running.'; Write-Host 'Open: http://127.0.0.1:%FRONTEND_PORT%/' } else { Write-Host 'Preview did not start. Error log:'; if (Test-Path '%PREVIEW_ERR_LOG%') { Get-Content '%PREVIEW_ERR_LOG%' -Tail 60 }; exit 1 }"
if errorlevel 1 (
  echo.
  echo Restart failed.
  if not "%JARVIS_SKIP_PAUSE%"=="1" pause
  exit /b 1
)

echo.
echo Logs:
echo   %PREVIEW_OUT_LOG%
echo   %PREVIEW_ERR_LOG%
echo.
echo Press any key to close this launcher. Jarvis keeps running in the background.
if not "%JARVIS_SKIP_PAUSE%"=="1" pause
exit /b 0
