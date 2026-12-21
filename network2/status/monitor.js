export const services = [
  { id: 'mai-jp', name: 'maimai DX', region: 'jp', host: 'maimaidx.jp', icon: 'mai' },
  { id: 'chuni', name: 'CHUNITHM', region: 'jp', host: 'new.chunithm-net.com', icon: 'chuni' },
  { id: 'ongeki', name: 'O.N.G.E.K.I. 音击', region: 'jp', host: 'ongeki-net.com', icon: 'ongeki' },
  { id: 'gateway', name: 'Aime 网关', region: 'jp', host: 'lng-tgk-aime-gw.am-all.net', icon: 'gateway',
    note: '此网关面向游戏机柜。普通网页请求即使被拒绝，也可能收到响应。' },
  { id: 'mai-cn', name: '舞萌 DX（华立）', region: 'cn', host: 'maimai.wahlap.com', icon: 'mai' },
  { id: 'allnet-at', name: 'ALL.Net 服务', region: 'cn', host: 'at.sys-allnet.cn', icon: 'server' },
];

export const TIMEOUT = 10000;
export const SLOW = 3000;
export const LIMIT = 60;
export const INTERVALS = [0, 30, 60, 300];
export const regions = { jp: '日服', cn: '国服' };
export const states = {
  ok: { label: '可达', icon: 'ok' },
  slow: { label: '响应慢', icon: 'alert' },
  timeout: { label: '超时', icon: 'fail' },
  failed: { label: '连接失败', icon: 'fail' },
  pending: { label: '检测中', icon: 'loader' },
  offline: { label: '离线', icon: 'offline' },
};

export const reached = result => result?.state === 'ok' || result?.state === 'slow';
export const selectServices = region => services.filter(service => region === 'all' || service.region === region);

export function summarize(list, results) {
  const done = list.map(({id}) => results[id]).filter(Boolean);
  const up = done.filter(reached).length;
  const slow = done.filter(result => result.state === 'slow').length;
  const total = list.length;
  const pending = total - done.length;
  let tone = 'ok';
  let title = '所有服务均可达';
  if (pending) {
    tone = 'pending';
    title = '正在检测服务连接';
  } else if (up === 0) {
    tone = 'failed';
    title = '所有服务均未连通';
  } else if (up < total) {
    tone = 'slow';
    title = '部分服务连接异常';
  } else if (slow) {
    tone = 'slow';
    title = slow === total ? '所有服务响应较慢' : '部分服务响应较慢';
  }
  return { tone, title, total, up, slow, pending };
}

// A fulfilled opaque response establishes reachability only. The browser hides the status code.
export async function probe(service, {request = fetch, timeout = TIMEOUT, signal} = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, {once: true});
  const timer = setTimeout(cancel, timeout);
  const start = performance.now();
  try {
    await request(`https://${service.host}/`, {
      method: 'HEAD', mode: 'no-cors', cache: 'no-store', credentials: 'omit',
      referrerPolicy: 'no-referrer', signal: controller.signal,
    });
    const ms = Math.max(1, Math.round(performance.now() - start));
    return { state: ms >= SLOW ? 'slow' : 'ok', ms };
  } catch {
    return { state: controller.signal.aborted ? 'timeout' : 'failed', ms: null };
  } finally {
    signal?.removeEventListener('abort', cancel);
    clearTimeout(timer);
  }
}

// Public DNS is supplemental. Only request it when someone opens the service details.
const resolvers = ['https://dns.alidns.com/resolve', 'https://dns.google/resolve'];
export async function addresses(host, request = fetch) {
  for (const resolver of resolvers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const response = await request(`${resolver}?name=${encodeURIComponent(host)}&type=A`, {
        signal: controller.signal, headers: { Accept: 'application/dns-json' }, credentials: 'omit',
      });
      if (!response.ok) continue;
      const { Answer } = await response.json();
      const ips = (Answer ?? []).filter(record => record.type === 1).map(record => record.data)
        .filter(ip => typeof ip === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip.split('.').every(n => Number(n) <= 255));
      if (ips.length) return [...new Set(ips)];
    } catch {
      // The other resolver may be reachable on this network.
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
}

export function parseHistory(raw) {
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.filter(round => Number.isSafeInteger(round?.time) && round.time > 0 && round.time < 8.64e15
      && services.every(({id}) => {
        const result = round.results?.[id];
        return reached(result) ? Number.isSafeInteger(result.ms) && result.ms > 0
          : ['timeout', 'failed'].includes(result?.state) && result.ms === null;
      })).slice(0, LIMIT).map(({time, results}) => ({
        time,
        results: Object.fromEntries(services.map(({id}) => [id, results[id]])),
      }));
  } catch {
    return [];
  }
}

// A square-root scale keeps sub-second responses visible beside a 10 s timeout.
export function meterLevel(result, segments) {
  if (result?.state === 'timeout') return segments;
  if (!reached(result)) return 0;
  return Math.min(segments, Math.max(1, Math.round(Math.sqrt(result.ms / TIMEOUT) * segments)));
}
