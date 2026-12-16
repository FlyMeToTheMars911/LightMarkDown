param([switch] $Package, [string] $OutputRoot = 'dist')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$version = '1.0.4314.35'
$sha256 = '90778DEB1B77E36292828B4B5833C9255C27533F40E0DDD55891AE718944EDC4'
$nuget = "microsoft.web.webview2.$version.nupkg"
$archive = Join-Path '.cache' $nuget
$target = Join-Path $OutputRoot 'LightMarkDown'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path $csc)) { throw 'Requires Windows x64 and .NET Framework 4.8.' }
New-Item -ItemType Directory -Path '.cache', $target -Force | Out-Null
if (!(Test-Path $archive)) {
    Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/$nuget" -OutFile $archive -UseBasicParsing
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $sha256) {
    throw "Invalid package checksum: $archive"
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$sdk = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path $archive).Path)
try {
    $files = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'WebView2-LICENSE.txt'
        'NOTICE.txt' = 'WebView2-NOTICE.txt'
    }
    foreach ($key in $files.Keys) {
        $outputFile = Join-Path (Resolve-Path $target).Path $files[$key]
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($sdk.GetEntry($key), $outputFile, $true)
    }
} finally { $sdk.Dispose() }

$executable = Join-Path $target 'LightMarkDown.exe'
$sources = (Get-ChildItem -Path 'native' -Filter '*.cs').FullName
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /utf8output /optimize+ /out:$executable `
    /win32manifest:native/app.manifest /win32icon:native/app.ico `
    /reference:System.Web.Extensions.dll /reference:"$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\PresentationFramework.dll" `
    /reference:$target/Microsoft.Web.WebView2.Core.dll `
    /reference:$target/Microsoft.Web.WebView2.WinForms.dll $sources
if ($LASTEXITCODE) { throw 'C# build failed.' }
Copy-Item -Path 'web','guide','README.md' -Destination $target -Recurse -Force
if ($Package) {
    Compress-Archive -Path $target -DestinationPath (Join-Path $OutputRoot 'LightMarkDown-win-x64.zip') -Force
}
Write-Host (Resolve-Path $executable).Path
