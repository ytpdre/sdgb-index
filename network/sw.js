/* sdgb-index/network 多镜像兜底 Service Worker（同源优先） */
const VER = 'net-v8';
const CACHE = 'net-mirror::assets';
const MIRRORS = [
 "https://gh-proxy.com/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://gh.jsdelivr.fyi/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://github.fxxk.dedyn.io/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://v6.gh-proxy.com/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://ghproxy.imciel.com/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://ghps.cc/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://ghproxy.net/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://gh-proxy.org/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network/",
 "https://gcore.jsdelivr.net/gh/ytpdre/sdgb-index@main/network/",
 "https://testingcf.jsdelivr.net/gh/ytpdre/sdgb-index@main/network/",
 "https://fastly.jsdelivr.net/gh/ytpdre/sdgb-index@main/network/"
];
const AVATAR_HOSTS = ['cravatar.cn','secure.gravatar.com','q2.qlogo.cn','sns.qzone.qq.com','s2.ax1x.com'];
const AVATAR_FALLBACK = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="#d8dde3"/><circle cx="48" cy="36" r="17" fill="#eef1f4"/><path d="M18 88c5-17 15-25 30-25s25 8 30 25z" fill="#eef1f4"/></svg>';

const MIME = {
  js:'text/javascript; charset=utf-8', mjs:'text/javascript; charset=utf-8',
  css:'text/css; charset=utf-8', json:'application/json; charset=utf-8',
  html:'text/html; charset=utf-8', xml:'application/xml; charset=utf-8',
  svg:'image/svg+xml', woff2:'font/woff2', woff:'font/woff', ttf:'font/ttf',
  otf:'font/otf', eot:'application/vnd.ms-fontobject',
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif',
  webp:'image/webp', ico:'image/x-icon', bmp:'image/bmp', avif:'image/avif',
  mp3:'audio/mpeg', mp4:'video/mp4', webm:'video/webm', ogg:'audio/ogg',
  wav:'audio/wav', wasm:'application/wasm'
};
function mimeOf(rel) {
  const seg = rel.split('/').pop() || '';
  const i = seg.lastIndexOf('.');
  if (i < 0) return 'application/octet-stream';
  return MIME[seg.slice(i + 1).toLowerCase()] || 'application/octet-stream';
}

const ASSET_RE = /\.(css|js|mjs|png|jpe?g|gif|webp|svg|ico|bmp|avif|woff2?|ttf|otf|eot|mp3|mp4|webm|ogg|wav|wasm|json)$/i;


/* ---------- net-v8 页面兜底 ---------- */
const OFFLINE_HTML = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>离线镜像 · 页面暂不可用</title><style>body{font-family:system-ui,-apple-system,\"PingFang SC\",\"Microsoft YaHei\",sans-serif;background:#f5f6f7;color:#333;margin:0;padding:36px 22px;line-height:1.8}h1{font-size:19px;margin:0 0 14px}p{font-size:15px;color:#666;margin:0 0 10px}a{display:inline-block;margin-top:20px;padding:11px 22px;background:#4a90d9;color:#fff;border-radius:8px;text-decoration:none;font-size:15px}</style></head><body><h1>这个页面未存入离线镜像</h1><p>本站是 lemonno.xyz 的离线备份，仅包含归档时存在的页面与图片。</p><p>当前页面不在归档范围内，或网络暂时不可用。</p><a href=\"__HOME__\">返回首页</a></body></html>";

function offlinePage() {
  const home = new URL('index.html', self.registration.scope).href;
  return new Response(OFFLINE_HTML.replace('__HOME__', home), {
    status: 200, statusText: 'OK',
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
  });
}

function refreshInBackground(req, cache) {
  fetch(req).then(function (r) {
    if (r && r.ok) { cache.put(req, r.clone()).catch(function () {}); }
  }).catch(function () {});
}

function pageCandidates(rel) {
  const norm = String(rel || '').replace(/[?#].*$/, '');
  const out = [];
  const noSlash = norm.replace(/\/+$/, '');
  if (!/\.html?$/i.test(noSlash)) { out.push(noSlash + '/index.html'); }
  out.push(norm.slice(-1) === '/' ? norm + 'index.html' : norm);
  if (!/\.[a-z0-9]+$/i.test(noSlash)) { out.push(noSlash + '.html'); }
  out.push('index.html');
  return out.filter(function (v, i, a) { return v && a.indexOf(v) === i; });
}

async function mirrorPage(cands) {
  for (const c of cands.slice(0, 3)) {
    try {
      const r = await fromMirrors(c);
      if (!r) continue;
      const buf = await r.arrayBuffer();
      if (!buf || buf.byteLength < 200) continue;
      return new Response(buf, {
        status: 200, statusText: 'OK',
        headers: { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' }
      });
    } catch (_) {}
  }
  return null;
}

async function pageFallback(req, rel) {
  const scope = self.registration.scope;
  const cache = await caches.open(CACHE);
  const cands = pageCandidates(rel);

  // 1) 缓存优先：命中即秒开，同时在后台静默更新
  try {
    const direct = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
    if (direct) { refreshInBackground(req, cache); return direct; }
  } catch (_) {}
  for (const c of cands) {
    try {
      const hit = await cache.match(new URL(c, scope).href, { ignoreSearch: true, ignoreVary: true });
      if (hit) { refreshInBackground(req, cache); return hit; }
    } catch (_) {}
  }

  // 2) 网络：成功则写入缓存（按无 query 的规范 key 存）
  let netRes = null;
  try {
    netRes = await fetch(req);
    if (netRes && netRes.ok) {
      try { await cache.put(new URL(cands[1] || cands[0], scope).href, netRes.clone()); } catch (_) {}
      return netRes;
    }
  } catch (_) {}

  // 3) 镜像兜底（同源 404 / 5xx / 网络异常）
  const m = await mirrorPage(cands);
  if (m) {
    try { await cache.put(new URL(cands[1] || cands[0], scope).href, m.clone()); } catch (_) {}
    return m;
  }

  // 4) 首页兜底，最后才是中文离线提示页
  try {
    const idx = await cache.match(new URL('index.html', scope).href, { ignoreSearch: true });
    if (idx) return idx;
  } catch (_) {}

  if (netRes && netRes.status !== 404 && netRes.status < 500) return netRes;
  return offlinePage();
}
/* ---------- net-v8 结束 ---------- */

function enc(p) { return p.split('/').map(encodeURIComponent).join('/'); }

async function raceOne(m, rel) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch(m + enc(rel), { mode: 'cors', credentials: 'omit', signal: ctl.signal });
    if (!r || !r.ok) throw new Error('bad ' + (r && r.status));
    return r;
  } finally { clearTimeout(t); }
}

async function fromMirrors(rel) {
  const rs = MIRRORS.map(m => raceOne(m, rel).catch(() => null));
  let first = null;
  try { first = await Promise.any(rs.slice(0, 2)); } catch (_) { first = null; }
  if (first) return first;
  for (let i = 2; i < rs.length; i++) {
    const r = await rs[i];
    if (r) return r;
  }
  return null;
}

function avatarFallback(req) {
  return fetch(req).catch(function () {
    return new Response(AVATAR_FALLBACK, { status: 200, headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=86400'
    }});
  });
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    try {
      const base = self.registration.scope;
      const cache = await caches.open(CACHE);
      const list = [];
      for (const f of ['_net/pages.json', '_net/precache.json']) {
        try {
          const r = await fetch(base + f, { cache: 'no-store' });
          if (!r.ok) continue;
          const arr = await r.json();
          for (const x of arr) list.push(x);
        } catch (_) {}
      }
      const q = list.slice();
      const w = async () => { while (q.length) { const rel = q.shift(); try { const u = base + rel; if (await cache.match(u)) continue; const res = await fetch(u); if (res && res.ok) await cache.put(u, res); } catch (_) {} } };
      await Promise.all([w(), w(), w()]);
    } catch (_) {}
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (_) { return; }

  if (url.origin !== self.location.origin) {
    if (AVATAR_HOSTS.indexOf(url.hostname) >= 0 && req.destination === 'image') {
      e.respondWith(avatarFallback(req));
    }
    return;
  }

  const scope = self.registration.scope;
  if (!req.url.startsWith(scope)) return;
  let rel = decodeURIComponent(req.url.slice(scope.length).split('?')[0].split('#')[0]);
  if (!rel) rel = 'index.html';
  if (/^_net\/(sw|sw\.min|pages\.json)/.test(rel)) return;

  // 静态站不存在的 PHP 接口：直接给空结果，避免 404 与加载卡顿
  if (rel.indexOf('action/') === 0) {
    const emptyRel = /content-get/.test(rel) ? '{"refer_list":[],"used_list":[]}' : '{"code":0,"msg":"offline mirror","data":[]}';
    e.respondWith(new Response(emptyRel, { status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' } }));
    return;
  }

  // 兼容旧缓存页面残留的 archives/action/content-get 相对路径请求
  if (/action\/content-get/.test(rel)) {
    e.respondWith(new Response('{"refer_list":[],"used_list":[]}', { status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' } }));
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith(pageFallback(req, rel));
    return;
  }

  if (req.headers.get('range')) return;     // Range 请求交回同源
  if (!ASSET_RE.test(rel) || /\.(html?|xml)$/i.test(rel)) {
    e.respondWith(pageFallback(req, rel));  // HTML/XML 走页面兜底，不再透传 Pages 404
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const hit = await cache.match(req, { ignoreVary: true });
      if (hit) return hit;
    } catch (_) {}

    // 1) 同源优先：Pages 正常时永远走 Pages
    try {
      const same = await fetch(req);
      if (same && same.ok) {
        try { await cache.put(req, same.clone()); } catch (_) {}
        return same;
      }
    } catch (_) {}

    // 2) 同源失败才启用镜像，并强制修正 content-type
    try {
      const r = await fromMirrors(rel);
      if (r) {
        const buf = await r.arrayBuffer();
        const headers = new Headers();
        headers.set('content-type', mimeOf(rel));
        headers.set('access-control-allow-origin', '*');
        headers.set('cache-control', 'public, max-age=604800');
        const res = new Response(buf, { status: 200, statusText: 'OK', headers: headers });
        try { await cache.put(req, res.clone()); } catch (_) {}
        return res;
      }
    } catch (_) {}

    return new Response('', { status: 504 });
  })());
});
