param(
    [Parameter(Mandatory=$true)][string]$Bundle,
    [Parameter(Mandatory=$true)][string]$Results
)
$ErrorActionPreference = 'Stop'
$bundlePath = (Resolve-Path -LiteralPath $Bundle).Path
if (Test-Path -LiteralPath $Results) { throw 'Choose a new results directory' }
$hash = (Get-FileHash -LiteralPath (Join-Path $bundlePath 'bundle.json') -Algorithm SHA256).Hash
$sandbox = Get-Command WindowsSandbox.exe -ErrorAction Stop
$resultsPath = [IO.Path]::GetFullPath($Results)
New-Item -ItemType Directory -Path $resultsPath | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'sandbox-guest.ps1') -Destination $resultsPath
$bundleXml = [Security.SecurityElement]::Escape($bundlePath)
$resultsXml = [Security.SecurityElement]::Escape($resultsPath)
$config = @"
<Configuration>
  <Networking>Disable</Networking>
  <ClipboardRedirection>Disable</ClipboardRedirection>
  <MemoryInMB>4096</MemoryInMB>
  <MappedFolders>
    <MappedFolder><HostFolder>$bundleXml</HostFolder><SandboxFolder>C:\Bundle</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$resultsXml</HostFolder><SandboxFolder>C:\Results</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\Results\sandbox-guest.ps1 -ExpectedHash $hash</Command></LogonCommand>
</Configuration>
"@
$configPath = Join-Path $resultsPath 'verify.wsb'
Set-Content -LiteralPath $configPath -Value $config -Encoding UTF8
@{status='WAITING_FOR_SANDBOX';manifestSha256=$hash;createdUtc=[DateTime]::UtcNow.ToString('o')} |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $resultsPath 'launch.json')
$process = Start-Process -FilePath $sandbox.Source -ArgumentList ('"' + $configPath + '"') -WindowStyle Hidden -PassThru
Write-Output ('Sandbox launcher PID ' + $process.Id)
Write-Output ('Read result.json in ' + $resultsPath)
