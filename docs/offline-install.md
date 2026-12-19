# B02.1 offline dependency bundle

The bundle targets Windows x64 and the exact workspace lockfile. It includes Node
26.5.0, its original Windows installer, pnpm 12.30.1, notices, the workspace source,
129 locked package archives and the registry metadata required by pnpm's policies.
It needs no preinstalled Node, npm, pnpm, Git or package cache to restore and build.
It does not include PostgreSQL or Python. Database integration tests need those tools
separately. Node support and current security advisory approval remain unresolved.

## Create on the prepared development workstation

The exporter reads local npm archives and the standard pnpm metadata cache. It
checks every archive against its lockfile integrity. Missing inputs fail the export.
It never fetches packages. The original Node installer must be present under Downloads.
Review and stage intended files first because the source snapshot uses Git-tracked
working files. The destination must not already exist.

```powershell
Set-Location C:\manfund
pnpm bundle:create C:\Users\Admin\manfund-offline-bundle-v2
```

The command prints the SHA-256 of `bundle.json`. Keep that digest separately from
the bundle when transferring it. File hashes detect damage, but do not independently
authenticate the origin of the bundle or establish current package support.

## Restore on a Windows x64 machine

1. Copy the entire bundle folder using an offline drive.
2. Open PowerShell from Start in a normal user window.
3. Set the bundle path and compare the manifest digest with the recorded value.
4. Choose a restore directory that does not exist. Run the bundled executable.

```powershell
$bundle = 'D:\manfund-offline-bundle-v2'
Get-FileHash -Algorithm SHA256 "$bundle\bundle.json"
& "$bundle\runtime\node.exe" "$bundle\restore.mjs" restore 'C:\manfund-offline'
```

Restore validates file hashes before writing the destination. It creates an isolated
store, cache, state, package-manager home and empty user configuration under `.offline`.
It imports only bundled archives, installs the frozen lockfile with scripts disabled,
builds web/API/worker and runs five loopback smoke tests. The expected final message is
`Offline restore, builds and smoke tests PASS`. Existing directories are rejected.
The workspace lockfile must remain unchanged. No database service is contacted.

The restored `.offline` directory contains the installed package state. Preserve it
for subsequent offline use. Generated build outputs are ignored by the source project.
No installation is made into the global runtime or package directories. No automatic
cleanup deletes the restored workspace or the bundle.

This proves installation with isolated empty package stores and bundled runtimes.
An actual second-machine run is recorded separately from the local isolation test.
Release dates missing in the original cached metadata remain missing in the bundle.

## Automated isolation test on the exporting workstation

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:MANFUND_OFFLINE_BUNDLE='C:\Users\Admin\manfund-offline-bundle-v2'
pnpm test:bundle
pnpm test:bundle:restore
```

The restore test uses new empty directories for package state, builds the apps using
bundled runtimes and deletes its own test workspace afterward. It leaves the bundle
untouched. Restore itself preserves the destination for use by the recipient.
