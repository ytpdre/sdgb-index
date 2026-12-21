/* naominet.dev 离线镜像 - AtomGit 主源层 (注入到每个页面) */
(function () {
  'use strict';
  var script = document.currentScript;
  var root = script ? new URL('.', script.src).href
    : new URL('./', location.href).href;
  // 站点根：脚本位于站点根目录，故 new URL('.', src) 即站点根
  window.__NMN__ = {
    root: root,
    atomRepo: 'aztcd/Music-game-collection',
    atomPath: 'arcade/sega/gekichumai/maimai/blog/',
    version: window.__NMN_VERSION__ || 'dev'
  };

  function post(type, payload) {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage(
          Object.assign({ type: type }, payload || {}));
      }
    } catch (e) {}
  }

  window.__NMN__.status = function () {
    return new Promise(function (resolve) {
      if (!navigator.serviceWorker || !navigator.serviceWorker.controller) {
        resolve({ sw: false, atom: false });
        return;
      }
      var ch = new MessageChannel();
      var done = false;
      ch.port1.onmessage = function (e) { done = true; resolve(e.data); };
      navigator.serviceWorker.controller.postMessage({ type: 'status' }, [ch.port2]);
      setTimeout(function () { if (!done) resolve({ sw: true, atom: null }); }, 2500);
    });
  };

  if (!('serviceWorker' in navigator)) return;

  navigator.serviceWorker.addEventListener('controllerchange', function () {
    document.documentElement.setAttribute('data-nmn-src', 'atomgit-first');
  });

  var scopeUrl = root;
  navigator.serviceWorker.register(root + 'sw.js', { scope: scopeUrl })
    .then(function (reg) {
      // 首访：未受控时预取当前页并从 AtomGit 存缓存，然后刷新一次以让 SW 接管
      if (!navigator.serviceWorker.controller) {
        var flag = 'nmn_atom_boot';
        if (!sessionStorage.getItem(flag)) {
          sessionStorage.setItem(flag, '1');
          reg.addEventListener('updatefound', function () {});
          var ready = navigator.serviceWorker.ready;
          ready.then(function () { setTimeout(function () { location.reload(); }, 120); });
        }
      }
    })
    .catch(function (e) {
      if (window.console) console.warn('[nmn] sw register failed', e && e.message);
    });

  // 页面内视频/大文件等额外提示
  window.addEventListener('online', function () { post('online'); });
})();
