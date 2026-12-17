@echo off
setlocal
cd /d "%~dp0.."
set "ROOT=%CD%"
call "%ROOT%\tools\init-log-paths.cmd"
if errorlevel 1 exit /b 1
set "PORT=60444"
set "NODE_EXE=D:\tool\node\node.exe"

if not exist "%NODE_EXE%" if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

if not exist "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs" (
  echo Jarvis preview script is missing.
  echo Expected: "%ROOT%\apps\desktop\scripts\preview-with-ai.mjs"
  pause
  exit /b 1
)

echo Starting Jarvis preview in the background...
echo Open: http://127.0.0.1:%PORT%/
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

powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:PORT='%PORT%'; $env:JARVIS_DESKTOP_ROOT='%ROOT%\apps\desktop'; Start-Process -FilePath '%NODE_EXE%' -ArgumentList @('dist\server\preview-with-ai.mjs','--strict-port') -WorkingDirectory '%ROOT%\apps\desktop' -WindowStyle Hidden -RedirectStandardOutput '%PREVIEW_OUT_LOG%' -RedirectStandardError '%PREVIEW_ERR_LOG%'"

powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Sleep -Seconds 2"
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/health' -TimeoutSec 3; if ($r.ok) { 'Jarvis preview is running: http://127.0.0.1:%PORT%/' } else { 'Jarvis preview returned an unexpected response.' } } catch { 'Jarvis preview did not start: ' + $_.Exception.Message; if (Test-Path '%PREVIEW_ERR_LOG%') { Get-Content '%PREVIEW_ERR_LOG%' -Tail 40 } }"
pause
