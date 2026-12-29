<#
.SYNOPSIS
  Сборка Android APK FinTech (WebView-обёртка вокруг локальных веб-файлов) без Gradle.

.DESCRIPTION
  Нужен Android SDK (platforms;android-35, build-tools;35.0.0) и JDK 17+
  (переменная JAVA_HOME или -JdkHome). Скрипт:
  копирует веб-файлы из корня проекта в assets/web, компилирует ресурсы (aapt2),
  Java (javac), dex (d8), упаковывает classes.dex в APK, выравнивает (zipalign)
  и подписывает (apksigner; ключ хранится вне репозитория: %LOCALAPPDATA%\FinTech\android\fintech.jks).

.PARAMETER WebDir
  Папка с веб-файлами (по умолчанию — корень проекта).

.PARAMETER OutDir
  Куда положить APK (по умолчанию <корень>\dist\android).

.PARAMETER SdkDir
  Android SDK (по умолчанию %LOCALAPPDATA%\Android\Sdk).

.PARAMETER JdkHome
  JDK для javac/keytool (по умолчанию $env:JAVA_HOME).

.PARAMETER SkipSign
  Собрать без подписи (для отладки упаковки).

.PARAMETER KeyStorePass
  Пароль локального ключа подписи (%LOCALAPPDATA%\FinTech\android\fintech.jks).
  По умолчанию — локальный 'fintech-local'; можно переопределить.
#>
param(
    [string]$WebDir = '',
    [string]$OutDir = '',
    [string]$SdkDir = '',
    [string]$JdkHome = '',
    [string]$KeyStorePass = 'fintech-local',
    [switch]$SkipSign
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $WebDir) { $WebDir = $projectRoot }
if (-not $OutDir) { $OutDir = Join-Path $projectRoot 'dist\android' }
if (-not $SdkDir) { $SdkDir = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not $JdkHome) { $JdkHome = $env:JAVA_HOME }
if (-not $JdkHome) {
    $cand = Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -ErrorAction SilentlyContinue | Select-Object -Last 1
    if ($cand) { $JdkHome = $cand.FullName }
}
$WebDir = (Resolve-Path $WebDir).Path

function Fail([string]$msg) { Write-Host "ОШИБКА: $msg" -ForegroundColor Red; exit 1 }

if (-not $JdkHome -or -not (Test-Path (Join-Path $JdkHome 'bin\javac.exe'))) { Fail 'не найден JDK (задай -JdkHome или JAVA_HOME)' }
$env:JAVA_HOME = $JdkHome
$env:Path = (Join-Path $JdkHome 'bin') + ';' + $env:Path
$buildTools = Join-Path $SdkDir 'build-tools\35.0.0'
$androidJar = Join-Path $SdkDir 'platforms\android-35\android.jar'
if (-not (Test-Path (Join-Path $buildTools 'aapt2.exe'))) { Fail "нет build-tools 35.0.0 в $SdkDir" }
if (-not (Test-Path $androidJar)) { Fail "нет platforms;android-35 в $SdkDir" }

$manifest = Get-Content (Join-Path $WebDir 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $manifest.version
$versionCode = 1
if ($version -match '^(\d+)\.(\d+)\.(\d+)$') {
    $versionCode = [int]$Matches[1] * 10000 + [int]$Matches[2] * 100 + [int]$Matches[3]
}

$stage = Join-Path $env:TEMP 'opencode\fintech-build\android'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
$assets = Join-Path $stage 'assets\web'
New-Item -ItemType Directory -Path (Join-Path $assets 'icons') -Force | Out-Null
$webFiles = @('index.html', 'styles.css', 'model.js', 'app.js', 'sw.js', 'manifest.json', 'icons\favicon.svg', 'icons\icon-192.png', 'icons\icon-512.png')
foreach ($f in $webFiles) {
    $src = Join-Path $WebDir $f
    if (-not (Test-Path $src)) { Fail "нет файла: $src" }
    $dst = Join-Path $assets $f
    New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
    Copy-Item $src $dst -Force
}

$resDir = Join-Path $stage 'res\mipmap-xxxhdpi'
New-Item -ItemType Directory -Path $resDir -Force | Out-Null
Copy-Item (Join-Path $WebDir 'icons\icon-192.png') (Join-Path $resDir 'ic_launcher.png') -Force
# Ресурсы Android (виджет и т. п.): layout, drawable, xml
$extraRes = Join-Path $PSScriptRoot 'res'
if (Test-Path $extraRes) {
    Copy-Item (Join-Path $extraRes '*') (Join-Path $stage 'res') -Recurse -Force
}
$srcDir = Join-Path $stage 'src'
Copy-Item (Join-Path $PSScriptRoot 'src') $srcDir -Recurse -Force
$manifestPath = Join-Path $stage 'AndroidManifest.xml'
$mfText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'AndroidManifest.xml'), [Text.Encoding]::UTF8)
$mfText = [regex]::Replace($mfText, 'android:versionCode="\d+"', "android:versionCode=`"$versionCode`"")
$mfText = [regex]::Replace($mfText, 'android:versionName="[^"]+"', "android:versionName=`"$version`"")
[IO.File]::WriteAllText($manifestPath, $mfText, (New-Object Text.UTF8Encoding($false)))

function Invoke-Tool([string]$exe, [string[]]$arguments, [string]$what) {
    $out = & $exe @arguments 2>&1
    if ($LASTEXITCODE -ne 0) { $out | ForEach-Object { Write-Host $_ }; Fail "$what (код $LASTEXITCODE)" }
    return $out
}

Write-Host "==> aapt2 compile/link ($version)..." -ForegroundColor Cyan
$compiled = Join-Path $stage 'compiled.zip'
& (Join-Path $buildTools 'aapt2.exe') compile --dir (Join-Path $stage 'res') -o $compiled 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'aapt2 compile' }
$baseApk = Join-Path $stage 'base.apk'
$genDir = Join-Path $stage 'gen'
New-Item -ItemType Directory -Path $genDir -Force | Out-Null
$linkOut = & (Join-Path $buildTools 'aapt2.exe') link -o $baseApk -I $androidJar --manifest $manifestPath -A (Join-Path $stage 'assets') $compiled --java $genDir --min-sdk-version 24 --target-sdk-version 35 2>&1
if ($LASTEXITCODE -ne 0) { $linkOut | ForEach-Object { Write-Host $_ }; Fail 'aapt2 link' }

Write-Host '==> javac...' -ForegroundColor Cyan
$classes = Join-Path $stage 'classes'
New-Item -ItemType Directory -Path $classes -Force | Out-Null
$javaFiles = @(Get-ChildItem (Join-Path $srcDir 'ru') -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
$javaFiles += @(Get-ChildItem $genDir -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
$javac = Join-Path $JdkHome 'bin\javac.exe'
$javacArgs = @('-encoding', 'UTF-8', '-source', '8', '-target', '8', '-bootclasspath', $androidJar, '-d', $classes) + $javaFiles
$jout = & $javac @javacArgs 2>&1
if ($LASTEXITCODE -ne 0) { $jout | Select-Object -First 30 | ForEach-Object { Write-Host $_ }; Fail 'javac' }

Write-Host '==> d8...' -ForegroundColor Cyan
$dexDir = Join-Path $stage 'dex'
New-Item -ItemType Directory -Path $dexDir -Force | Out-Null
$classFiles = Get-ChildItem $classes -Recurse -Filter '*.class' | ForEach-Object { $_.FullName }
$d8Args = @('--lib', $androidJar, '--min-api', '24', '--output', $dexDir) + $classFiles
$din = (& (Join-Path $buildTools 'd8.bat') @d8Args 2>&1)
if ($LASTEXITCODE -ne 0) { $din | Select-Object -First 30 | ForEach-Object { Write-Host $_ }; Fail 'd8' }
$dexFile = Join-Path $dexDir 'classes.dex'
if (-not (Test-Path $dexFile)) { Fail 'classes.dex не создан' }

Write-Host '==> упаковка и выравнивание...' -ForegroundColor Cyan
$unaligned = Join-Path $stage 'unaligned.apk'
Copy-Item $baseApk $unaligned -Force
$py = @'
import sys, zipfile
apk, dex = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(dex, 'classes.dex')
'@
$pyPath = Join-Path $stage 'add_dex.py'
[IO.File]::WriteAllText($pyPath, $py, (New-Object Text.UTF8Encoding($false)))
& python $pyPath $unaligned $dexFile 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'добавление classes.dex' }

New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$aligned = Join-Path $stage 'aligned.apk'
& (Join-Path $buildTools 'zipalign.exe') -f 4 $unaligned $aligned 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Fail 'zipalign' }

$apkName = "FinTech-$version-android.apk"
$apkOut = Join-Path $OutDir $apkName
if ($SkipSign) {
    Copy-Item $aligned $apkOut -Force
} else {
    Write-Host '==> подпись...' -ForegroundColor Cyan
    $keyDir = Join-Path $env:LOCALAPPDATA 'FinTech\android'
    New-Item -ItemType Directory -Path $keyDir -Force | Out-Null
    $ks = Join-Path $keyDir 'fintech.jks'
    $pass = $KeyStorePass
    if (-not (Test-Path $ks)) {
        $keytool = Join-Path $JdkHome 'bin\keytool.exe'
        $kt = & $keytool -genkeypair -keystore $ks -alias fintech -keyalg RSA -keysize 2048 -validity 10000 `
            -storepass $pass -keypass $pass -dname 'CN=FinTech, O=pigibabay-tech, C=RU' 2>&1
        if ($LASTEXITCODE -ne 0) { $kt | ForEach-Object { Write-Host $_ }; Fail 'keytool' }
    }
    $apksigner = Join-Path $buildTools 'apksigner.bat'
    $sout = & $apksigner sign --ks $ks --ks-pass "pass:$pass" --key-pass "pass:$pass" --ks-key-alias fintech --out $apkOut $aligned 2>&1
    if ($LASTEXITCODE -ne 0) { $sout | Select-Object -First 20 | ForEach-Object { Write-Host $_ }; Fail 'apksigner sign' }
    $vout = & $apksigner verify --verbose $apkOut 2>&1
    if ($LASTEXITCODE -ne 0) { $vout | ForEach-Object { Write-Host $_ }; Fail 'apksigner verify' }
    ($vout | Select-String -Pattern 'Verified using v2|Verifies' | Select-Object -First 2) | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
}

Write-Host "==> Готово: $apkOut ($([math]::Round((Get-Item $apkOut).Length / 1KB)) КБ)" -ForegroundColor Green
$badge = & (Join-Path $buildTools 'aapt2.exe') dump badging $apkOut 2>&1
($badge | Select-String -Pattern '^package:|^sdkVersion:|^targetSdkVersion:|^application-label:|^launchable-activity:' | Select-Object -First 6) | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
