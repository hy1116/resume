#!/bin/sh
# 사이트를 배포한다. 사용법: ./deploy.sh [커밋]
# 커밋을 지정하지 않으면 먼저 git pull --ff-only 로 원격의 최신 커밋을 받아 HEAD 를 배포한다.
# 작업 폴더가 아니라 지정한 커밋을 임시 폴더에 꺼내 빌드하므로, 커밋하지 않은 변경은 배포되지 않는다.
# git에 없는 비밀 설정(src/main/resources 아래 무시된 파일)은 작업 폴더에서 복사해 넣는다.
# 푸시하면 .githooks/pre-push 가 이 스크립트를 자동으로 실행한다.
set -e

REPO=$(cd "$(dirname "$0")" && pwd)
if [ -z "$1" ]; then
    echo "[deploy] git pull..."
    git -C "$REPO" pull --ff-only
fi
REV=$(git -C "$REPO" rev-parse --short "${1:-HEAD}")
APP_DIR="$HOME/apps/resume"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

echo "[deploy] $REV 빌드 중..."
git -C "$REPO" archive "$REV" | tar -x -C "$WORK"
(cd "$REPO" && git ls-files --others --ignored --exclude-standard src/main/resources) | while read -r f; do
    mkdir -p "$WORK/$(dirname "$f")"
    cp "$REPO/$f" "$WORK/$f"
done
(cd "$WORK" && JAVA_HOME=/opt/homebrew/opt/openjdk@21 sh ./gradlew -q bootJar)

cp "$APP_DIR/resume.jar" "$APP_DIR/resume.jar.bak"
cp "$WORK/build/libs/resume-0.0.1-SNAPSHOT.jar" "$APP_DIR/resume.jar"
launchctl kickstart -k "gui/$(id -u)/com.hypepia.resume"
echo "[deploy] $REV 배포 완료"

# 터미널에서 직접 실행했을 때만 로그를 계속 보여 준다
if [ -t 1 ]; then
    tail -f ~/Library/Logs/resume-app.out.log
fi
