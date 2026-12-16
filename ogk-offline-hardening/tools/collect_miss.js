/**
 * 运行时漏项收集脚本（浏览器控制台用）
 *
 * 用法：
 *  1. 打开镜像站，F12 → Console，粘贴本文件全部内容后回车；
 *  2. 正常游玩（选曲、看卡面、听音源、过关结算都点一遍）；
 *  3. 结束时执行 `copy(__ogkMissDump())`，把 JSON 贴到文件里存为 miss.json；
 *     或者直接 `__ogkMissSave()` 下载 miss.json。
 *
 * 注意：__OGK_MISS__ 由 player-assets.next.mjs 中的补丁写入，
 * 未打补丁的旧脚本不会产生漏项集合，此时本脚本会提示"未检测到补丁"。
 */
(function () {
  const KEY = '__OGK_MISS__';
  const SINK_KEY = '__OGK_MISS_SINK__';

  const log = [];
  const set = (globalThis[KEY] = globalThis[KEY] || new Set());

  // 补丁里如果已经存在漏项集合，直接复用；同时接管 sink 以便即时打印。
  globalThis[SINK_KEY] = function (path) {
    log.push({ path, at: new Date().toISOString() });
    if (log.length % 20 === 0) console.warn('[ogk-miss] 累计漏项', log.length);
  };

  // 兼容未打补丁的情况：监听 fetch 失败与 404，记录可疑路径（精度低于补丁版）。
  const origFetch = globalThis.fetch;
  globalThis.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    try {
      const r = await origFetch.call(globalThis, input, init);
      if (r.status === 404 && url) {
        const p = safePath(url);
        if (p) {
          set.add(p);
          log.push({ path: p, at: new Date().toISOString(), via: 'http-404' });
        }
      }
      return r;
    } catch (e) {
      const p = safePath(url);
      if (p) {
        set.add(p);
        log.push({ path: p, at: new Date().toISOString(), via: 'fetch-error' });
      }
      throw e;
    }
  };

  function safePath(url) {
    try {
      const u = new URL(url, location.href);
      if (u.origin !== location.origin) return '';
      let p = u.pathname.replace(/^\/+/, '');
      const prefix = (location.pathname || '/').replace(/[^/]*$/, '');
      const pre = prefix.replace(/^\/+/, '');
      if (pre && p.startsWith(pre)) p = p.slice(pre.length);
      return p || '';
    } catch (e) {
      return '';
    }
  }

  globalThis.__ogkMissDump = function () {
    const patched = log.some(x => !x.via);
    return JSON.stringify(
      {
        page: location.href,
        ua: navigator.userAgent,
        at: new Date().toISOString(),
        patched: patched,
        count: set.size,
        paths: Array.from(set).sort(),
        timeline: log,
      },
      null,
      2
    );
  };

  globalThis.__ogkMissSave = function () {
    const blob = new Blob([globalThis.__ogkMissDump()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'miss.json';
    a.click();
    console.log('[ogk-miss] miss.json 已下载，文件数', set.size);
  };

  console.log('[ogk-miss] 已就绪：游玩结束后调用 __ogkMissSave() 或 copy(__ogkMissDump())');
  if (!globalThis.__OGK_SELF__) console.log('[ogk-miss] 提示：当前未注入 __OGK_SELF__，仍走公共代理链');
})();
