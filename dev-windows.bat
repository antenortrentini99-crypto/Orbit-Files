@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale Node.js LTS. & pause & exit /b 1)
where cargo >nul 2>nul || (echo Instale Rust MSVC. & pause & exit /b 1)
if not exist node_modules npm install
npm run dev:desktop
