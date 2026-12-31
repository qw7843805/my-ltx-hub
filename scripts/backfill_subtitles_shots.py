#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Backfill missing Chinese subtitles and screenshots for existing LTX items.

Sources (same as the upstream snapshot/backfill ecosystem):
  * SubtitleCat  https://www.subtitlecat.com/index.php?search=<CODE>
    Only exact 番号 matches and zh-CN / zh-TW / chs .srt links are accepted.
  * JavFree      https://cf.javfree.me/HLIC/<CODE>-demosaic.jpeg
    HEAD probe for the long screenshot; found URLs are wrapped through /api/img.

Only empty fields are filled; existing values are never overwritten and no new
works are added.  The subtitle checked-list is persisted so batches advance
through the backlog across runs.

Usage:
  python scripts/backfill_subtitles_shots.py --subtitle-limit 40 --shot-limit 200 --budget 280
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "movies.json")
SUBCHK = os.path.join(ROOT, "data", "subtitle-checked.json")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")


def _norm(v):
    return re.sub(r"[^a-z0-9]", "", (v or "").lower())


def curl(url, timeout=30):
    try:
        out = subprocess.run(
            ["curl", "-sL", "--max-time", str(timeout), "-A", UA,
             "-H", "Accept-Language: zh-CN,zh;q=0.9", url],
            capture_output=True, timeout=timeout + 10)
        return out.stdout.decode("utf-8", "ignore")
    except Exception:
        return ""


def find_zh_subtitle(code, tries=4):
    """Return a SubtitleCat Chinese .srt URL for the exact code, or ''."""
    want = _norm(code)
    if not want:
        return ""
    try:
        html = curl("https://www.subtitlecat.com/index.php?search=" + urllib.parse.quote(code))
        if not html:
            return ""
        ups = []
        for m in re.findall(r'href="(subs/[^"]+)"', html):
            name = urllib.parse.unquote(m)
            base = name.split("/")[-1]
            if want not in _norm(base):
                continue
            if base.lower().endswith(".srt"):
                if re.search(r"zh[-_]?cn|zh[-_]?tw|chs|sehuatang", base, re.I):
                    return ("https://www.subtitlecat.com/" + m) if not m.startswith("http") else m
                continue
            ups.append(m)
        for m in ups[:tries]:
            page = curl("https://www.subtitlecat.com/" + m)
            for srt in re.findall(r'href="([^"]+\.srt)"', page):
                fname = srt.split("/")[-1]
                if want not in _norm(fname):
                    continue
                if re.search(r"zh[-_]?cn|zh[-_]?tw|chs", fname, re.I):
                    return srt if srt.startswith("http") else ("https://www.subtitlecat.com" + srt)
            time.sleep(0.2)
    except Exception:
        pass
    return ""


def find_shot(code):
    """Probe JavFree long-screenshot URL; return a proxied URL or ''."""
    if not code:
        return ""
    url = "https://cf.javfree.me/HLIC/%s-demosaic.jpeg" % code.upper()
    try:
        req = urllib.request.Request(url, method="HEAD", headers={
            "User-Agent": UA, "Accept": "image/avif,image/webp,image/*,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9",
        })
        with urllib.request.urlopen(req, timeout=12) as r:
            if r.status == 200 and str(r.headers.get("Content-Type") or "").startswith("image/"):
                return "/api/img?w=900&u=" + urllib.parse.quote(url, safe="")
    except Exception:
        pass
    return ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--subtitle-limit", type=int, default=40)
    ap.add_argument("--shot-limit", type=int, default=200)
    ap.add_argument("--budget", type=float, default=280)
    ap.add_argument("--gap", type=float, default=0.15)
    args = ap.parse_args()
    data = json.load(open(DATA, encoding="utf-8-sig"))
    items = data.get("items") or []
    try:
        checked = set(json.load(open(SUBCHK, encoding="utf-8")).get("checked") or [])
    except Exception:
        checked = set()
    t0 = time.time()
    stats = {"subtitle_checked": 0, "subtitle_filled": 0, "shot_checked": 0, "shot_filled": 0}
    changed = False

    sub_pool = [x for x in items
                if not (x.get("subtitle") or "").strip()
                and (x.get("code") or "").upper() not in checked]
    sub_pool.sort(key=lambda x: (x.get("added_at") or 0, x.get("code") or ""))
    for x in sub_pool:
        if stats["subtitle_checked"] >= args.subtitle_limit or time.time() - t0 >= args.budget:
            break
        code = (x.get("code") or "").upper()
        if not code:
            continue
        url = find_zh_subtitle(code)
        checked.add(code)
        stats["subtitle_checked"] += 1
        if url:
            x["subtitle"] = url
            stats["subtitle_filled"] += 1
            changed = True
        if stats["subtitle_checked"] % 10 == 0:
            print("subtitle", stats["subtitle_checked"], "filled", stats["subtitle_filled"],
                  "elapsed %.0fs" % (time.time() - t0), flush=True)

    shot_pool = [x for x in items if not (x.get("shot") or "").strip()]
    shot_pool.sort(key=lambda x: (x.get("added_at") or 0, x.get("code") or ""))
    for x in shot_pool:
        if stats["shot_checked"] >= args.shot_limit or time.time() - t0 >= args.budget:
            break
        code = (x.get("code") or "").upper()
        if not code:
            continue
        u = find_shot(code)
        stats["shot_checked"] += 1
        if u:
            x["shot"] = u
            stats["shot_filled"] += 1
            changed = True
        time.sleep(args.gap)
        if stats["shot_checked"] % 50 == 0:
            print("shot", stats["shot_checked"], "filled", stats["shot_filled"],
                  "elapsed %.0fs" % (time.time() - t0), flush=True)

    try:
        tmp = SUBCHK + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"checked": sorted(checked)}, f, ensure_ascii=False)
        os.replace(tmp, SUBCHK)
    except Exception:
        pass
    if changed:
        data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        tmp = DATA + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            f.write("\n")
        os.replace(tmp, DATA)
    stats["changed"] = changed
    stats["elapsed"] = round(time.time() - t0, 1)
    print(json.dumps(stats, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
