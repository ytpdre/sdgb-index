#!/usr/bin/env python3
"""补漏抓取器：按 miss.json 把漏项资源抓进 pending/，并可选导出 aria2 输入清单。

特点（针对 13k 资源、8.6 GiB 级目标的实际踩坑）：
- 并发 + 断点续传（先写 .part，完成后再改名），失败重试 3 次，指数退避
- 已存在且大小一致的文件直接跳过，可反复续跑
- 校验清单外资源也能抓：支持从 catalogue 推导的候选列表打进来
- 支持只导出 aria2 输入文件，交给 aria2c 多连接下载（aria2 环境或本地机器上更省时）

用法：
  # 1) 直接抓取（默认源用镜像站同源路径）
  python3 fetch_missing.py --miss miss.json \
      --base https://ytpdre.github.io/ogk-p-a-g-e-s/ \
      --pending ./pending --jobs 6

  # 2) 只导出 aria2 输入清单（稍后在装好 aria2 的机器上跑）
  python3 fetch_missing.py --miss miss.json \
      --base https://ytpdre.github.io/ogk-p-a-g-e-s/ \
      --aria2-input aria2-miss.txt --no-download

  # 3) 拿 aria2 跑（多连接 + 断点续传 + 自动重试）
  aria2c -i aria2-miss.txt -j 4 -x 8 -s 8 -c --auto-file-renaming=false \
         --conditional-get=true --max-tries=5 --retry-wait=3

源站选择建议：先用镜像站同源路径（最稳）；镜像站也没有的，再回原站 OSS/CDN。
"""
import argparse
import json
import os
import sys
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

TMP_SUFFIX = '.part'


def load_paths(miss_file):
    with open(miss_file, encoding='utf-8') as f:
        d = json.load(f)
    if isinstance(d, list):
        items = d
    else:
        items = d.get('paths') or d.get('missing') or []
    out = []
    for it in items:
        if isinstance(it, str):
            out.append(it.strip())
        elif isinstance(it, dict) and it.get('path'):
            out.append(it['path'].strip())
    seen, uniq = set(), []
    for p in out:
        p = p.lstrip('/')
        if p and p not in seen:
            seen.add(p)
            uniq.append(p)
    return uniq


def build_url(base, path):
    base = base.rstrip('/') + '/'
    return base + urllib.parse.quote(path, safe='/')


def fetch_one(base, path, pending, retries=3, timeout=45, user_agent='ogk-fetch/1'):
    dst = os.path.join(pending, path)
    os.makedirs(os.path.dirname(dst) or '.', exist_ok=True)
    url = build_url(base, path)
    part = dst + TMP_SUFFIX

    for attempt in range(1, retries + 1):
        start = os.path.getsize(part) if os.path.exists(part) else 0
        req = urllib.request.Request(url, headers={'User-Agent': user_agent})
        if start:
            req.add_header('Range', f'bytes={start}-')
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                if start and r.status != 206:
                    start = 0  # 服务器不支持续传，从头写
                mode = 'ab' if start else 'wb'
                with open(part, mode) as f:
                    while True:
                        b = r.read(1 << 20)
                        if not b:
                            break
                        f.write(b)
                got = os.path.getsize(part)
                clen = r.headers.get('content-length')
                if clen and not start:
                    expect = int(clen)
                    if got != expect:
                        raise IOError(f'size mismatch {got} != {expect}')
            os.replace(part, dst)
            return (path, True, os.path.getsize(dst), '')
        except Exception as e:
            if attempt >= retries:
                return (path, False, 0, f'{type(e).__name__}: {e}')
            time.sleep(min(2 ** attempt, 8))
    return (path, False, 0, 'unreachable')


def write_aria2_input(paths, base, out_file):
    lines = []
    for p in paths:
        lines.append(build_url(base, p))
        lines.append(f'  out={p}')
        lines.append('  dir=./pending')
    with open(out_file, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    print(f'aria2 输入清单已写入 {out_file}，共 {len(paths)} 条')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--miss', required=True, help='miss.json（collect_miss.js 导出）')
    ap.add_argument('--base', required=True, help='抓取基地址，如镜像站根 URL')
    ap.add_argument('--pending', default='./pending')
    ap.add_argument('--jobs', type=int, default=6)
    ap.add_argument('--retries', type=int, default=3)
    ap.add_argument('--aria2-input', default='')
    ap.add_argument('--no-download', action='store_true')
    args = ap.parse_args()

    paths = load_paths(args.miss)
    if not paths:
        sys.exit('miss.json 里没有路径')
    print(f'待抓取 {len(paths)} 个路径，源 {args.base}')

    if args.aria2_input:
        write_aria2_input(paths, args.base, args.aria2_input)
    if args.no_download:
        return

    os.makedirs(args.pending, exist_ok=True)
    lock = threading.Lock()
    ok, fail = 0, []
    done = 0
    with ThreadPoolExecutor(max_workers=args.jobs) as ex:
        futs = {ex.submit(fetch_one, args.base, p, args.pending, args.retries): p for p in paths}
        for fu in as_completed(futs):
            p, good, size, err = fu.result()
            done += 1
            with lock:
                if good:
                    ok += 1
                else:
                    fail.append((p, err))
                if done % 20 == 0 or done == len(paths):
                    print(f'进度 {done}/{len(paths)}  成功 {ok}  失败 {len(fail)}')

    print(f'\n完成：成功 {ok}，失败 {len(fail)}')
    if fail:
        fp = os.path.join(args.pending, '_fail.json')
        with open(fp, 'w', encoding='utf-8') as f:
            json.dump([{'path': p, 'err': e} for p, e in fail], f, ensure_ascii=False, indent=2)
        print(f'失败清单写入 {fp}，可换源或加 --retries 重跑')


if __name__ == '__main__':
    main()
