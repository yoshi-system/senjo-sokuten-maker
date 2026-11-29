param(
    [string]$Upstream,
    [string]$BuildDir = 'volume:senjo-occt-build-work',
    [int]$Jobs = 4
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $Upstream) { $Upstream = Join-Path $repo '..\upstream' }
$Upstream = (Resolve-Path $Upstream).Path
$patch = Join-Path $repo 'scripts\occt-iges\relink-probe.patch'
$gitExe = 'C:\Program Files\Git\cmd\git.exe'
if (!(Test-Path -LiteralPath $gitExe)) { $gitExe = 'git' }
$vendor = Join-Path $repo 'vendor\occt-iges'
$html = Join-Path $repo 'dist\senjo-sokuten-maker.html'
if ($Jobs -lt 1) { throw 'Jobs must be a positive integer.' }
if (!(Test-Path -LiteralPath $vendor) -or !(Test-Path -LiteralPath $html)) {
    throw 'Build the normal kernel and HTML before running the relink probe.'
}

$standardFile = Join-Path $Upstream 'occt\src\FoundationClasses\TKernel\Standard\Standard.cxx'
if (Select-String -LiteralPath $standardFile -Pattern 'senjo_occt_relink_probe' -Quiet) { throw 'The relink probe patch is already applied; revert it before running this check.' }

$backup = Join-Path $env:TEMP ('senjo-relink-backup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force (Join-Path $backup 'vendor'), (Join-Path $backup 'dist') | Out-Null
Copy-Item -LiteralPath $vendor -Destination (Join-Path $backup 'vendor') -Recurse
Copy-Item -LiteralPath $html -Destination (Join-Path $backup 'dist')
$probeApplied = $false
$exitCode = 0

try {
    & $gitExe -C (Join-Path $Upstream 'occt') apply $patch
    if ($LASTEXITCODE -ne 0) { throw "Could not apply $patch." }
    $probeApplied = $true
    powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-with-docker.ps1') -Upstream $Upstream -BuildDir $BuildDir -Jobs $Jobs -RelinkProbe
    if ($LASTEXITCODE -ne 0) { throw 'Probe kernel build failed.' }
    Push-Location $repo
    try {
        npm run check
        if ($LASTEXITCODE -ne 0) { throw 'npm run check failed.' }
        npm run verify -- --relink-probe
        if ($LASTEXITCODE -ne 0) { throw 'npm run verify -- --relink-probe failed.' }
    } finally {
        Pop-Location
    }
    Write-Output 'Relink probe passed; restoring normal kernel artifacts.'
} catch {
    Write-Error $_ -ErrorAction Continue
    $exitCode = 1
} finally {
    if ($probeApplied) {
        & $gitExe -C (Join-Path $Upstream 'occt') apply --reverse $patch
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Could not revert the relink probe patch in $Upstream\occt." -ErrorAction Continue
            $exitCode = 1
        }
    }
    Remove-Item -LiteralPath $vendor -Recurse -Force -ErrorAction SilentlyContinue
    Copy-Item -LiteralPath (Join-Path $backup 'vendor\occt-iges') -Destination (Join-Path $repo 'vendor') -Recurse
    New-Item -ItemType Directory -Force (Join-Path $repo 'dist') | Out-Null
    Copy-Item -LiteralPath (Join-Path $backup 'dist\senjo-sokuten-maker.html') -Destination (Join-Path $repo 'dist')
    Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
}
exit $exitCode
