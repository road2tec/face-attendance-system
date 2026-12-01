@echo off
REM ===== One-time setup for the Face Recognition Attendance System (Windows 10/11) =====
setlocal
cd /d "%~dp0"
echo.
echo [1/6] Checking prerequisites...
python --version >nul 2>&1 || (echo ERROR: Python 3.10 is required. Install it from python.org and tick "Add to PATH". & exit /b 1)
node --version >nul 2>&1 || (echo ERROR: Node.js 18+ is required. Install it from nodejs.org. & exit /b 1)
sc query MongoDB >nul 2>&1
if errorlevel 1 (
  where mongod >nul 2>&1 || echo WARNING: MongoDB service not found. Install MongoDB Community Server 7.x ^(run as a Windows service^).
)
net start MongoDB >nul 2>&1

echo [2/6] Creating Python virtual environment...
if not exist backend\.venv ( python -m venv backend\.venv || exit /b 1 )
echo [3/6] Installing Python packages (first time takes several minutes)...
backend\.venv\Scripts\python -m pip install --quiet --upgrade pip
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt || exit /b 1
backend\.venv\Scripts\python -m pip install --no-deps facenet-pytorch==2.6.0 || exit /b 1

echo [4/6] Creating .env with generated secrets...
if not exist .env (
  backend\.venv\Scripts\python scripts\make_env.py || exit /b 1
) else ( echo .env already exists - keeping it. )

echo [5/6] Building the web interface...
pushd frontend
call npm install --no-audit --no-fund || exit /b 1
call npm run build || exit /b 1
popd

echo [6/6] Initialising database and downloading face models...
backend\.venv\Scripts\python backend\scripts\init_db.py || exit /b 1
backend\.venv\Scripts\python backend\scripts\download_models.py || exit /b 1
echo.
echo Setup complete. Start the application with start.bat
endlocal
