@echo off
cd /d "%~dp0"
echo Asmodean Temptation Tracker: http://localhost:5173/manifest.json
echo Keep this window open while using the extension.
py -m http.server 5173
pause
