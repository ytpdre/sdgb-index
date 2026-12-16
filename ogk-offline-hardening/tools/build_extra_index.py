#!/usr/bin/env python3
"""把"补漏资源"打成增量分片，并生成 asset-index.extra.json。

设计意图：主分片 8 个共 ~13.3 GiB，一旦有漏项就重打主分片代价过高。
以后漏项只写增量分片（ogk-extra-N.bin）+ 增量索引，运行时由
player-assets.next.mjs 的 extraIndex() 合并进查找表。

用法：
  python3 build_extra_index.py --pending ./pending --out ./dist \
      --release-base https://github.com/ytpdre/ogk/releases/download/v1/ \
      --max-shard-bytes 1900000000

pending 目录结构 = 站点相对路径，例如：
  pending/Build/parts/catalogue-xxxx        （对应站点 /Build/parts/catalogue-xxxx）
  pending/sound/xxxx.mp3
文件名中的路径即为索引 key，保持与主索引一致（无前导斜杠）。

输出：
  dist/asset-index.extra.json  { v, shards:[...], sizes:[...], files:{path:[shardIdx,off,size]} }
  dist/ogk-extra-1.bin ...
  dist/manifest.sha256
"""
import argparse
import hashlib
import json
import os
import sys


def sha256_of(path, buf_size=1 << 20):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        while True:
            b = f.read(buf_size)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def walk_pending(pending):
    out = []
    for root, _, files in os.walk(pending):
        for name in files:
            full = os.path.join(root, name)
            rel = os.path.relpath(full, pending).replace(os.sep, '/')
            out.append((rel, full))
    out.sort(key=lambda x: x[0])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pending', required=True, help='补漏文件目录（按站点相对路径存放）')
    ap.add_argument('--out', required=True, help='输出目录')
    ap.add_argument('--release-base', default='', help='仅写入元信息，便于核对分片落点')
    ap.add_argument('--max-shard-bytes', type=int, default=1900000000)
    ap.add_argument('--tag', default='v1', help='release tag，写入元信息')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    if not os.path.isdir(args.pending):
        sys.exit('pending 目录不存在: ' + args.pending)

    items = walk_pending(args.pending)
    if not items:
        print('pending 目录为空，无需生成增量分片')
        return

    total = sum(os.path.getsize(p) for _, p in items)
    print(f'待打包 {len(items)} 个文件，合计 {total} 字节 ({total/1024/1024:.2f} MiB)')
    if args.dry_run:
        for rel, full in items:
            print(f'  {rel}  {os.path.getsize(full)}')
        return

    os.makedirs(args.out, exist_ok=True)
    files = {}
    shards = []
    sizes = []
    cur = None
    shard_idx = -1
    off = 0
    written = 0

    def open_new_shard():
        nonlocal cur, shard_idx, off
        if cur:
            cur.close()
        shard_idx += 1
        name = f'ogk-extra-{shard_idx + 1}.bin'
        path = os.path.join(args.out, name)
        cur = open(path, 'wb')
        shards.append(name)
        off = 0
        return path

    open_new_shard()
    for rel, full in items:
        size = os.path.getsize(full)
        if off + size > args.max_shard_bytes and off > 0:
            sizes.append(off)
            open_new_shard()
        with open(full, 'rb') as f:
            while True:
                b = f.read(1 << 20)
                if not b:
                    break
                cur.write(b)
        files[rel] = [shard_idx, off, size]
        off += size
        written += size
    sizes.append(off)
    cur.close()

    index = {
        'v': 1,
        'kind': 'extra',
        'tag': args.tag,
        'releaseBase': args.release_base or None,
        'shards': shards,
        'sizes': sizes,
        'files': files,
    }
    idx_path = os.path.join(args.out, 'asset-index.extra.json')
    with open(idx_path, 'w', encoding='utf-8') as f:
        json.dump(index, f, ensure_ascii=False, separators=(',', ':'))

    lines = []
    for name, size in zip(shards, sizes):
        p = os.path.join(args.out, name)
        lines.append(f'{sha256_of(p)}  {name}  {size}')
    lines.append(f'{sha256_of(idx_path)}  asset-index.extra.json')
    sha_path = os.path.join(args.out, 'manifest.sha256')
    with open(sha_path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')

    print(f'完成：{len(shards)} 个增量分片，{len(files)} 条索引，合计 {written} 字节')
    for l in lines:
        print('  ' + l)
    print('\n下一步：把 dist/ogk-extra-*.bin 与 asset-index.extra.json 上传到同一 Release，')
    print('asset-index.extra.json 同时提交到 Pages 仓库根目录（运行时按同源→jsDelivr→raw 顺序取）。')


if __name__ == '__main__':
    main()
