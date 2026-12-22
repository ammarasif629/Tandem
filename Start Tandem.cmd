@echo off
title Tandem
cd /d "%~dp0"
where node >nul 2>nul || (echo Tandem needs Node.js 24 or newer: https://nodejs.org & pause & exit /b 1)
node scripts\launch.mjs %*
if errorlevel 1 pause
