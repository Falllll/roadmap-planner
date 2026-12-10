@echo off
rem Starts Roadmap Planner without a console window.
where pythonw >nul 2>nul && (start "" pythonw "%~dp0app.py" & exit /b)
where pyw >nul 2>nul && (start "" pyw "%~dp0app.py" & exit /b)
echo Python 3.9+ was not found. Install it from https://www.python.org and try again.
pause
