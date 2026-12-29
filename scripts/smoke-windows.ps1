# Only on a clean, short-lived Windows runner. Never use a personal profile.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Use a disposable GitHub-hosted Windows runner'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$installer = Resolve-Path "dist/Lens-$version-Windows-x86_64-setup.exe"
$directory = Join-Path $env:RUNNER_TEMP 'Lens RC test'
$profileDir = Join-Path $env:LOCALAPPDATA 'app.janitorlens.client'
$devDir = Join-Path $env:LOCALAPPDATA 'app.janitorlens.desktop'
foreach ($dir in @($directory,$profileDir,$devDir)) {
  if (Test-Path $dir) { throw 'Smoke test requires a fresh workspace' }
}
function Invoke-Installer([string]$Arguments) {
  $process = Start-Process -FilePath $installer -ArgumentList $Arguments -PassThru
  if (!$process.WaitForExit(120000) -or $process.ExitCode -ne 0) {
    throw "Installer failed with code $($process.ExitCode)"
  }
}
Invoke-Installer "/S /D=$directory"
node scripts/windows-target.cjs $directory
if ($LASTEXITCODE) { throw 'Bundle inspection failed' }
$exe = Join-Path $directory 'lens.exe'
$app = Start-Process -FilePath $exe -PassThru
try {
  for ($attempt=0; $attempt -lt 45; $attempt++) {
    Start-Sleep -Seconds 1
    $app.Refresh()
    if ($app.HasExited) { throw "Lens exited during startup ($($app.ExitCode))" }
    if ($app.MainWindowHandle -ne 0 -and $app.Responding -and (Test-Path "$profileDir/config.json") -and (Test-Path "$profileDir/WebView2")) { break }
  }
  if ($attempt -eq 45) { throw 'Lens window, local config or WebView2 profile missing' }
  if (Test-Path $devDir) { throw 'Lens touched the development profile' }
  $before = (Get-FileHash "$profileDir/config.json").Hash
  Write-Output 'Lens started with a fresh WebView2 profile.'
} finally {
  if (!$app.HasExited) {
    $null = $app.CloseMainWindow()
    if (!$app.WaitForExit(10000)) { $app.Kill() }
  }
}
Invoke-Installer "/S /UPDATE /D=$directory"
if ($before -ne (Get-FileHash "$profileDir/config.json").Hash) { throw 'Update changed user data' }
node scripts/windows-target.cjs $directory
if ($LASTEXITCODE) { throw 'Updated bundle inspection failed' }
Write-Output 'Verified in-place installation and profile preservation.'
