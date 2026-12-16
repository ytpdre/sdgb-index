# 加固计划与状态

## 1. 背景

原站（`ongeki-web.nameless.ac.cn`）站长声明三天后关站，镜像站必须在运行时完全脱离原站与 OSS。基础镜像已完成：13,175 个资源、8 个 Release 分片、7 个 gh-proxy 兜底、卡面资源补全。剩余风险集中在三处：

1. 取回链完全依赖公共 gh-proxy，第三方可用性不可控；
2. 索引之外的资源（新版本文件、被漏抓的资源）会让玩家看到“选曲图片暂时无法加载”一类错误；
3. 只有“能加载”的验证，没有可复现的验收证据。

## 2. 四项目标

| # | 目标 | 交付物 | 状态 |
| --- | --- | --- | --- |
| 1 | 自建 gh-proxy，成为第一优先级 | `worker/`（Worker 脚本 + wrangler 配置 + 自检脚本） | 脚本完成并自检脚本可用；Worker 未部署（需用户 Cloudflare 账号） |
| 2 | 增量补漏，不重打主分片 | `tools/build_extra_index.py`、`tools/collect_miss.js`、`tools/fetch_missing.py` + 传输层增量索引支持 | 完成并端到端自测通过 |
| 3 | 第三条取回路径 | `tools/ipfs_pin_plan.py`（pin 计划 / add.sh / verify.sh） | 计划生成器完成；实际 pin 未执行（环境无 kubo） |
| 4 | 验收存证 | `tools/capture_lite.py`（请求清单）、`tools/capture_har_warc.py`（HAR/WARC） | lite 版可跑；完整 HAR/WARC 在大站上未稳定，见已知限制 |

## 3. 落地顺序（建议）

1. **先在页面注入 Worker 域名**：成本最低、收益最直接，替代不可控公共代理。
2. **再启用增量索引**：把 `asset-index.extra.json` 提交到页面仓库根目录，且 `player-assets.next.mjs` 上线。即使 extra 为空，代码路径也已就绪。
3. **收集一轮真实漏项**：让 1–2 名玩家按 `collect_miss.js` 采集，跑 `fetch_missing.py` + `build_extra_index.py` 补齐。
4. **IPFS pin**：在任意有 kubo 的机器上执行 `ipfs_pin_plan.py` 生成的 `add.sh`，把 8 个分片 pin 住，拿到 CID 后再决定是否写入传输层的第三优先级。
5. **存证归档**：每轮验收用 `capture_lite.py` 出 `summary.json` + `requests.tsv`，与 `SELFTEST.md` 同格式追加。

## 4. 变更影响面

| 变更 | 是否需要改页面 | 是否需要改 Release | 回滚方式 |
| --- | --- | --- | --- |
| 注入 `__OGK_SELF__` | 是（一行） | 否 | 删除该行 |
| 启用增量索引 | 上传 `player-assets.next.mjs` + `asset-index.extra.json` | 新增 `ogk-extra-*.bin` | 换回旧 `player-assets.mjs` |
| 追加主分片 | 否 | 是（同步索引与 sha256 清单） | 见容器文档 TROUBLESHOOTING |

## 5. 约束

- 传输层任何改动都必须保持“原站零依赖”：不得引入 `nameless.ac.cn`、`aliyuncs.com` 运行时 URL。
- 索引替换必须同步 `MIN_FILES` 与 jsDelivr purge，否则 CDN 会继续返回旧索引。
- 公共代理只允许纳入实测对 Release 返回 206 且带 CORS 的站点。
