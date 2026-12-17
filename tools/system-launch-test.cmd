@echo off
setlocal
cd /d "%~dp0.."
set "ROOT=%CD%"
call "%ROOT%\tools\init-log-paths.cmd"
if errorlevel 1 exit /b 1
set "LOG_FILE=%LOG_DIR%\%RUN_ID%-system-launch-test.log"
echo system launch reached > "%LOG_FILE%"
echo cwd=%CD% >> "%LOG_FILE%"
pause
