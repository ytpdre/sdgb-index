# 研究记录

## 1. 取回链的三种形态

| 形态 | 原理 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| 公共 gh-proxy | `https://<proxy>/https://github.com/<o>/<r>/releases/download/<tag>/<asset>` | 零成本、可用站点多 | 断流、限速、随时失效、部分站无 CORS | 现状方案，保留为降级备用 |
| 自建 Cloudflare Workers gh-proxy | 同上，域名自持 | 稳定、可缓存、可白名单、可控日志 | 需 Cloudflare 账号；免费额度每日 10 万请求 | 推荐作为第一优先级 |
| IPFS | 分片内容寻址，经公共网关按 CID 取 | 与原站、GitHub 完全解耦 | 网关速度不稳、pin 需自有节点或服务 | 作为第三路径，不替代 Release |

补充事实：GitHub 单 Release 附件 2 GB 上限、GitHub Actions 单作业 6 小时上限，决定了 8.6 GB 资源必须切片；Azure 出口 IP 段会被部分站点封锁，抓取阶段应避免依赖单一出口。

## 2. 公共代理实测结论（复用于 `ACC` 配置）

对同一 Release 分片发 `Range: bytes=0-1023`，同时检查状态码、字节数与 `access-control-allow-origin`：

| 站点 | 结果 |
| --- | --- |
| `gh.acmsz.top` | 206 / 1024 / `*` ✅ |
| `gh-proxy.com` | 206 / 1024 / `*` ✅ |
| `gh.monlor.com` | 206 / 1024 / `*` ✅ |
| `gh.jsdelivr.fyi` | 206 / 1024 / `*` ✅ |
| `github.fxxk.dedyn.io` | 206 / 1024 / `*` ✅ |
| `v6.gh-proxy.com` | 206 / 1024 / `*` ✅ |
| `cdn.gh-proxy.com` | 206 / 1024 / `*` ✅ |
| `ghproxy.net` | 对 Release 不返回有效 Range ❌ |
| `gh-proxy.net` | 对 Release 不返回 206，曾返回 550 字节 BADJSON ❌ |

结论：社区清单只能作为候选池，必须逐站实测；`ACC` 只允许上表 ✅ 项。公共代理健康度会漂移，`ACC` 需定期重测。

## 3. 通用离线化工具对 Unity WebGL 的适配性

| 工具 | 资源发现方式 | 对 catalogue 驱动的 WebGL 站 |
| --- | --- | --- |
| `wget --mirror` / `HTTrack` | 链接发现，不执行 JS | 系统性漏抓 `Build/*.data.br` 等运行时资源 |
| `ArchiveBox`（WARC） | 链接发现 + 单页快照 | 可留存“当时页面”，不能还原完整资源集 |
| `SingleFile` / `monolith` | 单页内联 | 只适合静态文档 |
| `Crawl4AI` / `Crawlee` / `Scrapy+playwright` | 浏览器渲染后抓 | 可用但需自建资源清单与去重逻辑 |
| `PlatoMml/HtmlGameDownloader` | 静态解析（含 JS 拼接还原）+ 路径镜像 + 运行时懒补漏 | 与本项目思路最接近，三层结构值得借鉴 |

结论：本项目瓶颈不在“抓页面”，而在超大资源的托管与 Range 回填；因此主线仍是“清单驱动抓取 + 分片托管 + 运行时回源”。

## 4. 增量索引设计的取舍

| 方案 | 代价 | 风险 |
| --- | --- | --- |
| 重打主分片 | 需重新上传 14.3 GB 量级分片 | 上传窗口长、易中断、生成新 sha256 清单 |
| 追加第 9、10… 个主分片 | 索引 `sizes` 表全量重写 | 与既有 8 分片逻辑混杂 |
| **独立 `asset-index.extra.json` + `ogk-extra-N.bin`** | 多一次索引请求（约数百字节） | 需要把增量分片下标并入主分片表（已修） |

选择独立增量索引：改动面最小，可反复追加，不动已有 8 个分片与其校验值。

## 5. 验收存证

- 单轮 HAR/WARC 的价值：证明“这一次加载到底请求了什么、命中了哪个镜像站”，可复现、可对比。
- 现实约束：镜像站首屏会拉起上万资源，CDP 全量事件与响应体会把采集端拖死；因此分两级：
  - `capture_lite.py`：请求清单 + 状态码 + 域名分布 + 失败项（稳定，作为常规证据）；
  - `capture_har_warc.py`：完整 HAR/WARC（含响应体记录规则），仅用于小范围定点取证。
- 判定原则：镜像站与原站同轮对比 error/warning 逐条一致、404 与未捕获异常为 0；单轮异常不足以定性，需 2–3 轮。
