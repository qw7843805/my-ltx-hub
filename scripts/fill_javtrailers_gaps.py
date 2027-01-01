#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fill missing metadata of existing LTX items from public JavTrailers pages.

JavTrailers exposes its data as a Nuxt payload (``__NUXT_DATA__``) on search
and video pages.  It is used here only as an *additional metadata* source:
no items are added, no download links are written, and existing values are
never overwritten.  The search page maps a catalogue code to a content id;
the video page then supplies the Japanese/Chinese titles, release date,
studio, cast, categories and a cover image.

Only empty core fields are filled.  Categories are mapped to the catalogue's
existing genre dictionary; unknown or ambiguous labels are skipped instead of
creating new genre keys.  Responses are cached in
``data/javtrailers-gap-cache.json``.

Usage:
  python scripts/fill_javtrailers_gaps.py --limit 300 --gap 1.0 --budget 1200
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
from collections import defaultdict
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

from actor_utils import clean_actors  # noqa: E402

DATA = os.path.join(ROOT, "data", "movies.json")
CACHE = os.path.join(ROOT, "data", "javtrailers-gap-cache.json")
EXTRA_GENRES = os.path.join(SCRIPT_DIR, "genre-dictionary-extra.json")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36")
BASE = "https://javtrailers.com"

CORE_FIELDS = ("title", "title_zh", "date", "maker", "actors", "genres", "cover")
GAP_WEIGHT = {"title": 10, "title_zh": 4, "date": 7, "maker": 5,
              "actors": 6, "genres": 2, "cover": 6}

# Nuxt payload wrappers seen in the site payload.
WRAPPERS = {
    "Reactive", "ShallowRef", "Ref", "EmptyRef", "ShallowReactive",
    "Raw", "Set", "Map",
}

# Keep in sync with functions/api/img.js (plus pixhost regex below).
ALLOWED_IMAGE_HOSTS = {
    "c0.jdbstatic.com", "c1.jdbstatic.com", "c2.jdbstatic.com",
    "c3.jdbstatic.com", "c4.jdbstatic.com", "c5.jdbstatic.com",
    "cf.javfree.me", "javfree.me", "pics.dmm.co.jp",
    "image.mgstage.com", "www.knights-visual.com", "knights-visual.com",
    "www.max-a.co.jp", "cdn.up-timely.com", "www.javbus.com", "javbus.com",
    "pbs.twimg.com", "video.twimg.com", "abs.twimg.com",
    "awsimgsrc.dmm.com", "awsimgsrc.dmm.co.jp", "dl.getchu.com",
    "pic.duga.jp", "storage81000.contents.fc2.com",
    "img.javstore.net", "img2.javstore.net",
}

RE_PLACEHOLDER_IMAGE = re.compile(
    r"(noimage_|logo_|placeholder|now_printing|nowprinting|default\.(?:jpg|png|webp))", re.I
)
RE_WS = re.compile(r"[\s　]+")


def norm_code(code):
    return re.sub(r"[^A-Z0-9]", "", str(code or "").upper())


def norm_label(value):
    s = unicodedata.normalize("NFKC", str(value or "")).lower()
    return re.sub(
        r"[\s\-_/・。、，,.!！?？:：;；「」『』()（）【】\[\]〜~…&＆×]", "", s
    )


def scalar(arr, value):
    """Resolve a Nuxt payload scalar."""
    seen = 0
    while isinstance(value, int) and not isinstance(value, bool) and 0 <= value < len(arr) and seen < 50:
        x = arr[value]
        if isinstance(x, list) and len(x) == 2 and isinstance(x[0], str) and x[0] in WRAPPERS:
            value = x[1]
            seen += 1
            continue
        return x if isinstance(x, (str, int, float, bool)) or x is None else None
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return None


def container(arr, value):
    """Resolve a Nuxt payload list or object container (not recursively)."""
    seen = 0
    while isinstance(value, int) and not isinstance(value, bool) and 0 <= value < len(arr) and seen < 50:
        x = arr[value]
        if isinstance(x, list) and len(x) == 2 and isinstance(x[0], str) and x[0] in WRAPPERS:
            value = x[1]
            seen += 1
            continue
        return x
    return value


def deref_dict(arr, value):
    x = container(arr, value)
    return x if isinstance(x, dict) else None


def deref_list(arr, value):
    x = container(arr, value)
    if isinstance(x, list):
        # A wrapper like ["Reactive", [refs...]] can resolve to a nested list.
        if len(x) == 2 and isinstance(x[0], str) and x[0] in WRAPPERS:
            return deref_list(arr, x[1])
        return x
    return []


def clean_text(value):
    if value is None:
        return ""
    text = RE_WS.sub(" ", htmllib.unescape(str(value))).strip()
    # Strip wrapping quotes that occasionally come from JSON-in-string fields.
    if len(text) >= 2 and text[0] == text[-1] and text[0] in ('"', "'"):
        text = text[1:-1].strip()
    return text


def parse_video(arr, obj):
    def s(key):
        return scalar(arr, obj.get(key))

    def list_of_dicts(key):
        result = []
        for entry in deref_list(arr, obj.get(key)):
            d = deref_dict(arr, entry)
            if isinstance(d, dict):
                result.append(d)
        return result

    code = clean_text(s("dvdId"))
    content_id = clean_text(s("contentId"))
    meta = {
        "code": code,
        "contentId": content_id,
        "title": clean_text(s("jpTitle")),
        "title_zh": clean_text(s("zhTitle")),
        "title_en": clean_text(s("title")),
        "date": "",
        "image": clean_text(s("image")),
        "studio": {},
        "casts": [],
        "categories": [],
    }
    release = clean_text(s("releaseDate"))
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", release)
    if m:
        meta["date"] = m.group(1)

    studio = deref_dict(arr, obj.get("studio"))
    if studio:
        meta["studio"] = {k: clean_text(scalar(arr, studio.get(k))) for k in ("name", "jpName", "slug")}

    for row in list_of_dicts("casts"):
        name = clean_text(scalar(arr, row.get("name")))
        jp_name = clean_text(scalar(arr, row.get("jpName")))
        meta["casts"].append({"name": name, "jpName": jp_name})

    for row in list_of_dicts("categories"):
        meta["categories"].append({
            "name": clean_text(scalar(arr, row.get("name"))),
            "jpName": clean_text(scalar(arr, row.get("jpName"))),
            "zhName": clean_text(scalar(arr, row.get("zhName"))),
        })
    return meta


def parse_video_candidates(html, target_norm):
    m = re.search(r'<script[^>]+id="__NUXT_DATA__"[^>]*>(.*?)</script>', html or "", re.S)
    if not m:
        raise ValueError("missing __NUXT_DATA__")
    arr = json.loads(m.group(1))
    out = []
    seen = set()
    for obj in arr:
        if not isinstance(obj, dict) or "dvdId" not in obj or "contentId" not in obj:
            continue
        meta = parse_video(arr, obj)
        if not meta["code"] or not meta["contentId"]:
            continue
        if norm_code(meta["code"]) != target_norm:
            continue
        key = meta["contentId"]
        if key in seen:
            continue
        seen.add(key)
        out.append(meta)
    return out


def is_rate_limited(status, html):
    if status in (403, 429, 503):
        return True
    low = (html or "")[:4000].lower()
    return "just a moment" in low or "cf-chl" in low or "access denied" in low or "captcha" in low


def proxy_from_env():
    for key in ("JAVTRAILERS_PROXY", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        val = (os.environ.get(key) or "").strip()
        if val:
            return val
    return ""


def fetch_html(url, proxy=""):
    cmd = ["curl", "-sS", "-L", "-m", "35", "--compressed", "-A", UA,
           "-H", "Accept-Language: en-US,en;q=0.9",
           "-H", "Accept: text/html,application/xhtml+xml",
           "-w", "\n__HTTP_STATUS__%{http_code}"]
    if proxy:
        cmd += ["--proxy", proxy]
    cmd.append(url)
    r = subprocess.run(cmd, capture_output=True, timeout=50)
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


def load_genre_index(raw_genres):
    all_genres = dict(raw_genres or {})
    try:
        extra = json.load(open(EXTRA_GENRES, encoding="utf-8"))
        if isinstance(extra, dict):
            all_genres.update(extra)
    except Exception:
        pass
    idx = {"zh": defaultdict(set), "ja": defaultdict(set), "en": defaultdict(set)}
    for code, values in all_genres.items():
        if not isinstance(values, list):
            continue
        vals = (list(values) + ["", "", ""])[:3]
        for lang, value in zip(("zh", "en", "ja"), vals):
            key = norm_label(value)
            if key:
                idx[lang][key].add(code)
    return idx


def map_genres(categories, genre_index):
    """Map JavTrailers categories to existing genre codes conservatively.

    For each category, try zh, ja, then en names and accept only a unique
    match at the first language that yields a unique dictionary entry.
    Ambiguous or unknown labels are skipped rather than guessed.
    """
    codes = []
    for cat in categories or []:
        for lang, value in (
            ("zh", cat.get("zhName")),
            ("ja", cat.get("jpName")),
            ("en", cat.get("name")),
        ):
            key = norm_label(value)
            if not key:
                continue
            matches = genre_index[lang].get(key) or set()
            if len(matches) == 1:
                code = next(iter(matches))
                if code and code not in codes:
                    codes.append(code)
                break
    return codes


def proxify_cover(url):
    if not url:
        return ""
    url = url.strip()
    if url.startswith("//"):
        url = "https:" + url
    if not re.match(r"^https?://", url, re.I):
        return ""
    if RE_PLACEHOLDER_IMAGE.search(url):
        return ""
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if host not in ALLOWED_IMAGE_HOSTS and not re.search(r"(^|\.)pixhost\.to$", host):
        return ""
    return "/api/img?w=360&h=500&u=" + urllib.parse.quote(url, safe="")


def build_values(meta, genre_index):
    values = {}
    if meta.get("title"):
        values["title"] = meta["title"]
    if acceptable_zh_title(meta.get("title_zh")):
        values["title_zh"] = meta["title_zh"]
    if meta.get("date"):
        values["date"] = meta["date"]
    studio = meta.get("studio") or {}
    maker = clean_text(studio.get("jpName") or studio.get("name"))
    if maker and not re.search(r"^(n/?a|unknown|不明|-)$", maker, re.I):
        values["maker"] = maker
    actors = clean_actors([(c.get("jpName") or c.get("name")) for c in (meta.get("casts") or [])])
    if actors:
        values["actors"] = actors
    genres = map_genres(meta.get("categories") or [], genre_index)
    if genres:
        values["genres"] = genres
    cover = proxify_cover(meta.get("image") or "")
    if cover:
        values["cover"] = cover
    return values


_SAFE_LATIN_WORDS = {
    "av", "ntr", "dvd", "youtube", "cm", "kg", "km", "ml",
    "fa", "pro", "sp", "plus", "vs", "no", "s1",
}


def _acceptable_latin_terms(s):
    """Allow known loanwords, single-letter labels, or Title Case names."""
    stripped = re.sub(r"[（(][^）)]*[）)]", "", s)
    for m in re.finditer(r"[A-Za-z]+(?:[ \-][A-Za-z]+)*", stripped):
        words = m.group(0).split()
        if all(w.lower() in _SAFE_LATIN_WORDS or len(w) == 1 for w in words):
            continue
        if len(words) >= 2 and all(w[0].isupper() for w in words):
            continue
        return False
    return True


def acceptable_zh_title(value):
    """Reject kana-only or Latin-dominant 'zhTitle' strings.

    JavTrailers occasionally returns the untranslated Japanese name (for
    example a lone hiragana name) or an incomplete Latin+kana fragment in
    its zhTitle field.  Keep only strings that contain enough CJK ideographs
    to be a usable Chinese translation.
    """
    s = clean_text(value)
    if len(s) < 2:
        return False
    cjk = len(re.findall(r"[\u3400-\u9fff]", s))
    kana = len(re.findall(r"[\u3040-\u30ff]", s))
    latin = len(re.findall(r"[A-Za-z]", s))
    if cjk < 4:
        return False
    if kana > 0:
        return False
    if latin > cjk:
        return False
    # Spaces before CJK sentence punctuation are a strong signal of a raw
    # machine translation (e.g. "身體 ！ 名字").  Consecutive exclamation
    # marks with a space between them are tolerated.
    if re.search(r"(?<![！？。])\s+[！？。]", s):
        return False
    if not _acceptable_latin_terms(s):
        return False
    return True


def acceptable_maker(value):
    s = clean_text(value)
    if not s or len(s) > 40:
        return False
    if s.startswith("#") or "..." in s or "…" in s:
        return False
    return True


def sanitize_values(values):
    out = dict(values or {})
    if "title_zh" in out and not acceptable_zh_title(out.get("title_zh")):
        out.pop("title_zh", None)
    if "maker" in out and not acceptable_maker(out.get("maker")):
        out.pop("maker", None)
    return out


def search_code(code, proxy, gap):
    """Return (meta, source_code) for the first exact match, or (None, tried)."""
    variants = [code.upper()]
    m = re.match(r"^\d{2,4}([A-Z]+-\d+)$", code.upper())
    if m:
        variants.append(m.group(1))
    tried = []
    for variant in variants:
        tried.append(variant)
        url = BASE + "/search/" + urllib.parse.quote(variant)
        status, html = fetch_html(url, proxy)
        if is_rate_limited(status, html):
            raise RuntimeError("rate-limited status %s" % status)
        if status != 200:
            continue
        hits = parse_video_candidates(html, norm_code(variant))
        if hits:
            return hits[0], variant
        time.sleep(max(0.0, gap))
    return None, tried


def detail_for(meta, proxy):
    content_id = meta.get("contentId") or ""
    if not content_id:
        raise ValueError("missing contentId")
    url = BASE + "/video/" + urllib.parse.quote(content_id, safe="")
    status, html = fetch_html(url, proxy)
    if is_rate_limited(status, html):
        raise RuntimeError("rate-limited status %s" % status)
    if status != 200:
        raise RuntimeError("detail status %s" % status)
    hits = parse_video_candidates(html, norm_code(meta.get("code") or ""))
    if not hits:
        raise ValueError("detail payload has no exact video")
    return hits[0]


def gap_fields(item):
    return [f for f in CORE_FIELDS if not item.get(f)]


def gap_score(item):
    return sum(GAP_WEIGHT.get(f, 0) for f in gap_fields(item))


def apply_values(item, values, stats, dry_run):
    changed = []
    for key in CORE_FIELDS:
        val = values.get(key)
        if not val:
            continue
        cur = item.get(key)
        empty = not cur
        if not empty:
            continue
        if not dry_run:
            item[key] = val
        stats[key] = stats.get(key, 0) + 1
        changed.append(key)
    return changed


def summarize_lines(values, changed):
    parts = []
    for key in changed:
        val = values.get(key)
        if key in ("actors", "genres"):
            text = ",".join(str(x) for x in val)
        else:
            text = str(val)
        parts.append("%s=%s" % (key, text[:100]))
    return " | ".join(parts)


def save_cache(cache):
    tmp = CACHE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False)
    os.replace(tmp, CACHE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=300)
    ap.add_argument("--budget", type=float, default=1200, help="soft budget in seconds")
    ap.add_argument("--gap", type=float, default=1.0, help="delay between requests")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--missing-ttl", type=float, default=7.0,
                    help="days to remember JavTrailers misses")
    ap.add_argument("--codes", default="", help="comma-separated code allowlist for testing")
    args = ap.parse_args()
    proxy = proxy_from_env()
    data = json.load(open(DATA, encoding="utf-8-sig"))
    items = data.get("items") or []
    genre_index = load_genre_index(data.get("genres") or {})
    try:
        cache = json.load(open(CACHE, encoding="utf-8"))
        if not isinstance(cache, dict):
            cache = {}
    except Exception:
        cache = {}
    by_code = cache.setdefault("by_code", {})
    not_found = cache.setdefault("not_found", {})
    now_ts = int(time.time())
    allow = {c.strip().upper() for c in args.codes.split(",") if c.strip()}

    targets = []
    for it in items:
        code = str(it.get("code") or "").strip().upper()
        if not code:
            continue
        if allow and code not in allow:
            continue
        g = gap_score(it)
        if g > 0:
            targets.append((g, int(it.get("added_at") or 0), it))
    targets.sort(key=lambda x: (-x[0], -x[1], str(x[2].get("code") or "")))

    stats = {}
    changed_any = False
    cached_hits = 0
    fetched = 0
    failed = 0
    skipped_missing = 0
    notfound_count = 0
    t0 = time.time()
    consecutive_failures = 0

    # First apply cached entries without hitting the network.
    pending = []
    for g, added, it in targets:
        code = str(it.get("code") or "").strip().upper()
        cached = by_code.get(code)
        if isinstance(cached, dict):
            values = cached.get("values") if isinstance(cached.get("values"), dict) else cached
            values = sanitize_values(values)
            changed = apply_values(it, values, stats, args.dry_run)
            cached_hits += 1
            if changed:
                changed_any = True
                print(("WOULD " if args.dry_run else "FILL ") + code + " " + summarize_lines(values, changed), flush=True)
            continue
        seen = not_found.get(code)
        if seen and args.missing_ttl > 0 and now_ts - int(seen.get("ts", 0)) < args.missing_ttl * 86400:
            skipped_missing += 1
            continue
        pending.append((code, it))
    # The limit applies to network targets *after* cached hits and recent
    # misses are removed, so high-gap misses do not starve lower-gap items
    # (for example title_zh-only rows) on subsequent scheduled runs.
    if args.limit and args.limit > 0:
        pending = pending[:args.limit]

    for code, it in pending:
        if time.time() - t0 > args.budget:
            print("WARN budget reached before", code, flush=True)
            break
        try:
            meta, source_code = search_code(code, proxy, args.gap)
            if not meta:
                notfound_count += 1
                if not args.dry_run:
                    not_found[code] = {"ts": now_ts, "tried": source_code}
                    if notfound_count % 10 == 0:
                        save_cache(cache)
                print("NOMATCH", code, "tried", source_code, flush=True)
                time.sleep(max(0.0, args.gap))
                consecutive_failures = 0
                continue
            time.sleep(max(0.0, args.gap))
            detail = detail_for(meta, proxy)
            values = sanitize_values(build_values(detail, genre_index))
            if not args.dry_run:
                by_code[code] = {"fetched_at": now_ts, "source_code": source_code, "meta": detail, "values": values}
                not_found.pop(code, None)
            fetched += 1
            consecutive_failures = 0
            changed = apply_values(it, values, stats, args.dry_run)
            if changed:
                changed_any = True
                print(("WOULD " if args.dry_run else "FILL ") + code + " " + summarize_lines(values, changed), flush=True)
            else:
                print("NOCHANGE", code, "fields", gap_fields(it) or "none", flush=True)
            if fetched % 10 == 0 and not args.dry_run:
                save_cache(cache)
            time.sleep(max(0.0, args.gap))
        except Exception as e:
            failed += 1
            consecutive_failures += 1
            print("WARN", code, repr(e)[:180], flush=True)
            if consecutive_failures >= 5:
                print("WARN stopping after 5 consecutive failures", flush=True)
                break
            time.sleep(max(2.0, args.gap))

    if changed_any and not args.dry_run:
        data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        data_tmp = DATA + ".tmp"
        with open(data_tmp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            f.write("\n")
        os.replace(data_tmp, DATA)
    if not args.dry_run:
        cache["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        save_cache(cache)
    print(json.dumps({
        "targets": len(targets), "pending": len(pending), "fetched": fetched, "cached_hits": cached_hits,
        "changed": changed_any, "stats": stats, "not_found": notfound_count,
        "skipped_recent_misses": skipped_missing, "failed": failed,
        "elapsed": round(time.time() - t0, 1),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
