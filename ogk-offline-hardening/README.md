# ONGEKI WEB 镜像脱主站加固包（ogk-offline-hardening）

本目录是 `https://ytpdre.github.io/ogk-p-a-g-e-s/`（以下简称镜像站）在“主站即将关站”背景下的加固与运维资料全集：自建代理、增量补漏、IPFS 第三取回路径、验收存证工具，以及本轮全部研究、决策、自测与排障记录。

## 1. 当前线上状态（2026-12-16）

| 项目 | 值 |
| --- | --- |
| 镜像站 | `https://ytpdre.github.io/ogk-p-a-g-e-s/` |
| 页面仓库 | `ytpdre/ogk-p-a-g-e-s`（分支 `main`） |
| 资源仓库 | `ytpdre/ogk`，Release `v1` |
| 资源分片 | `ogk-assets-1.bin` … `ogk-assets-8.bin` |
| 资源索引 | `asset-index.json`，`v=2`，`files=13175`，`shards=8` |
| 生效传输层 | 站点根目录 `player-assets.mjs`（不是 `js/player-assets.mjs`） |
| 公共代理 | 7 个实测可用于 Release Range 的 gh-proxy，健康度动态排序 |
| 运行时外部依赖 | 仅 Pages + GitHub Release（不访问原站、不访问 OSS） |

## 2. 本目录内容

```
ogk-offline-hardening/
├── README.md                 本文件：总览与快速开始
├── PLAN.md                   加固目标、落地顺序与状态
├── RESEARCH.md               研究：代理生态、离线工具适配性、取回路径对比
├── DECISIONS.md              决策记录（含被否决方案）
├── SELFTEST.md               端到端自测报告（含真实输出与断言证据）
├── TROUBLESHOOTING.md        本轮 6 个坑与修复方式
├── ARTIFACTS.md              产物清单与 sha256
├── patch/
│   ├── player-assets.next.mjs  加固版传输层（相对线上版新增自建代理优先、增量索引、漏项收集）
│   └── player-assets.patch     与线上版的 unified diff
├── worker/
│   ├── gh-proxy-worker.js     自建 gh-proxy（Cloudflare Workers）
│   ├── wrangler.toml          部署配置（含 ALLOW 仓库白名单）
│   ├── selftest.sh            部署后自检：Range 206 / CORS / 白名单 403
│   └── README.md              部署步骤与验收标准
├── tools/
│   ├── build_patched_script.py 生成加固版传输层（锚点替换，可重复执行）
│   ├── build_extra_index.py    增量分片打包器（不重打主分片）
│   ├── collect_miss.js         浏览器端漏项收集脚本
│   ├── fetch_missing.py        漏项抓取器（并发 / 断点续传 / aria2 清单）
│   ├── ipfs_pin_plan.py        IPFS 第三路径准备（pin 计划 + 校验脚本）
│   ├── capture_lite.py         验收存证：请求清单 + 域名分布（CDP，轻量稳定）
│   └── capture_har_warc.py     验收存证：HAR + WARC（大站上未稳定，见已知限制）
└── selftest/
    ├── gen.py                  mock 站点生成（凑满 MIN_FILES=13175）
    ├── server2.py              支持 Range 与代理形态路径的本地 mock 服务器
    ├── test.html               主索引 / 增量索引 / 漏项 / Range 四项断言
    ├── test_self.html          同上，且强制走 __OGK_SELF__ 前缀
    └── run.sh                  一键复跑自测
```

## 3. 快速开始

### 3.1 启用自建代理（可选，但推荐）

1. 部署 Worker：见 `worker/README.md`（`wrangler login` → `wrangler deploy`）。
2. 自检：`bash worker/selftest.sh https://<worker-domain>`，须全部通过（Range 206、1024 字节、CORS `*`、白名单外仓库 403）。
3. 在页面 `index.html` 的 `head` 最前面注入一行（Worker 就绪前不要写死）：

```html
<script>globalThis.__OGK_SELF__ = 'https://<worker-domain>';</script>
```

注入后自建代理成为第一优先级，7 个公共代理自动降为降级备用，无需改动其他代码。

### 3.2 补漏（新发现资源时）

```bash
# 1) 收集漏项：在镜像站控制台加载 tools/collect_miss.js，正常游玩后执行
#    __ogkMissSave() 下载 miss.json
# 2) 抓取漏项文件到 pending/（保持站点相对路径）
python3 tools/fetch_missing.py miss.json --out pending --concurrency 6
# 3) 打包为增量分片（不重打主分片）
python3 tools/build_extra_index.py --pending pending --out dist \
  --release-base https://github.com/ytpdre/ogk/releases/download/v1/
# 4) 上传 dist/ogk-extra-*.bin 到同一 Release；
#    dist/asset-index.extra.json 提交到页面仓库根目录
```

运行时先查主索引，未命中再查 `asset-index.extra.json`，仍缺失才回退同源静态路径并记入 `__OGK_MISS__`。

### 3.3 复跑自测

```bash
bash selftest/run.sh            # 需要 /opt/chromium 或设置 CHROME 环境变量
```

预期输出见 `SELFTEST.md`，四项断言全部 PASS 才算加固生效。

## 4. 安全提醒

GitHub / AtomGit 令牌曾以明文出现在对话中，**应立即撤销并重新生成**。本目录所有脚本只从环境变量或本地 `ght.env` 读取令牌，任何文件都不含令牌值；推送日志可能回显带认证信息的 URL，注意脱敏。
