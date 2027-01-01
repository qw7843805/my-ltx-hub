#!/usr/bin/env python3
"""Sync LTX-only releases from sukebei.nyaa.si into the catalogue.

What it does:
  1. Searches sukebei.nyaa.si for LTX releases (titles must contain the LTX
     marker; torrents are discovered through multi-sort searches and per-code
     prefix searches).  A committed cache (`data/nyaa-ltx-cache.json`) keeps
     previously discovered torrents so regular runs only refresh the newest
     page(s) and crawl prefixes that have not been seen before.
  2. Fills linkless "pending" works (`pending=true` / `linkPending=true`) with
     a magnet link from a matching LTX release.  Dedup is by btih (across all
     resources of the whole catalogue) and by zero-padding-normalised code.
  3. Adds works that exist on the original site (verified via the original SSR
     `/movie/<CODE>` page) but are missing from our catalogue, using the
     original SSR metadata and the LTX magnet link.  Codes that the original
     site does not know are not added, keeping the catalogue 1:1 aligned.

Network access to sukebei / the original site can be sent through a proxy via
`--proxy` or `LTX_PROXY` / `HTTPS_PROXY`.  In offline mode (`--offline`) no
network request is made and only the committed cache is applied.
"""
from __future__ import annotations

import argparse
import gzip
import html
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from datetime import datetime, timezone
from pathlib import Path

from merge_mirror_snapshots import genre_reverse_map, normalize_genres

ROOT = Path(__file__).resolve().parent.parent
MOVIES = ROOT / "data" / "movies.json"
STATE = ROOT / "data" / "nyaa-ltx-cache.json"
ORIGIN = "https://ltxlib.dpdns.org"
SUKEBEI = "https://sukebei.nyaa.si"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
DEFAULT_SORTS = ["id:desc", "id:asc", "seeders:desc", "downloads:desc", "size:desc", "size:asc"]
TRACKERS = [
    "http%3A%2F%2Fsukebei.tracker.wf%3A8888%2Fannounce",
    "udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce",
    "udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce",
    "udp%3A%2F%2Fexodus.desync.com%3A6969%2Fannounce",
    "udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce",
]
LTX_RE = re.compile(r"(?i)(?<![a-z0-9])ltx(?![a-z0-9])")
ROW_RE = re.compile(r'<tr[^>]*class="(?:default|success|danger|warning)"[^>]*>(.*?)</tr>', re.S)
# Nyaa LTX titles contain regular 2+ character studio prefixes, plus a small
# number of one-letter series such as "C-3000".  Keep the one-letter option
# allow-listed so short fragments in prose are not mistaken for work codes.
ONE_LETTER_CODE_PREFIXES = {"C"}
TOKEN_RE = re.compile(r"(?<![A-Za-z0-9])([A-Za-z0-9]{2,9}|[A-Za-z])-(\d{2,6})(?![0-9A-Za-z])")
FC2_RE = re.compile(r"(?i)FC2[-_ ]?(?:PPV[-_ ]?)?(\d{5,8})")
SIZE_RE = re.compile(r"^([\d.]+)\s*(TiB|GiB|MiB|KiB|Bytes)$")
ORIG_FIELDS = [
    "code", "title", "title_zh", "actors", "date", "maker", "cover", "url",
    "score", "votes", "pending", "shot", "missing", "waiting", "added_at",
    "director", "genres", "subtitle", "rawScore", "comments", "people",
    "likers", "lists", "series",
]


def log(*args):
    print(*args, flush=True)


def normalize_code(code: str) -> str:
    c = str(code or "").strip().upper()
    m = re.match(r"^([A-Z0-9]+)-(\d+)$", c)
    if m:
        return m.group(1) + "-" + str(int(m.group(2)))
    return c


def extract_codes(title: str) -> dict:
    """Return {normalized_code: [exact title code forms...]}."""
    out: dict[str, list[str]] = {}

    def add(prefix: str, num: str):
        prefix = prefix.upper()
        key = normalize_code(prefix + "-" + num)
        forms = [prefix + "-" + num, prefix + "-" + str(int(num))]
        for width in (3, 4, 5):
            if len(num) < width:
                forms.append(prefix + "-" + num.zfill(width))
        cur = out.setdefault(key, [])
        for f in forms:
            if f not in cur:
                cur.append(f)

    for m in TOKEN_RE.finditer(title or ""):
        prefix = m.group(1)
        if len(prefix) == 1 and prefix.upper() not in ONE_LETTER_CODE_PREFIXES:
            continue
        add(prefix, m.group(2))
    for m in FC2_RE.finditer(title or ""):
        key = "FC2-PPV-" + m.group(1)
        cur = out.setdefault(key, [])
        for f in ("FC2-PPV-" + m.group(1), "FC2-" + m.group(1)):
            if f not in cur:
                cur.append(f)
    return out


def parse_size(text: str) -> int:
    m = SIZE_RE.match(str(text or "").strip())
    if not m:
        return 0
    mult = {"Bytes": 1, "KiB": 1024, "MiB": 1024 ** 2, "GiB": 1024 ** 3, "TiB": 1024 ** 4}[m.group(2)]
    return int(float(m.group(1)) * mult)


def btih_of(magnet: str) -> str:
    m = re.search(r"btih:([0-9a-fA-F]{40})", magnet or "")
    return m.group(1).lower() if m else ""


def lower_btih_in_magnet(magnet: str) -> str:
    return re.sub(r"(btih:)([0-9a-fA-F]{40})", lambda m: m.group(1) + m.group(2).lower(), magnet)


def build_magnet(infohash: str, title: str) -> str:
    dn = urllib.parse.quote(title or "", safe="")
    return "magnet:?xt=urn:btih:" + infohash.lower() + "&dn=" + dn + "".join("&tr=" + t for t in TRACKERS)


def make_opener(proxy: str | None):
    handlers = []
    if proxy:
        handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
    return urllib.request.build_opener(*handlers)


def fetch_text(opener, url: str, tries: int = 2, timeout: int = 30) -> str:
    last = None
    for t in range(tries):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": UA,
                    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                    "Accept-Encoding": "gzip",
                },
            )
            r = opener.open(req, timeout=timeout)
            raw = r.read()
            if raw[:2] == b"\x1f\x8b" or (r.headers.get("Content-Encoding") or "").lower() == "gzip":
                raw = gzip.decompress(raw)
            return raw.decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            last = e
            if t < tries - 1:
                time.sleep(1.5 + t * 2)
    raise last  # type: ignore[misc]


def parse_search_page(txt: str) -> list[dict]:
    rows = []
    for r in ROW_RE.findall(txt):
        m = re.search(r'<a href="/view/(\d+)" title="([^"]*)"', r)
        if m:
            rid, title = m.group(1), html.unescape(m.group(2))
        else:
            m2 = re.search(r'<a href="/view/(\d+)"[^>]*>(.*?)</a>', r, re.S)
            if not m2:
                continue
            rid, title = m2.group(1), html.unescape(re.sub(r"<[^>]+>", "", m2.group(2))).strip()
        mm = re.search(r'href="(magnet:[^"]+)"', r)
        magnet = html.unescape(mm.group(1)) if mm else ""
        ts = re.search(r'data-timestamp="(\d+)"', r)
        tds = [html.unescape(re.sub(r"<[^>]+>", "", x)).strip() for x in re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)]
        size_txt = ""
        for x in tds:
            if SIZE_RE.match(x):
                size_txt = x
                break
        nums = [int(x) for x in tds if re.match(r"^\d+$", x)]
        seeders = nums[0] if len(nums) >= 3 else (nums[0] if nums else 0)
        leechers = nums[1] if len(nums) >= 3 else 0
        downloads = nums[2] if len(nums) >= 3 else 0
        if not magnet and rid:
            continue
        rows.append(
            {
                "id": rid,
                "title": title,
                "magnet": lower_btih_in_magnet(magnet),
                "ts": int(ts.group(1)) if ts else 0,
                "sizeText": size_txt,
                "seeders": seeders,
                "leechers": leechers,
                "downloads": downloads,
            }
        )
    return rows


def crawl_search_pages(opener, query_params: str, max_pages: int, delay: float, known_ids: set[str] | None = None):
    """Fetch a sukebei search result across pages.  Returns (rows, complete)."""
    rows_out = []
    seen = set()
    for p in range(1, max_pages + 1):
        url = f"{SUKEBEI}/?f=0&c=0_0&{query_params}&p={p}"
        try:
            txt = fetch_text(opener, url)
        except Exception as e:  # noqa: BLE001
            log(f"nyaa-ltx: fetch error {query_params} p={p}: {str(e)[:80]}")
            return rows_out, False
        rows = parse_search_page(txt)
        new = [r for r in rows if r["id"] not in seen]
        if not new:
            return rows_out, True
        for r in new:
            seen.add(r["id"])
            rows_out.append(r)
        if len(rows) < 25:
            return rows_out, True
        if known_ids is not None and p == 1 and all(r["id"] in known_ids for r in rows):
            # newest page fully known: no newer releases exist
            return rows_out, True
        time.sleep(delay)
    return rows_out, True


def merge_torrent(cache: dict, row: dict):
    t = cache["torrents"].setdefault(row["id"], {})
    for k in ("id", "title", "magnet", "ts", "sizeText", "seeders", "leechers", "downloads"):
        v = row.get(k)
        if k in ("seeders", "leechers", "downloads"):
            t[k] = max(int(t.get(k) or 0), int(v or 0))
        elif v is not None:
            t[k] = v


def load_state(path: Path) -> dict:
    if path.exists():
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            raw = {}
        torrents = {}
        for row in raw.get("torrents") or []:
            if isinstance(row, dict) and row.get("id"):
                torrents[str(row["id"])] = trim_torrent(row)
        return {
            "version": 1,
            "updated_at": int(raw.get("updated_at") or 0),
            "sorts_done": dict(raw.get("sorts_done") or {}),
            "prefixes_done": dict(raw.get("prefixes_done") or {}),
            "orig_meta": dict(raw.get("orig_meta") or {}),
            "torrents": torrents,
        }
    return {"version": 1, "updated_at": 0, "sorts_done": {}, "prefixes_done": {}, "orig_meta": {}, "torrents": {}}


def trim_torrent(row: dict) -> dict:
    return {
        "id": str(row.get("id") or ""),
        "title": str(row.get("title") or ""),
        "magnet": lower_btih_in_magnet(str(row.get("magnet") or "")),
        "ts": int(row.get("ts") or 0),
        "sizeText": str(row.get("sizeText") or ""),
        "seeders": int(row.get("seeders") or 0),
        "leechers": int(row.get("leechers") or 0),
        "downloads": int(row.get("downloads") or 0),
    }


def save_state(path: Path, cache: dict):
    cache["updated_at"] = int(time.time())
    payload = {
        "version": 1,
        "updated_at": cache["updated_at"],
        "sorts_done": cache["sorts_done"],
        "prefixes_done": cache["prefixes_done"],
        "orig_meta": cache["orig_meta"],
        "torrents": list(cache["torrents"].values()),
    }
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, path)


def pending_prefixes(items: list[dict]) -> list[str]:
    out = set()
    for it in items:
        if it.get("link"):
            continue
        code = str(it.get("code") or "")
        if re.match(r"^[A-Za-z0-9]{2,8}-\d{2,6}$", code):
            out.add(code.split("-")[0].upper())
    return sorted(out)


def fetch_original_item(opener, code: str):
    """Fetch original SSR item metadata.  Returns (status, item|None)."""
    url = f"{ORIGIN}/movie/{urllib.parse.quote(code)}"
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                "Accept-Encoding": "gzip",
            },
        )
        try:
            r = opener.open(req, timeout=25)
            status, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read()
        if raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        if status in (403, 429, 503, 520, 522, 524):
            return 0, None
        if status != 200:
            return status, None
        text = raw.decode("utf-8", "replace")
        m = re.search(r'id="__LTX_INIT__">(.*?)</script>', text, re.S)
        if not m:
            return 0, None
        d = json.loads(m.group(1))
        items = (d.get("firstPage") or {}).get("items") or []
        if not items:
            return 404, None
        it = items[0]
        return 200, {k: it.get(k) for k in ORIG_FIELDS}
    except Exception:  # noqa: BLE001
        return 0, None


def wrap_cover(url: str) -> str:
    if isinstance(url, str) and re.search(r"(?:logo_|noimage_|now_printing|placeholder|blank\.)", url, re.I):
        return ""
    if isinstance(url, str) and url.startswith("http"):
        return "/api/img?w=360&h=500&u=" + urllib.parse.quote(url, safe="")
    return url if isinstance(url, str) else ""


def wrap_shot(url: str) -> str:
    if isinstance(url, str) and url.startswith("http"):
        return "/api/img?w=900&u=" + urllib.parse.quote(url, safe="")
    return url if isinstance(url, str) else ""


def build_fallback_item(code: str, row: dict, magnet: str, size_bytes: int) -> dict:
    """Minimal item for an LTX release that the original site does not list."""
    raw = str(row.get("title") or "").strip()
    t = raw
    for _ in range(3):
        t = re.sub(r"^[\s+\-–—_*·]+", "", t).strip()
        t = re.sub(r"(?i)^[\[【(（]?\s*LTX[^\]】)）]*[\]】)）]?\s*", "", t).strip()
        try:
            t = re.sub(r"(?i)^" + re.escape(code) + r"[\s\-–—_]*", "", t).strip()
        except Exception:
            pass
    title = t or raw
    ts = int(row.get("ts") or 0)
    return {
        "code": str(code).upper(),
        "title": title,
        "title_zh": "",
        "actors": [],
        "date": "",
        "maker": "",
        "cover": "",
        "url": "",
        "score": None,
        "votes": 0,
        "pending": False,
        "shot": "",
        "missing": True,
        "waiting": False,
        "added_at": ts * 1000 if ts else int(time.time() * 1000),
        "director": "",
        "genres": [],
        "subtitle": None,
        "link": magnet,
        "hasLink": True,
        "linkId": "",
        "linkName": "",
        "linkPending": False,
        "linkType": "magnet",
        "links": [magnet],
        "pending_links": [],
        "size": int(size_bytes or 0),
        "rawScore": None,
        "comments": 0,
        "people": 0,
        "likers": 0,
        "lists": 0,
    }


def build_new_item(orig: dict, magnet: str, size_bytes: int, fallback_ts: int) -> dict:
    code = str(orig.get("code") or "").upper()
    item = {
        "code": code,
        "title": str(orig.get("title") or ""),
        "title_zh": str(orig.get("title_zh") or ""),
        "actors": list(orig.get("actors") or []),
        "date": str(orig.get("date") or ""),
        "maker": str(orig.get("maker") or ""),
        "cover": wrap_cover(orig.get("cover") or ""),
        "url": str(orig.get("url") or ""),
        "score": orig.get("score"),
        "votes": int(orig.get("votes") or 0),
        "pending": bool(orig.get("pending")),
        "shot": wrap_shot(orig.get("shot") or ""),
        "missing": bool(orig.get("missing")),
        "waiting": bool(orig.get("waiting")),
        "added_at": int(orig.get("added_at") or (fallback_ts * 1000) or int(time.time() * 1000)),
        "director": str(orig.get("director") or ""),
        "genres": list(orig.get("genres") or []),
        "subtitle": orig.get("subtitle"),
        "link": magnet,
        "linkPending": False,
        "linkType": "magnet",
        "links": [magnet],
        "pending_links": [],
        "size": int(size_bytes or 0),
        "rawScore": orig.get("rawScore"),
        "comments": int(orig.get("comments") or 0),
        "people": int(orig.get("people") or 0),
        "likers": int(orig.get("likers") or 0),
        "lists": int(orig.get("lists") or 0),
    }
    if orig.get("series"):
        item["series"] = orig.get("series")
    return item


def discover(cache: dict, opener, args, items: list[dict], state_path: Path):
    if args.offline:
        return
    now = time.time()
    if args.full or not cache["sorts_done"]:
        specs = DEFAULT_SORTS
    else:
        specs = ["id:desc"]
        for s in DEFAULT_SORTS:
            if s == "id:desc":
                continue
            if now - float(cache["sorts_done"].get(s) or 0) > args.sort_refresh_days * 86400:
                specs.append(s)
    for spec in specs:
        sort, order = spec.split(":")
        pages = args.newest_pages if spec == "id:desc" and not args.full else 16
        known = set(cache["torrents"].keys()) if spec == "id:desc" else None
        rows, ok = crawl_search_pages(opener, f"q=LTX&s={sort}&o={order}", pages, args.delay, known)
        for r in rows:
            merge_torrent(cache, r)
        if ok:
            cache["sorts_done"][spec] = now
        log(f"nyaa-ltx: sort {spec}: +{len(rows)} rows (total {len(cache['torrents'])})")
    # Prefix crawl for pending codes whose prefix has never been crawled.
    if args.no_prefix_crawl:
        save_state(state_path, cache)
        return
    prefixes = pending_prefixes(items)
    missing = [p for p in prefixes if p not in cache["prefixes_done"]]
    if not missing:
        save_state(state_path, cache)
        return
    deadline = time.monotonic() + max(1, args.budget)
    lock = threading.Lock()
    processed = 0
    last_save = time.time()

    def work(pfx: str):
        nonlocal processed, last_save
        rows: list[dict] = []
        seen = set()
        complete = True
        for pg in range(1, 16):
            try:
                txt = fetch_text(
                    opener,
                    f"{SUKEBEI}/?f=0&c=0_0&q=LTX%20{urllib.parse.quote(pfx)}&p={pg}",
                )
            except Exception as e:  # noqa: BLE001
                log(f"nyaa-ltx: prefix {pfx} p={pg} error {str(e)[:70]}")
                complete = False
                break
            rows_pg = parse_search_page(txt)
            new = [r for r in rows_pg if r["id"] not in seen]
            if not new:
                break
            for r in new:
                seen.add(r["id"])
                rows.append(r)
            if len(rows_pg) < 25:
                break
            time.sleep(args.delay)
        with lock:
            for r in rows:
                merge_torrent(cache, r)
            if complete:
                cache["prefixes_done"][pfx] = time.time()
            processed += 1
            if processed % 15 == 0 or time.time() - last_save > 30:
                save_state(state_path, cache)
                last_save = time.time()
                log(f"nyaa-ltx: prefixes {processed}/{len(missing)} (+{len(rows)} for {pfx}, total {len(cache['torrents'])})")

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
        pending_futs = set()
        it = iter(missing)
        exhausted = False
        while True:
            while not exhausted and len(pending_futs) < max(1, args.workers):
                if time.monotonic() >= deadline:
                    exhausted = True
                    break
                try:
                    pfx = next(it)
                except StopIteration:
                    exhausted = True
                    break
                pending_futs.add(ex.submit(work, pfx))
            if not pending_futs:
                break
            done, pending_futs = wait(pending_futs, timeout=2, return_when=FIRST_COMPLETED)
            if time.monotonic() >= deadline:
                exhausted = True
                if not done:
                    # let in-flight requests finish, but do not start new prefixes
                    done, pending_futs = wait(pending_futs)
                    if not pending_futs:
                        break
    save_state(state_path, cache)
    log(f"nyaa-ltx: prefix crawl done for {processed}/{len(missing)} missing prefixes (total prefixes done {len(cache['prefixes_done'])})")


def apply_to_catalogue(cache: dict, opener, args, movies: dict):
    items = movies.setdefault("items", [])
    genre_rev = genre_reverse_map(movies)
    by_code: dict[str, list[dict]] = {}
    for it in items:
        by_code.setdefault(normalize_code(it.get("code")), []).append(it)
    pending_by_code: dict[str, list[dict]] = {}
    for it in items:
        if not it.get("link"):
            pending_by_code.setdefault(normalize_code(it.get("code")), []).append(it)
    btih_used: dict[str, str] = {}
    for it in items:
        links = []
        if it.get("link"):
            links.append(str(it.get("link")))
        if isinstance(it.get("links"), list):
            links.extend(str(x) for x in it["links"] if x)
        if isinstance(it.get("resources"), list):
            for r in it["resources"]:
                if isinstance(r, dict) and r.get("link"):
                    links.append(str(r["link"]))
        for l in links:
            h = btih_of(l)
            if h and h not in btih_used:
                btih_used[h] = normalize_code(it.get("code"))

    # Candidate torrents for pending or unknown codes.  Only LTX releases.
    candidates: dict[str, list[dict]] = {}
    title_forms: dict[str, list[str]] = {}
    for t in cache["torrents"].values():
        title = t.get("title") or ""
        if not title or not LTX_RE.search(title):
            continue
        magnet = t.get("magnet") or ""
        if not magnet.startswith("magnet:") or not btih_of(magnet):
            continue
        for key, forms in extract_codes(title).items():
            if key in pending_by_code or key not in by_code:
                candidates.setdefault(key, []).append(t)
                cur = title_forms.setdefault(key, [])
                for f in forms:
                    if f not in cur:
                        cur.append(f)

    orig_meta = cache["orig_meta"]
    meta_budget = max(0.0, float(args.orig_budget))
    meta_deadline = time.monotonic() + meta_budget

    def meta_size(code: str) -> int:
        m = orig_meta.get(code) or {}
        it = m.get("item") if isinstance(m, dict) else None
        try:
            return int((it or {}).get("size") or 0)
        except Exception:  # noqa: BLE001
            return 0

    def ranked(code: str, rows: list[dict]) -> list[dict]:
        osz = meta_size(code)
        def key(r):
            sz = parse_size(r.get("sizeText") or "")
            diff = abs(sz - osz) / osz if osz and sz else 9.99
            return (round(diff, 4) if osz else 0, -int(r.get("seeders") or 0), -int(r.get("downloads") or 0), -int(r.get("ts") or 0))
        return sorted(rows, key=key)

    filled = 0
    filled_codes = []
    for code in sorted(pending_by_code):
        rows = candidates.get(code)
        if not rows:
            continue
        pick = None
        for r in ranked(code, rows):
            h = btih_of(r.get("magnet"))
            if h and h not in btih_used:
                pick = (r, h)
                break
        if not pick:
            continue
        r, h = pick
        magnet = lower_btih_in_magnet(r["magnet"])
        size_bytes = parse_size(r.get("sizeText") or "")
        for it in pending_by_code[code]:
            it["link"] = magnet
            it["hasLink"] = True
            it["linkType"] = "magnet"
            it["links"] = [magnet]
            it["size"] = size_bytes
            it["linkPending"] = False
            it["pending"] = False
            it["missing"] = False
            it["waiting"] = False
        btih_used[h] = code
        filled += 1
        filled_codes.append(code)

    added = 0
    added_codes = []
    skipped_404 = 0
    fallback_added = 0
    skipped_meta_error = 0
    if args.add_new:
        unknown = [c for c in candidates if c not in by_code]
        for code in sorted(unknown):
            rows = candidates.get(code) or []
            pick = None
            for r in ranked(code, rows):
                h = btih_of(r.get("magnet"))
                if h and h not in btih_used:
                    pick = (r, h)
                    break
            if not pick:
                continue
            meta = orig_meta.get(code)
            item = (meta or {}).get("item") if isinstance(meta, dict) else None
            status = (meta or {}).get("status") if isinstance(meta, dict) else None
            if not item and status != 404:
                if args.offline or time.monotonic() >= meta_deadline:
                    skipped_meta_error += 1
                    continue
                forms = title_forms.get(code) or [code]
                got_item = None
                got_status = 0
                for f in forms:
                    st, it_meta = fetch_original_item(opener, f)
                    time.sleep(0.12)
                    if st == 200 and it_meta:
                        got_item, got_status = it_meta, 200
                        break
                    if st in (200, 404):
                        got_status = st
                if got_item:
                    orig_meta[code] = {"status": 200, "item": got_item}
                    item = got_item
                    status = 200
                elif got_status == 404:
                    orig_meta[code] = {"status": 404, "item": None}
                    status = 404
                else:
                    skipped_meta_error += 1
                    continue
            r, h = pick
            magnet = lower_btih_in_magnet(r["magnet"])
            size_bytes = parse_size(r.get("sizeText") or "")
            if status == 404 or not item:
                forms = title_forms.get(code) or [code]
                canon = forms[0] if forms else code
                new_item = build_fallback_item(canon, r, magnet, size_bytes)
                skipped_404 += 1
                fallback_added += 1
            else:
                new_item = build_new_item(item, magnet, size_bytes, int(r.get("ts") or 0))
            new_item["genres"] = normalize_genres(new_item.get("genres") or [], genre_rev)
            items.append(new_item)
            by_code.setdefault(code, []).append(new_item)
            btih_used[h] = code
            added += 1
            added_codes.append(new_item.get("code") or code)

    return {
        "filled": filled,
        "filled_codes": filled_codes,
        "added": added,
        "added_codes": added_codes,
        "skipped_404": skipped_404,
        "fallback_added": fallback_added,
        "skipped_meta_error": skipped_meta_error,
        "torrents": len(cache["torrents"]),
    }


def main():
    ap = argparse.ArgumentParser(description="Sync LTX-only magnet releases from sukebei.nyaa.si")
    ap.add_argument("--proxy", default=os.environ.get("LTX_PROXY") or os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or "")
    ap.add_argument("--offline", action="store_true", help="no network; apply committed cache only")
    ap.add_argument("--no-discover", action="store_true", help="skip search discovery; apply cache (optionally fetching missing original metadata)")
    ap.add_argument("--full", action="store_true", help="refresh every broad sort order now")
    ap.add_argument("--newest-pages", type=int, default=14)
    ap.add_argument("--sort-refresh-days", type=float, default=3.0)
    ap.add_argument("--no-prefix-crawl", action="store_true")
    ap.add_argument("--budget", type=float, default=600.0, help="seconds budget for prefix crawl")
    ap.add_argument("--orig-budget", type=float, default=180.0, help="seconds budget for original SSR metadata lookups")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--delay", type=float, default=0.35)
    ap.add_argument("--add-new", dest="add_new", action="store_true", default=True)
    ap.add_argument("--no-add-new", dest="add_new", action="store_false")
    ap.add_argument("--movies", default=str(MOVIES))
    ap.add_argument("--state", default=str(STATE))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    movies_path = Path(args.movies)
    state_path = Path(args.state)
    movies = json.loads(movies_path.read_text(encoding="utf-8"))
    cache = load_state(state_path)
    opener = make_opener(args.proxy or None)
    if not args.no_discover:
        discover(cache, opener, args, movies.get("items") or [], state_path)
    stats = apply_to_catalogue(cache, opener, args, movies)
    if not args.dry_run and (stats["filled"] or stats["added"]):
        movies["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        tmp = movies_path.with_suffix(movies_path.suffix + ".tmp")
        tmp.write_text(json.dumps(movies, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        os.replace(tmp, movies_path)
    if not args.dry_run:
        save_state(state_path, cache)
    log(
        "nyaa-ltx: torrents={torrents} filled_pending={filled} added_new={added} "
        "orig_missing={skipped_404} fallback_added={fallback_added} meta_pending={skipped_meta_error}".format(**stats)
    )
    if stats["filled_codes"]:
        log("nyaa-ltx: filled sample: " + ", ".join(stats["filled_codes"][:20]))
    if stats["added_codes"]:
        log("nyaa-ltx: added sample: " + ", ".join(str(x) for x in stats["added_codes"][:20]))


if __name__ == "__main__":
    main()
