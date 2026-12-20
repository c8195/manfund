# Local B04 launcher. All environment overrides are scoped to this process.
param([switch]$Check)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
$names = 'Path','PG_BIN','COREPACK_ENABLE_NETWORK','PNPM_CONFIG_OFFLINE','NEXT_TELEMETRY_DISABLED','API_PORT','WEB_PORT'
$before = @{}
foreach ($name in $names) { $before[$name] = [Environment]::GetEnvironmentVariable($name) }
try {
    $nodeVersion = (Get-Content package.json -Raw | ConvertFrom-Json).engines.node
    $nodeDir = Join-Path $env:ProgramData "nvm\v$nodeVersion"
    $pythonDir = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314'
    $env:Path = "$nodeDir;$pythonDir;$env:Path"
    if ((node -p "process.versions.node") -ne $nodeVersion) { throw "Node $nodeVersion required" }
    python -B -c "import win32api"
    if ($LASTEXITCODE) { throw 'Select a Python runtime with pywin32.' }
    if (!$env:PG_BIN) { $env:PG_BIN = Join-Path $env:ProgramFiles 'PostgreSQL\19\bin' }
    $env:COREPACK_ENABLE_NETWORK = '0'
    $env:PNPM_CONFIG_OFFLINE = 'true'
    $env:NEXT_TELEMETRY_DISABLED = '1'
    $env:API_PORT = '0'
    $env:WEB_PORT = if ($Check) { '0' } else { '3000' }
    pnpm build
    if ($LASTEXITCODE) { throw 'Build failed' }
    if ($Check) { node tools/local.mjs --studio-check }
    else { node --env-file-if-exists=.env.local tools/local.mjs }
    if ($LASTEXITCODE) { throw 'Studio runner failed' }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $before[$name]) }
    Pop-Location
}
