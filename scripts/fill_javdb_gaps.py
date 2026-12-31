#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fill missing metadata of existing LTX items from JavDB.

This follows the approach used by daily LTX snapshot maintainers:
  * resolve the JavDB video id from the item's javdb URL or its jdbstatic cover URL;
  * search https://javdb.com/search?q=<code> when no video id is known, accepting
    only an exact 番号 match;
  * fetch https://javdb.com/v/<vid> and parse title / title_zh / date / maker /
    director / actors / categories / score / votes / cover;
  * only fill EMPTY fields, never overwrite existing data or add new works;
  * map JavDB category names back to our genre codes (c1=..., c3=...);
  * cache parsed pages, rate-limit requests and stop at a time budget.

Usage:
  python scripts/fill_javdb_gaps.py --limit 100 --budget 300 --gap 1.4
"""
from __future__ import annotations

import argparse
import html as htmllib
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "movies.json")
CACHE = os.path.join(ROOT, "data", "javdb-gap-cache.json")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
BASES = ("https://javdb.com", "https://javdb570.com")
COOKIE_HEADER = ""
SEARCH_BLOCKED = False

RE_TAG = re.compile(r"<[^>]+>")
RE_WS = re.compile(r"[\s　]+")
RE_BLOCK = re.compile(r'<div class="panel-block">(.*?)</div>', re.S)
RE_LABEL = re.compile(r"<strong>\s*([^<:：]+)\s*[:：]?\s*</strong>(.*?)(?=<div class=\"panel-block\"|$)", re.S)
RE_VALUE = re.compile(r'<span class="value">(.*?)</span>', re.S)
RE_H2 = re.compile(r"<h2[^>]*>(.*?)</h2>", re.S)
RE_CURRENT = re.compile(r'<strong class="current-title">(.*?)</strong>', re.S)
RE_ORIGIN = re.compile(r'<span[^>]*class="[^"]*origin-title[^"]*"[^>]*>(.*?)</span>', re.S)
RE_CODE = re.compile(r"<strong>\s*([A-Z0-9]+-\d+)\s*</strong>")
RE_ACTOR = re.compile(r'<a class="actor-female"[^>]*>([^<]+)</a>')
RE_COVER = re.compile(r'<img[^>]+class="[^"]*video-cover[^"]*"[^>]*src="([^"]+)"', re.S)
RE_BAD_IMG = re.compile(r"(?:logo_|noimage_|now_printing|nowprinting|placeholder|blank\.)", re.I)
RE_SCORE = re.compile(r"([\d.]+)\s*分")
RE_VOTES = re.compile(r"由\s*([\d,]+)\s*人評[價价]")
RE_SEARCH_CARD = re.compile(r'<a href="/v/([A-Za-z0-9]+)"[^>]*>.*?<div class="video-title"><strong>([^<]+)</strong>', re.S)
RE_VID = re.compile(r"/v/([A-Za-z0-9]+)")
RE_COVER_VID = re.compile(r"/covers/[0-9a-z]{2}/([A-Za-z0-9]+)\.jpg")
KANA = re.compile(r"[ぁ-ゟァ-ヿ]")
HAN = re.compile(r"[一-鿿]")
BAD_HTML = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f<>"`]')


def clean_text(h):
    if not h:
        return ""
    t = RE_TAG.sub(" ", h)
    t = htmllib.unescape(t)
    return RE_WS.sub(" ", t).strip()


def norm_label(s):
    s = unicodedata.normalize("NFKC", clean_text(s or "")).lower()
    return re.sub(r"[\s\-_/・。、，,.!！?？:：;；「」『』()（）【】\[\]〜~…&＆×]", "", s)


def norm_code(c):
    c = (c or "").strip().upper()
    c = re.sub(r"^\d{2,3}(?=[A-Z])", "", c)
    m = re.match(r"^(.*?)-(\d+)$", c)
    if m:
        c = "%s-%d" % (m.group(1), int(m.group(2)))
    return c


def parse_detail(html, vid=""):
    out = {}
    if not html:
        return out
    blocks = {}
    for bm in RE_BLOCK.finditer(html):
        chunk = bm.group(1)
        lm = RE_LABEL.search(chunk)
        if not lm:
            continue
        label = lm.group(1).strip()
        vm = RE_VALUE.search(lm.group(2))
        raw = vm.group(1) if vm else lm.group(2)
        blocks.setdefault(label, raw)
    h2 = RE_H2.search(html)
    h2raw = h2.group(1) if h2 else ""
    zh = RE_CURRENT.search(h2raw)
    origin = RE_ORIGIN.search(html)
    if origin:
        out["title"] = clean_text(origin.group(1))
        # Only a real current-title is a Chinese translation.  Never fall back
        # to the original/fallback h2 text here: it is not a translation and
        # would make the cache claim a title_zh that JavDB does not provide.
        if zh:
            out["title_zh"] = clean_text(zh.group(1))
    elif zh:
        out["title"] = clean_text(zh.group(1))
    else:
        out["title"] = clean_text(h2raw)
    cm = RE_CODE.search(h2raw)
    if cm:
        out["code"] = cm.group(1)
    for label, raw in blocks.items():
        val = clean_text(raw)
        if not val:
            continue
        if label.startswith("日期") or label.startswith("发行日期") or label.startswith("發行日期"):
            out["date"] = val
        elif label.startswith("片商") or label.startswith("發行商") or label.startswith("发行商"):
            out["maker"] = val
        elif label.startswith("導演") or label.startswith("导演"):
            out["director"] = val
        elif label.startswith("演員") or label.startswith("演员"):
            out["_actors_raw"] = raw
        elif label.startswith("類別") or label.startswith("类别"):
            cats = [clean_text(a) for a in re.findall(r"<a[^>]*>(.*?)</a>", raw, re.S)]
            if not cats:
                cats = [x.strip() for x in re.split(r"[,，、/]", val) if x.strip()]
            out["categories"] = [c for c in cats if c]
        elif label.startswith("評分") or label.startswith("评分"):
            sm = RE_SCORE.search(val)
            if sm:
                try:
                    out["score"] = float(sm.group(1))
                except ValueError:
                    pass
            vm = RE_VOTES.search(val)
            if vm:
                out["votes"] = int(vm.group(1).replace(",", ""))
    if not out.get("score") or not out.get("votes"):
        # The rating value contains a nested <span class="score-stars">, so the
        # generic RE_VALUE extraction stops at the inner </span>. Parse the whole
        # rating block instead.
        rm = re.search(r"(?is)<strong>\s*(?:評分|评分)\s*[:：]?\s*</strong>(.*?)</div>", html)
        if rm:
            rating_text = clean_text(rm.group(1))
            sm = RE_SCORE.search(rating_text)
            if sm and not out.get("score"):
                try:
                    out["score"] = float(sm.group(1))
                except ValueError:
                    pass
            vm = RE_VOTES.search(rating_text)
            if vm and not out.get("votes"):
                out["votes"] = int(vm.group(1).replace(",", ""))
    acts = [clean_text(a) for a in RE_ACTOR.findall(html)]
    if not acts:
        raw = blocks.get("演員") or blocks.get("演员") or ""
        acts = [clean_text(a) for a in re.findall(r"<a[^>]*>([^<]+)</a>", raw, re.S)]
    acts = [a for a in acts if a and a not in ("未知", "未知女優")]
    if acts:
        out["actors"] = acts
    cm2 = RE_COVER.search(html)
    if not cm2:
        cm2 = re.search(r'<img[^>]+src="((?:https?:)?//c\d\.jdbstatic\.com/covers/[^"]+)"', html, re.S)
    if cm2:
        u = htmllib.unescape(cm2.group(1)).strip()
        if u.startswith("//"):
            u = "https:" + u
        if u and not RE_BAD_IMG.search(u):
            out["cover"] = u
    if vid:
        out["vid"] = vid
        out["url"] = "https://javdb.com/v/" + vid
    return out


def get_cover_vid(item):
    for key in ("url", "cover"):
        u = str(item.get(key) or "")
        if not u:
            continue
        if "/api/img?" in u:
            try:
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
                u = urllib.parse.unquote((qs.get("u") or [""])[0])
            except Exception:
                pass
        m = RE_VID.search(u) or RE_COVER_VID.search(u)
        if m:
            return m.group(1)
    return ""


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
    allowed = {"c0.jdbstatic.com", "c1.jdbstatic.com", "c2.jdbstatic.com", "c3.jdbstatic.com",
               "c4.jdbstatic.com", "c5.jdbstatic.com", "pics.dmm.co.jp", "awsimgsrc.dmm.com",
               "awsimgsrc.dmm.co.jp", "image.mgstage.com", "cf.javfree.me", "www.javbus.com"}
    if host in allowed:
        return "/api/img?w=%d&h=%d&u=%s" % (w, h, urllib.parse.quote(url, safe=""))
    return ""


def fetch_html(url):
    headers = {
        "User-Agent": UA,
        "Accept-Language": "zh-CN,zh;q=0.9",
        "Accept": "text/html,application/xhtml+xml",
    }
    if COOKIE_HEADER:
        headers["Cookie"] = COOKIE_HEADER
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "ignore")


def _cookie_pairs_from_file(path):
    """Read browser-exported JavDB cookies.

    Accepts DevTools/Cookie-Editor JSON, a Netscape cookies.txt file, or a raw
    `name=value; name2=value2` header. Only javdb.com cookies are kept; nothing
    is ever written to the catalogue or cache.
    """
    raw = open(path, encoding="utf-8-sig").read().strip()
    if not raw:
        return []
    if raw[0] in "[{":
        try:
            obj = json.loads(raw)
        except Exception:
            obj = None
        if isinstance(obj, dict) and isinstance(obj.get("cookies"), list):
            obj = obj["cookies"]
        if isinstance(obj, list):
            pairs = []
            now = time.time()
            for c in obj:
                if not isinstance(c, dict):
                    continue
                name = str(c.get("name") or "").strip()
                value = str(c.get("value") or "")
                domain = str(c.get("domain") or "").lower()
                if not name or not value:
                    continue
                if domain and "javdb.com" not in domain:
                    continue
                exp = c.get("expirationDate", c.get("expires", 0))
                try:
                    if exp and float(exp) < now:
                        continue
                except (TypeError, ValueError):
                    pass
                if "\n" not in value and "\r" not in value:
                    pairs.append((name, value))
            return pairs
        if isinstance(obj, dict):
            return [(str(k), str(v)) for k, v in obj.items()
                    if isinstance(v, (str, int, float)) and "javdb" in str(k).lower()]
    if raw.startswith("# Netscape") or "\t" in raw:
        pairs = []
        now = time.time()
        for line in raw.splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) < 7:
                continue
            domain, _flag, _path, _secure, exp, name, value = parts[:7]
            if "javdb.com" not in domain.lower():
                continue
            try:
                if exp and float(exp) < now:
                    continue
            except ValueError:
                pass
            if name and value:
                pairs.append((name.strip(), value.strip()))
        return pairs
    pairs = []
    for part in raw.replace("\n", ";").split(";"):
        if "=" not in part:
            continue
        name, value = part.split("=", 1)
        name = name.strip()
        value = value.strip()
        if name and value and "\r" not in value:
            pairs.append((name, value))
    return pairs


def is_login_page(html):
    if not html:
        return False
    m = re.search(r"<title>(.*?)</title>", html[:5000], re.S | re.I)
    title = m.group(1) if m else ""
    if "登入" in title and "JavDB" in title:
        return True
    return "/users/sign_in" in html and "video-title" not in html


def save_cache(cache):
    tmp = CACHE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False)
    os.replace(tmp, CACHE)


def search_exact(code):
    global SEARCH_BLOCKED
    if SEARCH_BLOCKED:
        return ""
    for base in BASES:
        try:
            html = fetch_html(base + "/search?q=" + urllib.parse.quote(code))
        except Exception:
            continue
        if not html:
            continue
        if is_login_page(html):
            SEARCH_BLOCKED = True
            break
        want = norm_code(code)
        for vid, c in RE_SEARCH_CARD.findall(html):
            if norm_code(c) == want:
                return vid
    return ""


def discover_prefix_vids(pending, search_cache, prefix_state, max_requests, gap, stats, cache, dry_run):
    """Resolve many no-vid items with a few JavDB code-prefix searches.

    A guest search returns up to 40 cards per page. Searching a prefix (e.g.
    `MIDA`) therefore resolves many exact codes at once. Requests are capped by
    --prefix-search; when JavDB shows its login/rate-limit page we stop at once
    and keep the page state so a later run continues without repeating work.
    """
    global SEARCH_BLOCKED
    wanted = {}
    groups = {}
    for code, vid, _it in pending:
        if vid or search_cache.get(code.upper()):
            continue
        key = norm_code(code)
        if not key:
            continue
        wanted[key] = code
        prefix = re.split(r"[-_\s]", code.strip().upper(), 1)[0]
        if prefix:
            groups.setdefault(prefix, []).append(key)
    if not groups:
        return 0

    def unresolved(prefix):
        return [k for k in groups[prefix] if wanted[k].upper() not in search_cache]

    active = [p for p in groups if not prefix_state.get(p, {}).get("done")]
    requests = 0
    found = 0
    errors = 0
    while active and requests < max_requests and not SEARCH_BLOCKED:
        prefix = max(active, key=lambda p: (len(unresolved(p)), p))
        left = unresolved(prefix)
        st = prefix_state.setdefault(prefix, {})
        if not left:
            st["done"] = True
            active.remove(prefix)
            continue
        if st.get("done"):
            active.remove(prefix)
            continue
        page = int(st.get("pages") or 0) + 1
        url = "%s/search?q=%s&f=all&page=%d" % (BASES[0], urllib.parse.quote(prefix), page)
        try:
            html = fetch_html(url)
        except Exception as e:
            errors += 1
            stats["_prefix_error"] = stats.get("_prefix_error", 0) + 1
            print("WARN prefix", prefix, repr(e)[:100], flush=True)
            if errors >= 3:
                break
            time.sleep(gap)
            continue
        requests += 1
        stats["_prefix_requests"] = stats.get("_prefix_requests", 0) + 1
        if is_login_page(html):
            SEARCH_BLOCKED = True
            stats["_prefix_blocked"] = stats.get("_prefix_blocked", 0) + 1
            print("prefix search hit JavDB login/limit page; stopping", flush=True)
            break
        cards = RE_SEARCH_CARD.findall(html)
        matched = 0
        for vid, card_code in cards:
            key = norm_code(card_code)
            code = wanted.get(key)
            if code and code.upper() not in search_cache:
                search_cache[code.upper()] = vid
                matched += 1
        found += matched
        st["pages"] = page
        st["updated"] = int(time.time())
        left = unresolved(prefix)
        if not cards:
            st["done"] = True
            active.remove(prefix)
        elif not left or len(cards) < 40:
            st["done"] = True
            active.remove(prefix)
        if not dry_run:
            save_cache(cache)
        print("prefix", prefix, "page", page, "cards", len(cards), "matched", matched,
              "left", len(left), "requests", requests, flush=True)
        time.sleep(gap)
    if found:
        stats["_prefix_found"] = stats.get("_prefix_found", 0) + found
    return found


def apply_fields(item, d, genre_map, stats):
    changed = False
    def setv(key, value, cnt_key=None):
        nonlocal changed
        if not value:
            return
        cur = item.get(key)
        if key == "genres":
            if isinstance(cur, list) and len(cur) > 0:
                return
            codes = []
            for cat in value:
                code = genre_map.get(norm_label(cat))
                if code and code not in codes:
                    codes.append(code)
            if codes:
                item[key] = codes
                stats["genres"] = stats.get("genres", 0) + 1
                changed = True
            return
        if cur not in (None, "", [], {}):
            return
        if key == "title_zh":
            if KANA.search(str(value)) or not HAN.search(str(value)):
                return
        if key == "cover":
            if RE_BAD_IMG.search(str(value)):
                return
            value = proxify(value, 360, 500) or value
        if key == "url":
            value = str(value).strip()
            if not value.startswith("https://javdb.com/"):
                return
        if isinstance(value, str):
            value = BAD_HTML.sub("", value).strip()
        if not value:
            return
        item[key] = value
        stats[key] = stats.get(key, 0) + 1
        changed = True
    setv("title", d.get("title"))
    setv("title_zh", d.get("title_zh"))
    setv("date", d.get("date"))
    setv("maker", d.get("maker"))
    setv("director", d.get("director"))
    setv("actors", d.get("actors") if isinstance(d.get("actors"), list) and d.get("actors") else "")
    setv("cover", d.get("cover"))
    setv("url", d.get("url"))
    setv("genres", d.get("categories") if isinstance(d.get("categories"), list) else [])
    if not item.get("score") and isinstance(d.get("score"), (int, float)) and d["score"] > 0:
        item["score"] = d["score"]
        stats["score"] = stats.get("score", 0) + 1
        changed = True
        if not item.get("rawScore"):
            item["rawScore"] = d["score"]
    if not item.get("votes") and isinstance(d.get("votes"), int) and d["votes"] > 0:
        item["votes"] = d["votes"]
        stats["votes"] = stats.get("votes", 0) + 1
        changed = True
    return changed


def score_gap(item):
    w = 0
    if not item.get("title"): w += 10
    if not item.get("title_zh"): w += 4
    if not item.get("date"): w += 7
    if not item.get("maker"): w += 5
    if not item.get("actors"): w += 6
    if not item.get("cover"): w += 6
    if not item.get("url"): w += 4
    if not item.get("genres"): w += 2
    if not item.get("director"): w += 1
    if not item.get("score"): w += 1
    if not item.get("votes"): w += 1
    return w


def rating_needs_refresh(item, d):
    """Old cache entries predate the nested-span rating parser; refetch once."""
    if d.get("_rating_checked"):
        return False
    return (not item.get("votes") and not d.get("votes")) or (not item.get("score") and not d.get("score"))


def main():
    global COOKIE_HEADER
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=80)
    ap.add_argument("--budget", type=float, default=300)
    ap.add_argument("--gap", type=float, default=1.2)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--prefix-search", type=int, default=0,
                    help="max JavDB code-prefix search requests to discover missing video ids")
    ap.add_argument("--no-exact-search", action="store_true",
                    help="skip per-code JavDB search (use with --prefix-search without a login cookie)")
    ap.add_argument("--rating-only", action="store_true",
                    help="only target items missing score or votes (useful for refreshing old rating cache)")
    ap.add_argument("--no-vid-only", action="store_true",
                    help="only target items without a known JavDB video id (requires the guest search endpoint)")
    ap.add_argument("--cookie-file", default=os.environ.get("JAVDB_COOKIE_FILE", ""),
                    help="browser-exported JavDB cookies (JSON/Netscape/raw header); never stored")
    args = ap.parse_args()
    pairs = []
    if args.cookie_file:
        try:
            pairs = _cookie_pairs_from_file(args.cookie_file)
        except Exception as e:
            print("WARN cookie file:", repr(e)[:100], flush=True)
    if not pairs and os.environ.get("JAVDB_COOKIE", "").strip():
        for part in os.environ["JAVDB_COOKIE"].replace("\n", ";").split(";"):
            if "=" in part:
                name, value = part.split("=", 1)
                name, value = name.strip(), value.strip()
                if name and value and "\r" not in value:
                    pairs.append((name, value))
    COOKIE_HEADER = "; ".join("%s=%s" % (k, v) for k, v in pairs)
    data = json.load(open(DATA, encoding="utf-8-sig"))
    items = data.get("items") or []
    genre_map = make_genre_map(data.get("genres") or {})
    try:
        cache = json.load(open(CACHE, encoding="utf-8"))
        if not isinstance(cache, dict): cache = {}
    except Exception:
        cache = {}
    by_vid = cache.setdefault("by_vid", {})
    search_cache = cache.setdefault("search", {})
    prefix_state = cache.setdefault("prefix", {})
    stats = {}
    changed_any = False
    targets = []
    for it in items:
        if args.rating_only and it.get("score") and it.get("votes"):
            continue
        if args.no_vid_only and get_cover_vid(it):
            continue
        g = score_gap(it)
        if g > 0:
            targets.append((g, int(it.get("added_at") or 0), it, 1 if get_cover_vid(it) else 0))
    # Items with a known JavDB video id first: detail pages still work when the
    # guest search endpoint is rate-limited; then highest missing-field weight.
    targets.sort(key=lambda x: (-x[3], -x[0], -x[1], str(x[2].get("code") or "")))
    fetched = 0
    cached_hits = 0
    blocked = 0
    pending = []
    # First apply cached pages (free); collect the rest for network lookup.
    for gscore, _, it, _has_vid in targets:
        code = str(it.get("code") or "").strip()
        if not code:
            continue
        vid = get_cover_vid(it)
        d = None
        if vid and isinstance(by_vid.get(vid), dict):
            d = by_vid[vid]
        elif not vid:
            cached_vid = search_cache.get(code.upper())
            if cached_vid:
                vid = cached_vid
                if isinstance(by_vid.get(vid), dict):
                    d = by_vid[vid]
        if d is not None:
            if rating_needs_refresh(it, d):
                d = None
        if d is not None:
            cached_hits += 1
            if apply_fields(it, d, genre_map, stats):
                changed_any = True
        else:
            pending.append((code, vid, it))
    t0 = time.time()
    if args.prefix_search > 0:
        discover_prefix_vids(pending, search_cache, prefix_state, args.prefix_search,
                             args.gap, stats, cache, args.dry_run)
        new_codes = {p[0].upper() for p in pending if not p[1] and search_cache.get(p[0].upper())}
        if new_codes:
            # Fetch the hard (no known id) items first while the run's detail budget is fresh.
            pending.sort(key=lambda p: 0 if p[0].upper() in new_codes else 1)
    for code, vid, it in pending:
        if fetched >= args.limit or time.time() - t0 > args.budget:
            break
        # need network lookup
        try:
            if not vid:
                vid = search_cache.get(code.upper(), "")
            if not vid and not args.no_exact_search and not SEARCH_BLOCKED:
                vid = search_exact(code)
                if vid:
                    search_cache[code.upper()] = vid
                time.sleep(args.gap)
            if not vid:
                stats["_no_vid"] = stats.get("_no_vid", 0) + 1
                continue
            html = ""
            for base in BASES:
                try:
                    html = fetch_html(base + "/v/" + urllib.parse.quote(vid))
                except Exception:
                    html = ""
                if html and len(html) > 5000:
                    break
            if not html or len(html) < 5000:
                blocked += 1
                stats["_fetch_failed"] = stats.get("_fetch_failed", 0) + 1
                if blocked >= 25:
                    break
                time.sleep(args.gap)
                continue
            blocked = 0
            d = parse_detail(html, vid)
            d["_rating_checked"] = True
            by_vid[vid] = d
            fetched += 1
            if apply_fields(it, d, genre_map, stats):
                changed_any = True
            if fetched % 10 == 0:
                if not args.dry_run:
                    try:
                        save_cache(cache)
                    except Exception:
                        pass
                print("fetched", fetched, "cached_hits", cached_hits, "elapsed %.0fs" % (time.time() - t0),
                      "stats", {k: v for k, v in stats.items() if not k.startswith("_")}, flush=True)
        except Exception as e:
            stats["_error"] = stats.get("_error", 0) + 1
            print("WARN", code, repr(e)[:100], flush=True)
            time.sleep(args.gap)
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
    out = {"targets": len(targets), "fetched": fetched, "cached_hits": cached_hits,
           "changed": changed_any, "stats": stats, "elapsed": round(time.time() - t0, 1)}
    if COOKIE_HEADER:
        out["cookie_pairs"] = len(pairs)
    print(json.dumps(out,
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
