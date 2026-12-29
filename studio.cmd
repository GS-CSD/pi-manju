@echo off
setlocal
pushd "%~dp0" || exit /b 1
if /i "%~1"=="update" (
  node tools\studio-update.mjs
  if errorlevel 1 goto failed
)
call corepack pnpm install --frozen-lockfile
if errorlevel 1 goto failed
call corepack pnpm preview
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Studio did not start. Check Node 24, Corepack and the messages above.
popd
exit /b 1
