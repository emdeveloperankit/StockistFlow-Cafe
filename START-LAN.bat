@echo off
cd /d "%~dp0"
node -e "require('node:sqlite')" 2>nul
if errorlevel 1 (
 echo Node.js 24 LTS ko https://nodejs.org par se install karein. Phir START-LAN dobara kholein.
 pause
 exit /b 1
)
echo Sirf trusted private Wi-Fi aur sample data use karein. Owner link share mat karein.
node server.cjs --lan --open
pause
