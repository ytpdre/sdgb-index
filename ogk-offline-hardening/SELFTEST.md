# 端到端自测报告（加固版传输层）

## 1. 为什么不用“语法检查 + 线上看效果”

线上站点 13,175 个资源、8 个分片，任何一次“改一行 → 上传 → 等首屏”的验证成本都在数分钟以上，且失败原因混杂（代理抖动、CDN 旧索引、GPU 软渲染慢）。因此本轮采用**本地 mock 站点 + 无头 Chromium 断言**的方式，把“索引命中 + 增量命中 + 漏项收集 + Range 206”四项在秒级内确定性地跑出来。

## 2. 测试装置

| 组件 | 作用 |
| --- | --- |
| `selftest/gen.py` | 生成 mock 站点：凑满 `MIN_FILES=13175` 的主索引、主分片 `ogk-assets-1.bin`、增量索引 `asset-index.extra.json` 与增量分片 `ogk-extra-1.bin`；分片头部写入可辨识标记 |
| `selftest/server2.py` | 本地 HTTP 服务，支持 `Range`、`206` 与代理形态路径（`/https://host/...`） |
| `selftest/test.html` | 加载 `player-assets.next.mjs`，依次断言四项 |
| `selftest/test_self.html` | 同上，但设置 `globalThis.__OGK_SELF__` 指向 mock 代理，验证 SELF 路径真实被请求 |
| `/opt/chromium` 无头模式 | 执行页面内断言，读取 `document.title` 与页面输出 |

可辨识标记：主分片 `OGKMAINHEADER000`、增量分片 `OGKEXTRAHEADER00`——只有真正按正确分片取到数据才会返回对应字串，因此能区分“读到了文件”与“读到了正确的文件”。

## 3. 断言项与结果

| # | 断言 | 期望 | 结果 |
| --- | --- | --- | --- |
| 1 | 主索引条目命中 | 返回主分片中的资源字节，`Content-Range` 兼容 | PASS |
| 2 | 增量索引条目命中 | 返回 `OGKEXTRAHEADER00` 起始字节（走 `ogk-extra-1.bin`） | PASS |
| 3 | 未命中条目 | 进入 `__OGK_MISS__`，不抛异常 | PASS |
| 4 | Range 语义 | 服务端返回 206，长度与请求区间一致 | PASS |

SELF 专项（`test_self.html`）：服务器 access log 显示实际请求落点为 `SELF→ogk-extra-1.bin`、`SELF→ogk-assets-1.bin`，证明 `__OGK_SELF__` 不是被忽略的摆设，而是真正排在 `ACC` 首位被优先请求。

## 4. 修复过程中被自测抓出的两个真实缺陷

1. **增量索引返回结构错误**：`extraIndex()` 返回了整个索引对象，调用方按 `files` 映射取值，导致所有增量条目都判为未命中。修复为返回 `extraFiles`。
2. **增量分片下标与主分片表撞车**：增量条目里的 `[0,0,300000]` 直接去查主 `shardNames[0]`，取到了主分片内容。修复：新增 `adoptExtra()`，把增量分片名与长度追加进主表后再切片。

这两处如果不做端到端自测，在线上只会表现为“补漏后仍然加载失败”，很难定位。

## 5. 已知限制

- mock 只验证**传输层逻辑**，不验证真实 GitHub Release 的 CORS 与代理抖动；线上仍需 `verify_prod2.mjs` 一类实测。
- Worker 未部署，`__OGK_SELF__` 在线上尚未启用；部署步骤见 `worker/README.md`。
- IPFS pin 未执行（环境无 kubo），仅有计划产物。
- 完整 HAR/WARC 在 1.3 万资源站上未稳定产出，验收证据目前以请求清单为主。

## 6. 复现

```bash
cd selftest && bash run.sh
# 或手动：
python3 gen.py --out ../temp/mock              # 生成 mock 站点
python3 server2.py --root ../temp/mock --port 8899 &
CHROME=/opt/chromium/chrome python3 ../tools/capture_lite.py \
  --url http://127.0.0.1:8899/selftest/test_self.html --out ../temp/selftest-evidence
```

判定：页面输出 `ALL_PASS` 且四项断言无 FAIL 即通过。
