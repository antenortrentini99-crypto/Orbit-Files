@echo off
setlocal
cd /d "%~dp0"

echo ===============================================
echo             ORBIT FILES - BUILD
echo ===============================================
where node >nul 2>nul || (echo [ERRO] Node.js nao encontrado. & pause & exit /b 1)
where npm >nul 2>nul || (echo [ERRO] npm nao encontrado. & pause & exit /b 1)
where cargo >nul 2>nul || (echo [ERRO] Rust/Cargo nao encontrado. Instale Rust MSVC. & pause & exit /b 1)

echo.
echo [1/3] Instalando dependencias do frontend...
npm install
if errorlevel 1 (echo [ERRO] npm install falhou. & pause & exit /b 1)

echo.
echo [2/3] Gerando instaladores Windows...
npm run build:desktop
if errorlevel 1 (echo [ERRO] Build Tauri falhou. Confira os requisitos no README.md. & pause & exit /b 1)

echo.
echo [3/3] Build concluido.
echo Instaladores em src-tauri\target\release\bundle\
explorer "%~dp0src-tauri\target\release\bundle"
pause
