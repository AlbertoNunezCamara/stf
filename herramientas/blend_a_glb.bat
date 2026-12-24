@echo off
rem Arrastra uno o varios .blend encima de este archivo. De cada uno pregunta el autor y la licencia: con ellos,
rem la skin entra en el juego (models/skins y skins.json); en blanco, solo deja el .glb al lado del .blend.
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
if defined SIN_PAUSA goto convierte
set "STF_CREDITO="
echo El repositorio es publico: solo entran skins tuyas o con licencia libre, no las de otros juegos.
set /p "STF_CREDITO=Autor y licencia (ejemplo: mia, o CC0 de Quaternius). Intro en blanco = no meterla en el juego: "
:convierte
"%BLENDER%" -b --factory-startup --disable-autoexec "%~1" --python-exit-code 1 -P "%~dp0blend_a_glb.py"
if errorlevel 1 echo *** Ha fallado: mira el mensaje de arriba.
shift
goto otro
:fin
echo.
if not defined SIN_PAUSA pause
