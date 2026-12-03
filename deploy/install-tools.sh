#!/bin/bash
# deploy.ps1 이 올릴 때마다 sudo bash 로 부른다. 올리기 스크립트를 서버의 고정 위치(/usr/local/lib/devilsland)에 두고,
# 자동 배포 타이머(devilsland-update.timer)를 켜거나 끈다. 스크립트 파일은 이 파일과 같은 폴더(/tmp)에 함께 올라온다.
#   AUTO_UPDATE_REPO=owner/repo  이 저장소의 릴리스 server-latest 에서 새 빌드를 가져온다. 비우면 자동 배포를 끈다.
set -euo pipefail

SRC=$(cd "$(dirname "$0")" && pwd)
LIB=/usr/local/lib/devilsland
REPO="${AUTO_UPDATE_REPO:-}"
if [ -n "$REPO" ] && ! [[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo "저장소 이름 형식이 아닙니다: $REPO" >&2
  exit 1
fi

install -d -o root -g root -m 755 "$LIB"
for f in install-release.sh auto-update.sh; do
  sed 's/\r$//' "$SRC/$f" > "$LIB/$f.new"
  chown root:root "$LIB/$f.new"
  chmod 755 "$LIB/$f.new"
  mv -f "$LIB/$f.new" "$LIB/$f"
done

cat > /etc/systemd/system/devilsland-update.service <<'UNIT'
[Unit]
Description=Devilsland auto update (GitHub release server-latest)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash /usr/local/lib/devilsland/auto-update.sh
TimeoutStartSec=900
UNIT

cat > /etc/systemd/system/devilsland-update.timer <<'UNIT'
[Unit]
Description=Check GitHub for a new Devilsland build every 2 minutes

[Timer]
OnBootSec=3min
OnUnitInactiveSec=2min
RandomizedDelaySec=15s

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload

if [ -n "$REPO" ]; then
  install -d -o root -g root -m 755 /etc/devilsland
  BASE="https://github.com/$REPO/releases/download/server-latest"
  printf 'AUTO_UPDATE_BASE=%s\n' "$BASE" > /etc/devilsland/auto-update.env
  # 처음 켤 때는 지금 릴리스를 이미 본 것으로 적는다: 방금 손으로 올린 판을 덮지 않고, 그 뒤에 올라온 빌드부터 설치한다.
  STATE_DIR=/var/lib/devilsland-deploy
  install -d -o root -g root -m 700 "$STATE_DIR"
  if [ ! -s "$STATE_DIR/seen.sha256" ]; then
    NOW=$(curl -fsSL --max-time 20 --max-filesize 1024 "$BASE/devilsland.tgz.sha256" 2>/dev/null | tr -d ' \r\n' || true)
    if ! [[ "$NOW" =~ ^[0-9a-f]{64}$ ]]; then NOW=none; fi
    echo "$NOW" > "$STATE_DIR/seen.sha256"
  fi
  systemctl enable --now devilsland-update.timer
  echo "자동 배포: 켜짐 ($REPO 의 릴리스 server-latest, 2분마다 확인)"
else
  systemctl disable --now devilsland-update.timer 2>/dev/null || true
  echo "자동 배포: 꺼짐"
fi
