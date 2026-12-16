/* sdgb-index/network 多镜像交叉兜底 Service Worker */
const VER = 'net-v2';
const CACHE = VER + '::assets';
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
function avatarFallback(req) {
  return fetch(req).catch(function () {
    return new Response(AVATAR_FALLBACK, { status: 200, headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=86400'
    }});
  });
}

const ASSET_RE = /\.(css|js|mjs|png|jpe?g|gif|webp|svg|ico|bmp|avif|woff2?|ttf|otf|eot|mp3|mp4|webm|ogg|wav|wasm|json)$/i;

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
  // 前两个并行竞速，其余随后补齐
  const first = await Promise.any ? Promise.any(rs.slice(0, 2)).catch(() => null) : rs[0];
  if (first) return first;
  for (let i = 2; i < rs.length; i++) {
    const r = await rs[i];
    if (r) return r;
  }
  return null;
}

self.addEventListener('install', e => { self.skipWaiting(); });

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
  if (rel.startsWith('_net/')) return;
  if (rel.indexOf('action/') === 0) {
    e.respondWith(new Response('{"code":0,"msg":"offline mirror","data":[]}', { status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' } }));
    return;
  }
  if (!ASSET_RE.test(rel)) return;          // HTML/XML 由 Pages 直供
  if (req.headers.get('range')) return;     // Range 请求交回同源
  e.respondWith((async () => {
    try {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req.url, { ignoreVary: true });
      if (hit) return hit;
      const r = await fromMirrors(rel);
      if (r) {
        try {
          const body = await r.clone().arrayBuffer();
          const h = new Headers(r.headers);
          h.set('access-control-allow-origin', '*');
          await cache.put(req.url, new Response(body, { status: 200, statusText: 'OK', headers: h }));
        } catch (_) {}
        return r;
      }
    } catch (_) {}
    try { return await fetch(req); } catch (err) { return new Response('', { status: 504 }); }
  })());
});
