param()
$ErrorActionPreference='Stop'
$names='Path','PG_BIN','STUDIO_PYTHON','COREPACK_ENABLE_NETWORK','PNPM_CONFIG_OFFLINE','NEXT_TELEMETRY_DISABLED'
$before=@{}
foreach($name in $names){$before[$name]=[Environment]::GetEnvironmentVariable($name)}
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $version=(Get-Content package.json -Raw | ConvertFrom-Json).engines.node
    $pythonDir=Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314'
    $env:Path=(Join-Path $env:ProgramData "nvm\v$version")+';'+$pythonDir+';'+$env:Path
    if((node -p 'process.versions.node') -ne $version){throw "Node $version required"}
    if(!$env:PG_BIN){$env:PG_BIN=Join-Path $env:ProgramFiles 'PostgreSQL\19\bin'}
    if(!$env:STUDIO_PYTHON){$env:STUDIO_PYTHON=Join-Path $pythonDir 'python.exe'}
    $env:COREPACK_ENABLE_NETWORK='0';$env:PNPM_CONFIG_OFFLINE='true';$env:NEXT_TELEMETRY_DISABLED='1'
    pnpm build
    if($LASTEXITCODE){throw 'Build failed'}
    node --test tools/reviewer-mfa.test.mjs tools/oidc-flow.test.mjs db/provider-mfa.integration.mjs db/local-reviewer-upgrade.integration.mjs db/reviewer-mfa.integration.mjs
    if($LASTEXITCODE){throw 'Reviewer MFA checks failed'}
} finally {
    foreach($name in $names){[Environment]::SetEnvironmentVariable($name,$before[$name])}
    Pop-Location
}
