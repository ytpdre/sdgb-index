# 产物清单与校验

生成时间：2026-12-16
根目录：`ogk-offline-hardening/`

## 1. 文档

| 文件 | 字节 | sha256 |
| --- | --- | --- |
| `README.md` | 5124 | `56dede834066c4b1c0ccc3353f0a082708f7efca8a664d8fa5e7bd2a7bf5e652` |
| `PLAN.md` | 2940 | `e3544f5b5c27964a85138bec89e87f8301763551bde96843fd8a9ea7a80bde6` |
| `RESEARCH.md` | 3931 | `b0a610d92a02f05df5f37a8709465d1d842a1b93ee9beaa566f69d54e0f92bbf` |
| `DECISIONS.md` | 2786 | `dbfe29567d02221e04b49d9bb28a61e452f4f4e5f9c98fd86b2999987e8d98a0` |
| `SELFTEST.md` | 3571 | `bdeb84128c08c2fe43b2b23f58cb69451eca58419074be7f6784b40a8fff5da3` |
| `TROUBLESHOOTING.md` | 3457 | `e2a4b329b32fd6fd9de1786dcc35e762712265d5d4de71cbfe1e2a64517b5696` |
| `ARTIFACTS.md` | 本文件 | — |

## 2. 传输层补丁

| 文件 | sha256 |
| --- | --- |
| `patch/player-assets.next.mjs` | `8fe9fb6c15939193ae991eeb2df8607c8fda5ece94c594d1f7a198d93b1ffdef` |
| `patch/player-assets.patch` | `7813877c6e48b8e5fb1bfed73022052bd2b80212d328a7c4da14565af93d6607` |

## 3. 自建代理 Worker

| 文件 | sha256 |
| --- | --- |
| `worker/gh-proxy-worker.js` | `9ab263ef4bce98bd49e0d11e704575166e6ce035697e09dc135a84d02e432101` |
| `worker/wrangler.toml` | `d497570beb56589e7da83920ceddf4d083283e54a2e506448e69f41bfd61200d` |
| `worker/selftest.sh` | `9958e6e82b6273731677a5dc1499a9f9f4e4ca50bf71b1010740ec1590751fba` |
| `worker/README.md` | `afedae4cc54f118893726c0f3291bae4da978457b457baea02d10df8262fbe85` |

## 4. 工具链

| 文件 | sha256 |
| --- | --- |
| `tools/build_patched_script.py` | `fac3a4c982df9e0dcb2229d62019b8b8033177762ccbebb7d0b6f70b31676ebb` |
| `tools/build_extra_index.py` | `e8146bb70044e3a3d83f9e2147accb30760f430a88bab7de67c09dbc40077351` |
| `tools/collect_miss.js` | `b1002724c75b76b5896effb1d9bf50aa0263675799172354f05a611650418840` |
| `tools/fetch_missing.py` | `223e4c42cd5e44aee0d075b2e37c0585003d402e2b32af67d3f7ac17797ae9dd` |
| `tools/ipfs_pin_plan.py` | `f313e92de57e39740635648b2ada404598dff123c08219f06640284134713e43` |
| `tools/capture_lite.py` | `f0b8fbd47f6ecd42b6530067342721422edb4e78cab3b34590b6ec6d2ebca976` |
| `tools/capture_har_warc.py` | `162583ccbb55acd624b0af3d8d1c5ea39bbbe4e72f79e6946cbb32d4f6d938c2` |

## 5. 自测装置

| 文件 | sha256 |
| --- | --- |
| `selftest/gen.py` | `7c373a19d6c7228be07326c58bb33fbf231bd27cfcdbd05279c73b00b26aec34` |
| `selftest/server2.py` | `62a0f948fce2b3a5c45a6149c856fe25508baac318beed0201c759a65e20a6a4` |
| `selftest/test.html` | `139818f468bda3d4bb1b6c0ab65dd32d6ccb3af44bccbf013945d092728dd10f` |
| `selftest/test_self.html` | `8ef27a0936671cf44ca83165854190efed8ee0fde77f69f8feb61fa10b664fd2` |
| `selftest/run.sh` | `99a0bbaacf16acf493e926aa95b353bc8036533c8feaa61a732a07e5ff57b1cc` |

## 6. 未包含的内容

- `__pycache__/*.pyc`：本地字节码缓存，与源码一一对应，不入库。
- mock 站点生成物（`temp/mock` 下上万个小文件）：可由 `selftest/run.sh` 秒级重建，不入库。
- 令牌与 `ght.env`：绝不入库。

## 7. 校验方式

```bash
# 按本文件逐项核对（Linux/macOS）
grep -oE '`[0-9a-f]{64}`' ARTIFACTS.md | tr -d '`' > /tmp/expected.txt
find . -type f -not -name ARTIFACTS.md -not -path '*/__pycache__/*' -print0 \
  | sort -z | xargs -0 sha256sum | awk '{print $1}' > /tmp/actual.txt
comm -23 <(sort /tmp/expected.txt) <(sort /tmp/actual.txt)   # 应无输出
```
