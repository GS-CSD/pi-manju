@echo off
setlocal
cd /d "%~dp0.."
set "ROOT=%CD%"

echo Jarvis status
echo =============
echo.

echo Preview:
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:60444/health' -TimeoutSec 3; if ($r.ok) { '  OK  http://127.0.0.1:60444/' } else { '  Unexpected response' } } catch { '  DOWN  ' + $_.Exception.Message }"
echo.

echo Backend gateway:
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:60444/api/jarvis/model-config' -TimeoutSec 3; '  OK  http://127.0.0.1:60444/api/jarvis' } catch { '  DOWN  ' + $_.Exception.Message }"
echo.


echo Listening ports:
netstat -ano | findstr /R ":60444 .*LISTENING"
echo.

echo Logs:
echo   %ROOT%\logs\  (timestamped stdout and stderr files)
if exist "%ROOT%\logs" dir /b /o-n "%ROOT%\logs\*.stderr.log" 2>nul
echo.
pause
