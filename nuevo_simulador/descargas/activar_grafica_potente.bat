@echo off
rem STF: hace que los navegadores usen la grafica potente (portatiles con dos graficas).
rem Es lo mismo que Configuracion ^> Pantalla ^> Graficos ^> Alto rendimiento. Solo cambia eso, y solo para tu usuario.
rem Para deshacerlo: activar_grafica_potente.bat quitar
setlocal
set "STF_MODO=%~1"
if not defined STF_CLAVE set "STF_CLAVE=HKCU:\Software\Microsoft\DirectX\UserGpuPreferences"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t = [IO.File]::ReadAllText('%~f0'); Invoke-Expression $t.Substring($t.LastIndexOf('#PS#') + 4)"
if not defined STF_SIN_PAUSA pause
exit /b
#PS#
$clave = $env:STF_CLAVE
$quitar = $env:STF_MODO -eq 'quitar'
$sitios = @(
  @('Chrome', 'Google\Chrome\Application\chrome.exe'),
  @('Edge', 'Microsoft\Edge\Application\msedge.exe'),
  @('Brave', 'BraveSoftware\Brave-Browser\Application\brave.exe'),
  @('Firefox', 'Mozilla Firefox\firefox.exe'),
  @('Vivaldi', 'Vivaldi\Application\vivaldi.exe'),
  @('Opera', 'Programs\Opera\opera.exe'),
  @('Opera GX', 'Programs\Opera GX\opera.exe')
)
$bases = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ } | Select-Object -Unique
if (-not (Test-Path $clave)) { New-Item -Path $clave -Force | Out-Null }
$hechos = 0
foreach ($s in $sitios) {
  foreach ($b in $bases) {
    $exe = Join-Path $b $s[1]
    if (-not (Test-Path -LiteralPath $exe)) { continue }
    # (se conserva cualquier otro ajuste que ya tuviera ese programa)
    $antes = [string](Get-Item -Path $clave).GetValue($exe, '')
    $resto = (($antes -split ';') | Where-Object { $_ -and $_ -notmatch '^GpuPreference=' }) -join ';'
    if ($resto) { $resto += ';' }
    $valor = if ($quitar) { $resto } else { $resto + 'GpuPreference=2;' }
    if ($valor) { New-ItemProperty -Path $clave -Name $exe -Value $valor -PropertyType String -Force | Out-Null }
    elseif ($antes) { (Get-Item -Path $clave).OpenSubKey('', $true).DeleteValue($exe) }
    $hechos++
    Write-Host ('  ' + $s[0] + $(if ($quitar) { ': como estaba (decide Windows)' } else { ': grafica potente' }))
  }
}
Write-Host ''
if ($hechos) { Write-Host 'Listo. Cierra el navegador del todo y vuelve a abrirlo.' }
else { Write-Host 'No he encontrado el navegador. Hazlo a mano: Configuracion > Sistema > Pantalla > Graficos.' }
