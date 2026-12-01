@echo off
REM ===== Start the Face Recognition Attendance System =====
setlocal
cd /d "%~dp0"
if not exist backend\.venv ( echo Run setup.bat first. & pause & exit /b 1 )
if not exist .env ( echo Run setup.bat first ^(.env missing^). & pause & exit /b 1 )
if not exist frontend\dist\index.html (
  echo Building web interface...
  pushd frontend & call npm install --no-audit --no-fund & call npm run build & popd
)
net start MongoDB >nul 2>&1
echo.
echo  Starting server on http://localhost:8000  (first start loads the face models, ~20 s)
echo  Close this window or press Ctrl+C to stop.
echo.
start "" cmd /c "timeout /t 12 /nobreak >nul & start http://localhost:8000"
cd backend
.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
endlocal
