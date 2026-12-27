@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
node scripts\setup.mjs || (pause & exit /b 1)
if not exist node_modules call npm install || (pause & exit /b 1)
call npm run build || (pause & exit /b 1)
echo.
echo Open http://localhost:3000 and sign in with the OPS_PASSWORD in the .env file.
echo Close this window to stop the app.
start "" /min cmd /c "timeout /t 8 >nul & start http://localhost:3000"
call npm start
pause
