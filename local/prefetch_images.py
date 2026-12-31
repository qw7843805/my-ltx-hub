#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""LTX 本地版 · 全量图片预缓存

本地版是给自己用的：不用像在线版那样一张张碰运气等缓存命中，可以一次把全部封面、
头像（可选剧照）都下载到程序目录的 local/cache/img，之后永久从本地磁盘读。

用法（一般直接双击仓库根目录的「缓存全部封面.cmd」）：
    python local/prefetch_images.py                 # 全部封面 + 女优头像
    python local/prefetch_images.py --kind cover,avatar,shot   # 连剧照一起
    python local/prefetch_images.py --limit 20      # 先试跑 20 张
    python local/prefetch_images.py --workers 6
    python local/prefetch_images.py --server http://127.0.0.1:8788

前提：本地版服务器已经在运行（双击「启动本地版.cmd」），因为图片是通过本机的
/api/img 代理下载并写入缓存的。
特点：已缓存的图片直接跳过，可随时 Ctrl+C 中断，下次再运行会接着补；
     失败不会写入缓存，重跑会自动重试。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "local" / "cache" / "img"
EXTS = ("webp", "jpg", "jpeg", "png", "gif", "avif", "bin")
DEFAULT_SERVER = "http://127.0.0.1:8787"

# 请求本机 127.0.0.1 时绝不能走系统代理（本机开着 Clash 时尤其重要）。
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def parse_img_url(url: str):
    """把 /api/img?w=..&h=..&u=.. 解析成 (w, h, target, key)；不是 /api/img 返回 None。"""
    try:
        pu = urllib.parse.urlsplit(url)
    except Exception:
        return None
    if pu.path != "/api/img":
        return None
    q = urllib.parse.parse_qs(pu.query)
    target = (q.get("u") or [""])[0].strip()
    if not target:
        return None
    w = (q.get("w") or [""])[0].strip()
    h = (q.get("h") or [""])[0].strip()
    key = hashlib.sha1(f"{target}|{w}|{h}".encode("utf-8")).hexdigest()
    return w, h, target, key


def has_cached(cache_dir: Path, key: str) -> bool:
    for ext in EXTS:
        try:
            if (cache_dir / f"{key}.{ext}").is_file():
                return True
        except OSError:
            pass
    return False


def collect_urls(kinds: set[str]) -> tuple[list[str], dict[str, int]]:
    """从 manifest + chunks 里收集页面实际使用的 /api/img 地址（去重、保持顺序）。"""
    mpath = ROOT / "data" / "movies-manifest.json"
    if not mpath.is_file():
        raise SystemExit(f"找不到 {mpath}，请先确认仓库数据完整（可运行 更新本地数据.cmd）。")
    man = json.loads(mpath.read_text(encoding="utf-8"))
    seen: set[str] = set()
    out: list[str] = []
    counts = {"cover": 0, "avatar": 0, "shot": 0}

    def add(url: object, kind: str) -> None:
        if isinstance(url, str) and url.startswith("/api/img?") and url not in seen:
            seen.add(url)
            out.append(url)
            counts[kind] += 1

    if "avatar" in kinds:
        for v in (man.get("avatars") or {}).values():
            add(v, "avatar")

    chunks = man.get("chunks") or []
    for idx, ch in enumerate(chunks):
        rel = (ch.get("u") or ch.get("url") if isinstance(ch, dict) else None) or f"data/chunks/{idx:03d}.json"
        p = ROOT / str(rel).lstrip("/")
        if not p.is_file():
            p = ROOT / "data" / "chunks" / f"{idx:03d}.json"
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except OSError:
            continue
        items = d.get("items", d) if isinstance(d, dict) else d
        if not isinstance(items, list):
            continue
        for it in items:
            if not isinstance(it, dict):
                continue
            if "cover" in kinds:
                add(it.get("cover"), "cover")
            if "shot" in kinds:
                add(it.get("shot"), "shot")
    return out, counts


def check_server(server: str) -> dict:
    try:
        with _OPENER.open(server.rstrip("/") + "/api/local-info", timeout=4) as r:
            info = json.loads(r.read(8192))
        if not info.get("local"):
            raise ValueError("not a local edition server")
        return info
    except Exception as e:  # noqa: BLE001 - 给用户一句能看懂的话
        print(f"连不上本地版（{server}）：{e}")
        print("请先双击仓库里的「启动本地版.cmd」，等页面打开后再运行本脚本。")
        raise SystemExit(1)


def fetch_one(server: str, url: str, timeout: int) -> tuple[bool, int, str]:
    """通过本机 /api/img 下载一张图；服务端成功后会自动写入磁盘缓存。"""
    req = urllib.request.Request(server.rstrip("/") + url, headers={"User-Agent": "LTX-local-prefetch/1.0"})
    try:
        with _OPENER.open(req, timeout=timeout) as r:
            data = r.read()
            ok = (200 <= r.status < 300) and len(data) > 100
            return ok, len(data), "" if ok else f"HTTP {r.status} / {len(data)}B"
    except Exception as e:  # noqa: BLE001
        return False, 0, str(e)[:160]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="LTX 本地版 · 全量图片预缓存")
    parser.add_argument("--kind", default="cover,avatar",
                        help="要缓存的类型：cover,avatar,shot；all = 三种都要（默认 cover,avatar）")
    parser.add_argument("--workers", type=int, default=12, help="并发数（默认 12）")
    parser.add_argument("--limit", type=int, default=0, help="只处理前 N 张（0 = 全部，试跑用）")
    parser.add_argument("--server", default=DEFAULT_SERVER, help=f"本地版地址（默认 {DEFAULT_SERVER}）")
    parser.add_argument("--timeout", type=int, default=45, help="单张超时秒数（默认 45）")
    parser.add_argument("--retries", type=int, default=2, help="失败重试次数（默认 2）")
    args = parser.parse_args(argv)

    raw = args.kind.strip().lower()
    kinds = {"cover", "avatar", "shot"} if raw == "all" else {k.strip() for k in raw.split(",") if k.strip()}
    bad = kinds - {"cover", "avatar", "shot"}
    if bad or not kinds:
        print("--kind 只支持 cover,avatar,shot 或 all")
        return 2

    info = check_server(args.server)
    cache_dir = Path(info.get("img_cache") or CACHE_DIR)
    cache_dir.mkdir(parents=True, exist_ok=True)

    print("=" * 64)
    print("  LTX 本地版 · 全量图片预缓存")
    print(f"  服务：{args.server}")
    print(f"  缓存目录：{cache_dir}")
    print(f"  类型：{','.join(sorted(kinds))}")
    print("=" * 64, flush=True)

    urls, counts = collect_urls(kinds)
    print("收集到：" + "，".join(f"{k} {v}" for k, v in counts.items() if k in kinds and v) + f"，共 {len(urls)} 张（已去重）", flush=True)

    todo: list[str] = []
    for u in urls:
        p = parse_img_url(u)
        if not p:
            continue
        if has_cached(cache_dir, p[3]):
            continue
        todo.append(u)
    skipped = len(urls) - len(todo)
    if args.limit and args.limit > 0:
        todo = todo[: args.limit]
    print(f"已缓存 {skipped} 张，本次需要下载 {len(todo)} 张（并发 {args.workers}）", flush=True)
    if not todo:
        print("全部图片都已经在本地缓存里了，无需再下载。")
        return 0

    t0 = time.time()
    ok_n = skip_n = fail_n = done_n = 0
    bytes_n = 0
    failed: list[tuple[str, str]] = []
    last_report = t0
    total_run = len(todo)

    for attempt in range(max(0, args.retries) + 1):
        if not todo:
            break
        if attempt:
            print(f"\n第 {attempt} 次重试：还剩 {len(todo)} 张失败，重新排队…", flush=True)
            time.sleep(1.5)
        next_todo: list[str] = []
        with ThreadPoolExecutor(max_workers=max(1, min(16, args.workers))) as pool:
            futs = {pool.submit(fetch_one, args.server, u, args.timeout): u for u in todo}
            for fut in as_completed(futs):
                u = futs[fut]
                ok, n, err = fut.result()
                done_n += 1
                if ok:
                    ok_n += 1
                    bytes_n += n
                else:
                    # 可能是服务端已缓存（并发时别人已写入）：再检查一次缓存，存在就算成功
                    p = parse_img_url(u)
                    if p and has_cached(cache_dir, p[3]):
                        skip_n += 1
                    else:
                        next_todo.append(u)
                        if len(failed) < 12:
                            failed.append((u.split("u=")[-1][:80], err))
                now = time.time()
                if done_n % 25 == 0 or now - last_report >= 10 or done_n == total_run:
                    elapsed = max(0.001, now - t0)
                    rate = done_n / elapsed if elapsed > 0 else 0
                    print(f"  [{done_n}/{total_run}] 成功 {ok_n}，跳过 {skip_n}，失败 {len(next_todo)}，"
                          f"{rate:.1f} 张/秒，{done_n / max(1, elapsed):.0f} 张/分钟，已用 {elapsed:.0f}s", flush=True)
                    last_report = now
        todo = next_todo

    elapsed = time.time() - t0
    files_now = sum(1 for _ in cache_dir.glob("*.*"))
    try:
        size_now = sum(p.stat().st_size for p in cache_dir.glob("*.*") if p.is_file())
    except OSError:
        size_now = 0
    print("-" * 64)
    print(f"本次结束：成功 {ok_n} 张（{bytes_n / 1048576:.1f} MB），跳过 {skip_n}，失败 {len(todo)}，用时 {elapsed:.0f}s")
    print(f"缓存目录现在共 {files_now} 个文件，{size_now / 1048576:.0f} MB：{cache_dir}")
    if todo:
        print("有失败的图片（下次重跑本脚本会自动再试，不需要手动删任何东西）。示例：")
        for name, err in failed[:8]:
            print(f"  - {name}  ←  {err}")
        return 2
    print("全部完成。以后浏览页面都直接读本机缓存，不会再等图片下载。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
