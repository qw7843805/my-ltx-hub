#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fill missing metadata of existing LTX items from JavBus detail pages.

JavDB search is guest-rate-limited and some catalogue items only have a JavBus
URL (no JavDB video id / cover), so JavBus is a useful independent metadata
channel. Detail pages give categories, actors, maker, director, date and cover.
Only EMPTY fields are filled; existing values are never overwritten and no new
works are added. Parsed pages are cached in data/javbus-gap-cache.json.

Usage:
  python scripts/fill_javbus_gaps.py --limit 200 --budget 240 --gap 0.5
"""
from __future__ import annotations

import argparse
import html as htmllib
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.parse
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "movies.json")
CACHE = os.path.join(ROOT, "data", "javbus-gap-cache.json")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
BASE = "https://www.javbus.com"
RE_TAG = re.compile(r"<[^>]+>")
RE_WS = re.compile(r"[\s　]+")

# JavBus uses a mix of traditional/simplified Chinese and a few labels that
# differ from JavDB's category names. Map only clear synonyms to official codes
# (or lists of codes); keys are normalized by norm_label() below.
LABEL_ALIASES_RAW = {
    "紧缚": ["c6=31"],          # 緊縛
    "纪录片": ["c7=97"],        # 紀錄片
    "アクメ・オーガズム": ["c1=360"],  # 絕頂高潮
    "成熟的女人": ["c4=15"],     # 熟女
    "打手槍": ["c5=102"],       # 手淫
    "偶像藝人": ["c2=32"],      # 偶像
    "通姦": ["c1=51"],          # 出軌
    "性奴": ["c1=149"],         # 奴隸
    "偷窥": ["c1=145"],         # 偷窺
    "护士": ["c2=115"],         # 護士
    "キス・接吻": ["c5=124"],    # 接吻
    "肛交": ["c5=74"],          # 肛門・肛交
    "肛内中出": ["c5=74", "c5=18"],  # 肛門・肛交 + 中出
    "野外・露出": ["c6=66", "c6=159"],  # 戶外 + 露出
    "デカチン・巨根": ["c4=98"],  # 巨大陰莖
    "花癡": ["c2=48"],          # 蕩婦
    "ビッチ": ["c2=48"],        # 蕩婦
}


def clean_text(h):
    if not h:
        return ""
    t = RE_TAG.sub(" ", h)
    t = htmllib.unescape(t)
    return RE_WS.sub(" ", t).strip()


def norm_label(s):
    s = unicodedata.normalize("NFKC", clean_text(s or "")).lower()
    return re.sub(r"[\s\-_/・。、，,.!！?？:：;；「」『』()（）【】\[\]〜~…&＆×]", "", s)


LABEL_ALIASES = {norm_label(k): v for k, v in LABEL_ALIASES_RAW.items()}


def make_genre_map(genres):
    out = {}
    for code, val in (genres or {}).items():
        names = val if isinstance(val, list) else [val]
        for n in names:
            if isinstance(n, str) and n.strip():
                k = norm_label(n)
                if k and k not in out:
                    out[k] = code
        if isinstance(code, str) and code.strip():
            out.setdefault(norm_label(code), code)
    return out


def proxify(url, w=360, h=500):
    if not isinstance(url, str) or not url.strip():
        return ""
    url = url.strip()
    if url.startswith("/api/img?"):
        return url
    if not re.match(r"^https?://", url, re.I):
        return ""
    host = urllib.parse.urlparse(url).netloc.lower()
    if host in ("www.javbus.com", "javbus.com"):
        return "/api/img?w=%d&h=%d&u=%s" % (w, h, urllib.parse.quote(url, safe=""))
    return ""


def proxy_from_env():
    for key in ("JAVBUS_PROXY", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        val = (os.environ.get(key) or "").strip()
        if val:
            return val
    return ""


def fetch_html(url, proxy=""):
    cmd = ["curl", "-sS", "-L", "-m", "30", "--compressed", "-A", UA,
           "-H", "Accept-Language: zh-CN,zh;q=0.9", "-H", "Accept: text/html,application/xhtml+xml",
           "-w", "\n__HTTP_STATUS__%{http_code}"]
    if proxy:
        cmd += ["--proxy", proxy]
    cmd.append(url)
    r = subprocess.run(cmd, capture_output=True, timeout=45)
    if r.returncode != 0:
        raise RuntimeError("curl exit %s: %s" % (r.returncode, r.stderr.decode("utf-8", "ignore")[:120]))
    text = r.stdout.decode("utf-8", "ignore")
    status = 0
    marker = "\n__HTTP_STATUS__"
    if marker in text:
        text, st = text.rsplit(marker, 1)
        try:
            status = int(st.strip() or 0)
        except ValueError:
            status = 0
    return status, text


def javbus_url(item, allow_code=False):
    u = str(item.get("url") or "").strip()
    if "javbus.com" in u:
        p = urllib.parse.urlparse(u)
        path = p.path.rstrip("/")
        if not path or path == "/":
            return ""
        return BASE + path
    if allow_code:
        code = str(item.get("code") or "").strip().upper()
        if re.match(r"^[0-9A-Z][0-9A-Z-]*\d$", code):
            return BASE + "/" + urllib.parse.quote(code)
    return ""


def javbus_url_variants(item, allow_code=False):
    """Return JavBus detail URLs, including the stripped amateur prefix.

    Many amateur labels are stored with a numeric site prefix (for example
    420POW-097), while JavBus publishes the detail page under POW-097.
    Only fall back to the stripped form when the direct code URL misses.
    """
    urls = []
    first = javbus_url(item, allow_code)
    if first:
        urls.append(first)
    if allow_code:
        code = str(item.get("code") or "").strip().upper()
        m = re.match(r"^\d{2,4}([A-Z]+-\d+)$", code)
        if m:
            alt = BASE + "/" + urllib.parse.quote(m.group(1))
            if alt not in urls:
                urls.append(alt)
    return urls


def parse_detail(html):
    out = {"labels": [], "actors": []}
    m = re.search(r"識別碼:</span>\s*<span[^>]*>([^<]+)</span>", html)
    if m:
        out["code"] = clean_text(m.group(1)).upper()
    m = re.search(r"發行日期:</span>\s*([0-9]{4}-[0-9]{2}-[0-9]{2})", html)
    if m:
        out["date"] = m.group(1)
    m = re.search(r"製作商:</span>\s*<a[^>]*>([^<]+)</a>", html)
    if m:
        out["maker"] = clean_text(m.group(1))
    m = re.search(r"導演:</span>\s*<a[^>]*>([^<]+)</a>", html)
    if m:
        out["director"] = clean_text(m.group(1))
    actors = []
    for a in re.findall(r'<div class="star-name">\s*<a[^>]*>([^<]+)</a>', html):
        name = clean_text(a)
        if name and name not in actors:
            actors.append(name)
    out["actors"] = actors
    labels = []
    for label in re.findall(r'name="gr_sel"[^>]*><a[^>]*>([^<]+)</a>', html):
        label = htmllib.unescape(label).strip()
        if label and label not in labels:
            labels.append(label)
    out["labels"] = labels
    m = re.search(r'<a class="bigImage" href="([^"]+)"', html)
    if m:
        out["cover"] = urllib.parse.urljoin(BASE, htmllib.unescape(m.group(1)))
    m = re.search(r"<h3>(.*?)</h3>", html, re.S)
    if m:
        title = clean_text(m.group(1))
        code = out.get("code") or ""
        if code and title.upper().startswith(code):
            title = title[len(code):].strip()
        out["title"] = title
    return out


def is_rate_limited(status, html):
    if status in (403, 429, 503):
        return True
    low = (html or "")[:4000].lower()
    return "just a moment" in low or "cf-chl" in low or "access denied" in low


def has_detail(html):
    return "識別碼:</span>" in html or "识别码:</span>" in html


def score_gap(item):
    w = 0
    if not item.get("title"): w += 10
    if not item.get("date"): w += 7
    if not item.get("maker"): w += 5
    if not item.get("actors"): w += 6
    if not item.get("cover"): w += 6
    if not item.get("genres"): w += 2
    if not item.get("director"): w += 1
    return w


def apply_fields(item, d, genre_map, stats):
    changed = False
    for key in ("title", "date", "maker", "director"):
        val = d.get(key)
        if val and item.get(key) in (None, "", [], {}):
            item[key] = val
            stats[key] = stats.get(key, 0) + 1
            changed = True
    if d.get("actors") and not item.get("actors"):
        item["actors"] = d["actors"]
        stats["actors"] = stats.get("actors", 0) + 1
        changed = True
    cover_url = str(d.get("cover") or "")
    if cover_url and not item.get("cover") and not re.search(r"(noimage_|logo_|placeholder|now_printing|nowprinting)", cover_url, re.I):
        cover = proxify(cover_url, 360, 500) or cover_url
        item["cover"] = cover
        stats["cover"] = stats.get("cover", 0) + 1
        changed = True
    if not item.get("genres") and d.get("labels"):
        codes = []
        for label in d["labels"]:
            key = norm_label(label)
            mapped = [genre_map[key]] if genre_map.get(key) else LABEL_ALIASES.get(key, [])
            for code in mapped:
                if code and code not in codes:
                    codes.append(code)
        if codes:
            item["genres"] = codes
            stats["genres"] = stats.get("genres", 0) + 1
            changed = True
    return changed


def save_cache(cache):
    tmp = CACHE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False)
    os.replace(tmp, CACHE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=120)
    ap.add_argument("--budget", type=float, default=240)
    ap.add_argument("--gap", type=float, default=0.6)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--try-code-url", action="store_true",
                    help="also try JavBus /CODE for items without a JavBus URL (or with a non-JavBus URL)")
    ap.add_argument("--numeric-prefix-only", action="store_true",
                    help="only process codes with a leading numeric prefix (backfill helper)")
    ap.add_argument("--missing-ttl", type=float, default=7.0,
                    help="days to remember JavBus code-direct misses (default 7)")
    args = ap.parse_args()
    proxy = proxy_from_env()
    data = json.load(open(DATA, encoding="utf-8-sig"))
    items = data.get("items") or []
    genre_map = make_genre_map(data.get("genres") or {})
    try:
        cache = json.load(open(CACHE, encoding="utf-8"))
        if not isinstance(cache, dict):
            cache = {}
    except Exception:
        cache = {}
    by_code = cache.setdefault("by_code", {})
    not_found = cache.setdefault("not_found", {})
    now_ts = int(time.time())
    stats = {}
    changed_any = False
    targets = []
    for it in items:
        if args.numeric_prefix_only and not re.match(
            r"^\d{2,4}[A-Z]+-\d+$", str(it.get("code") or "").strip().upper()
        ):
            continue
        has_bus_url = "javbus.com" in str(it.get("url") or "")
        if not javbus_url(it, args.try_code_url):
            continue
        if args.try_code_url and not has_bus_url and all(
            it.get(k) for k in ("title", "date", "maker", "actors", "genres", "cover")
        ):
            # Skip only records whose core fields are complete.  Items missing
            # maker/actors/date also benefit from the code-direct lookup even
            # when a genre and cover already exist.
            continue
        g = score_gap(it)
        if g > 0:
            targets.append((g, int(it.get("added_at") or 0), it))
    targets.sort(key=lambda x: (-x[0], -x[1], str(x[2].get("code") or "")))
    fetched = 0
    cached_hits = 0
    failed = 0
    t0 = time.time()
    for g, _, it in targets:
        code = str(it.get("code") or "").strip().upper()
        if not code:
            continue
        d = by_code.get(code)
        if isinstance(d, dict):
            not_found.pop(code, None)
            cached_hits += 1
            if apply_fields(it, d, genre_map, stats):
                changed_any = True
    pending = []
    skipped_missing = 0
    for g, _, it in targets:
        code = str(it.get("code") or "").strip().upper()
        if code and not isinstance(by_code.get(code), dict):
            seen = not_found.get(code)
            if seen and args.missing_ttl > 0 and now_ts - int(seen) < args.missing_ttl * 86400:
                skipped_missing += 1
                continue
            pending.append((code, it))
    if skipped_missing:
        stats["_recent_not_found"] = skipped_missing
    for code, it in pending:
        if fetched >= args.limit or time.time() - t0 > args.budget:
            break
        urls = javbus_url_variants(it, args.try_code_url)
        if not urls:
            continue
        hit_variant = False
        try:
            status, html = 0, ""
            for vi, url in enumerate(urls):
                status, html = fetch_html(url, proxy)
                if is_rate_limited(status, html) or has_detail(html):
                    hit_variant = vi > 0
                    break
                if vi + 1 < len(urls):
                    print("retry-variant", code, urls[vi + 1].rsplit("/", 1)[-1],
                          "status", status, flush=True)
                    time.sleep(args.gap)
            if is_rate_limited(status, html):
                failed += 1
                stats["_rate_limited"] = stats.get("_rate_limited", 0) + 1
                print("WARN rate-limited", code, "status", status, flush=True)
                if failed >= 5:
                    break
                time.sleep(max(2.0, args.gap))
                continue
            if not has_detail(html):
                not_found[code] = int(time.time())
                stats["_no_detail"] = stats.get("_no_detail", 0) + 1
                print("skip", code, "status", status, "no JavBus detail", flush=True)
                time.sleep(args.gap)
                continue
            failed = 0
            d = parse_detail(html)
            if not d.get("code"):
                failed += 1
                stats["_parse_failed"] = stats.get("_parse_failed", 0) + 1
                if failed >= 5:
                    break
                time.sleep(max(2.0, args.gap))
                continue
            not_found.pop(code, None)
            by_code[code] = d
            fetched += 1
            if hit_variant:
                stats["_variant_hits"] = stats.get("_variant_hits", 0) + 1
                print("variant-hit", code, url, flush=True)
            if apply_fields(it, d, genre_map, stats):
                changed_any = True
            if fetched % 10 == 0:
                if not args.dry_run:
                    try:
                        save_cache(cache)
                    except Exception:
                        pass
                print("fetched", fetched, "cached_hits", cached_hits,
                      "elapsed %.0fs" % (time.time() - t0),
                      "stats", {k: v for k, v in stats.items() if not k.startswith("_")}, flush=True)
        except Exception as e:
            stats["_error"] = stats.get("_error", 0) + 1
            print("WARN", code, repr(e)[:120], flush=True)
            failed += 1
            if failed >= 5:
                break
        time.sleep(args.gap)
    if changed_any and not args.dry_run:
        data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        tmp = DATA + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            f.write("\n")
        os.replace(tmp, DATA)
    if not args.dry_run:
        cache["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        save_cache(cache)
    print(json.dumps({"targets": len(targets), "fetched": fetched, "cached_hits": cached_hits,
                      "changed": changed_any, "stats": stats, "elapsed": round(time.time() - t0, 1)},
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
