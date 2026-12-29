<#
.SYNOPSIS
  Сборка настольного FinTech.exe (Windows x64, .NET Framework 4.8 + WebView2).

.DESCRIPTION
  Качает NuGet-пакет Microsoft.Web.WebView2 (если SDK ещё нет), встраивает веб-файлы
  из корня проекта в exe как ресурсы, генерирует иконку из icons/icon-192.png и
  компилирует Program.cs встроенным csc.exe (.NET Framework, без .NET SDK).
  Результат: <корень>\dist\win-x64\ (FinTech.exe + 3 DLL WebView2).

.PARAMETER WebDir
  Папка с веб-файлами (по умолчанию — родительская папка desktop\, т.е. корень проекта).

.PARAMETER OutDir
  Куда положить сборку (по умолчанию <корень>\dist\win-x64).

.PARAMETER SdkDir
  Где искать/хранить распакованный WebView2 SDK (по умолчанию %TEMP%\opencode\fintech-exe\sdk).

.PARAMETER RunSelfTest
  После сборки запустить FinTech.exe --selftest и проверить результат.

.EXAMPLE
  .\desktop\build.ps1 -RunSelfTest
#>
param(
    [string]$WebDir = '',
    [string]$OutDir = '',
    [string]$SdkDir = '',
    [switch]$RunSelfTest
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $WebDir) { $WebDir = $projectRoot }
if (-not $OutDir) { $OutDir = Join-Path $projectRoot 'dist\win-x64' }
if (-not $SdkDir) { $SdkDir = Join-Path $env:TEMP 'opencode\fintech-sdk\webview2' }
$WebDir = (Resolve-Path $WebDir).Path
$script:tempDir = Join-Path $env:TEMP 'opencode\fintech-build'
New-Item -ItemType Directory -Path $script:tempDir -Force | Out-Null

function Fail([string]$msg) { Write-Host "ОШИБКА: $msg" -ForegroundColor Red; exit 1 }

$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { Fail "не найден csc.exe .NET Framework: $csc" }

$manifestPath = Join-Path $WebDir 'manifest.json'
if (-not (Test-Path $manifestPath)) { Fail "нет manifest.json в $WebDir" }
$version = (Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (-not $version) { Fail 'в manifest.json нет version' }

# ---- WebView2 SDK из NuGet (при необходимости) ----
$coreDll = Join-Path $SdkDir 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$wfDll = Join-Path $SdkDir 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$loaderDll = Join-Path $SdkDir 'runtimes\win-x64\native\WebView2Loader.dll'
if (-not ((Test-Path $coreDll) -and (Test-Path $wfDll) -and (Test-Path $loaderDll))) {
    Write-Host '==> Скачиваю Microsoft.Web.WebView2 из NuGet...' -ForegroundColor Cyan
    $idx = Invoke-RestMethod -Uri 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/index.json' -TimeoutSec 60
    $ver = $idx.versions | Where-Object { $_ -notmatch '-' } | Select-Object -Last 1
    $nupkg = Join-Path $script:tempDir 'webview2.nupkg'
    if (Test-Path $nupkg) { Remove-Item $nupkg -Force }
    Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$ver/microsoft.web.webview2.$ver.nupkg" -OutFile $nupkg -TimeoutSec 180 -UseBasicParsing
    if (Test-Path $SdkDir) { Remove-Item $SdkDir -Recurse -Force }
    Expand-Archive -Path $nupkg -DestinationPath $SdkDir -Force
    Write-Host "    WebView2 SDK $ver" -ForegroundColor DarkGray
}

# ---- иконка из PNG (что-то вроде ICO с PNG внутри) ----
$png = [IO.File]::ReadAllBytes((Join-Path $WebDir 'icons\icon-192.png'))
$ms = New-Object IO.MemoryStream
$bw = New-Object IO.BinaryWriter($ms)
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]1)
$bw.Write([Byte]192); $bw.Write([Byte]192); $bw.Write([Byte]0); $bw.Write([Byte]0)
$bw.Write([UInt16]1); $bw.Write([UInt16]32)
$bw.Write([UInt32]$png.Length); $bw.Write([UInt32]22)
$bw.Write($png)
$bw.Flush()
$icoPath = Join-Path $script:tempDir 'app.ico'
[IO.File]::WriteAllBytes($icoPath, $ms.ToArray())

# ---- версия для C# ----
$verFile = Join-Path $script:tempDir 'Version.g.cs'
[IO.File]::WriteAllText($verFile, "namespace FinTechDesktop { static class VersionInfo { public const string AppVersion = `"$version`"; } }", (New-Object Text.UTF8Encoding($false)))

# ---- сборка ----
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
Copy-Item $coreDll $OutDir -Force
Copy-Item $wfDll $OutDir -Force
Copy-Item $loaderDll $OutDir -Force

$cpp = @(
    (Join-Path $PSScriptRoot 'Program.cs'),
    $verFile
)
$res = @(
    @('index.html', 'web_index.html'),
    @('styles.css', 'web_styles.css'),
    @('model.js', 'web_model.js'),
    @('app.js', 'web_app.js'),
    @('sw.js', 'web_sw.js'),
    @('manifest.json', 'web_manifest.json'),
    @('icons\favicon.svg', 'web_icons_favicon.svg'),
    @('icons\icon-192.png', 'web_icons_icon-192.png'),
    @('icons\icon-512.png', 'web_icons_icon-512.png')
)
$cscArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+',
    "/out:$OutDir\FinTech.exe",
    "/win32icon:$icoPath",
    "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')",
    "/r:$OutDir\Microsoft.Web.WebView2.Core.dll",
    "/r:$OutDir\Microsoft.Web.WebView2.WinForms.dll",
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
    '/r:System.Core.dll', '/r:System.dll', '/r:System.Web.Extensions.dll',
    '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll'
)
foreach ($r in $res) {
    $src = Join-Path $WebDir $r[0]
    if (-not (Test-Path $src)) { Fail "нет файла для встраивания: $src" }
    $cscArgs += "/resource:$src,$($r[1])"
}
$cscArgs += $cpp

Write-Host "==> Сборка FinTech.exe ($version)..." -ForegroundColor Cyan
$output = & $csc @cscArgs 2>&1
if ($LASTEXITCODE -ne 0) {
    $output | ForEach-Object { Write-Host $_ }
    Fail "csc завершился с кодом $LASTEXITCODE"
}
$exePath = Join-Path $OutDir 'FinTech.exe'
Write-Host ("    " + ((Get-ChildItem $OutDir -File | ForEach-Object { $_.Name + ' ' + [math]::Round($_.Length / 1KB) + ' КБ' }) -join ', ')) -ForegroundColor DarkGray

$distDir = Split-Path -Parent $OutDir
$zipPath = Join-Path $distDir "FinTech-$version-win64.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path (Join-Path $OutDir '*') -DestinationPath $zipPath -Force
Write-Host ("    архив: $zipPath (" + [math]::Round((Get-Item $zipPath).Length / 1KB) + ' КБ)') -ForegroundColor DarkGray

if ($RunSelfTest) {
    $resFile = Join-Path $script:tempDir 'selftest.txt'
    if (Test-Path $resFile) { Remove-Item $resFile -Force }
    $p = Start-Process -FilePath $exePath -ArgumentList "--selftest=$resFile" -PassThru -Wait
    Write-Host "==> Self-test: exit $($p.ExitCode)" -ForegroundColor Cyan
    if (Test-Path $resFile) { Get-Content $resFile -Raw -Encoding UTF8 | Write-Host }
    if ($p.ExitCode -ne 0) { Fail 'self-test не прошёл' }
}

Write-Host "Готово: $OutDir" -ForegroundColor Green
