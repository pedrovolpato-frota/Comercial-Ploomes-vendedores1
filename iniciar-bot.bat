@echo off
cd /d "%~dp0"
title Bot Vendedores
:loop
echo [%date% %time%] Iniciando bot...
node index.js
echo [%date% %time%] Bot encerrado. Reiniciando em 5 segundos...
timeout /t 5 /nobreak >nul
goto loop
