# Refresh the local browser bundles. The reader itself never runs this script.
param([string]$TempRoot = [IO.Path]::GetTempPath())

$ErrorActionPreference = 'Stop'
$vendor = Join-Path (Split-Path -Parent $PSScriptRoot) 'web\vendor'
$work = Join-Path $TempRoot ('LightMarkDown-vendor-' + [Guid]::NewGuid().ToString('N'))

function Install-ReaderBundle($Package, $Version, $Entry, $Sha256) {
    $name = ($Package -split '/')[-1]
    $url = "https://registry.npmjs.org/$Package/-/$name-$Version.tgz"
    $archive = Join-Path $work "$name.tgz"
    Write-Host "Fetching $Package $Version"
    curl.exe --fail --silent --show-error --max-time 180 --output $archive $url
    if ($LASTEXITCODE -ne 0) { throw "Download failed for $Package" }
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Sha256) {
        throw "Checksum mismatch for $Package $Version"
    }

    # Extract just the browser distribution and license, without running npm scripts.
    tar.exe -xf $archive -C $work "package/$Entry" 'package/LICENSE'
    if ($LASTEXITCODE -ne 0) { throw "Cannot extract $Package" }
    Copy-Item -LiteralPath (Join-Path $work "package/$Entry") -Destination $vendor -Force
    Copy-Item -LiteralPath (Join-Path $work 'package/LICENSE') -Destination (Join-Path $vendor "$name.LICENSE.txt") -Force
}

New-Item -ItemType Directory -Path $vendor -Force | Out-Null
New-Item -ItemType Directory -Path $work | Out-Null
try {
    Install-ReaderBundle 'markdown-it' '14.3.4' 'dist/markdown-it.min.js' 'B1A47EC2AED7F5D4D11A91BE349F4D4000D0B3A8CB3185B0B13A1A92DEE2E24E'
    Install-ReaderBundle '@highlightjs/cdn-assets' '11.13.0' 'highlight.min.js' '8E4C711599F5DC4FB4000AB3C3D4FE5AE6D5057405C7E8F99EEA7850FA8C3F8C'
    Install-ReaderBundle 'mermaid' '11.17.2' 'dist/mermaid.min.js' '6AD2F42C3FC26BBF9E45CBB6D11898972573EA52B33A5F4FF51952899F950FFD'
} finally {
    if ((Split-Path -Parent (Resolve-Path -LiteralPath $work).Path) -eq (Resolve-Path -LiteralPath $TempRoot).Path.TrimEnd('\')) {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
