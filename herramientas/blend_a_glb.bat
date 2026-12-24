@echo off
rem Arrastra uno o varios .blend encima de este archivo: deja el .glb al lado de cada uno.
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
set "BLENDER="
for /d %%D in ("%ProgramFiles%\Blender Foundation\Blender *") do if exist "%%D\blender.exe" set "BLENDER=%%D\blender.exe"
if not defined BLENDER (echo No encuentro Blender en "%ProgramFiles%\Blender Foundation". & goto fin)
if "%~1"=="" (echo Arrastra un .blend encima de este archivo. & goto fin)
:otro
if "%~1"=="" goto fin
echo.
echo === %~nx1 ===
"%BLENDER%" -b --factory-startup --disable-autoexec "%~1" --python-exit-code 1 -P "%~dp0blend_a_glb.py"
if errorlevel 1 echo *** Ha fallado: mira el mensaje de arriba.
shift
goto otro
:fin
echo.
if not defined SIN_PAUSA pause
