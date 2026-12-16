/* sdgb-index/network 多镜像引导 */
(function () {
  var MIRRORS = [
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
  var s = document.currentScript || document.querySelector('script[data-net-boot]');
  var base = s && s.src ? s.src.replace(/_net\/boot\.js.*$/, '') : location.href.replace(/[^\/]*$/, '');
  window.__NET_BASE__ = base;
  window.__NET_MIRRORS__ = MIRRORS;
  window.__NET_TAG__ = 'net-v1';
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(base + '_net/sw.js', { scope: base }).then(function (reg) {
    var once = 'netReloaded_' + window.__NET_TAG__;
    try {
      if (sessionStorage.getItem(once)) return;
      sessionStorage.setItem(once, '1');
    } catch (e) { return; }
    setTimeout(function () {
      if (!navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready.then(function () {
          try { location.reload(); } catch (e) {}
        });
      }
    }, 600);
  }).catch(function () {});
})();
