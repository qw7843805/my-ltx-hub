#!/usr/bin/env python3
"""Merge extra Jasna-LTX catalog snapshots into data/movies.json.

Sources (all snapshots taken on 2026-12-26, Beijing time):

  * LargeFace/jasna-ltx        -- data/movies.json (original-site snapshot, 10945 items)
  * liqman/ltx-catalogue       -- data/ltx_catalogue.csv (daily snapshot, 11259 rows)
  * jiangfenggang/my-ltx-site  -- data/movies.json (same-family replica, 5521 items)

Merge rules
-----------
* Start from the current data/movies.json ("ours").
* Items only in LargeFace are appended as-is (cover/shot URLs are routed
  through /api/img so they cannot be hotlink-blocked for visitors).
* For overlapping items we keep our newer descriptive fields, but:
    - pending = ours.pending and largeface.pending      (either source confirms)
    - links = union of both link lists (pending_links kept as the union too)
    - shot / subtitle / empty fields are filled from LargeFace when we lack them
* CSV-only codes are appended as confirmed items (they all carry a link).
* Items only in jiangfenggang's snapshot are appended as pending items.
* Top-level `genres` becomes the code -> [zh, en, ja] dictionary the frontend
  actually expects (the upstream auto-sync had replaced it with a flat list),
  using LargeFace's dictionary plus simple self-labels for Chinese JavDB
  genres that it lacks.
* `avatars` values for newly seen actresses are also routed through /api/img.

Usage:
  python scripts/merge_extra_sources.py --sources-dir <dir> [--dry-run]

The source directory must contain the files:
  largeface_movies.json, liqman_catalogue.csv, jiang_movies.json
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone
from urllib.parse import quote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "movies.json")
REPORT = os.path.join(ROOT, "data", "merge-report.json")

# Commit SHA of each source repository at snapshot time (GitHub HEAD).
SOURCE_COMMITS = {
    "LargeFace/jasna-ltx": "8892914a0683e2adab1243f9eccad340adbc9389",
    "liqman/ltx-catalogue": "2d5fc2e894ea8e57342a25aa450f334d095274dc",
    "jiangfenggang/my-ltx-site": "24b99965b63429cb34c944a515a9a6cb82e0299c",
}
SOURCE_URLS = {
    "LargeFace/jasna-ltx": "https://github.com/LargeFace/jasna-ltx",
    "liqman/ltx-catalogue": "https://github.com/liqman/ltx-catalogue",
    "jiangfenggang/my-ltx-site": "https://github.com/jiangfenggang/my-ltx-site",
}


def proxify(url: str, kind: str) -> str:
    """Route a remote jdbstatic/javfree image through our /api/img proxy."""
    if not isinstance(url, str) or not url.startswith("http"):
        return url or ""
    if kind == "cover":
        return "/api/img?w=360&h=500&u=" + quote(url, safe="")
    if kind == "shot":
        return "/api/img?w=900&u=" + quote(url, safe="")
    return "/api/img?w=120&u=" + quote(url, safe="")


def ed2k_size(link: str) -> int:
    if isinstance(link, str) and link.startswith("ed2k://"):
        try:
            return int(link.split("|")[3])
        except (IndexError, ValueError):
            return 0
    return 0


def dedupe(seq):
    seen = set()
    out = []
    for x in seq:
        if x and x not in seen:
            seen.add(x)
            out.append(x)
    return out


def pick_link(links, pending_links):
    """Mirror the frontend: drop pending links, then take the largest ed2k."""
    pl = set(pending_links or [])
    effective = [x for x in (links or []) if x not in pl]
    if not effective:
        effective = list(links or [])
    if not effective:
        return "", ""
    best = effective[0]
    for x in effective[1:]:
        if ed2k_size(x) > ed2k_size(best):
            best = x
    return best, ("ed2k" if best.startswith("ed2k://") else "magnet")


def finalize_links(item) -> None:
    links = dedupe(item.get("links") or [])
    pending_links = dedupe(item.get("pending_links") or [])
    item["links"] = links
    item["pending_links"] = pending_links
    link, link_type = pick_link(links, pending_links)
    item["link"] = link
    item["hasLink"] = bool(link)
    item["linkType"] = link_type
    item["size"] = ed2k_size(link)
    effective = [x for x in links if x not in set(pending_links)] or links
    item["linkPending"] = not effective


def merge_overlap(ours: dict, large: dict) -> dict:
    m = dict(ours)

    # Fill only missing descriptive fields (ours came from a newer sync).
    for key in ("title", "title_zh", "maker", "director", "date", "url"):
        cur = m.get(key)
        if (cur is None or str(cur).strip() == "" or cur == "0000-00-00") and large.get(key):
            m[key] = large[key]
    for key in ("actors", "genres"):
        if not m.get(key) and large.get(key):
            m[key] = large[key]
    if not m.get("added_at") and large.get("added_at"):
        m["added_at"] = large["added_at"]
    if not (m.get("rawScore") or 0) and (large.get("rawScore") or 0):
        m["rawScore"] = large["rawScore"]
    if not (m.get("score") or 0) and (large.get("score") or 0):
        m["score"] = large["score"]
    if not m.get("cover") and large.get("cover"):
        m["cover"] = proxify(large["cover"], "cover")
    if not m.get("shot") and large.get("shot"):
        m["shot"] = proxify(large["shot"], "shot")
    if not m.get("subtitle") and large.get("subtitle"):
        m["subtitle"] = large["subtitle"]

    # "Confirmed" if either catalogue confirms the item.
    m["pending"] = bool(ours.get("pending")) and bool(large.get("pending"))

    links = dedupe((ours.get("links") or []) + (large.get("links") or []))
    pending_links = dedupe(
        (ours.get("pending_links") or []) + (large.get("pending_links") or [])
    )
    m["links"] = links
    m["pending_links"] = pending_links
    finalize_links(m)
    return m


def take_large_only(large: dict) -> dict:
    m = dict(large)
    m["cover"] = proxify(m.get("cover") or "", "cover")
    m["shot"] = proxify(m.get("shot") or "", "shot")
    m.setdefault("series", "")
    m.setdefault("pending_links", [])
    m["pending"] = bool(m.get("pending"))
    finalize_links(m)
    return m


def take_jiang_only(j: dict) -> dict:
    m = dict(j)
    m["cover"] = proxify(m.get("cover") or "", "cover")
    m["shot"] = proxify(m.get("shot") or "", "shot")
    m.setdefault("series", "")
    m.setdefault("pending_links", [])
    finalize_links(m)
    return m


def parse_date_ms(value: str) -> int:
    value = (value or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        try:
            d = datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            return int(d.timestamp() * 1000)
        except ValueError:
            pass
    return 0


def csv_to_item(row: dict) -> dict:
    links = [s.strip() for s in (row.get("links") or "").split(" | ") if s.strip()]
    pending_links = []
    link, link_type = pick_link(links, pending_links)
    actors = [s.strip() for s in (row.get("actors") or "").split(" | ") if s.strip()]
    date = (row.get("date") or "").strip()
    if date in ("", "0000-00-00"):
        date = ""
    try:
        score = float(row.get("score") or 0)
    except ValueError:
        score = 0.0
    try:
        votes = int(float(row.get("votes") or 0))
    except ValueError:
        votes = 0
    added_at = parse_date_ms(row.get("added_at") or "") or parse_date_ms(date)
    return {
        "actors": actors,
        "added_at": added_at,
        "code": row["code"].strip(),
        "comments": 0,
        "cover": proxify((row.get("cover") or "").strip(), "cover"),
        "date": date,
        "director": (row.get("director") or "").strip(),
        "genres": [],
        "hasLink": bool(link),
        "likers": 0,
        "link": link,
        "linkPending": not links,
        "linkType": link_type,
        "links": links,
        "lists": 0,
        "maker": (row.get("maker") or "").strip(),
        "missing": False,
        "pending": False,
        "pending_links": pending_links,
        "people": 0,
        "rawScore": score,
        "score": score,
        "series": "",
        "shot": "",
        "size": ed2k_size(link),
        "subtitle": "",
        "title": (row.get("title") or "").strip(),
        "title_zh": (row.get("title_zh") or "").strip(),
        "url": (row.get("url") or "").strip(),
        "votes": votes,
        "waiting": False,
    }


def load_json(path):
    with open(path, "rb") as f:
        return json.loads(f.read().decode("utf-8"))


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--sources-dir", required=True)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    src = args.sources_dir

    ours = load_json(DATA)
    large = load_json(os.path.join(src, "largeface_movies.json"))
    jiang = load_json(os.path.join(src, "jiang_movies.json"))
    with open(os.path.join(src, "liqman_catalogue.csv"), newline="", encoding="utf-8-sig") as f:
        csv_rows = list(csv.DictReader(f))

    o_items = ours["items"]
    o_map = {x["code"]: x for x in o_items}
    l_map = {x["code"]: x for x in large["items"]}
    j_map = {x["code"]: x for x in jiang["items"]}
    csv_map = {r["code"].strip(): r for r in csv_rows}

    merged = []
    used = set()
    stats = {"overlap": 0, "large_only": 0, "csv_only": 0, "jiang_only": 0}
    flipped_to_confirmed = 0
    added_links_to_overlap = 0

    for item in o_items:
        code = item["code"]
        if code in l_map:
            before = bool(item.get("pending"))
            m = merge_overlap(item, l_map[code])
            if before and not m["pending"]:
                flipped_to_confirmed += 1
            if not (item.get("links") or []) and (m.get("links") or []):
                added_links_to_overlap += 1
            merged.append(m)
            used.add(code)
            stats["overlap"] += 1
        else:
            merged.append(item)
            used.add(code)

    for item in large["items"]:
        code = item["code"]
        if code in used or code in o_map:
            continue
        merged.append(take_large_only(item))
        used.add(code)
        stats["large_only"] += 1

    for code, row in csv_map.items():
        if code in used:
            continue
        merged.append(csv_to_item(row))
        used.add(code)
        stats["csv_only"] += 1

    for item in jiang["items"]:
        code = item["code"]
        if code in used:
            continue
        merged.append(take_jiang_only(item))
        used.add(code)
        stats["jiang_only"] += 1

    # Codes must stay unique.
    codes = [x["code"] for x in merged]
    assert len(codes) == len(set(codes)), "duplicate code after merge"
    for x in merged:
        x["hasLink"] = bool(x.get("link") or x.get("links") or x.get("resources"))

    # ---- top-level fields -------------------------------------------------
    # genres: big dictionary from LargeFace + self-labels for extra tokens
    # seen in items (Chinese JavDB labels introduced by the newer sync).
    genres = dict(large.get("genres") or {})
    for x in merged:
        for tok in x.get("genres") or []:
            if tok in genres:
                continue
            if tok.startswith("c") and "=" in tok:
                continue  # unknown code ids stay unmapped by the UI
            genres[tok] = [tok, tok, tok]
    # remove the 4 codes the UI itself hides (kept in data; harmless either way)

    avatars = dict(ours.get("avatars") or {})
    for name, url in (large.get("avatars") or {}).items():
        if name not in avatars:
            avatars[name] = proxify(url, "avatar")

    buzz = dict(ours.get("buzz") or {})
    for code, val in (large.get("buzz") or {}).items():
        buzz.setdefault(code, val)

    actor_counts = {}
    for x in merged:
        for a in x.get("actors") or ["（未知女优）"]:
            actor_counts[a] = actor_counts.get(a, 0) + 1
    actors_sorted = sorted(actor_counts, key=lambda n: (-actor_counts[n], n))

    out = dict(ours)
    out["items"] = merged
    out["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    out["genres"] = genres
    out["avatars"] = avatars
    out["buzz"] = buzz
    out["actors"] = actors_sorted
    # actorTotals / genreTotals are not consumed by the current frontend; keep {}
    out["actorTotals"] = {}
    out["genreTotals"] = {}

    pend = sum(1 for x in merged if x.get("pending"))
    no_link = sum(1 for x in merged if not (x.get("links") or []))
    summary = {
        "total": len(merged),
        "confirmed": len(merged) - pend,
        "pending": pend,
        "no_links": no_link,
        **stats,
    }

    rendered = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    tmp = DATA + ".tmp"
    if not args.dry_run:
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(rendered)

    report = {
        "generated_at": out["updated_at"],
        "merged_into": "msinc1228/my-ltx-hub",
        "sources": [
            {
                "repo": "LargeFace/jasna-ltx",
                "url": SOURCE_URLS["LargeFace/jasna-ltx"],
                "commit": SOURCE_COMMITS["LargeFace/jasna-ltx"],
                "file": "data/movies.json",
                "data_updated_at": large.get("updated_at"),
                "items": len(large["items"]),
                "role": "main extra catalogue",
                "note": "qun950303/jasna-ltx and silent1214/jasna-ltx-mirror snapshots are subsets of this data.",
            },
            {
                "repo": "liqman/ltx-catalogue",
                "url": SOURCE_URLS["liqman/ltx-catalogue"],
                "commit": SOURCE_COMMITS["liqman/ltx-catalogue"],
                "file": "data/ltx_catalogue.csv",
                "rows": len(csv_rows),
                "license": "MIT",
                "role": "daily full catalogue snapshot",
                "data_source": "https://ltxlib.dpdns.org/",
            },
            {
                "repo": "jiangfenggang/my-ltx-site",
                "url": SOURCE_URLS["jiangfenggang/my-ltx-site"],
                "commit": SOURCE_COMMITS["jiangfenggang/my-ltx-site"],
                "file": "data/movies.json",
                "data_updated_at": jiang.get("updated_at"),
                "items": len(jiang["items"]),
                "role": "same-family replica (only its 42 extra pending codes were added)",
            },
        ],
        "merge_rules": {
            "overlap": "keep ours, but pending = ours.pending AND largeface.pending; links/pending_links are unioned; empty shot/subtitle/cover fields filled from LargeFace",
            "largeface_only": "appended as-is; cover/shot routed via /api/img",
            "csv_only": "appended as confirmed; no genres/shot/subtitle available in CSV",
            "jiang_only": "appended as pending items",
        },
        "summary": summary,
        "confirmation_changes": {
            "ours_pending_to_confirmed_on_overlap": flipped_to_confirmed,
            "overlap_without_links_that_gained_links": added_links_to_overlap,
        },
        "sha256": hashlib.sha256(rendered.encode("utf-8")).hexdigest(),
    }

    if args.dry_run:
        print(json.dumps({"summary": summary, "report": report["confirmation_changes"]}, ensure_ascii=False, indent=2))
        print("bytes:", len(rendered.encode("utf-8")))
        return

    with open(REPORT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
        f.write("\n")

    os.replace(tmp, DATA)
    print(json.dumps({"summary": summary, "confirmation_changes": report["confirmation_changes"]}, ensure_ascii=False, indent=2))
    print("wrote", DATA, os.path.getsize(DATA), "bytes; sha256", report["sha256"])


if __name__ == "__main__":
    main()
