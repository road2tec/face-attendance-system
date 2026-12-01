@echo off
REM ===== Development mode: API with auto-reload (port 8000) + Vite dev server (port 5173) =====
setlocal
cd /d "%~dp0"
net start MongoDB >nul 2>&1
start "API" cmd /k "cd backend && .venv\Scripts\python -m uvicorn app.main:app --reload --port 8000"
start "UI" cmd /k "cd frontend && npm run dev"
timeout /t 8 /nobreak >nul
start http://localhost:5173
endlocal
