#!/usr/bin/env python3
"""生成 player-assets.mjs 候选补丁（不发布）。"""
SRC = 'build/pages/player-assets.mjs'
DST = 'build/pages/player-assets.next.mjs'
s = open(SRC, encoding='utf-8').read()
n0 = len(s)

OLD1 = "  const ACC = [\n    'https://gh.acmsz.top/',"
NEW1 = (
    "  // 自建 Cloudflare Workers 版 gh-proxy（可选）：globalThis.__OGK_SELF__ 有值时作为第一优先级，\n"
    "  // 公共镜像站降为备用。部署包见 output/ogk-worker/。\n"
    "  const SELF_RAW = String(globalThis.__OGK_SELF__ || '').trim();\n"
    "  const SELF = SELF_RAW ? (SELF_RAW.endsWith('/') ? SELF_RAW : SELF_RAW + '/') : '';\n"
    "  const ACC_BASE = [\n    'https://gh.acmsz.top/',"
)
assert s.count(OLD1) == 1, 'anchor1'
s = s.replace(OLD1, NEW1)

OLD2 = "    'https://cdn.gh-proxy.com/'\n  ];"
NEW2 = (
    "    'https://cdn.gh-proxy.com/'\n  ];\n"
    "  const ACC = SELF ? [SELF].concat(ACC_BASE) : ACC_BASE;"
)
assert s.count(OLD2) == 1, 'anchor2'
s = s.replace(OLD2, NEW2)

OLD3 = (
    "    const i = shardNames ? shardNames.indexOf(shard) : -1;\n"
    "    return i >= 0 && shardSizes && typeof shardSizes[i] === 'number' ? shardSizes[i] : 0;\n"
    "  }"
)
NEW3 = (
    "    const i = shardNames ? shardNames.indexOf(shard) : -1;\n"
    "    if (i >= 0 && shardSizes && typeof shardSizes[i] === 'number') return shardSizes[i];\n"
    "    // 增量分片也要能算出总长度，否则末尾块按满 4MB 请求会报分块长度不符。\n"
    "    const j = extraNames ? extraNames.indexOf(shard) : -1;\n"
    "    return j >= 0 && extraSizes && typeof extraSizes[j] === 'number' ? extraSizes[j] : 0;\n"
    "  }\n"
    "\n"
    "  // 增量索引 asset-index.extra.json：补漏资源放同一 release 的新分片，无需重打主分片。\n"
    "  // 结构 { v, shards: [...], sizes: [...], files: { path: [shardIdx, off, size] } }\n"
    "  let extraFiles = null, extraNames = null, extraSizes = null, extraPromise = null;\n"
    "  function extraIndex() {\n"
    "    if (extraFiles) return Promise.resolve(extraFiles);\n"
    "    if (!extraPromise) {\n"
    "      extraPromise = (async () => {\n"
    "        const srcs = [\n"
    "          new URL('asset-index.extra.json', location.href).href,\n"
    "          'https://cdn.jsdelivr.net/gh/' + PAGES + '@main/asset-index.extra.json',\n"
    "          'https://raw.githubusercontent.com/' + PAGES + '/main/asset-index.extra.json'\n"
    "        ];\n"
    "        for (const src of srcs) {\n"
    "          try {\n"
    "            const r = await orig(src, { cache: 'default', credentials: 'omit' });\n"
    "            if (!r.ok) continue;\n"
    "            const v = await r.json();\n"
    "            if (v && v.files && v.shards && v.sizes) {\n"
    "              extraFiles = v.files; extraNames = v.shards; extraSizes = v.sizes;\n"
    "              return extraFiles;\n"
    "            }\n"
    "          } catch (e) {}\n"
    "        }\n"
    "        return null;\n"
    "      })().catch(() => null);\n"
    "    }\n"
    "    return extraPromise;\n"
    "  }\n"
    "\n"
    "  // 增量分片名要并入主分片表，否则 ent[0] 会按主索引下标解析到错误的分片。\n"
    "  function adoptExtra(e) {\n"
    "    const name = extraNames[e[0]];\n"
    "    shardNames = shardNames || [];\n"
    "    shardSizes = shardSizes || [];\n"
    "    let gi = shardNames.indexOf(name);\n"
    "    if (gi < 0) {\n"
    "      gi = shardNames.length;\n"
    "      shardNames.push(name);\n"
    "      shardSizes.push(extraSizes[e[0]]);\n"
    "    }\n"
    "    return [gi, e[1], e[2]];\n"
    "  }"
)
assert s.count(OLD3) == 1, 'anchor3'
s = s.replace(OLD3, NEW3)

OLD4 = (
    "    if (!ent) {\n"
    "      try {\n"
    "        const d = (location.pathname || new URL(location.href).pathname).replace(/[^/]*$/, '');\n"
    "        const abs = new URL(url, location.href);"
)
NEW4 = (
    "    if (!ent) {\n"
    "      const ex = await extraIndex();\n"
    "      if (ex) {\n"
    "        let e2 = ex[path];\n"
    "        if (!e2) {\n"
    "          const c2 = path.match(/^(.*)-br-([a-f0-9]{24})$/);\n"
    "          if (c2) e2 = ex[c2[1]];\n"
    "        }\n"
    "        if (e2) ent = adoptExtra(e2);\n"
    "      }\n"
    "    }\n"
    "    if (!ent) {\n"
    "      // 真实游玩时收集清单外漏项，便于后续补抓进增量索引。\n"
    "      try {\n"
    "        const m = globalThis.__OGK_MISS__ = globalThis.__OGK_MISS__ || new Set();\n"
    "        m.add(path);\n"
    "        if (typeof globalThis.__OGK_MISS_SINK__ === 'function') globalThis.__OGK_MISS_SINK__(path);\n"
    "      } catch (e) {}\n"
    "      try {\n"
    "        const d = (location.pathname || new URL(location.href).pathname).replace(/[^/]*$/, '');\n"
    "        const abs = new URL(url, location.href);"
)
assert s.count(OLD4) == 1, 'anchor4'
s = s.replace(OLD4, NEW4)

open(DST, 'w', encoding='utf-8').write(s)
print('patched', n0, '->', len(s), '->', DST)
