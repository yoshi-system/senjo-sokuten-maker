param(
    [string]$Upstream,
    [string]$BuildDir,
    [int]$Jobs = 4,
    [switch]$RelinkProbe
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $Upstream) { $Upstream = Join-Path $repo '..\upstream' }
if (-not $BuildDir) { $BuildDir = 'volume:senjo-occt-build-work' }
New-Item -ItemType Directory -Force $Upstream | Out-Null
$Upstream = (Resolve-Path $Upstream).Path
if ($BuildDir.StartsWith('volume:')) {
    $BuildMount = $BuildDir.Substring('volume:'.Length)
    if ($BuildMount -notmatch '^[A-Za-z0-9_.-]+$') { throw "Invalid Docker volume name: $BuildMount" }
} else {
    New-Item -ItemType Directory -Force $BuildDir | Out-Null
    $BuildMount = (Resolve-Path $BuildDir).Path
}
$image = if ($env:SENJO_OCCT_BUILD_IMAGE) { $env:SENJO_OCCT_BUILD_IMAGE } else { 'senjo-occt-builder:5.0.3' }
$probe = if ($RelinkProbe) { '1' } else { '0' }

if (-not $env:SENJO_OCCT_BUILD_IMAGE) {
    docker build -q -t $image -f (Join-Path $repo 'scripts\occt-iges\Dockerfile') (Join-Path $repo 'scripts\occt-iges') | Out-Null
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

docker run --rm `
    -v "${repo}:/src/repo" `
    -v "${Upstream}:/src/upstream" `
    -v "${BuildMount}:/src/build" `
    -w /src/repo `
    -e "SENJO_OCCT_RELINK_PROBE=$probe" `
    $image `
    sh -lc "sh scripts/occt-iges/fetch-upstream.sh /src/upstream && sh scripts/occt-iges/build-from-source.sh /src/upstream /src/build $Jobs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
