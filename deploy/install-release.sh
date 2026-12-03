#!/bin/bash
# 빌드 묶음(dist·package.json·package-lock.json 을 묶은 tgz)을 새 release 폴더에 풀고, 실행에 필요한 패키지만 설치한 뒤
# current 링크를 바꾸고 서비스를 다시 시작한다. root 로 실행된다.
#   손으로 올릴 때: deploy.ps1 이 /tmp/devilsland.tgz 를 올리고 이 파일(/usr/local/lib/devilsland/install-release.sh)을 부른다.
#   자동 배포 때:   auto-update.sh 가 GitHub 에서 받은 묶음 경로를 첫 인자로 준다.
# 묶음 풀기와 npm ci 는 실행 계정(devilsland)으로 한다. 묶음 안의 패키지 설치 스크립트가 root 로 돌지 않게 하려는 것이다.
# release 폴더와 current 링크는 root 만 바꿀 수 있게 둔다 (실행 계정이 root 가 지우는 경로를 꾸미지 못하게).
set -euo pipefail

APP_USER=devilsland
APP_DIR=/opt/devilsland
NPM_HOME=/var/cache/devilsland
PKG="${1:-/tmp/devilsland.tgz}"

if [ ! -f /var/lib/devilsland/.setup-done ]; then
  echo "서버 첫 설정(setup-server.sh)이 아직 끝나지 않았습니다." >&2
  exit 1
fi
if [ ! -s "$PKG" ]; then
  echo "올릴 묶음이 없습니다: $PKG" >&2
  exit 1
fi

# 손으로 올리기와 자동 배포가 겹치지 않게 한 번에 하나씩.
exec 9>/run/devilsland-deploy.lock
flock -w 600 9

chown root:root "$APP_DIR" "$APP_DIR/releases"
chmod 755 "$APP_DIR" "$APP_DIR/releases"
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$NPM_HOME"
chmod 644 "$PKG"

REL="$APP_DIR/releases/$(date +%Y%m%d-%H%M%S)"
if [ -e "$REL" ]; then sleep 1; REL="$APP_DIR/releases/$(date +%Y%m%d-%H%M%S)"; fi
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$REL"
# current 로 바꾸기 전에 실패하면 반쯤 만든 release 를 치운다.
LINKED=0
trap 'if [ "$LINKED" = 0 ]; then rm -rf -- "$REL"; fi' EXIT
as_app() { runuser -u "$APP_USER" -- env HOME="$NPM_HOME" npm_config_cache="$NPM_HOME/npm" "$@"; }
as_app tar -xzf "$PKG" -C "$REL"
(cd "$REL" && as_app npm ci --omit=dev --no-audit --no-fund --loglevel=error)
for f in dist/server/index.js dist/client/index.html; do
  if [ ! -f "$REL/$f" ]; then echo "묶음에 $f 이 없습니다." >&2; exit 1; fi
done
ln -sfn "$REL" "$APP_DIR/current"
LINKED=1
systemctl restart devilsland

# 게임 서버가 받는 포트 (도메인·HTTPS 를 쓰면 Caddy 뒤의 3000, 아니면 80)
PORT=$(systemctl show -p Environment devilsland | tr ' ' '\n' | sed -n 's/^PORT=//p' | head -1)
PORT=${PORT:-80}
for i in $(seq 1 20); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/"; then break; fi
  sleep 1
done
systemctl is-active devilsland
curl -fsS -o /dev/null -w "http %{http_code}\n" "http://127.0.0.1:$PORT/"

# 지난 release 는 최근 3개만 남긴다 (되돌릴 때 current 링크만 바꾸면 된다). 지금 쓰는 release 는 지우지 않는다.
CUR=$(readlink -f "$APP_DIR/current")
find "$APP_DIR/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@\t%p\n' | sort -rn | tail -n +4 | cut -f2- |
  while IFS= read -r d; do
    if [ "$(readlink -f "$d")" != "$CUR" ]; then rm -rf -- "$d"; fi
  done
echo "올리기 끝: $REL"
