#!/usr/bin/env python3
"""CDP 存证采集器（lite 版）：以最小步骤采集单轮加载的请求清单并存证。

相较 capture_har_warc.py（含 body 抓取与 WARC 应答记录）更稳：
- 目标 URL 由 Target.createTarget 直接打开，避免 Page.navigate 卡死
- 只订阅 Network.requestWillBeSent / responseReceived / loadingFailed
- 输出 har.json（HAR 1.2，不含响应体）、summary.json、requests.tsv
"""
import argparse
import json
import os
import random
import socket
import string
import subprocess
import sys
import time
import urllib.request
from collections import Counter

import websocket

CHROME_CANDIDATES = ['/opt/chromium/chrome-linux64/chrome']


def find_chrome():
    for p in CHROME_CANDIDATES:
        if os.path.exists(p):
            return p
    sys.exit('未找到 Chromium，可用 --chrome 指定')


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


class CDP:
    KEEP = {'Network.requestWillBeSent', 'Network.responseReceived', 'Network.loadingFailed'}

    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30, max_size=None)
        self.mid = 0
        self.events = []
        self.by_id = {}

    def send(self, method, params=None, sid=None):
        self.mid += 1
        msg = {'id': self.mid, 'method': method, 'params': params or {}}
        if sid:
            msg['sessionId'] = sid
        self.ws.send(json.dumps(msg))
        return self.mid

    def pump(self, seconds):
        end = time.time() + seconds
        while time.time() < end:
            try:
                self.ws.settimeout(1.0)
                raw = self.ws.recv()
            except Exception:
                continue
            if not raw:
                continue
            try:
                m = json.loads(raw)
            except Exception:
                continue
            if m.get('id') is not None:
                self.by_id[m['id']] = m
            elif m.get('method') in self.KEEP:
                self.events.append(m)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('url')
    ap.add_argument('--out', default='evidence')
    ap.add_argument('--wait', type=int, default=30)
    ap.add_argument('--chrome')
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    chrome = args.chrome or find_chrome()
    port = free_port()
    profile = '/tmp/ogk-lite-' + ''.join(random.choices(string.ascii_lowercase, k=6))

    cmd = [
        chrome,
        '--headless=new',
        f'--remote-debugging-port={port}',
        '--remote-allow-origins=*',
        f'--user-data-dir={profile}',
        '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
        '--no-first-run', '--no-default-browser-check', '--disable-extensions',
        'about:blank',
    ]
    log_path = os.path.join(args.out, 'chrome.log')
    log = open(log_path, 'wb')
    proc = subprocess.Popen(cmd, stdout=log, stderr=log)

    def logmsg(s):
        print(s, flush=True)

    try:
        ws_url = None
        for _ in range(80):
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{port}/json/version', timeout=2) as r:
                    ws_url = json.load(r)['webSocketDebuggerUrl']
                    break
            except Exception:
                time.sleep(0.5)
        if not ws_url:
            sys.exit('无法连接 CDP')
        logmsg(f'CDP 就绪 {ws_url}')

        cdp = CDP(ws_url)
        # 直接以目标 URL 建 target，避免 navigate 流程
        tid = cdp.send('Target.createTarget', {'url': args.url})
        for _ in range(60):
            if tid in cdp.by_id:
                break
            cdp.pump(0.5)
        target_id = cdp.by_id.get(tid, {}).get('result', {}).get('targetId')
        if not target_id:
            sys.exit('创建 target 失败')
        logmsg(f'target 已创建 {target_id}')

        at = cdp.send('Target.attachToTarget', {'targetId': target_id, 'flatten': True})
        sid = None
        end = time.time() + 20
        while time.time() < end and not sid:
            cdp.pump(0.5)
            sid = cdp.by_id.get(at, {}).get('result', {}).get('sessionId')
        if not sid:
            sys.exit('attach 失败')
        logmsg(f'已 attach session {sid[:8]}…')

        for method in ('Network.enable', 'Page.enable'):
            cdp.send(method, {}, sid=sid)
        logmsg(f'等待 {args.wait}s 采集网络事件…')
        t0 = time.time()
        last = 0
        while time.time() - t0 < args.wait:
            cdp.pump(1.0)
            if time.time() - last >= 10:
                last = time.time()
                logmsg(f'  [{int(time.time()-t0)}s] 事件 {len(cdp.events)}')
        logmsg(f'采集结束，事件总数 {len(cdp.events)}')

        reqs, resps, fails = {}, {}, []
        for ev in cdp.events:
            p = ev.get('params', {})
            if ev['method'] == 'Network.requestWillBeSent':
                reqs[p['requestId']] = p['request']
            elif ev['method'] == 'Network.responseReceived':
                resps[p['requestId']] = p['response']
            elif ev['method'] == 'Network.loadingFailed':
                fails.append({'requestId': p.get('requestId'), 'error': p.get('errorText')})

        entries = []
        for rid, req in reqs.items():
            resp = resps.get(rid, {})
            headers = req.get('headers') or {}
            entries.append({
                'startedDateTime': time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime()),
                'time': round(resp.get('responseTime', 0) or 0, 3),
                'request': {
                    'method': req.get('method'),
                    'url': req.get('url'),
                    'headers': [{'name': k, 'value': v} for k, v in headers.items()],
                },
                'response': {
                    'status': resp.get('status', 0),
                    'statusText': resp.get('statusText', ''),
                    'headers': [{'name': k, 'value': v} for k, v in (resp.get('headers') or {}).items()],
                    'content': {'size': resp.get('encodedDataLength', 0) or 0,
                                'mimeType': resp.get('mimeType', '')},
                },
                'resourceType': resp.get('type') or req.get('type') or 'Other',
            })

        har = {'log': {'version': '1.2', 'creator': {'name': 'ogk-cap', 'version': '1.0'},
                       'entries': entries}}
        json.dump(har, open(os.path.join(args.out, 'har.json'), 'w'), ensure_ascii=False, indent=1)

        domains = Counter()
        mimes = Counter()
        ok = failed = 0
        total_bytes = 0
        for e in entries:
            try:
                domains[urllib.request.urlparse(e['request']['url']).netloc] += 1
            except Exception:
                domains['unknown'] += 1
            st = e['response']['status']
            if st and st < 400:
                ok += 1
            else:
                failed += 1
            total_bytes += e['response']['content']['size'] or 0
            mimes[e['response']['content']['mimeType']] += 1

        summary = {
            'url': args.url,
            'requests': len(entries),
            'ok': ok,
            'failed': failed,
            'total_bytes': total_bytes,
            'domains': domains.most_common(),
            'mimes': mimes.most_common(10),
            'loading_failed': fails,
        }
        json.dump(summary, open(os.path.join(args.out, 'summary.json'), 'w'),
                  ensure_ascii=False, indent=1)
        with open(os.path.join(args.out, 'requests.tsv'), 'w', encoding='utf-8') as f:
            f.write('status\ttype\turl\n')
            for e in entries:
                f.write(f"{e['response']['status']}\t{e['resourceType']}\t{e['request']['url']}\n")

        print(json.dumps({k: summary[k] for k in ('requests', 'ok', 'failed', 'total_bytes')},
                         ensure_ascii=False), flush=True)
        print('域名分布:', summary['domains'], flush=True)
        print('产物:', os.path.abspath(args.out), flush=True)
    finally:
        try:
            proc.terminate()
        except Exception:
            pass


if __name__ == '__main__':
    main()
