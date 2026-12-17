@echo off
setlocal
set "ROOT=%~1"
set "NODE_EXE=%~2"
set "FRONTEND_PORT=%~3"
set "PREVIEW_OUT_LOG=%~4"
set "PREVIEW_ERR_LOG=%~5"
set "PORT=%FRONTEND_PORT%"
set "JARVIS_DESKTOP_ROOT=%ROOT%\apps\desktop"

>> "%PREVIEW_OUT_LOG%" echo Jarvis preview runner starting on port %PORT%
>> "%PREVIEW_OUT_LOG%" echo Working directory: %ROOT%\apps\desktop
>> "%PREVIEW_OUT_LOG%" echo Node: %NODE_EXE%

cd /d "%ROOT%\apps\desktop"
"%NODE_EXE%" dist\server\preview-with-ai.mjs --strict-port >> "%PREVIEW_OUT_LOG%" 2>> "%PREVIEW_ERR_LOG%"
