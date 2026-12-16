#!/usr/bin/env bash
# 自建 Worker 版 gh-proxy 自检：Range、CORS、content-range、白名单
# 用法: ./selftest.sh https://ogk-gh-proxy.xxx.workers.dev
set -u
BASE="${1:-}"
if [ -z "$BASE" ]; then
  echo "用法: $0 https://<worker-domain>"
  exit 1
fi
BASE="${BASE%/}"

REPO="ytpdre/ogk"
TAG="v1"
ASSET="ogk-assets-1.bin"
URL="$BASE/https://github.com/$REPO/releases/download/$TAG/$ASSET"

echo "检测目标: $URL"
echo

# 1) Range 请求
hdr=$(mktemp)
curl -sS -o /tmp/ogk_selftest_body.bin -D "$hdr" -H 'Range: bytes=0-1023' "$URL" -w '%{http_code}' > /tmp/ogk_selftest_code.txt
code=$(cat /tmp/ogk_selftest_code.txt)
size=$(wc -c < /tmp/ogk_selftest_body.bin)
cors=$(grep -i '^access-control-allow-origin:' "$hdr" | tr -d '\r' | awk '{print $2}')
crange=$(grep -i '^content-range:' "$hdr" | tr -d '\r')

echo "状态码        : $code   $([ "$code" = "206" ] && echo OK || echo FAIL)"
echo "返回字节数    : $size   $([ "$size" = "1024" ] && echo OK || echo FAIL)"
echo "CORS 头       : ${cors:-<缺失>}   $([ "$cors" = "*" ] && echo OK || echo FAIL)"
echo "content-range : ${crange:-<缺失>}   $([ -n "$crange" ] && echo OK || echo FAIL)"
echo

# 2) 白名单外仓库
code2=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/https://github.com/torvalds/linux/archive/refs/heads/master.tar.gz")
echo "白名单外仓库  : $code2   $([ "$code2" = "403" ] && echo OK || echo 'FAIL(应 403)')"
echo

rm -f "$hdr" /tmp/ogk_selftest_body.bin /tmp/ogk_selftest_code.txt
if [ "$code" = "206" ] && [ "$size" = "1024" ] && [ "$cors" = "*" ] && [ -n "$crange" ] && [ "$code2" = "403" ]; then
  echo "结论: 全部通过，可写入 globalThis.__OGK_SELF__"
  exit 0
else
  echo "结论: 存在未通过项，先排查再启用"
  exit 2
fi
