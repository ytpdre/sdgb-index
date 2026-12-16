#!/usr/bin/env python3
"""mock server v2：在 v1 基础上支持 <prefix>/https://github.com/... 形态的代理路径映射，
用于验证 __OGK_SELF__ 是否真的作为第一优先级被请求。"""
import os
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = sys.argv[1] if len(sys.argv) > 1 else './site'
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8792
ACCESS_LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'access.log')

MIME = {
    '.json': 'application/json; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.bin': 'application/octet-stream',
    '.mp3': 'audio/mpeg',
}


class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        pass

    def note(self, status, extra=''):
        with open(ACCESS_LOG, 'a', encoding='utf-8') as f:
            f.write(f'{status}\t{self.path}\t{extra}\n')

    def cors(self):
        self.send_header('access-control-allow-origin', '*')
        self.send_header('access-control-expose-headers', 'content-length,content-range,accept-ranges')
        self.send_header('accept-ranges', 'bytes')

    def resolve(self, path):
        clean = urllib.parse.unquote(path.split('?')[0]).lstrip('/')
        # 代理形态：self/https://github.com/<owner>/<repo>/releases/download/v1/<shard>
        if clean.startswith('self/') and ('https://' in clean or 'http://' in clean):
            name = clean.rsplit('/', 1)[-1]
            return os.path.join(ROOT, 'self', name)
        return os.path.join(ROOT, clean)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header('content-length', '0')
        self.end_headers()

    def do_GET(self):
        full = self.resolve(self.path)
        if not os.path.isfile(full):
            self.note(404)
            self.send_response(404)
            self.cors()
            body = b'not found'
            self.send_header('content-type', 'text/plain')
            self.send_header('content-length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        size = os.path.getsize(full)
        ctype = MIME.get(os.path.splitext(full)[1].lower(), 'application/octet-stream')
        rng = self.headers.get('range') or ''
        start, end, status = 0, size - 1, 200
        if rng.startswith('bytes='):
            a, _, b = rng[6:].partition('-')
            try:
                start = int(a)
                end = int(b) if b else size - 1
            except ValueError:
                start, end = 0, size - 1
            end = min(end, size - 1)
            status = 206
        with open(full, 'rb') as f:
            f.seek(start)
            data = f.read(max(0, end - start + 1))

        self.note(status, f'file={os.path.relpath(full, ROOT)}')
        self.send_response(status)
        self.cors()
        self.send_header('content-type', ctype)
        self.send_header('content-length', str(len(data)))
        if status == 206:
            self.send_header('content-range', f'bytes {start}-{end}/{size}')
        self.end_headers()
        self.wfile.write(data)


if __name__ == '__main__':
    open(ACCESS_LOG, 'w').close()
    print(f'serving {ROOT} on {PORT}, log={ACCESS_LOG}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
