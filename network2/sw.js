/* naominet.dev 完全离线镜像 · Service Worker
 * 策略：AtomGit 内容源优先(主源) -> GitHub Pages 同源兜底 -> Cache Storage -> 中文兜底页
 * 版本：20261221a
 */
'use strict';

var VERSION = '20261221a';
var SCOPE = self.registration.scope;              // https://<host>/<base>/network2/
var SCOPE_PATH = new URL(SCOPE).pathname;         // /<base>/network2/
var CACHE = 'nmn2-atom-' + VERSION;
var ATOM_API = 'https://api.atomgit.com/api/v5/repos/aztcd/Music-game-collection/contents/arcade/sega/gekichumai/maimai/blog/';
var ATOM_BLOB = 'https://raw.atomgit.com/aztcd/Music-game-collection/blobs/';
var GH_PROXY = [
  'https://gh-proxy.com/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network2/',
  'https://ghfast.top/https://raw.githubusercontent.com/ytpdre/sdgb-index/main/network2/'
];
var ATOM_MAX = 900 * 1024;        // Contents API 单文件走 base64 的上限
var T_ATOM = 4000;                // AtomGit 单请求超时
var T_SAME = 9000;                // 同源 GitHub Pages 超时

/* 构建期内联的文件表：rel -> [size, ctype] */
var FILES = {"index.html":[10548,"text/html; charset=utf-8"],"signature.js":[1865,"application/javascript; charset=utf-8"],"styles.css":[15068,"text/css; charset=utf-8"],"avatar.png":[122937,"image/png"],"motion.js":[1311,"application/javascript; charset=utf-8"],"profile.js":[2251,"application/javascript; charset=utf-8"],"identity.css":[3704,"text/css; charset=utf-8"],"feed.xml":[2819,"application/xml; charset=utf-8"],"theme.js":[1154,"application/javascript; charset=utf-8"],"blog.css":[20577,"text/css; charset=utf-8"],"search.js":[2189,"application/javascript; charset=utf-8"],"gallery.js":[1675,"application/javascript; charset=utf-8"],"giscus.js":[2496,"application/javascript; charset=utf-8"],"atom-first.js":[2409,"application/javascript; charset=utf-8"],"blog/index.html":[11804,"text/html; charset=utf-8"],"blog/how-to-reverse-sdgb-in-5-minutes/index.html":[17862,"text/html; charset=utf-8"],"blog/sense/index.html":[11004,"text/html; charset=utf-8"],"blog/hello-world/index.html":[5917,"text/html; charset=utf-8"],"blog/18bd/index.html":[10357,"text/html; charset=utf-8"],"blog/sdgb/index.html":[22542,"text/html; charset=utf-8"],"blog/%E9%9A%8F%E7%AC%94/index.html":[7110,"text/html; charset=utf-8"],"blog/zkm/index.html":[20657,"text/html; charset=utf-8"],"images/index.html":[19714,"text/html; charset=utf-8"],"images/f8fq.png":[2010173,"image/png"],"images/wumengxiaotuanti.png":[670895,"image/png"],"images/ZkmCracked.png":[43373,"image/png"],"images/%E5%B0%8F%E5%9B%A2%E4%BD%93.png":[130524,"image/png"],"images/end.png":[920080,"image/png"],"images/ZkmTry.png":[141060,"image/png"],"images/18.png":[1280579,"image/png"],"images/ZkmMail.png":[118186,"image/png"],"images/ZkmWeb.png":[295480,"image/png"],"images/ZkmDefault.png":[61365,"image/png"],"retro/index.html":[13599,"text/html; charset=utf-8"],"retro/retro.css":[11009,"text/css; charset=utf-8"],"retro/launcher.js":[1558,"application/javascript; charset=utf-8"],"retro/player.js":[8331,"application/javascript; charset=utf-8"],"retro/dosbox.js":[9497,"application/javascript; charset=utf-8"],"retro/engines.js":[4668,"application/javascript; charset=utf-8"],"retro/cheats.js":[3807,"application/javascript; charset=utf-8"],"retro/games/freedoom-license.txt":[1614,"text/plain; charset=utf-8"],"retro/games/boom-source.zip":[995971,"application/zip"],"retro/games/bloom.jsdos":[8949,"application/zip"],"retro/games/freedoom.jsdos":[10700524,"application/zip"],"retro/games/orchard.nes":[24592,"application/octet-stream"],"retro/games/solar.jsdos":[6611,"application/zip"],"retro/games/starfall.nes":[24592,"application/octet-stream"],"retro/vendor/emulators.txt":[18092,"text/plain; charset=utf-8"],"retro/vendor/jsnes.txt":[10758,"text/plain; charset=utf-8"],"retro/vendor/jsnes.js":[149608,"application/javascript; charset=utf-8"],"retro/vendor/emulators.js":[90841,"application/javascript; charset=utf-8"],"retro/vendor/wdosbox.wasm":[1459535,"application/wasm"],"retro/vendor/wdosbox.js":[114763,"application/javascript; charset=utf-8"],"art/orbit.svg":[3030,"image/svg+xml"],"art/characters.svg":[4853,"image/svg+xml"],"art/yomogi-signature.woff2":[38020,"font/woff2"],"art/dm-sans.woff2":[62724,"font/woff2"],"art/nova.svg":[1700,"image/svg+xml"],"art/guides.svg":[1741,"image/svg+xml"],"art/notes/chat.svg":[539,"image/svg+xml"],"art/notes/layers.svg":[496,"image/svg+xml"],"art/notes/terminal.svg":[576,"image/svg+xml"],"art/notes/pencil.svg":[750,"image/svg+xml"]};

var MIME = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8', mjs: 'application/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8',
  wasm: 'application/wasm', zip: 'application/zip', jsdos: 'application/zip',
  nes: 'application/octet-stream', bin: 'application/octet-stream'
};

function mimeOf(rel) {
  var t = FILES[rel];
  if (t && t[1]) return t[1];
  var ext = (rel.split('.').pop() || '').toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

var FALLBACK = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1"><title>正在取回内容</title>' +
  '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
  'background:#000;color:#e8e8e8;font:15px/1.7 system-ui,-apple-system,"PingFang SC",sans-serif}' +
  '.b{max-width:34em;padding:2em;text-align:center}h1{font-size:1.1em;font-weight:600;margin:0 0 .9em}' +
  'p{margin:.4em 0;color:#9a9a9a}button{margin-top:1.6em;padding:.6em 1.4em;border:1px solid #444;' +
  'border-radius:8px;background:#111;color:#e8e8e8;font-size:.95em}a{color:#8ab4f8}</style></head>' +
  '<body><div class="b"><h1>内容暂时取回失败</h1>' +
  '<p>AtomGit 主源与 GitHub 兜底均未返回该页面。</p>' +
  '<p id="p"></p><button onclick="location.reload()">重新加载</button>' +
  '<p><a href="' + SCOPE_PATH + '">返回首页</a></p></div>' +
  '<script>document.getElementById("p").textContent=location.pathname</script></body></html>';

/* ---------- 并发闸门：AtomGit 匿名限流保护 ---------- */
var gate = { active: 0, queue: [], max: 6 };
function acquire() {
  if (gate.active < gate.max) { gate.active++; return Promise.resolve(); }
  return new Promise(function (res) { gate.queue.push(res); });
}
function release() {
  gate.active--;
  var next = gate.queue.shift();
  if (next) { gate.active++; next(); }
}

function timeoutFetch(url, opts, ms) {
  var ctl = new AbortController();
  var tid = setTimeout(function () { ctl.abort(); }, ms);
  return fetch(url, Object.assign({}, opts || {}, { signal: ctl.signal }))
    .then(function (r) { clearTimeout(tid); return r; },
      function (e) { clearTimeout(tid); throw e; });
}

function encPath(rel) {
  return rel.split('/').map(encodeURIComponent).join('/');
}

/* ---------- AtomGit Contents API ---------- */
function fetchAtom(rel) {
  var size = (FILES[rel] && FILES[rel][0]) || 0;
  if (size > ATOM_MAX) return Promise.resolve(null);
  return acquire().then(function () {
    return timeoutFetch(ATOM_API + encPath(rel) + '?ref=main', {
      headers: { 'Accept': 'application/vnd.github+json' },
      cache: 'no-store'
    }, T_ATOM);
  }).then(function (r) {
    release();
    if (!r.ok) return null;
    return r.json();
  }).then(function (j) {
    if (!j || !j.content || (j.encoding && j.encoding !== 'base64')) return null;
    var raw = atob(String(j.content).replace(/\s+/g, ''));
    var buf = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': mimeOf(rel),
        'Content-Length': String(buf.length),
        'Cache-Control': 'public, max-age=172800',
        'X-NMN-Source': 'atomgit-contents',
        'X-NMN-Path': rel
      }
    });
  }).catch(function () { try { release(); } catch (e) {} return null; });
}

/* 大文件走 AtomGit blob（无 CORS 时自动失败，回落同源） */
function fetchAtomBlob(rel) {
  var rec = FILES[rel];
  var sha = rec && rec[2];
  if (!sha) return Promise.resolve(null);
  return timeoutFetch(ATOM_BLOB + sha + '/' + encPath(rel), {}, T_ATOM)
    .then(function (r) {
      if (!r.ok) return null;
      return r.arrayBuffer().then(function (b) {
        if (!b.byteLength) return null;
        return new Response(b, {
          status: 200,
          headers: { 'Content-Type': mimeOf(rel), 'X-NMN-Source': 'atomgit-blob', 'X-NMN-Path': rel }
        });
      });
    }).catch(function () { return null; });
}

/* ---------- 同源 / GitHub 镜像站兜底 ---------- */
function sameFetch(rel) {
  return timeoutFetch(SCOPE + rel, { cache: 'no-store' }, T_SAME)
    .then(function (r) { return r.ok ? r : null; })
    .catch(function () { return null; });
}

function proxyFetch(rel) {
  var i = 0;
  function next() {
    if (i >= GH_PROXY.length) return Promise.resolve(null);
    var u = GH_PROXY[i++] + encPath(rel);
    return timeoutFetch(u, {}, T_SAME)
      .then(function (r) {
        if (!r.ok) return next();
        return r.arrayBuffer().then(function (b) {
          if (!b.byteLength) return next();
          return new Response(b, {
            status: 200,
            headers: { 'Content-Type': mimeOf(rel), 'X-NMN-Source': 'github-proxy', 'X-NMN-Path': rel }
          });
        });
      }).catch(function () { return next(); });
  }
  return next();
}

/* ---------- 路径变体 ---------- */
function variants(rel) {
  var out = [rel];
  if (rel.slice(-1) === '/') {
    out.push(rel + 'index.html');
  } else if (!/\.[a-z0-9]{2,5}$/i.test(rel)) {
    out.push(rel + '/index.html');
    out.push(rel + '.html');
  }
  return out;
}

function cacheKey(rel) {
  return new Request(new URL(rel, SCOPE).href, { method: 'GET' });
}

var inflight = {};

function resolveAsset(rel, acceptHtml) {
  if (inflight[rel]) return inflight[rel];
  var p = (async function () {
    var list = variants(rel);
    // 1) AtomGit 主源
    for (var i = 0; i < list.length; i++) {
      var a = await fetchAtom(list[i]);
      if (a) return { res: a, rel: list[i], src: 'atomgit-contents' };
    }
    // 1b) AtomGit blob（大文件）
    for (var j = 0; j < list.length; j++) {
      var ab = await fetchAtomBlob(list[j]);
      if (ab) return { res: ab, rel: list[j], src: 'atomgit-blob' };
    }
    // 2) 同源 GitHub Pages
    for (var k = 0; k < list.length; k++) {
      var s = await sameFetch(list[k]);
      if (s) return { res: s, rel: list[k], src: 'github' };
    }
    // 3) GitHub 镜像站
    for (var m = 0; m < list.length; m++) {
      var g = await proxyFetch(list[m]);
      if (g) return { res: g, rel: list[m], src: 'github-proxy' };
    }
    return null;
  })();
  inflight[rel] = p;
  p.then(function () { delete inflight[rel]; }, function () { delete inflight[rel]; });
  return p;
}

var stats = { atom: 0, blob: 0, github: 0, proxy: 0, cache: 0, miss: 0, bytes: 0 };

self.addEventListener('install', function (e) {
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (k) {
      if (k.indexOf('nmn2-atom-') === 0 && k !== CACHE) return caches.delete(k);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type === 'status') {
    var payload = {
      sw: true, version: VERSION, scope: SCOPE_PATH,
      atom: true, atomMax: ATOM_MAX, files: Object.keys(FILES).length,
      stats: stats
    };
    if (e.ports && e.ports[0]) e.ports[0].postMessage(payload);
  } else if (d.type === 'ping') {
    if (e.source) e.source.postMessage({ type: 'pong', version: VERSION });
  }
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(SCOPE_PATH) !== 0) return;

  var rel = url.pathname.slice(SCOPE_PATH.length);
  if (rel === '') rel = 'index.html';
  var isNav = req.mode === 'navigate' ||
    (req.headers.get('accept') || '').indexOf('text/html') >= 0;

  e.respondWith((async function () {
    var cache = await caches.open(CACHE);
    var key = cacheKey(rel);

    // A. 缓存优先（弱网/离线立刻可用），后台静默刷新
    var hit = await cache.match(key);
    if (hit) {
      stats.cache++;
      var hdr = new Headers(hit.headers);
      hdr.set('X-NMN-Source', hdr.get('X-NMN-Source') || 'cache');
      if (!self.navigator || self.navigator.onLine !== false) {
        resolveAsset(rel, isNav).then(function (r) {
          if (r && r.res) {
            var copy = r.res.clone();
            cache.put(key, copy);
          }
        }).catch(function () {});
      }
      return new Response(hit.body, { status: 200, headers: hdr });
    }

    // B. 实时解析：AtomGit -> GitHub -> 镜像站
    var got = await resolveAsset(rel, isNav);
    if (got && got.res) {
      var body = await got.res.arrayBuffer();
      stats.bytes += body.byteLength;
      if (got.src === 'atomgit-contents') stats.atom++;
      else if (got.src === 'atomgit-blob') stats.blob++;
      else if (got.src === 'github') stats.github++;
      else stats.proxy++;
      var out = new Response(body, {
        status: 200,
        headers: {
          'Content-Type': mimeOf(got.rel),
          'Content-Length': String(body.byteLength),
          'X-NMN-Source': got.src,
          'X-NMN-Path': got.rel,
          'Cache-Control': 'public, max-age=172800'
        }
      });
      cache.put(key, out.clone()).catch(function () {});
      return out;
    }

    // C. 中文兜底页
    stats.miss++;
    if (isNav) {
      return new Response(FALLBACK, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-NMN-Source': 'fallback' }
      });
    }
    return new Response('', { status: 503, headers: { 'X-NMN-Source': 'unavailable' } });
  })());
});
