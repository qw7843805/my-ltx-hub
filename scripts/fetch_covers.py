#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch clean official covers for LTX catalog items that have no clean cover.

Sources (all official, watermark-free):
  * MGS / MGS-stage  image.mgstage.com  deterministic pb_e_{code}.jpg patterns
  * Knights Visual  www.knights-visual.com  WordPress media API (small + large)
  * MAX-A           www.max-a.co.jp  official item search -> _l.jpg / _m.jpg
  * S1              s1s1s1.com  work detail page -> cdn.up-timely.com ...-pl.jpg
  * data/cover-seeds.json  manually verified legacy mappings used as seeds

The script only fills gaps: it never overwrites an existing entry in
data/jb-cover-map.json (DMM cover map has priority in the frontend).
It is safe to run repeatedly; when nothing is added the map file is untouched.

Usage:
  python scripts/fetch_covers.py --missing
  python scripts/fetch_covers.py --codes XV-999 SONE-999 --dry-run
"""
from __future__ import annotations

import argparse
import datetime as _dt
import difflib
import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
MOVIES = os.path.join(DATA, "movies.json")
DMM_MAP = os.path.join(DATA, "dmm-cover-map.json")
JB_MAP = os.path.join(DATA, "jb-cover-map.json")
SEEDS = os.path.join(DATA, "cover-seeds.json")

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
MGS_BASE = "https://image.mgstage.com/images/"
MGS_REFERER = "https://www.mgstage.com/"
KV_BASE = "https://www.knights-visual.com"
KV_API = KV_BASE + "/wp-json/wp/v2/media"
MAXA_BASE = "https://www.max-a.co.jp"
S1_BASE = "https://s1s1s1.com"

# prefix -> (series dir, code dir, official code prefix)
# Verified against 172 official MGS covers (all 840x472 unless noted).
MGS_SERIES = {
    "259LUXU": ("luxutv", "259luxu", "259luxu"),
    "LUXU": ("luxutv", "259luxu", "259luxu"),
    "200GANA": ("nanpatv", "200gana", "200gana"),
    "GANA": ("nanpatv", "200gana", "200gana"),
    "SIRO": ("shirouto", "siro", "siro"),
    "261ARA": ("ara", "261ARA", "261ara"),
    "390JNT": ("jackson", "390jnt", "390jnt"),
    "390JAC": ("jackson", "390jac", "390jac"),
    "JAC": ("jackson", "390jac", "390jac"),
    "300MAAN": ("prestigepremium", "300maan", "300maan"),
    "MAAN": ("prestigepremium", "300maan", "300maan"),
    "300MIUM": ("prestigepremium", "300mium", "300mium"),
    "MIUM": ("prestigepremium", "300mium", "300mium"),
    "300NTK": ("magictabloid", "300ntk", "300ntk"),
    "NTK": ("magictabloid", "300ntk", "300ntk"),
    "328CNSTV": ("hamedori2nd", "328cnstv", "328cnstv"),
    "328HMDNV": ("hamedori2nd", "328hmdnv", "328hmdnv"),
    "336TNB": ("kanbi", "336tnb", "336tnb"),
    "348NTR": ("ntrnet", "348ntr", "348ntr"),
    "285ENDX": ("enanpadx", "285endx", "285endx"),
    "529STCV": ("shiroutoclover", "529stcv", "529stcv"),
    "428SUKE": ("sukekiyo", "428suke", "428suke"),
    "406FTHT": ("faleno", "406ftht", "406ftht"),
    "435MFC": ("moonforce", "435mfc", "435mfc"),
    "550ENE": ("enema", "550ene", "550ene"),
    "292MY": ("mywife", "292my", "292my"),
    "483SGK": ("hamechan", "483sgk", "483sgk"),
    "489IKUIKU": ("ikaseshirouto", "489ikuiku", "489ikuiku"),
    "546EROFV": ("renaikanojo", "546erofv", "546erofv"),
    "812MMC": ("momoco", "812mmc", "812mmc"),
    "459TEN": ("diego", "459ten", "459ten"),
}

S1_PREFIXES = ("SNIS", "SSNI", "SSIS", "SONE")


def _load_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        return default
    except Exception as exc:
        print("WARN cannot read %s: %s" % (path, exc), file=sys.stderr)
        return default


def _headers(referer=""):
    h = {"User-Agent": UA, "Accept": "text/html,application/json,image/*,*/*;q=0.8", "Accept-Language": "ja,zh-CN;q=0.9,en;q=0.8"}
    if referer:
        h["Referer"] = referer
    return h


def http_text(url, timeout=25, referer=""):
    req = urllib.request.Request(url, headers=_headers(referer))
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def probe_image(url, referer="", timeout=20):
    """Validate that url serves an actual image (reads at most 2 KiB)."""
    try:
        req = urllib.request.Request(url, headers=dict(_headers(referer), Range="bytes=0-2047"))
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = resp.read(2048)
            ctype = (resp.headers.get("Content-Type") or "").lower()
        if len(data) < 400:
            return False
        if data[:2] == b"\xff\xd8" or data[:8] == b"\x89PNG\r\n\x1a\n" or (data[:4] == b"RIFF" and data[8:12] == b"WEBP"):
            return True
        return ctype.startswith("image/") and len(data) > 1000
    except Exception:
        return False


# ---------------------------------------------------------------------------
# MGS official CDN
# ---------------------------------------------------------------------------
def mgs_candidates(code):
    if "-" not in code:
        return []
    prefix, num = code.split("-", 1)
    entry = MGS_SERIES.get(prefix)
    if not entry or not num.isdigit():
        return []
    series, cdir, official = entry
    dnum = num.zfill(3)
    return [MGS_BASE + "%s/%s/%s/pb_e_%s-%s.jpg" % (series, cdir, dnum, official, num)]


def resolve_mgs(code):
    for url in mgs_candidates(code):
        if probe_image(url, referer=MGS_REFERER):
            return url
    return None


# ---------------------------------------------------------------------------
# Knights Visual (WordPress media API)
# ---------------------------------------------------------------------------
def _kv_search(term):
    url = KV_API + "?search=" + urllib.parse.quote(term) + "&per_page=100&_fields=source_url,slug"
    arr = json.loads(http_text(url, timeout=30, referer=KV_BASE + "/"))
    return arr if isinstance(arr, list) else []


def _kv_pick(arr, wanted):
    wanted = wanted.lower()
    for it in arr:
        src = (it.get("source_url") or "").replace("http://", "https://")
        base = src.rsplit("/", 1)[-1].lower()
        if base == wanted and src:
            return src
    return ""


def resolve_kv(code):
    if not re.match(r"^KV-\d+$", code):
        return None
    low = code.lower()
    try:
        big_arr = _kv_search(low + "-00")
        small_arr = _kv_search(low)
    except Exception as exc:
        print("WARN KV search %s: %s" % (code, str(exc)[:100]), file=sys.stderr)
        return None
    big = _kv_pick(big_arr, low + "-00.jpg") or _kv_pick(big_arr, low + "-00.webp")
    small = _kv_pick(small_arr, low + ".jpg") or _kv_pick(small_arr, low + ".webp")
    if big and not probe_image(big, referer=KV_BASE + "/"):
        big = ""
    if small and not probe_image(small, referer=KV_BASE + "/"):
        small = ""
    if big and small:
        return {"p": small, "l": big}
    if big:
        return big
    if small:
        return small
    return None


# ---------------------------------------------------------------------------
# MAX-A official site
# ---------------------------------------------------------------------------
def _norm(s):
    s = unicodedata.normalize("NFKC", s or "").lower()
    return re.sub(r"[\s\-_/・。、，,.!！?？:：;；「」『』()（）【】\[\]〜~…&＆×]", "", s)


def _maxa_search(term):
    url = MAXA_BASE + "/search_item.php?search=t&word=" + urllib.parse.quote(term)
    html = http_text(url, timeout=25, referer=MAXA_BASE + "/")
    out = []
    seen = set()
    for block in re.split(r"<dl[^>]*>", html, flags=re.I):
        m = re.search(r"item_id=([0-9a-f]{32})", block)
        if not m:
            continue
        iid = m.group(1)
        if iid in seen:
            continue
        seen.add(iid)
        img_m = re.search(r"images_item/([^/\"']+)/", block)
        official = img_m.group(1) if img_m else ""
        t_m = re.search(r'<dd class="description">[\s\S]*?<li>\s*<a[^>]*>([^<]+)</a>\s*</li>', block)
        title = (t_m.group(1) if t_m else "").strip()
        if not title:
            for mm in re.finditer(r"<a[^>]*item_id=" + iid + r"[^>]*>([^<]{2,})</a>", block):
                t = re.sub(r"<[^>]+>", "", mm.group(1)).strip()
                if t and "詳細" not in t and len(t) > len(title):
                    title = t
        d_m = re.search(r'<li class="date">\s*([^<]+?)\s*</li>', block)
        date = (d_m.group(1) if d_m else "").replace("発売", "").strip()
        out.append({"item_id": iid, "official": official, "title": re.sub(r"<[^>]+>", "", title), "date": date})
    return out


def _maxa_choose(results, code, item):
    if not results:
        return None
    target = _norm(code)
    for r in results:
        if _norm(r.get("official") or "") == target:
            return r
    ctitle = _norm((item or {}).get("title") or "")
    cdate = ((item or {}).get("date") or "").strip().replace("/", "-")[:10]
    scored = []
    for r in results:
        rt = _norm(r.get("title") or "")
        rdate = (r.get("date") or "").replace("/", "-")[:10]
        sim = difflib.SequenceMatcher(None, ctitle, rt).ratio() if ctitle and rt else 0.0
        date_ok = bool(cdate and rdate and cdate == rdate)
        scored.append((date_ok, sim, r))
    scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
    date_ok, sim, best = scored[0]
    if len(results) == 1 and (date_ok or sim >= 0.6):
        return best
    if cdate:
        return best if date_ok and sim >= 0.35 else None
    return best if sim >= 0.75 else None


def _maxa_image(official):
    l_url = MAXA_BASE + "/images_item/%s/%s_l.jpg" % (official, official)
    m_url = MAXA_BASE + "/images_item/%s/%s_m.jpg" % (official, official)
    for url in (l_url, m_url):
        if probe_image(url, referer=MAXA_BASE + "/"):
            return url
    return None


def resolve_maxa(code, item):
    if not re.match(r"^XV-\d+$", code):
        return None
    try:
        results = _maxa_search(code)
        chosen = _maxa_choose(results, code, item)
        if not chosen:
            title = ((item or {}).get("title") or "").strip()
            if len(title) >= 4:
                results2 = _maxa_search(title)
                chosen = _maxa_choose(results2, code, item)
    except Exception as exc:
        print("WARN MAX-A search %s: %s" % (code, str(exc)[:100]), file=sys.stderr)
        return None
    if not chosen or not chosen.get("official"):
        return None
    return _maxa_image(chosen["official"])


# ---------------------------------------------------------------------------
# S1 official site
# ---------------------------------------------------------------------------
def _s1_base(code):
    # Catalog may prefix codes with a numeric day/category, e.g. 20SNIS-774.
    m = re.match(r"^(\d*)(" + "|".join(S1_PREFIXES) + r")-(\d+)$", code)
    if not m:
        return ""
    return m.group(2) + "-" + m.group(3)


def resolve_s1(code):
    base = _s1_base(code)
    if not base:
        return None
    slug = base.replace("-", "").upper()
    try:
        html = http_text(S1_BASE + "/works/detail/" + slug, timeout=25, referer=S1_BASE + "/")
    except Exception as exc:
        print("WARN S1 detail %s: %s" % (code, str(exc)[:100]), file=sys.stderr)
        return None
    urls = re.findall(r"https://cdn\.up-timely\.com/image/2/content/\d+/[A-Za-z0-9_-]+-pl\.jpg", html)
    if not urls:
        return None
    want = slug.lower()
    urls.sort(key=lambda u: (want not in u.rsplit("/", 1)[-1].lower(),))
    for url in urls[:3]:
        if probe_image(url, referer=S1_BASE + "/"):
            return url
    return None


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def _resolve_one(code, item):
    if mgs_candidates(code):
        url = resolve_mgs(code)
        if url:
            return url, "mgstage"
    if code.startswith("KV-"):
        url = resolve_kv(code)
        if url:
            return url, "knights-visual"
    if code.startswith("XV-"):
        url = resolve_maxa(code, item)
        if url:
            return url, "max-a"
    if _s1_base(code):
        url = resolve_s1(code)
        if url:
            return url, "s1"
    return None, ""


def main(argv=None):
    ap = argparse.ArgumentParser(description="Fetch clean official covers for LTX catalog items")
    ap.add_argument("--missing", action="store_true", help="process catalog items without clean cover (default)")
    ap.add_argument("--codes", nargs="*", default=None, help="only these codes (must already exist in catalog)")
    ap.add_argument("--limit", type=int, default=0, help="stop after N target codes (0 = all)")
    ap.add_argument("--dry-run", action="store_true", help="do not write jb-cover-map.json")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--report", default="", help="optional path for a JSON report")
    args = ap.parse_args(argv)

    movies = _load_json(MOVIES) or {}
    items = movies.get("items") or []
    by_code = {x.get("code"): x for x in items if x.get("code")}
    dmm = ((_load_json(DMM_MAP) or {}).get("map") or {})
    jb_doc = _load_json(JB_MAP) or {}
    jb = jb_doc.get("map") or {}
    if not isinstance(jb, dict):
        jb = {}

    if args.codes:
        want = [c for c in args.codes if c in by_code]
        missing = [c for c in want if c not in dmm and c not in jb]
    else:
        missing = [x["code"] for x in items if x.get("code") and x["code"] not in dmm and x["code"] not in jb]
    if args.limit > 0:
        missing = missing[:args.limit]
    print("catalog=%d dmm=%d jb=%d missing=%d" % (len(items), len(dmm), len(jb), len(missing)), flush=True)

    seeds = ((_load_json(SEEDS) or {}).get("map") or {})
    added = {}
    sources = {}
    todo = []
    for code in missing:
        if code in seeds and seeds[code]:
            added[code] = seeds[code]
            sources[code] = "seed"
        else:
            todo.append(code)
    print("seeds=%d to-resolve=%d" % (len(added), len(todo)), flush=True)

    def task(code):
        item = by_code.get(code, {})
        try:
            return code, _resolve_one(code, item)
        except Exception as exc:
            return code, (None, "error: %s" % str(exc)[:120])

    with ThreadPoolExecutor(max_workers=max(1, min(args.workers, 12))) as ex:
        futs = [ex.submit(task, c) for c in todo]
        done = 0
        for fut in as_completed(futs):
            code, (url, source) = fut.result()
            done += 1
            if url:
                added[code] = url
                sources[code] = source
                print("FOUND %-14s %-15s %s" % (code, source, url), flush=True)
            elif done % 25 == 0:
                print("progress %d/%d resolved=%d" % (done, len(todo), len(added)), flush=True)

    # Only add keys that are actually missing; never overwrite an existing clean cover.
    new_entries = {}
    for code, val in added.items():
        if code in by_code and code not in jb and val:
            new_entries[code] = val

    by_source = {}
    for code in new_entries:
        by_source[sources.get(code, "?")] = by_source.get(sources.get(code, "?"), 0) + 1
    print("RESULT target=%d added=%d by_source=%s" % (len(missing), len(new_entries), by_source), flush=True)
    if not new_entries:
        print("NO_CHANGES")
        if args.report:
            _write_report(args.report, missing, new_entries, sources, dry_run=args.dry_run)
        return 0

    if args.dry_run:
        print("DRY_RUN not writing")
        for c in sorted(new_entries):
            print("  +", c, new_entries[c])
        if args.report:
            _write_report(args.report, missing, new_entries, sources, dry_run=True)
        return 0

    jb.update(new_entries)
    jb_doc["map"] = jb
    jb_doc["count"] = len(jb)
    jb_doc["updated"] = _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tmp = JB_MAP + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(jb_doc, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    os.replace(tmp, JB_MAP)
    print("WROTE %s map=%d added=%d" % (JB_MAP, len(jb), len(new_entries)))
    if args.report:
        _write_report(args.report, missing, new_entries, sources, dry_run=False)
    return 0


def _write_report(path, missing, new_entries, sources, dry_run=False):
    rep = {
        "at": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dry_run": bool(dry_run),
        "targets": len(missing),
        "added": [{"code": c, "source": sources.get(c, ""), "url": v} for c, v in sorted(new_entries.items())],
    }
    try:
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(rep, fh, ensure_ascii=False, indent=1)
        print("REPORT", path)
    except Exception as exc:
        print("WARN report: %s" % exc, file=sys.stderr)


if __name__ == "__main__":
    raise SystemExit(main())
