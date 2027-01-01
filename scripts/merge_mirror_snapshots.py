#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Enrich the LTX catalogue from public GitHub mirror snapshots.

Sources (LTX-only catalogue mirrors):
  * DowenAI/jasna-ltx-site      data/movies.json
  * ixjx/my-ltx-hub             data/movies.json
  * jiangfenggang/my-ltx-site   data/movies.json
  * xiemoxiaoshaso-arch/ltx-data data/catalog.json (metadata only)
  * xiaoma404/my-ltx-hub        data/movies.json (full catalogue incl. pending works)

Strategy:
  * only fill EMPTY fields of existing items (never overwrite our links/status);
  * fill the link of pending (link-less) works as soon as a mirror provides one;
  * append new works when they carry a valid download link, and deduplicate every
    new resource by ed2k size+md4 or magnet btih;
  * mirrors flagged `allow_pending` may also add titled pending works without a
    link yet (they stay pending/linkPending until a later sync finds a link);
  * use ETag state to avoid re-downloading unchanged mirrors;
  * skip a mirror on network errors without failing the pipeline.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from actor_utils import clean_actors

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "movies.json")
STATE = os.path.join(ROOT, "data", "mirror-sources-state.json")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"

SOURCES = [
    {"name": "ixjx", "url": "https://raw.githubusercontent.com/ixjx/my-ltx-hub/master/data/movies.json", "full": True},
    {"name": "dowen", "url": "https://raw.githubusercontent.com/DowenAI/jasna-ltx-site/main/data/movies.json", "full": True},
    {"name": "jiangfenggang", "url": "https://raw.githubusercontent.com/jiangfenggang/my-ltx-site/main/data/movies.json", "full": True},
    {"name": "xiemo-catalog", "url": "https://raw.githubusercontent.com/xiemoxiaoshaso-arch/ltx-data/main/data/catalog.json", "full": False},
    {"name": "xiaoma", "url": "https://raw.githubusercontent.com/xiaoma404/my-ltx-hub/main/data/movies.json", "full": True, "allow_pending": False},
    {"name": "pcshmily", "url": "https://raw.githubusercontent.com/pcshmily/my-ltx-site/main/data/movies.json", "full": True},
    {"name": "qun950303", "url": "https://raw.githubusercontent.com/qun950303/jasna-ltx/main/data/movies.json", "full": True},
    {"name": "largeface", "url": "https://raw.githubusercontent.com/LargeFace/jasna-ltx/main/data/movies.json", "full": True},
    {"name": "silent1214", "url": "https://raw.githubusercontent.com/silent1214/jasna-ltx-mirror/main/data/movies.json", "full": True},
    {"name": "qw7843805", "url": "https://raw.githubusercontent.com/qw7843805/my-ltx-hub/main/data/movies.json", "full": True},
    {"name": "msinc", "url": "https://raw.githubusercontent.com/msinc1228/my-ltx-hub/main/data/movies.json", "full": True},
    # Metadata-only mirrors: only fill EMPTY fields of existing works. They
    # never add items or links, because their catalogue includes non-LTX works.
    {"name": "violxzw", "url": "https://raw.githubusercontent.com/violxzw/ltx-hub/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "ljc160200407", "url": "https://raw.githubusercontent.com/ljc160200407-del/Jasna-LTX/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "fe1lowkm1", "url": "https://raw.githubusercontent.com/fe1lowkm1/my-ltx-hub/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "longsu2122", "url": "https://raw.githubusercontent.com/longsu2122-ctrl/my-ltx-hub/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "jiwxan", "url": "https://raw.githubusercontent.com/Jiwxan/jasna-ltx-site/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "iych33", "url": "https://raw.githubusercontent.com/IYCH33/jasna-ltx-site/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "mbgmbgmbg", "url": "https://raw.githubusercontent.com/mbgmbgmbg/mbgmbgmbg.github.io/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "zccguagua", "url": "https://raw.githubusercontent.com/zccguagua/my-ltx-hub/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "aaaisan", "url": "https://raw.githubusercontent.com/aaaisan/my-ltx-hub/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "tanyi0815", "url": "https://raw.githubusercontent.com/tanyi0815/ltx-zysync-hub/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "qwasddd", "url": "https://raw.githubusercontent.com/qwasddd/ltx-site-fnos/main/site/data/movies.json", "full": True, "metadata_only": True},
    {"name": "zybzhong", "url": "https://raw.githubusercontent.com/zybzhong/my-ltx-hub/main/data/movies.json", "full": True, "metadata_only": True},
    {"name": "ilanlande", "url": "https://raw.githubusercontent.com/ilanlande/my-ltx-hub/main/data/movies.json", "full": True, "metadata_only": True},
]
KANA = re.compile(r"[ぁ-ゟァ-ヿ]")
HAN = re.compile(r"[一-鿿]")
ALLOW_IMG = {
    "c0.jdbstatic.com", "c1.jdbstatic.com", "c2.jdbstatic.com", "c3.jdbstatic.com", "c4.jdbstatic.com", "c5.jdbstatic.com",
    "cf.javfree.me", "javfree.me", "pics.dmm.co.jp", "image.mgstage.com", "www.knights-visual.com", "knights-visual.com",
    "www.max-a.co.jp", "cdn.up-timely.com", "www.javbus.com", "javbus.com", "pbs.twimg.com", "video.twimg.com", "abs.twimg.com",
    "awsimgsrc.dmm.com", "awsimgsrc.dmm.co.jp", "dl.getchu.com", "pic.duga.jp", "storage81000.contents.fc2.com",
    "img.javstore.net", "img2.javstore.net",
}


def host_allowed(h):
    h = (h or "").lower()
    return h in ALLOW_IMG or h.endswith(".pixhost.to") or h == "pixhost.to"


def proxify(u, w=360, h=500):
    if not isinstance(u, str) or not u.strip():
        return ""
    u = u.strip()
    if u.startswith("/api/img?"):
        return u
    if not re.match(r"^https?://", u, re.I):
        return ""
    host = urllib.parse.urlparse(u).netloc.lower()
    if host_allowed(host):
        return "/api/img?w=%d&h=%d&u=%s" % (w, h, urllib.parse.quote(u, safe=""))
    return u


def valid_link(l):
    return isinstance(l, str) and (l.startswith("ed2k://|file|") or l.startswith("magnet:?"))


def link_key(l):
    if not isinstance(l, str):
        return ""
    l = l.strip()
    if l.startswith("ed2k://|file|"):
        p = l.split("|")
        if len(p) > 4:
            return "ed2k:%s:%s" % (p[3].strip(), p[4].strip().lower())
        return "ed2k:" + l.lower()
    if l.startswith("magnet:?"):
        m = re.search(r"[?&]xt=urn:btih:([^&]+)", l, re.I)
        return "magnet:" + (m.group(1).lower() if m else l.lower())
    return l.lower()


def links_of(it):
    out = []
    for l in (it.get("links") or []):
        if valid_link(l) and l not in out:
            out.append(l.strip())
    if not out and valid_link(it.get("link")):
        out = [it["link"].strip()]
    for r in (it.get("resources") or []):
        if isinstance(r, dict):
            l = r.get("link") or r.get("url") or ""
            if valid_link(l) and l not in out:
                out.append(l.strip())
    return out


def canon_code(code):
    """Normalise zero-padding variants (JUR-081 == JUR-81) for duplicate checks."""
    c = str(code or "").strip().upper()
    m = re.match(r"^(.*?)(\d+)$", c)
    if not m:
        return c
    return m.group(1) + str(int(m.group(2)))


def load_original_allowlist():
    """Optional 1:1 code allow-list harvested from the original site."""
    path = os.path.join(ROOT, "data", "original-codes.json")
    if not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except Exception:
        return None
    if isinstance(raw, list) and raw:
        return {canon_code(str(x)) for x in raw if str(x).strip()}
    return None


def norm_genre_label(s):
    s = unicodedata.normalize("NFKC", str(s or "")).lower()
    return re.sub(r"[\s\-_/・。、，,.!！?？:：;；「」『』()（）【】\[\]〜~…&＆×]", "", s)


def genre_reverse_map(data):
    """zh/en/ja label -> official cX=Y genre code, from our own genre dictionary."""
    rev = {}
    g = data.get("genres") or {}
    if isinstance(g, dict):
        for k, v in g.items():
            if isinstance(v, list):
                for lab in v:
                    if isinstance(lab, str) and lab.strip():
                        rev.setdefault(norm_genre_label(lab), str(k))
            rev.setdefault(norm_genre_label(k), str(k))
    return rev


def normalize_genres(genres, rev):
    out = []
    for g in genres or []:
        if not isinstance(g, str) or not g.strip():
            continue
        g = g.strip()
        val = rev.get(norm_genre_label(g))
        if not val:
            # Never keep raw display names in the genre array; unknown labels
            # are dropped instead of breaking the code-based filter UI.
            continue
        if val not in out:
            out.append(val)
    return out


def link_type(l):
    if str(l).startswith("ed2k://"):
        return "ed2k"
    if str(l).startswith("magnet:?"):
        return "magnet"
    return ""


def ed2k_size(l):
    if str(l).startswith("ed2k://|file|"):
        p = str(l).split("|")
        if len(p) > 3:
            try:
                return int(p[3])
            except Exception:
                pass
    return 0


def fetch(url, etag=None, timeout=90):
    headers = {"User-Agent": UA, "Accept": "application/json,*/*"}
    if etag:
        headers["If-None-Match"] = etag
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(), r.headers.get("ETag"), r.headers.get("Last-Modified")
    except urllib.error.HTTPError as e:
        if e.code == 304:
            return 304, b"", etag, None
        raise


def fill_existing(it, src, stats, genre_rev):
    changed = False
    def put(key, val):
        nonlocal changed
        if not val:
            return
        cur = it.get(key)
        if cur not in (None, "", [], {}):
            return
        if key == "title_zh":
            if KANA.search(str(val)) or not HAN.search(str(val)):
                return
        if key in ("cover", "shot"):
            if re.search(r"(noimage_|now_printing|nowprinting|placeholder|logo_)", str(val), re.I):
                return
            val = proxify(val, 360, 500) if key == "cover" else proxify(val, 900, 0)
            if not val:
                return
        if key == "url":
            if not str(val).startswith(("http://", "https://")):
                return
        if isinstance(val, str):
            val = val.strip()
        if not val:
            return
        it[key] = val
        stats[key] = stats.get(key, 0) + 1
        changed = True
    for key in ("title", "title_zh", "date", "maker", "director", "url", "subtitle"):
        put(key, src.get(key))
        put("actors", clean_actors(src.get("actors")) if isinstance(src.get("actors"), list) and src.get("actors") else None)
    put("genres", normalize_genres(src.get("genres"), genre_rev) if isinstance(src.get("genres"), list) else None)
    put("cover", src.get("cover"))
    put("shot", src.get("shot"))
    if not it.get("score") and isinstance(src.get("score"), (int, float)) and src.get("score") > 0:
        it["score"] = src["score"]; stats["score"] = stats.get("score", 0) + 1; changed = True
    if not it.get("rawScore") and isinstance(src.get("rawScore"), (int, float)) and src.get("rawScore") > 0:
        it["rawScore"] = src["rawScore"]; stats["rawScore"] = stats.get("rawScore", 0) + 1; changed = True
    if not it.get("votes") and isinstance(src.get("votes"), (int, float)) and src.get("votes") > 0:
        it["votes"] = int(src["votes"]); stats["votes"] = stats.get("votes", 0) + 1; changed = True
    for k in ("comments", "lists", "people", "likers"):
        try:
            if int(src.get(k) or 0) > int(it.get(k) or 0):
                it[k] = int(src[k]); stats[k] = stats.get(k, 0) + 1; changed = True
        except Exception:
            pass
    return changed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--budget", type=float, default=240)
    args = ap.parse_args()
    data = json.load(open(DATA, encoding="utf-8-sig"))
    items = data.get("items") or []
    by = {str(x.get("code") or "").upper(): x for x in items}
    canon_codes = {canon_code(c) for c in by}
    genre_rev = genre_reverse_map(data)
    used_keys = set()
    for it in items:
        for l in links_of(it):
            k = link_key(l)
            if k:
                used_keys.add(k)
    try:
        state = json.load(open(STATE, encoding="utf-8"))
        if not isinstance(state, dict):
            state = {}
    except Exception:
        state = {}
    t0 = time.time()
    changed_any = False
    report = {}
    added_total = 0
    for src_def in SOURCES:
        if time.time() - t0 > args.budget:
            report[src_def["name"]] = {"skipped": "budget"}
            continue
        name = src_def["name"]
        st = state.setdefault(name, {})
        stats = {}
        try:
            status, raw, etag, lastmod = fetch(src_def["url"], st.get("etag") if not args.dry_run else None)
        except Exception as e:
            report[name] = {"error": repr(e)[:160]}
            continue
        if status == 304:
            report[name] = {"not_modified": True}
            continue
        try:
            src_data = json.loads(raw.decode("utf-8-sig"))
        except Exception as e:
            report[name] = {"error": "parse " + repr(e)[:100]}
            continue
        src_items = src_data.get("items") if isinstance(src_data, dict) else src_data
        added = 0
        if src_def["full"] and isinstance(src_items, list):
            # merge metadata and new linked items
            for si in src_items:
                if not isinstance(si, dict):
                    continue
                code = str(si.get("code") or "").strip()
                if not code:
                    continue
                cu = code.upper()
                if cu in by:
                    it = by[cu]
                    if fill_existing(it, si, stats, genre_rev):
                        changed_any = True
                    if links_of(it) and not it.get("hasLink"):
                        it["hasLink"] = True
                        changed_any = True
                    if not src_def.get("metadata_only") and not links_of(it):
                        gained = []
                        for l in links_of(si):
                            k = link_key(l)
                            if k and k in used_keys:
                                continue
                            if l not in gained:
                                gained.append(l)
                        if gained:
                            it["links"] = gained
                            it["link"] = gained[0]
                            it["hasLink"] = True
                            it["linkType"] = link_type(gained[0])
                            if not it.get("size"):
                                it["size"] = int(si.get("size") or ed2k_size(gained[0]) or 0)
                            it["pending"] = False
                            it["linkPending"] = False
                            it["missing"] = False
                            it["waiting"] = False
                            for l in gained:
                                k = link_key(l)
                                if k:
                                    used_keys.add(k)
                            stats["filled_link"] = stats.get("filled_link", 0) + 1
                            changed_any = True
                    continue
                if src_def.get("metadata_only"):
                    stats["skipped_metadata_only_new"] = stats.get("skipped_metadata_only_new", 0) + 1
                    continue
                raw_links = links_of(si)
                kept = []
                for l in raw_links:
                    k = link_key(l)
                    if k and k in used_keys:
                        continue
                    if l not in kept:
                        kept.append(l)
                if canon_code(code) in canon_codes:
                    stats["skipped_alias_codes"] = stats.get("skipped_alias_codes", 0) + 1
                    continue
                allow_pending = bool(src_def.get("allow_pending"))
                title = str(si.get("title") or "").strip()
                title_zh = str(si.get("title_zh") or "").strip()
                if not kept:
                    if raw_links:
                        stats["skipped_duplicate_items"] = stats.get("skipped_duplicate_items", 0) + 1
                        continue
                    if not allow_pending or not (title or title_zh):
                        continue
                is_pending = not kept
                new = {
                    "actors": list(si.get("actors") or []),
                    "added_at": int(si.get("added_at") or 0),
                    "comments": int(si.get("comments") or 0),
                    "cover": proxify(si.get("cover", ""), 360, 500),
                    "date": si.get("date") or "",
                    "director": si.get("director") or "",
                    "genres": normalize_genres(si.get("genres") or [], genre_rev),
                    "hasLink": bool(kept),
                    "likers": int(si.get("likers") or 0),
                    "link": kept[0] if kept else "",
                    "linkPending": bool(is_pending),
                    "linkType": link_type(kept[0]) if kept else "",
                    "links": kept,
                    "lists": int(si.get("lists") or 0),
                    "maker": si.get("maker") or "",
                    "missing": False,
                    "pending": bool(is_pending),
                    "pending_links": [],
                    "people": int(si.get("people") or 0),
                    "rawScore": si.get("rawScore") if si.get("rawScore") is not None else (si.get("score") if si.get("score") is not None else 0),
                    "score": si.get("score") if si.get("score") is not None else 0,
                    "shot": proxify(si.get("shot", ""), 900, 0),
                    "size": int(si.get("size") or (ed2k_size(kept[0]) if kept else 0) or 0),
                    "subtitle": si.get("subtitle") or "",
                    "title": title,
                    "title_zh": title_zh,
                    "url": si.get("url") or "",
                    "votes": int(si.get("votes") or 0),
                    "waiting": bool(si.get("waiting", False)),
                    "code": code,
                }
                items.append(new)
                by[cu] = new
                canon_codes.add(canon_code(code))
                for l in kept:
                    k = link_key(l)
                    if k:
                        used_keys.add(k)
                added += 1
                if is_pending:
                    stats["added_pending"] = stats.get("added_pending", 0) + 1
                changed_any = True
            added_total += added
        # metadata union from every source
        if isinstance(src_data, dict):
            for top in ("avatars", "genres", "buzz"):
                if isinstance(src_data.get(top), dict) and isinstance(data.get(top), dict):
                    for k, v in src_data[top].items():
                        if k not in data[top] or not data[top][k]:
                            data[top][k] = v
                            changed_any = True
        if not args.dry_run:
            st["etag"] = etag or ""
            st["last_modified"] = lastmod or ""
            st["checked_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            st["bytes"] = len(raw)
        report[name] = {"added": added, "stats": stats, "bytes": len(raw)}
        print(name, "added", added, "stats", stats, "bytes", len(raw), flush=True)
    if changed_any and not args.dry_run:
        data["items"] = items
        data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        tmp = DATA + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            f.write("\n")
        os.replace(tmp, DATA)
    if not args.dry_run:
        state["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        tmp = STATE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, indent=1)
        os.replace(tmp, STATE)
    print(json.dumps({"added": added_total, "changed": changed_any, "sources": report,
                      "elapsed": round(time.time() - t0, 1)}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
