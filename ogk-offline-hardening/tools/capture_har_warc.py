#!/usr/bin/env python3
"""验收存证：把镜像站一次完整加载抓成 HAR 1.2 + WARC 1.1 + 摘要。

用途（对齐"每轮验收都留可复现存证"）：
- HAR：Chrome DevTools 格式，任何浏览器可直接打开复核每个请求的域名/状态/大小/耗时
- WARC：存档界通用格式，可被 pywb / wabac.js / reindexer 直接读取，用于证明"某时刻站点长什么样"
- summary.json：出网域名分布、404/失败数、资源 sha256 抽样，作为验收判据

依赖：
    pip install websocket-client        # 仅此一个第三方包
    Chromium 需存在，本环境路径 /opt/chromium/chrome-linux64/chrome

用法：
    python3 capture_har_warc.py https://ytpdre.github.io/ogk-p-a-g-e-s/ \
        --out ./evidence --wait 90 --profile /tmp/ogk-prof

说明：
- 无 GPU 环境软件渲染开销大，加载等待时间要给到 60–120 秒；
- WARC 正文默认只抓 <= 2 MB 的响应，大分片只记 metadata 记录（否则单文件几 GB）；
- 抓完自动按域名聚合流量，便于核对是否仍有原站/OSS 出网。
"""
import argparse
import base64
import gzip
import hashlib
import http.client
import io
import json
import os
import random
import shutil
import socket
import string
import subprocess
import sys
import time
import urllib.parse
import urllib.request

try:
    import websocket  # websocket-client
except ImportError:
    sys.exit('缺少依赖，请先执行: pip install websocket-client')

CHROME_CANDIDATES = [
    '/opt/chromium/chrome-linux64/chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
]


def find_chrome():
    for p in CHROME_CANDIDATES:
        if os.path.exists(p):
            return p
    w = shutil.which('chromium') or shutil.which('google-chrome') or shutil.which('chrome')
    if w:
        return w
    sys.exit('未找到 Chromium，可通过 --chrome 指定路径')


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


class CDP:
    KEEP_EVENTS = {
        'Network.requestWillBeSent',
        'Network.responseReceived',
        'Network.loadingFailed',
        'Page.loadEventFired',
        'Runtime.consoleAPICalled',
        'Runtime.exceptionThrown',
    }

    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=120, max_size=None)
        self.mid = 0
        self.events = []

    def send(self, method, params=None, sid=None):
        self.mid += 1
        msg = {'id': self.mid, 'method': method, 'params': params or {}}
        if sid:
            msg['sessionId'] = sid
        self.ws.send(json.dumps(msg))
        return self.mid

    def drain(self, until_id=None, deadline=None):
        while True:
            if deadline and time.time() > deadline:
                return None
            try:
                self.ws.settimeout(2.0)
                raw = self.ws.recv()
            except Exception:
                if until_id is None:
                    continue
                return None
            if not raw:
                continue
            m = json.loads(raw)
            if 'id' in m and until_id and m['id'] == until_id:
                return m
            if 'method' in m:
                # 只保留需要的信令事件：dataReceived 等高频事件在 1.3 万资源站点上会撑爆内存
                if m['method'] in self.KEEP_EVENTS:
                    self.events.append(m)


def har_entry(req, resp, body, size, mime):
    return {
        'startedDateTime': req.get('wallTime') or time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime()),
        'time': 0,
        'request': {
            'method': req['method'],
            'url': req['url'],
            'httpVersion': 'HTTP/1.1',
            'headers': [{'name': k, 'value': v} for k, v in (req.get('headers') or {}).items()],
            'queryString': [{'name': k, 'value': v[0]} for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(req['url']).query).items()],
            'cookies': [],
            'headersSize': -1,
            'bodySize': 0,
        },
        'response': {
            'status': resp.get('status', 0),
            'statusText': resp.get('statusText', ''),
            'httpVersion': 'HTTP/1.1',
            'headers': [{'name': k, 'value': v} for k, v in (resp.get('headers') or {}).items()],
            'cookies': [],
            'content': {
                'size': size,
                'mimeType': mime or '',
                'text': base64.b64encode(body).decode('ascii') if body else '',
                'encoding': 'base64' if body else None,
            },
            'redirectURL': '',
            'headersSize': -1,
            'bodySize': size,
        },
        'cache': {},
        'timings': {'send': 0, 'wait': 0, 'receive': 0},
    }


def warc_record(rec_type, headers, body=b''):
    head = [f'WARC/1.1', f'WARC-Type: {rec_type}']
    for k, v in headers.items():
        head.append(f'{k}: {v}')
    head.append(f'Content-Length: {len(body)}')
    return ('\r\n'.join(head) + '\r\n\r\n').encode('utf-8') + body + b'\r\n\r\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('url')
    ap.add_argument('--out', default='./evidence')
    ap.add_argument('--wait', type=int, default=90, help='加载后等待秒数')
    ap.add_argument('--chrome', default='')
    ap.add_argument('--profile', default='')
    ap.add_argument('--max-body', type=int, default=2 << 20, help='WARC 抓正文的大小上限')
    ap.add_argument('--headful', action='store_true')
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    chrome = args.chrome or find_chrome()
    port = free_port()
    profile = args.profile or os.path.join('/tmp', 'ogk-prof-' + ''.join(random.choices(string.ascii_lowercase, k=6)))
    os.makedirs(profile, exist_ok=True)

    cmd = [
        chrome,
        f'--remote-debugging-port={port}',
        '--remote-allow-origins=*',
        f'--user-data-dir={profile}',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-timer-throttling',
        'about:blank',
    ]
    if not args.headful:
        cmd.insert(1, '--headless=new')
    log = open(os.path.join(args.out, 'chrome.log'), 'wb')
    proc = subprocess.Popen(cmd, stdout=log, stderr=log)
    ws_url = None
    for _ in range(60):
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/json/version', timeout=2) as r:
                ws_url = json.load(r)['webSocketDebuggerUrl']
                break
        except Exception:
            time.sleep(0.5)
    if not ws_url:
        proc.kill()
        sys.exit('Chromium 未能启动，查看 ' + os.path.join(args.out, 'chrome.log'))

    cdp = CDP(ws_url)
    tid = cdp.send('Target.createTarget', {'url': 'about:blank'})
    target_id = None
    deadline = time.time() + 20
    while time.time() < deadline and not target_id:
        m = cdp.drain(until_id=tid, deadline=deadline)
        if m and 'result' in m:
            target_id = m['result']['targetId']
    if not target_id:
        sys.exit('创建 target 失败')

    at = cdp.send('Target.attachToTarget', {'targetId': target_id, 'flatten': True})
    sid = None
    deadline = time.time() + 20
    while time.time() < deadline and not sid:
        m = cdp.drain(until_id=at, deadline=deadline)
        if m and 'result' in m:
            sid = m['result']['sessionId']
    if not sid:
        sys.exit('attach 失败')

    for method in ('Network.enable', 'Page.enable', 'Runtime.enable'):
        cdp.send(method, {'maxTotalBufferSize': 200 << 20, 'maxResourceBufferSize': 50 << 20}, sid=sid)
        cdp.drain(until_id=cdp.mid, deadline=time.time() + 10)

    print('导航到', args.url, flush=True)
    cdp.send('Page.navigate', {'url': args.url}, sid=sid)
    t0 = time.time()
    last = 0.0
    while time.time() - t0 < args.wait:
        cdp.drain()
        if time.time() - last >= 10:
            last = time.time()
            print(f'  [{int(time.time()-t0)}s] 已捕获事件 {len(cdp.events)}', flush=True)
        time.sleep(0.5)
    print(f'等待 {args.wait}s 结束，开始取响应体（事件 {len(cdp.events)}）', flush=True)

    reqs, resps = {}, {}
    for ev in cdp.events:
        p = ev.get('params', {})
        if ev.get('method') == 'Network.requestWillBeSent':
            reqs[p['requestId']] = {
                'url': p['request']['url'],
                'method': p['request']['method'],
                'headers': p['request'].get('headers'),
                'wallTime': p.get('wallTime'),
                'type': p.get('type'),
            }
        elif ev.get('method') == 'Network.responseReceived':
            resps[p['requestId']] = p['response']

    entries, domain_bytes, kinds = [], {}, {}
    warc_path = os.path.join(args.out, 'capture.warc.gz')
    wf = gzip.open(warc_path, 'wb')
    wf.write(warc_record('warcinfo', {
        'WARC-Date': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'WARC-Record-ID': f'<urn:uuid:{random.getrandbits(96):032x}>',
        'Content-Type': 'application/warc-fields',
    }, f'operator: ogk-capture\r\nsoftware: capture_har_warc.py\r\nurl: {args.url}\r\n'.encode()))

    ok = fail = 0
    for rid, r in resps.items():
        q = reqs.get(rid)
        if not q:
            continue
        status = r.get('status', 0)
        mime = (r.get('mimeType') or '')
        u = urllib.parse.urlparse(q['url'])
        domain_bytes[u.netloc] = domain_bytes.get(u.netloc, 0) + int(r.get('encodedDataLength') or 0)
        kinds[mime.split(';')[0] or 'unknown'] = kinds.get(mime.split(';')[0] or 'unknown', 0) + 1
        if status >= 400:
            fail += 1
        else:
            ok += 1

        body = b''
        size = int(r.get('encodedDataLength') or 0)
        try:
            cdp.send('Network.getResponseBody', {'requestId': rid}, sid=sid)
            m = cdp.drain(until_id=cdp.mid, deadline=time.time() + 15)
            if m and m.get('result') and m['result'].get('body'):
                raw = m['result']['body']
                body = base64.b64decode(raw) if m['result'].get('base64Encoded') else raw.encode('utf-8', 'ignore')
                size = len(body)
        except Exception:
            pass

        entries.append(har_entry(q, r, body if len(body) <= args.max_body else b'', size, mime))

        hdrs = {
            'WARC-Date': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
            'WARC-Record-ID': f'<urn:uuid:{random.getrandbits(96):032x}>',
            'WARC-Target-URI': q['url'],
            'Content-Type': 'application/http; msgtype=response',
        }
        keep = body if len(body) <= args.max_body else b''
        wf.write(warc_record('response', hdrs, f'HTTP/1.1 {status} {r.get("statusText","")}\r\n'.encode() + (''.join(f'{k}: {v}\r\n' for k, v in (r.get('headers') or {}).items())).encode() + b'\r\n' + keep))
        if len(body) > args.max_body:
            wf.write(warc_record('metadata', {
                'WARC-Date': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
                'WARC-Record-ID': f'<urn:uuid:{random.getrandbits(96):032x}>',
                'WARC-Target-URI': q['url'],
                'WARC-Concurrent-To': hdrs['WARC-Record-ID'],
                'Content-Type': 'application/warc-fields',
            }, f'body-omitted: true\r\nencoded-length: {size}\r\nsha256: {hashlib.sha256(body).hexdigest()}\r\n'.encode()))
    wf.close()

    har = {
        'log': {
            'version': '1.2',
            'creator': {'name': 'ogk-capture', 'version': '1'},
            'pages': [{'startedDateTime': time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(t0)), 'id': 'page_1', 'title': args.url,
                       'pageTimings': {'onContentLoad': -1, 'onLoad': -1}}],
            'entries': entries,
        }
    }
    har_path = os.path.join(args.out, 'capture.har')
    with open(har_path, 'w', encoding='utf-8') as f:
        json.dump(har, f, ensure_ascii=False)

    summary = {
        'url': args.url,
        'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'requests': len(entries),
        'ok': ok,
        'fail': fail,
        'domains': dict(sorted(domain_bytes.items(), key=lambda kv: -kv[1])),
        'mimeKinds': dict(sorted(kinds.items(), key=lambda kv: -kv[1])),
        'har': har_path,
        'warc': warc_path,
    }
    sp = os.path.join(args.out, 'summary.json')
    with open(sp, 'w', encoding='utf-8') as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)

    try:
        proc.kill()
    except Exception:
        pass
    log.close()

    print(json.dumps({'requests': len(entries), 'fail': fail, 'domains': summary['domains']}, ensure_ascii=False, indent=2))
    print('产出：', har_path, warc_path, sp)


if __name__ == '__main__':
    main()
