@echo off
cd /d "%~dp0"
node -e "require('node:sqlite')" 2>nul
if errorlevel 1 (
 echo Node.js 24 LTS ko https://nodejs.org par se install karein. Phir START dobara kholein.
 pause
 exit /b 1
)
echo Laptop par private demo. QR phone se scan karna ho toh is window ko band karke START-LAN.bat chalayein.
node server.cjs --open
pause
