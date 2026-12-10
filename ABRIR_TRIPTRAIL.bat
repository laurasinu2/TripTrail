@echo off
cd /d "%~dp0"
echo Abriendo TripTrail en http://localhost:5500
echo Cierra esta ventana para detener el servidor.
start "" http://localhost:5500
py -m http.server 5500 2>nul || python -m http.server 5500
pause
