#!/bin/sh
# 이력서 사이트를 PDF 두 개로 만든다: 최현영_이력서.pdf(이력서·자기소개서·경력기술서), 최현영_포트폴리오.pdf
# 사용법 (프로젝트 루트에서): sh scripts/make-pdf.sh [출력 폴더]   (기본 ~/Downloads/resume-pdf)
#
# 작업 폴더의 코드로 jar 를 빌드해 빈 포트에 잠깐 띄우고, 헤드리스 크롬으로 각 페이지를 찍어 macOS PDFKit 으로 합친다.
# 임시 서버는 접근 로그를 남기지 않고(MongoDB 끔), 잠긴 페이지는 이번 실행에서만 쓰는 임의의 키로 연다.
# 운영 중인 사이트는 건드리지 않는다. 필요한 것: macOS, Google Chrome, node, swift, openjdk@21
set -e

REPO=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$HOME/Downloads/resume-pdf}
PUBLIC_ORIGIN=https://resume.hypepia.com
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
JAVA_HOME=/opt/homebrew/opt/openjdk@21
WORK=$(mktemp -d)
APP_PID=""
CHROME_PID=""

cleanup() {
    [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
    [ -n "$CHROME_PID" ] && kill "$CHROME_PID" 2>/dev/null || true
    # 완전히 꺼진 뒤에 지운다 (크롬이 프로필 폴더에 마지막까지 쓴다)
    [ -n "$APP_PID" ] && wait "$APP_PID" 2>/dev/null || true
    [ -n "$CHROME_PID" ] && wait "$CHROME_PID" 2>/dev/null || true
    cd /
    rm -rf "$WORK"
}
trap cleanup EXIT INT TERM

free_port() {
    node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })'
}

echo "[pdf] jar 빌드 중..."
(cd "$REPO" && JAVA_HOME=$JAVA_HOME sh ./gradlew -q bootJar)
JAR=$(ls "$REPO"/build/libs/*.jar | grep -v -- '-plain' | head -1)

APP_PORT=$(free_port)
DEBUG_PORT=$(free_port)
KEY=pdf-$(openssl rand -hex 16)

# 실행 폴더의 .env 를 읽지 않도록 임시 폴더에서 띄운다
cd "$WORK"
"$JAVA_HOME/bin/java" -jar "$JAR" --server.port="$APP_PORT" --resume.access-token="$KEY" --spring.mongodb.uri= \
    > "$WORK/server.log" 2>&1 &
APP_PID=$!
"$CHROME" --headless=new --remote-debugging-port="$DEBUG_PORT" --user-data-dir="$WORK/chrome" --no-first-run about:blank \
    > "$WORK/chrome.log" 2>&1 &
CHROME_PID=$!

echo "[pdf] 임시 서버(포트 $APP_PORT)와 크롬 기다리는 중..."
i=0
until curl -s -o /dev/null "http://localhost:$APP_PORT/portfolio" && curl -s -o /dev/null "http://127.0.0.1:$DEBUG_PORT/json/version"; do
    i=$((i + 1))
    if [ $i -gt 60 ]; then
        echo "[pdf] 서버나 크롬이 뜨지 않았습니다."
        tail -20 "$WORK/server.log"
        exit 1
    fi
    sleep 1
done

mkdir -p "$WORK/pages" "$OUT"
node "$REPO/scripts/pdf/print.mjs" "$DEBUG_PORT" "$WORK/pages" "http://localhost:$APP_PORT" "$PUBLIC_ORIGIN" "$KEY" \
    1-resume=/ 2-introduction=/introduction 3-career=/career \
    4-portfolio=/portfolio 5-stocksense=/portfolio/stocksense 6-apiverse=/portfolio/apiverse 7-valley-log=/portfolio/valley-log

P="$WORK/pages"
swift "$REPO/scripts/pdf/merge.swift" "$OUT/최현영_이력서.pdf" "$P/1-resume.pdf" "$P/2-introduction.pdf" "$P/3-career.pdf"
swift "$REPO/scripts/pdf/merge.swift" "$OUT/최현영_포트폴리오.pdf" "$P/4-portfolio.pdf" "$P/5-stocksense.pdf" "$P/6-apiverse.pdf" "$P/7-valley-log.pdf"
echo "[pdf] 완료: $OUT"
