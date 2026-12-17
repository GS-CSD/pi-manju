@echo off
rem Export log paths into the calling launcher; ROOT must already be set.
if not defined ROOT exit /b 1
set "LOG_DIR=%ROOT%\logs"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"
if not exist "%LOG_DIR%" exit /b 1
set "RUN_ID="
for /f %%I in ('powershell -NoProfile -Command "(Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss-fffZ') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)"') do set "RUN_ID=%%I"
if not defined RUN_ID exit /b 1
set "PREVIEW_OUT_LOG=%LOG_DIR%\%RUN_ID%-preview.stdout.log"
set "PREVIEW_ERR_LOG=%LOG_DIR%\%RUN_ID%-preview.stderr.log"
exit /b 0
