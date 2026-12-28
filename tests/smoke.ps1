# 만든 설치 파일을 윈도우에 설치해 실행해 보고 지운다.
$ErrorActionPreference = 'Stop'
$name = 'Game Scheduler'
Start-Process (Get-Item release/GameScheduler-Setup-*.exe).FullName '/S' -Wait
$key = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object DisplayName -like "$name*"
if (-not $key) { throw 'not installed' }
$exe = ($key.DisplayIcon -split ',')[0].Trim('"')
Write-Host "installed: $exe"
Start-Process $exe '--remote-debugging-port=9333'
node tests/smoke.mjs 9333 release
$code = $LASTEXITCODE
Get-Process $name -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 2
if ($code) { throw 'smoke failed' }
$un = Get-ChildItem (Split-Path $exe) 'Uninstall*.exe'
Start-Process $un.FullName '/S' -Wait
foreach ($n in 1..40) { if (-not (Test-Path $exe)) { break }; Start-Sleep -Milliseconds 500 }
if (Test-Path $exe) { throw 'not uninstalled' }
Write-Host 'ok'
