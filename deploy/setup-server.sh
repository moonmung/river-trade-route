#!/bin/bash
# 데블스랜드 클라우드 서버 첫 설정 (Ubuntu 24.04, x86_64·arm64).
# deploy.ps1 -Setup 이 서버에 올려 sudo bash 로 한 번 실행한다. Lightsail 시작 스크립트에 넣으면 /bin/sh 로 합쳐져 돌아서
# bash 전용 문법(set -o pipefail 등)에서 멈추므로 시작 스크립트로는 쓰지 않는다.
# 하는 일: Node.js 22(nodejs.org 공식 파일을 SHASUMS256 으로 확인) 설치, 실행 계정과 폴더, 스왑 1GB, systemd 서비스 등록.
# 앱 파일은 deploy.ps1 이 /opt/devilsland/releases/ 아래에 올리고 current 링크를 바꾼 뒤 서비스를 다시 시작한다.
# 자동 배포 타이머와 올리기 스크립트(/usr/local/lib/devilsland)는 deploy.ps1 이 올릴 때마다 install-tools.sh 로 맞춘다.
#
# 도메인(HTTPS): DOMAIN="dice-luck-winner.online www.dice-luck-winner.online" 처럼 주면 Caddy 를 설치해 80·443 을 받게 하고
#   Let's Encrypt 인증서를 자동으로 받고 갱신한다. http 는 https 로, 두 번째부터의 도메인(www 등)은 첫 도메인으로 넘긴다
#   (브라우저 저장소는 주소마다 따로라 www 와 맨 도메인이 다른 전적이 되지 않게 한 주소로 모은다).
#   게임 서버는 127.0.0.1:3000 에서 TRUST_PROXY=1 로 돌아 "서버를 켠 PC에서만" 판정에 진짜 접속 주소를 쓴다.
#   DOMAIN 이 없으면 예전처럼 게임 서버가 80번을 바로 받는다.
set -euo pipefail

DOMAIN="${DOMAIN:-}"
ACME_EMAIL="${ACME_EMAIL:-}"
DOMAIN="$(echo "$DOMAIN" | tr ',' ' ' | xargs || true)"
if [ -n "$DOMAIN" ] && ! [[ "$DOMAIN" =~ ^[A-Za-z0-9.\ -]+$ ]]; then
  echo "DOMAIN 에 쓸 수 없는 글자가 있습니다: $DOMAIN" >&2
  exit 1
fi

NODE_MAJOR=22
APP_USER=devilsland
APP_DIR=/opt/devilsland
DATA_DIR=/var/lib/devilsland

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl xz-utils ca-certificates
# 서버 로그(journalctl)와 게임 기록 시각을 한국 시간으로 맞춘다.
timedatectl set-timezone Asia/Seoul || true

case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64) ARCH=arm64 ;;
  *) echo "지원하지 않는 CPU: $(uname -m)" >&2; exit 1 ;;
esac

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" != "$NODE_MAJOR" ]; then
  BASE="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  TMP=$(mktemp -d)
  curl -fsSL "$BASE/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt"
  FILE=$(grep -oE "node-v[0-9.]+-linux-${ARCH}\.tar\.xz" "$TMP/SHASUMS256.txt" | head -1)
  curl -fsSL "$BASE/$FILE" -o "$TMP/$FILE"
  (cd "$TMP" && grep "  $FILE\$" SHASUMS256.txt | sha256sum -c -)
  mkdir -p /usr/local/lib/nodejs
  tar -xJf "$TMP/$FILE" -C /usr/local/lib/nodejs
  ln -sfn "/usr/local/lib/nodejs/${FILE%.tar.xz}" /usr/local/lib/nodejs/current
  for b in node npm npx; do ln -sf "/usr/local/lib/nodejs/current/bin/$b" "/usr/local/bin/$b"; done
  rm -rf "$TMP"
fi
node --version

id "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$APP_DIR/releases" "$DATA_DIR"
# release 폴더와 current 링크는 root 가 관리한다 (install-release.sh 가 각 release 만 실행 계정에게 준다).
chown root:root "$APP_DIR" "$APP_DIR/releases"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"

# 메모리가 작은 서버에서 npm ci 가 메모리 부족으로 죽지 않게 스왑 1GB 를 둔다.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 도메인이 없으면 80번 포트로 바로 받는다. 도메인이 있으면 Caddy 뒤(127.0.0.1:3000)에서 TRUST_PROXY=1 로 돈다.
# (프록시 뒤에서 TRUST_PROXY 없이 돌면 모든 접속이 127.0.0.1 에서 온 것으로 보여 "서버를 켠 PC에서만" 되는 방 목록·지우기가
#  누구에게나 열린다. TRUST_PROXY=1 이면 Caddy 가 붙여 준 X-Forwarded-For 의 진짜 주소로 판정한다.)
if [ -n "$DOMAIN" ]; then
  APP_PORT=3000
  APP_HOST=127.0.0.1
  TRUST_PROXY=1
else
  APP_PORT=80
  APP_HOST=0.0.0.0
  TRUST_PROXY=0
fi
cat > /etc/systemd/system/devilsland.service <<UNIT
[Unit]
Description=Devilsland game server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=devilsland
Group=devilsland
WorkingDirectory=/opt/devilsland/current
Environment=NODE_ENV=production
Environment=PORT=$APP_PORT
Environment=HOST=$APP_HOST
Environment=TRUST_PROXY=$TRUST_PROXY
Environment=DATA_DIR=/var/lib/devilsland
ExecStart=/usr/local/bin/node dist/server/index.js
Restart=always
RestartSec=2
KillSignal=SIGTERM
TimeoutStopSec=10
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/devilsland

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable devilsland.service
# 이미 올린 앱이 있으면 새 포트로 다시 켠다 (80번을 비워 Caddy 가 받을 수 있게).
if [ -e /opt/devilsland/current ]; then systemctl restart devilsland; fi

if [ -n "$DOMAIN" ]; then
  apt-get install -y caddy
  read -r -a NAMES <<< "$DOMAIN"
  MAIN="${NAMES[0]}"
  {
    if [ -n "$ACME_EMAIL" ]; then printf '{\n\temail %s\n}\n\n' "$ACME_EMAIL"; fi
    printf '%s {\n\tencode gzip\n\treverse_proxy 127.0.0.1:%s\n}\n' "$MAIN" "$APP_PORT"
    for n in "${NAMES[@]:1}"; do
      printf '\n%s {\n\tredir https://%s{uri} permanent\n}\n' "$n" "$MAIN"
    done
  } > /etc/caddy/Caddyfile
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  systemctl enable caddy
  systemctl restart caddy
  echo "HTTPS: https://$MAIN/ (인증서는 Caddy 가 처음 접속 때 받아 자동으로 갱신한다)"
else
  # 도메인 없이 다시 설정하면 Caddy 를 멈춰 80번을 게임 서버에 돌려준다.
  if systemctl list-unit-files caddy.service >/dev/null 2>&1; then systemctl disable --now caddy || true; fi
fi

touch /var/lib/devilsland/.setup-done
echo "데블스랜드 서버 준비 끝"
