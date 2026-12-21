param([switch]$ResetPassword,[switch]$UpgradeOnly)
$ErrorActionPreference='Stop'
$names='Path','PG_BIN','COREPACK_ENABLE_NETWORK','PNPM_CONFIG_OFFLINE'
$before=@{}
foreach($name in $names){$before[$name]=[Environment]::GetEnvironmentVariable($name)}
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $version=(Get-Content package.json -Raw | ConvertFrom-Json).engines.node
    $env:Path=(Join-Path $env:ProgramData "nvm\v$version")+';'+(Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314')+';'+$env:Path
    if((node -p 'process.versions.node') -ne $version){throw "Node $version required"}
    if(!$env:PG_BIN){$env:PG_BIN=Join-Path $env:ProgramFiles 'PostgreSQL\19\bin'}
    $env:COREPACK_ENABLE_NETWORK='0';$env:PNPM_CONFIG_OFFLINE='true'
    if($UpgradeOnly -and $ResetPassword){throw 'Choose UpgradeOnly or ResetPassword'}
    if($UpgradeOnly){node tools/setup-local-reviewer.mjs --upgrade-only}
    elseif($ResetPassword){node tools/setup-local-reviewer.mjs --reset-password}
    else{node tools/setup-local-reviewer.mjs}
    if($LASTEXITCODE){throw 'Local reviewer setup did not complete'}
} finally {
    foreach($name in $names){[Environment]::SetEnvironmentVariable($name,$before[$name])}
    Pop-Location
}
