#!/bin/bash
# 자동 배포: GitHub Actions 가 main 을 시험·빌드해 릴리스 `server-latest` 에 올린 묶음을 서버가 가져와 설치한다.
# systemd 타이머(devilsland-update.timer)가 2분마다 root 로 부른다. 서버로 들어오는 포트나 GitHub 에 둘 비밀 키가 필요 없다.
#  1) 릴리스의 devilsland.tgz.sha256 을 받아 지난번에 처리한 값과 같으면 아무 일도 하지 않는다.
#  2) 다르면 devilsland.tgz 를 받아 sha256 이 맞는지 확인하고 install-release.sh 로 설치한다.
#  3) 처리한 값을 적어 둔다. 설치에 실패한 빌드는 다시 시도하지 않는다 (다음 빌드나 손으로 올리기를 기다린다).
# 손으로 올린 뒤에도(deploy.ps1) 릴리스가 바뀌지 않으면 덮어쓰지 않는다. main 에 새 빌드가 올라올 때만 설치한다.
# 설정: /etc/devilsland/auto-update.env 의 AUTO_UPDATE_BASE (deploy.ps1 이 적는다).
set -euo pipefail

ENV_FILE="${AUTO_UPDATE_ENV:-/etc/devilsland/auto-update.env}"
if [ -f "$ENV_FILE" ]; then . "$ENV_FILE"; fi
BASE="${AUTO_UPDATE_BASE:-}"
STATE_DIR="${AUTO_UPDATE_STATE_DIR:-/var/lib/devilsland-deploy}"
INSTALL="${AUTO_UPDATE_INSTALL:-/usr/local/lib/devilsland/install-release.sh}"
MAX_BYTES=$((200 * 1024 * 1024))

if [ -z "$BASE" ]; then echo "AUTO_UPDATE_BASE 가 없습니다." >&2; exit 1; fi
install -d -m 700 "$STATE_DIR"

WANT=$(curl -fsSL --max-time 20 --max-filesize 1024 "$BASE/devilsland.tgz.sha256" 2>/dev/null | tr -d ' \r\n' || true)
if ! [[ "$WANT" =~ ^[0-9a-f]{64}$ ]]; then
  # 아직 첫 빌드가 없거나 GitHub 에 잠깐 닿지 않음: 다음 차례에 다시 본다.
  exit 0
fi

# 자동 배포를 켤 때 install-tools.sh 가 그때의 릴리스 값(없으면 none)을 적어 두므로 그 뒤에 올라온 빌드만 설치한다.
SEEN=$(cat "$STATE_DIR/seen.sha256" 2>/dev/null || true)
if [ "$WANT" = "$SEEN" ]; then exit 0; fi

TMP=$(mktemp --suffix=.tgz /var/tmp/devilsland-auto.XXXXXX)
trap 'rm -f "$TMP"' EXIT
echo "새 빌드 ${WANT:0:12} 를 받습니다."
if ! curl -fsSL --max-time 300 --max-filesize "$MAX_BYTES" -o "$TMP" "$BASE/devilsland.tgz"; then
  echo "묶음을 받지 못했습니다. 다음에 다시 받습니다." >&2
  exit 0
fi
GOT=$(sha256sum "$TMP" | cut -d' ' -f1)
if [ "$GOT" != "$WANT" ]; then
  # 릴리스 파일을 바꾸는 도중이면 잠깐 어긋날 수 있다: 적지 않고 다음 차례에 다시 받는다.
  echo "받은 묶음의 sha256(${GOT:0:12})이 릴리스(${WANT:0:12})와 다릅니다. 다음에 다시 받습니다." >&2
  exit 0
fi

echo "$WANT" > "$STATE_DIR/seen.sha256"
if bash "$INSTALL" "$TMP"; then
  echo "$WANT" > "$STATE_DIR/installed.sha256"
  echo "자동 배포 끝: ${WANT:0:12}"
else
  echo "자동 배포 실패: ${WANT:0:12} (이 빌드는 다시 시도하지 않습니다)" >&2
  exit 1
fi
