@echo off
chcp 65001 >nul
title Nizam - ETA signing agent
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0eta-signer.ps1"
pause
