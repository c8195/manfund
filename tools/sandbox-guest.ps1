param([Parameter(Mandatory=$true)][string]$ExpectedHash)
$ErrorActionPreference = 'Stop'
$destination = 'C:\manfund-offline'
$result = @{
    status='RUNNING'
    startedUtc=[DateTime]::UtcNow.ToString('o')
    environment='Windows Sandbox with networking disabled by verify.wsb'
    windowsVersion=[Environment]::OSVersion.Version.ToString()
    architecture=$env:PROCESSOR_ARCHITECTURE
    nodePreviouslyInstalled=[bool](Get-Command node -ErrorAction SilentlyContinue)
    pnpmPreviouslyInstalled=[bool](Get-Command pnpm -ErrorAction SilentlyContinue)
}
$resultPath = 'C:\Results\result.json'
$result | ConvertTo-Json | Set-Content -LiteralPath $resultPath
try {
    if (Test-Path -LiteralPath $destination) { throw 'Restore destination already exists' }
    if ($result.nodePreviouslyInstalled -or $result.pnpmPreviouslyInstalled) { throw 'Guest runtime baseline is not clean' }
    $actualHash = (Get-FileHash -LiteralPath 'C:\Bundle\bundle.json' -Algorithm SHA256).Hash
    if ($actualHash -ne $ExpectedHash) { throw 'Manifest hash mismatch' }
    $result.manifestSha256 = $actualHash
    $command = '"C:\Bundle\restore.mjs" restore "C:\manfund-offline"'
    $process = Start-Process -FilePath 'C:\Bundle\runtime\node.exe' -ArgumentList $command -PassThru `
        -RedirectStandardOutput 'C:\Results\restore.log' -RedirectStandardError 'C:\Results\restore-error.log' -WindowStyle Hidden
    $result.stage = 'RESTORING'
    $result.processId = $process.Id
    $deadline = [DateTime]::UtcNow.AddMinutes(30)
    while (!$process.HasExited) {
        $result.heartbeatUtc = [DateTime]::UtcNow.ToString('o')
        $result | ConvertTo-Json | Set-Content -LiteralPath $resultPath
        if ([DateTime]::UtcNow -gt $deadline) {
            $process.Kill()
            throw 'Guest restore exceeded 30 minutes'
        }
        Start-Sleep -Seconds 10
        $process.Refresh()
    }
    $process.WaitForExit()
    $result.exitCode = $process.ExitCode
    # Native subprocess exit status is authoritative, independent of LASTEXITCODE.
    if ($process.ExitCode -ne 0) { throw ('Restore failed with exit code ' + $process.ExitCode) }
    if (!(Select-String -LiteralPath 'C:\Results\restore.log' -SimpleMatch 'Offline restore, builds and smoke tests PASS' -Quiet)) {
        throw 'Restore success marker missing'
    }
    $result.status = 'PASS'
} catch {
    $result.status = 'FAIL'
    $result.error = $_.Exception.Message
} finally {
    $result.finishedUtc = [DateTime]::UtcNow.ToString('o')
    $result | ConvertTo-Json | Set-Content -LiteralPath $resultPath
}
