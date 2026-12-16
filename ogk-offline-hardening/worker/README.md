# 自建 gh-proxy Worker 部署准备包

目标：把「依赖公共 gh-proxy 加速站」换成「自己的加速站」，公共站点降级为备用。
这是上一轮建议清单里的第一优先级。

## 文件

- `gh-proxy-worker.js` —— Worker 主体，已按 `player-assets.mjs` 的取回要求实现（Range 透传、206、CORS、白名单、边缘缓存）
- `wrangler.toml` —— 部署配置（含 `ALLOW` 白名单与缓存 TTL）

## 部署步骤（需要你在 Cloudflare 侧操作，约 5 分钟）

```bash
# 1. 安装并登录 wrangler（首次）
npm i -g wrangler
wrangler login

# 2. 在 worker/ 目录下部署
cd worker
wrangler deploy

# 3. 得到形如 https://ogk-gh-proxy.<你的子域>.workers.dev 的域名
```

部署完成后把该域名发我，我会：
1. 用 `selftest.sh` 做 Range 与 CORS 逐项自检；
2. 把域名写入站点引导脚本 `globalThis.__OGK_SELF__`，让它成为第一优先级；
3. 保留现有 7 个公共代理为降级备用，不回退功能。

## 自检标准（三条都过才算可用）

| 检查项 | 期望 |
|---|---|
| `Range: bytes=0-1023` 请求 Release 分片 | 状态 206、字节数 1024、`access-control-allow-origin: *` |
| 带 `content-range` 响应头 | 存在且形如 `bytes 0-1023/<总长>` |
| 白名单外仓库 | 返回 403，不代理任意 GitHub 内容 |

## 注意

- Worker 免费额度每天 10 万请求，10 GB 级分片读取建议只作为第一优先级、不做唯一入口；公共代理与直连 GitHub 仍需保留在三层兜底里。
- `ALLOW` 至少包含 `ytpdre/ogk`（分片 Release）与 `ytpdre/ogk-p-a-g-e-s`（索引与前端资源），否则会被 403 拦掉。
- 该 Worker 只是取回通道，不改变分片落点；关站风险下仍需要 IPFS 作为第三条路径（见 `tools/ipfs_pin_plan.py`）。
