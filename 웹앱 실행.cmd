@echo off
cd /d "%~dp0"
if not exist node_modules\vite\bin\vite.js (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if not exist dist\index.html (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
call npm.cmd run preview -- --open
if errorlevel 1 goto failed
exit /b
:failed
echo Please check your Node.js and npm installation.
pause
