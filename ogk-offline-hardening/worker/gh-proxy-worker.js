/**
 * ogk-gh-proxy —— 自建 Cloudflare Worker 版 GitHub 加速代理
 *
 * 作用：替代不可控的公共 gh-proxy，作为 ONGEKI 镜像站资源分片的第一优先级取回路径。
 * 形态：https://<你的worker域名>/https://github.com/<owner>/<repo>/releases/download/<tag>/<asset>
 *       https://<你的worker域名>/https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>
 *
 * 关键点（对齐 player-assets.mjs 的取回要求）：
 *  - 必须透传 Range，并返回 206 + content-range，否则分片 Range 读取会失败
 *  - 必须带 Access-Control-Allow-Origin: * 且暴露 content-range/content-length，否则浏览器拿不到
 *  - 上游 302 到 objects.githubusercontent.com 时必须保持 Range 头（fetch redirect: follow 默认保留）
 *
 * 环境变量（wrangler.toml [vars]）：
 *  ALLOW     逗号分隔的 owner/repo 白名单，如 "ytpdre/ogk,ytpdre/ogk-p-a-g-e-s"
 *  CACHE_TTL 边缘缓存秒数，默认 86400
 */

const UPSTREAM_OK = [
  'github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'codeload.github.com',
];

export default {
  async fetch(request, env, ctx) {
    const ttl = parseInt(env.CACHE_TTL || '86400', 10);
    const allow = (env.ALLOW || '').split(',').map(s => s.trim()).filter(Boolean);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return json({ error: 'method not allowed' }, 405);
    }

    const target = parseTarget(request.url);
    if (!target) return json({ error: 'bad target, use /https://github.com/<owner>/<repo>/...' }, 400);
    if (!UPSTREAM_OK.includes(target.host)) return json({ error: 'host not allowed: ' + target.host }, 403);

    const repo = repoOf(target);
    if (allow.length && repo && !allow.includes(repo)) {
      return json({ error: 'repo not in allowlist: ' + repo }, 403);
    }

    // Range 请求必须参与缓存键，否则 206 与 200 会互相污染。
    const range = request.headers.get('range') || '';
    const cacheKey = new Request(target.href + (range ? '#r=' + range : ''), { method: 'GET' });
    const cache = caches.default;

    if (!range) {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const h = new Headers(hit.headers);
        applyCors(h, request);
        h.set('x-ogk-cache', 'HIT');
        return new Response(hit.body, { status: hit.status, headers: h });
      }
    }

    const upstreamHeaders = new Headers();
    upstreamHeaders.set('user-agent', 'ogk-gh-proxy');
    if (range) upstreamHeaders.set('range', range);
    if (request.headers.get('if-none-match')) upstreamHeaders.set('if-none-match', request.headers.get('if-none-match'));

    let up;
    try {
      up = await fetch(target.href, {
        method: request.method,
        headers: upstreamHeaders,
        redirect: 'follow',
        cf: { cacheTtl: ttl, cacheEverything: true },
      });
    } catch (e) {
      return json({ error: 'upstream fetch failed: ' + e.message }, 502);
    }

    const out = new Headers();
    // 只保留与内容长度、类型、校验、范围相关的头，回源头一律不放大。
    for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const v = up.headers.get(k);
      if (v) out.set(k, v);
    }
    if (!out.has('accept-ranges')) out.set('accept-ranges', 'bytes');
    if (!out.has('content-type')) out.set('content-type', 'application/octet-stream');
    out.set('x-ogk-cache', range ? 'BYPASS' : 'MISS');
    applyCors(out, request);

    const resp = new Response(up.body, { status: up.status, statusText: up.statusText, headers: out });

    // 只缓存完整 200 响应，206 不入缓存。
    if (!range && up.status === 200 && ttl > 0) {
      const toCache = resp.clone();
      ctx.waitUntil(cache.put(cacheKey, toCache).catch(() => {}));
    }
    return resp;
  }
};

function parseTarget(reqUrl) {
  // 兼容三种写法：
  //   /https://github.com/...        （gh-proxy 标准形态）
  //   /github.com/...                （省略协议）
  //   ?q=https://github.com/...      （查询参数形态）
  try {
    const u = new URL(reqUrl);
    let raw = decodeURIComponent(u.pathname);
    if (raw.startsWith('/')) raw = raw.slice(1);
    const q = u.searchParams.get('q');
    if (!raw && q) raw = q;
    if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
    const t = new URL(raw);
    return t;
  } catch (e) {
    return null;
  }
}

function repoOf(t) {
  const m = t.pathname.match(/^\/([^/]+)\/([^/]+)/);
  return m ? m[1] + '/' + m[2] : '';
}

function corsHeaders(request) {
  const h = new Headers();
  applyCors(h, request);
  h.set('access-control-allow-methods', 'GET,HEAD,OPTIONS');
  h.set('access-control-allow-headers', 'range,if-none-match,if-range,content-type');
  h.set('access-control-max-age', '86400');
  return h;
}

function applyCors(h, request) {
  h.set('access-control-allow-origin', '*');
  h.set('access-control-expose-headers', 'content-length,content-range,accept-ranges,etag,x-ogk-cache');
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' },
  });
}
