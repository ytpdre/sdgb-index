# 排障记录

## 坑 1：增量索引全部判为“未命中”

- 现象：mock 自测中主索引命中正常，任何落在 `asset-index.extra.json` 的资源都走“未命中”分支。
- 原因：`extraIndex()` 直接把整个索引对象返回，调用处按 `files` 映射遍历取值，取到 `undefined`。
- 修复：`extraIndex()` 返回 `extra.files`（即 `extraFiles`），调用方逻辑不变。
- 教训：新增数据结构时先约定“返回的是映射还是容器”，端到端断言必须覆盖增量分支。

## 坑 2：命中增量条目但内容来自主分片

- 现象：增量资源能取到数据，但首字节是 `OGKMAINHEADER000` 而非预期的 `OGKEXTRAHEADER00`。
- 原因：增量条目形如 `[0, 0, 300000]`，代码直接用它索引主 `shardNames`，撞上了 `ogk-assets-1.bin`。
- 修复：新增 `adoptExtra()`，把增量分片名、长度追加进主 `shardNames`/`shardSizes`，再交给 `slice()`。
- 教训：多套分片命名空间必须显式合并，不能靠“下标看起来不冲突”。

## 坑 3：CDP 连不上 Chromium，WebSocket 403

- 现象：`capture_har_warc.py` 启动 Chromium 后报 `Handshake status 403 Forbidden`。
- 原因：Chromium 自 111 起要求 `--remote-allow-origins`，否则拒绝来自本地 Origin 的调试连接。
- 修复：启动参数增加 `--remote-allow-origins=*`。
- 教训：调试端口可用 ≠ DevTools WebSocket 可用，两者要分开验证。

## 坑 4：1.3 万资源站点把采集器拖死

- 现象：完整 HAR/WARC 抓取在线上大站启动后长时间无进展（事件量级 10^5，含响应体记录）。
- 原因：监听全部 CDP Network 事件并记录响应体，单线程处理不过来。
- 修复：只保留 `Network.requestWillBeSent`、`Network.responseReceived`、`Network.loadingFailed` 等必要事件；另写 `capture_lite.py` 走轻量路径（请求清单 + 状态 + 域名分布）。
- 状态：lite 路径可用；完整 WARC 在大站上仍未稳定，**不作为已完成证据**。小范围定点取证（单曲、单场景）仍可用 HAR/WARC 版本。

## 坑 5：`rm -rf` 被安全策略拦截

- 现象：清理 mock 目录的脚本中途失败。
- 原因：运行环境的删除保护直接拦截 `rm -rf`。
- 修复：改用 `smbclient`/`shutil.rmtree` 之外的显式路径删除，或在生成脚本里用“新建目录 + 覆盖写”避免删除；自测目录统一放在 `temp/` 下，任务结束不清理。
- 教训：自动化脚本里不要依赖破坏性命令，运行环境未必允许。

## 坑 6：`verify_prod2.mjs` 抓到 404 页面

- 现象：核验线上传输层时，抓到的脚本内容明显不是传输层（404 页面）。
- 原因：真实生效文件是站点根目录 `player-assets.mjs`，`js/player-assets.mjs` 返回 404。
- 修复：核验前先确认脚本真实 URL；抓到 404 先排查路径，不要判定“功能未启用”。
- 教训：镜像站的资源路径改写过后，旧路径可能仍被文档引用，需以线上实测为准。

## 附：替换主分片后的必做动作

1. 重新生成 `asset-index.json`（`v`、`files`、`shards`、`sizes` 全量更新）。
2. 更新 `SHA256SUMS-v1.txt`。
3. 对 jsDelivr 上 `asset-index.json` 执行 purge。
4. 跑 `verify_prod2.mjs` 确认索引版本、资源检查、卡面 Range 均 OK。

遗漏任一步都会出现“玩家拿旧索引、新分片对不上”的错位下载。
