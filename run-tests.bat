@echo off
REM ===== Run automated tests (unit + end-to-end on real LFW photos; uses a separate test database) =====
setlocal
cd /d "%~dp0backend"
if not exist data\lfw (
  echo Downloading the public LFW face dataset ^(~200 MB, one time^)...
  .venv\Scripts\python scripts\fetch_lfw.py "%cd%\data" 12
)
.venv\Scripts\python -m pytest tests -v -s
endlocal
