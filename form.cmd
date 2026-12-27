@echo off
setlocal EnableExtensions

where node >nul 2>nul
if errorlevel 1 goto missing

set "FORM_NODE_MAJOR=0"
for /f "usebackq delims=" %%V in (`node -p "process.versions.node.split('.')[0]" 2^>nul`) do set "FORM_NODE_MAJOR=%%V"
for /f "delims=0123456789" %%A in ("%FORM_NODE_MAJOR%") do set "FORM_NODE_MAJOR=0"
if %FORM_NODE_MAJOR% LSS 20 goto missing

node "%~dp0bin\form.js" %*
exit /b %ERRORLEVEL%

:missing
echo Form needs Node 20 or later. Install it from https://nodejs.org, then run this again. 1>&2
exit /b 1
