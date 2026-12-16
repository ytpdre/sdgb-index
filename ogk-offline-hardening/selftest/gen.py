#!/usr/bin/env python3
"""生成最小可用的 mock 站点，用于端到端验证 player-assets.next.mjs 的三个新能力：
1) __OGK_SELF__ 作为第一优先级
2) 主索引未命中时走 asset-index.extra.json 增量索引
3) 仍未命中时记入 __OGK_MISS__

按要求 MIN_FILES=13175，主索引必须凑够 13175 条才会被接受。
"""
import json
import os
import random

ROOT = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(ROOT, 'site')
os.makedirs(SITE, exist_ok=True)
random.seed(7)

MAIN_SHARD = 'ogk-assets-1.bin'
EXTRA_SHARD = 'ogk-extra-1.bin'
MAIN_SIZE = 5 * 1024 * 1024
EXTRA_SIZE = 600 * 1024

# 主分片：随机内容，固定首段便于逐字节比对
main = bytearray(os.urandom(MAIN_SIZE))
main[0:16] = b'OGKMAINHEADER000'
open(os.path.join(SITE, MAIN_SHARD), 'wb').write(main)

extra = bytearray(os.urandom(EXTRA_SIZE))
extra[0:16] = b'OGKEXTRAHEADER00'
open(os.path.join(SITE, EXTRA_SHARD), 'wb').write(extra)

files = {}
files['Build/parts/mock-main'] = [0, 0, 4096]
for i in range(13174):
    files[f'Build/parts/filler-{i:05d}'] = [0, 4096 + (i % 1000), 128]

main_index = {
    'v': 2,
    'shards': [MAIN_SHARD],
    'sizes': [MAIN_SIZE],
    'files': files,
}
json.dump(main_index, open(os.path.join(SITE, 'asset-index.json'), 'w'), separators=(',', ':'))

extra_index = {
    'v': 1,
    'kind': 'extra',
    'shards': [EXTRA_SHARD],
    'sizes': [EXTRA_SIZE],
    'files': {'sound/mock-extra.mp3': [0, 0, 2048]},
}
json.dump(extra_index, open(os.path.join(SITE, 'asset-index.extra.json'), 'w'), separators=(',', ':'))

# 主分片与 extra 分片的期望内容摘要，供页面断言
open(os.path.join(SITE, 'expect.json'), 'w').write(json.dumps({
    'mainPath': 'Build/parts/mock-main',
    'mainBytes': list(main[0:16].decode()),
    'mainSize': 4096,
    'extraPath': 'sound/mock-extra.mp3',
    'extraSize': 2048,
    'missPath': 'sound/not-in-any-index.mp3',
}))
print('mock 站点已生成 ->', SITE)
print(' 主索引 files =', len(files))
