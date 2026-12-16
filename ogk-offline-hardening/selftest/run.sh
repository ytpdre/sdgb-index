#!/usr/bin/env bash
# 一键复跑加固版传输层端到端自测（本地 mock，不触碰线上）
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
WORK="${WORK:-$ROOT/../temp/selftest-run}"
CHROME="${CHROME:-/opt/chromium/chrome}"
PORT="${PORT:-8899}"

mkdir -p "$WORK"

echo "[1/3] 生成 mock 站点 -> $WORK/mock"
python3 "$HERE/gen.py" --out "$WORK/mock"

echo "[2/3] 启动 Range 服务器 :$PORT"
python3 "$HERE/server2.py" --root "$WORK/mock" --port "$PORT" > "$WORK/server.log" 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT

for i in $(seq 1 40); do
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then break; fi
  sleep 0.25
done

echo "[3/3] 无头 Chromium 跑断言"
if [ ! -x "$CHROME" ]; then
  echo "跳过：未找到 $CHROME（可用 CHROME=/path/to/chrome 指定）" >&2
  exit 2
fi

for page in test.html test_self.html; do
  echo "--- $page"
  "$CHROME" --headless --disable-gpu --no-sandbox --disable-dev-shm-usage \
    --virtual-time-budget=15000 --dump-dom \
    "http://127.0.0.1:$PORT/selftest/$page" > "$WORK/$page.dom" 2>/dev/null || true
  if grep -q 'ALL_PASS' "$WORK/$page.dom"; then
    echo "PASS  $page（日志：$WORK/$page.dom）"
  else
    echo "FAIL  $page，详见 $WORK/$page.dom 与 $WORK/server.log" >&2
    exit 1
  fi
done

echo "全部通过。服务器访问日志：$WORK/server.log"
