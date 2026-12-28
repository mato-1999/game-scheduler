# 만든 설치 파일을 윈도우에 설치해 실행해 보고 지운다.
$ErrorActionPreference = 'Stop'
$name = 'Game Scheduler'
Start-Process (Get-Item release/GameScheduler-Setup-*.exe).FullName '/S' -Wait
$key = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object DisplayName -like "$name*"
if (-not $key) { throw 'not installed' }
$exe = ($key.DisplayIcon -split ',')[0].Trim('"')
Write-Host "installed: $exe"
# 설치된 게임 찾기를 확인할 가짜 설치 목록과 스팀 라이브러리.
$fake = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\gs-smoke'
New-Item $fake -Force | Out-Null
Set-ItemProperty $fake DisplayName '명일방주'
$steam = Join-Path $env:RUNNER_TEMP 'steam'
New-Item "$steam\steamapps" -ItemType Directory -Force | Out-Null
Set-Content "$steam\steamapps\appmanifest_1973530.acf" '"AppState" { "appid" "1973530" "name" "Limbus Company" }'
Set-Content "$steam\steamapps\appmanifest_413150.acf" '"AppState" { "appid" "413150" "name" "Stardew Valley" }'
New-Item 'HKCU:\Software\Valve\Steam' -Force | Out-Null
Set-ItemProperty 'HKCU:\Software\Valve\Steam' SteamPath $steam
$hyp = 'HKCU:\Software\Cognosphere\HYP\1_0\hk4e_global'
New-Item $hyp -Force | Out-Null
Set-ItemProperty $hyp GameInstallPath $steam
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
