@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "PB_VERSION=v24.22.3"
set "PB_ARCH=x64"
set "PB_HASH=e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" (
  set "PB_ARCH=arm64"
  set "PB_HASH=b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14"
)
set "PB_BASE=%LOCALAPPDATA%\SmartProductBook"
set "PB_NAME=node-%PB_VERSION%-win-%PB_ARCH%"
set "PB_NODE=%PB_BASE%\%PB_NAME%\node.exe"
if exist "%PB_NODE%" goto run
echo [1/3] Downloading and verifying Node.js...
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $dir=Join-Path $env:PB_BASE ([guid]::NewGuid().ToString()); New-Item -Type Directory -Path $dir -Force | Out-Null; $zip=Join-Path $dir 'node.zip'; $url='https://nodejs.org/dist/'+$env:PB_VERSION+'/'+$env:PB_NAME+'.zip'; Invoke-WebRequest -UseBasicParsing $url -OutFile $zip -TimeoutSec 300; $sha=[Security.Cryptography.SHA256]::Create(); $stream=[IO.File]::OpenRead($zip); try{$hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')}finally{$stream.Dispose(); $sha.Dispose()}; if($hash -ne $env:PB_HASH){throw 'Invalid Node.js SHA256'}; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($zip,$dir); [IO.Directory]::Move((Join-Path $dir $env:PB_NAME),(Join-Path $env:PB_BASE $env:PB_NAME)); Remove-Item -LiteralPath $zip; [IO.Directory]::Delete($dir)"
if errorlevel 1 goto fail
:run
"%PB_NODE%" "scripts\start.cjs"
if errorlevel 1 goto fail
popd
exit /b 0
:fail
echo Startup failed. Check the error above and retry.
popd
if not defined PRODUCTBOOK_CHECK pause
exit /b 1
