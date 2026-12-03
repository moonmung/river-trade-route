# 데블스랜드를 클라우드 서버(Ubuntu 24.04)에 올린다. Windows PowerShell 5.1 이상, 프로젝트 폴더에서 실행.
#   처음 한 번:  .\deploy\deploy.ps1 -HostName 13.124.209.150 -Setup
#   그 뒤:       .\deploy\deploy.ps1 -HostName 13.124.209.150
# -Setup 때 -Domain(기본: dice-luck-winner.online www.dice-luck-winner.online)이 있으면 서버에 Caddy 를 설치해
# HTTPS(Let's Encrypt 자동 발급·갱신)로 받는다. 첫 도메인이 대표 주소이고 나머지(www 등)는 대표 주소로 넘긴다.
# -Domain '' 로 -Setup 하면 예전처럼 게임 서버가 80번(http)을 바로 받는다.
# 빌드 → dist 와 package.json·package-lock.json 묶기 → scp 로 올리기 → 서버에서 install-tools.sh·install-release.sh 실행.
# install-tools.sh 는 올리기 스크립트를 /usr/local/lib/devilsland 에 두고 자동 배포 타이머를 켠다(-Repo 의 릴리스 server-latest
# 에서 main 의 새 빌드를 가져온다). -NoAutoUpdate 를 붙이면 자동 배포를 끈다. 손으로 올린 판은 main 에 새 빌드가 올라올 때까지 유지된다.
# -Setup 을 붙이면 그 전에 setup-server.sh(Node 설치, 실행 계정, 스왑, 서비스 등록)를 bash 로 돌린다.
# Lightsail 시작 스크립트는 /bin/sh 로 합쳐져 돌아서 bash 전용 문법이 깨지므로 첫 설정도 이렇게 SSH 로 한다.
# 접속 키는 기본으로 ~/.ssh/devilsland_aws 를 쓴다.
param(
  [Parameter(Mandatory = $true)] [string]$HostName,
  [string]$User = 'ubuntu',
  [string]$Key = (Join-Path $HOME '.ssh\devilsland_aws'),
  [switch]$Setup,
  [switch]$SkipBuild,
  # 공백이나 쉼표로 구분한 도메인 (첫 번째가 대표 주소). -Setup 과 함께 줄 때만 서버 설정에 쓴다.
  [string]$Domain = 'dice-luck-winner.online www.dice-luck-winner.online',
  # Let's Encrypt 알림을 받을 이메일 (선택)
  [string]$AcmeEmail = '',
  # 자동 배포가 새 빌드를 가져올 GitHub 저장소 (Actions 가 릴리스 server-latest 에 올린다)
  [string]$Repo = 'moonmung/river-trade-route',
  [switch]$NoAutoUpdate
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Invoke-Native([string]$exe, [string[]]$argv) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "$exe 실패 (종료 코드 $LASTEXITCODE)" }
}

$sshOpts = @('-i', $Key, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15')
$target = "$User@$HostName"

if ($Setup) {
  Invoke-Native 'scp.exe' ($sshOpts + @((Join-Path $PSScriptRoot 'setup-server.sh'), "${target}:/tmp/"))
  if ($Domain -notmatch '^[A-Za-z0-9., -]*$') { throw "도메인에 쓸 수 없는 글자가 있습니다: $Domain" }
  if ($AcmeEmail -notmatch '^[A-Za-z0-9._%+@-]*$') { throw "이메일 형식이 아닙니다: $AcmeEmail" }
  Invoke-Native 'ssh.exe' ($sshOpts + @($target, "sed -i 's/\r$//' /tmp/setup-server.sh && sudo DOMAIN='$Domain' ACME_EMAIL='$AcmeEmail' bash /tmp/setup-server.sh"))
}

if (-not $SkipBuild) { Invoke-Native 'npm.cmd' @('run', 'build') }
foreach ($f in @('dist\server\index.js', 'dist\client\index.html', 'package.json', 'package-lock.json')) {
  if (-not (Test-Path $f)) { throw "$f 이 없습니다. 먼저 npm run build 를 실행하세요." }
}

$pkg = Join-Path $env:TEMP 'devilsland.tgz'
if (Test-Path $pkg) { Remove-Item $pkg -Force }
Invoke-Native 'tar.exe' @('-czf', $pkg, 'dist', 'package.json', 'package-lock.json')
'묶음 크기: {0:N1} MB' -f ((Get-Item $pkg).Length / 1MB)

if ($Repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') { throw "저장소는 owner/name 형식이어야 합니다: $Repo" }
$autoRepo = if ($NoAutoUpdate) { '' } else { $Repo }
$scripts = @('install-release.sh', 'auto-update.sh', 'install-tools.sh') | ForEach-Object { Join-Path $PSScriptRoot $_ }
Invoke-Native 'scp.exe' ($sshOpts + @($pkg) + $scripts + @("${target}:/tmp/"))
$remote = "sed -i 's/\r$//' /tmp/install-tools.sh && sudo AUTO_UPDATE_REPO='$autoRepo' bash /tmp/install-tools.sh " +
  "&& sudo bash /usr/local/lib/devilsland/install-release.sh /tmp/devilsland.tgz; rc=`$?; " +
  "rm -f /tmp/devilsland.tgz /tmp/install-release.sh /tmp/auto-update.sh /tmp/install-tools.sh; exit `$rc"
Invoke-Native 'ssh.exe' ($sshOpts + @($target, $remote))
Remove-Item $pkg -Force
$main = @($Domain -split '[ ,]+' | Where-Object { $_ })[0]
if ($main) { "올렸습니다: https://$main/" } else { "올렸습니다: http://$HostName/" }
