param([switch]$ShowBrowser)
$ErrorActionPreference = 'Stop'
$names = 'Path','PG_BIN','STUDIO_PYTHON','COREPACK_ENABLE_NETWORK','PNPM_CONFIG_OFFLINE','NEXT_TELEMETRY_DISABLED','MANFUND_REVIEW_SHOW_BROWSER'
$before = @{}
foreach ($name in $names) { $before[$name] = [Environment]::GetEnvironmentVariable($name) }
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).engines.node
    $env:Path = (Join-Path $env:ProgramData "nvm\v$version") + ';' + $env:Path
    if ((node -p 'process.versions.node') -ne $version) { throw "Node $version is required" }
    if (!$env:PG_BIN) { $env:PG_BIN = Join-Path $env:ProgramFiles 'PostgreSQL\19\bin' }
    if (!$env:STUDIO_PYTHON) { $env:STUDIO_PYTHON = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314\python.exe' }
    $env:COREPACK_ENABLE_NETWORK = '0'
    $env:PNPM_CONFIG_OFFLINE = 'true'
    $env:NEXT_TELEMETRY_DISABLED = '1'
    if ($ShowBrowser) { $env:MANFUND_REVIEW_SHOW_BROWSER = '1' }
    pnpm build
    if ($LASTEXITCODE) { throw 'Build failed' }
    node tools/review-flow-runner.mjs
    if ($LASTEXITCODE) { throw 'Permission-based review test failed' }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$before[$name]) }
    Pop-Location
}
