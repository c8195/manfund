param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId
)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
  $nodeVersion = (Get-Content package.json -Raw | ConvertFrom-Json).engines.node
  $nodeDir = Join-Path $env:ProgramData "nvm\v$nodeVersion"
  $env:Path = "$nodeDir;$env:Path"
  if ((node -p 'process.versions.node') -ne $nodeVersion) { throw "Node $nodeVersion required" }

  $json = node --env-file-if-exists=.env.local tools/seb-config.mjs $ProjectId --json
  if ($LASTEXITCODE -ne 0) { throw 'Failed to generate .seb config' }
  $info = $json | ConvertFrom-Json

  Write-Host "SEB file ready  : $($info.outFile)" -ForegroundColor Green
  Write-Host "Allowed origins : $($info.allowedOrigins -join ', ')" -ForegroundColor Cyan
  Write-Host "ConfigKey       : $($info.configKey)" -ForegroundColor Yellow
  Write-Host "Starting MAN-FUND with MANFUND_LOCKDOWN_CONFIG_KEY bound for SEB_LOCKDOWN verification..." -ForegroundColor Green
  Write-Host "Once ready, double-click $($info.outFile) (press Ctrl+Q inside SEB to exit)."

  $env:MANFUND_LOCKDOWN_CONFIG_KEY = $info.configKey
  & (Join-Path $PSScriptRoot 'studio.ps1')
} finally {
  Pop-Location
}
