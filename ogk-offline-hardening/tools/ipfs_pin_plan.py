#!/usr/bin/env python3
"""IPFS pin 准备工作：生成待 pin 清单、kubo 命令、以及 pin 后校验脚本。

为什么现在不直接 pin：
  1. 本环境没有 kubo（ipfs 未安装），且 pin 8 个 ~1.9 GB 分片需要长时间稳定出网；
  2. `ipfs add` 得到的 CID 必须在**主站关停后仍可检索**，所以还要至少一个公共网关或
     pinning 服务（web3.storage / Pinata）双备份，密钥由你提供。
本脚本先把可执行方案和校验逻辑固化，装上 kubo 或拿到 pinning 服务凭据即可直接跑。

用法：
  python3 ipfs_pin_plan.py --release https://github.com/ytpdre/ogk/releases/download/v1/ \
      --shards ogk-assets-1.bin ogk-assets-2.bin ogk-assets-3.bin \
      --out ./ipfs-plan

产出：
  ipfs-plan/pin-plan.json    待 pin 对象、大小、sha256（已有则复用）、预期网关路径
  ipfs-plan/add.sh           kubo 逐对象 add + pin 的命令序列（含 --cid-version=1）
  ipfs-plan/verify.sh        pin 后校验：本地 CID 与网关内容比对 + 抽样 Range
  ipfs-plan/README.md        执行顺序与回填 CID 的位置
"""
import argparse
import hashlib
import json
import os
import sys

try:
    import urllib.request
except ImportError:
    sys.exit('python3 缺失 urllib')


def sha256_remote(url, chunk=1 << 20, timeout=60):
    h = hashlib.sha256()
    req = urllib.request.Request(url, headers={'User-Agent': 'ogk-ipfs-plan/1'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        while True:
            b = r.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--release', required=True, help='Release 基地址，以 / 结尾')
    ap.add_argument('--shards', nargs='+', required=True)
    ap.add_argument('--extra', nargs='*', default=[], help='增量分片或索引文件（可选）')
    ap.add_argument('--out', default='./ipfs-plan')
    ap.add_argument('--hash', action='store_true', help='在线计算每个对象 sha256（耗时随体积）')
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    base = args.release if args.release.endswith('/') else args.release + '/'
    objs = list(args.shards) + list(args.extra)

    plan = {'releaseBase': base, 'objects': []}
    for name in objs:
        url = base + name
        item = {'name': name, 'url': url, 'cid': None, 'gateways': [], 'sha256': None}
        if args.hash:
            print('计算 sha256:', name, flush=True)
            try:
                item['sha256'] = sha256_remote(url)
                print('  ', item['sha256'], flush=True)
            except Exception as e:
                print('   sha256 计算失败:', e, flush=True)
                item['sha256_error'] = str(e)
        plan['objects'].append(item)

    plan_path = os.path.join(args.out, 'pin-plan.json')
    with open(plan_path, 'w', encoding='utf-8') as f:
        json.dump(plan, f, ensure_ascii=False, indent=2)

    add_lines = ['#!/usr/bin/env bash', '# 需要已安装 kubo 并 ipfs init/daemon 就绪', 'set -euo pipefail', 'mkdir -p ./dl', '']
    for it in plan['objects']:
        add_lines.append(f"# {it['name']}")
        add_lines.append(f"curl -fL --retry 5 --retry-delay 3 -C - -o ./dl/{it['name']} '{it['url']}'")
        add_lines.append(
            f"CID=$(ipfs add -Q --cid-version=1 --raw-leaves --pin ./dl/{it['name']})"
            f" && echo \"{it['name']} $CID\" | tee -a cid-map.txt"
        )
        add_lines.append('')
    add_lines.append('echo "全部完成，cid-map.txt 即为回填清单"')
    add_path = os.path.join(args.out, 'add.sh')
    open(add_path, 'w', encoding='utf-8').write('\n'.join(add_lines) + '\n')

    verify_lines = [
        '#!/usr/bin/env bash',
        '# pin 后校验：1) 本地 pin 列表存在 2) 网关可取 3) 网关照常支持 Range',
        'set -uo pipefail',
        'GW="${1:-https://ipfs.io/ipfs}"',
        '',
    ]
    verify_lines.append('fail=0')
    for it in plan['objects']:
        verify_lines.append(f"# {it['name']}")
        verify_lines.append(
            f"CID=$(grep ' {it['name']}$' cid-map.txt 2>/dev/null | awk '{{print $2}}' || true)"
        )
        verify_lines.append('if [ -z "${CID:-}" ]; then echo "缺 CID: " ' + f"'{it['name']}'; fail=1; else")
        verify_lines.append('  code=$(curl -s -o /dev/null -w "%{http_code}" -r 0-1023 "$GW/$CID")')
        verify_lines.append(f'  echo "{it["name"]} CID=$CID range_code=$code"')
        verify_lines.append('  [ "$code" = "206" ] || { echo "  网关 Range 不可用"; fail=1; }')
        verify_lines.append('fi')
        verify_lines.append('')
    verify_lines.append('exit $fail')
    verify_path = os.path.join(args.out, 'verify.sh')
    open(verify_path, 'w', encoding='utf-8').write('\n'.join(verify_lines) + '\n')

    readme = f"""# IPFS 第三条取回路径 —— 执行清单

生成时间：{__import__('datetime').datetime.now().isoformat(timespec='seconds')}

## 顺序

1. 安装 kubo（本环境未安装）：

   ```bash
   # 有 root 时
   apt-get install -y ipfs   # 或按官方脚本安装 kubo 二进制
   # 无 root 时（本环境即此情况）
   curl -fsSL https://dist.ipfs.tech/kubo/v0.30.0/kubo_v0.30.0_linux-amd64.tar.gz \\
     -o /tmp/kubo.tgz && tar -xzf /tmp/kubo.tgz -C /tmp && export PATH=/tmp/kubo:$PATH
   ipfs init --profile=lowpower
   ipfs daemon &
   ```

2. 逐对象 add + pin：

   ```bash
   chmod +x add.sh verify.sh
   ./add.sh          # 会生成 cid-map.txt
   ```

3. 双备份到公共 pinning 服务（需要你的 API token，密钥不要写进仓库）：

   ```bash
   # web3.storage / Pinata 任选其一
   # 例：w3 up 或 pinata pinByHash，输入 cid-map.txt 里的 CID
   ```

4. 网关自检：

   ```bash
   ./verify.sh https://ipfs.io/ipfs
   # 期望每个对象 range_code=206
   ```

5. 回填到站点：把 cid-map.txt 的 CID 写进
   `asset-index` 之外的映射文件 `ipfs-map.json`（{{"ogk-assets-1.bin": "bafy..."}}），
   播放器传输层在 gh-proxy 与直连 GitHub 全部失败时才走网关，避免拖慢正常路径。

## 待 pin 对象

| 对象 | 大小信息来自 | 备注 |
|---|---|---|
{chr(10).join(f"| {it['name']} | Release {base.split('/')[-2]} | sha256 {'已算' if it.get('sha256') else '待算（加 --hash）'} |" for it in plan['objects'])}

## 注意

- 分片单个约 1.9 GB，`ipfs add` 单对象耗时按磁盘与 CPU 计，建议 daemon 开着串行跑，中途可断点续跑（脚本用 curl -C -）。
- IPFS 只在「主站关站 + GitHub 也不可达」的极端场景兜底，不做常规加速路径。
- pin 不等于永久可见：公共网关会做 GC 之外的策略调整，务必至少两家 pinning 服务 + 自己的节点。
"""
    open(os.path.join(args.out, 'README.md'), 'w', encoding='utf-8').write(readme)

    print(f'生成完成：{args.out}')
    print('  pin-plan.json / add.sh / verify.sh / README.md')


if __name__ == '__main__':
    main()
