@echo off
chcp 65001 >nul
title Mizan Restaurant Accounting - ميزان للمطاعم
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [!] Node.js is not installed. Please install Node.js LTS from https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [*] Installing dependencies for first run...
  call npm install
)

echo [*] Starting Mizan Restaurant Accounting Desktop App...
call npm run desktop
pause
