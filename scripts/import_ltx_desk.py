#!/usr/bin/env python3
"""Import links saved by the local LTX-1.6 Windows helper (``library.json``).

The helper is a manual WebView2 download client: the user signs in and
completes any site verification, the helper reads cards from the original
site and saves the primary link for each card to
``%LOCALAPPDATA%\\LtxDesk\\library.json``.  It never calls the site API and
never bypasses the daily claim quota.

This script only reads that local file.  It does not drive the helper or
automate an authenticated session.  Links are accepted only when they are
valid ed2k/magnet links, are not marked pending, and have a unique
fingerprint.  A new code must already exist in the original reference
snapshot (``_orig_full_items.json``) so its metadata can be filled without
inventing fields; an extra verified link for an existing code is appended as
a new resource.  Dry-run is the default; ``--apply`` writes the catalogue.
"""

from __future__ import annotations

import argparse
import collections
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from actor_utils import clean_actors
from resource_utils import (
    _link_name,
    _link_size,
    _resource_id,
    fingerprint,
    normalize_item_resources,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MOVIES = REPO_ROOT / "data" / "movies.json"


def norm_code(value: object) -> str:
    return str(value or "").strip().upper()


def clean_cover(url: object) -> str:
    s = str(url or "").strip()
    if not s.lower().startswith(("http://", "https://")):
        return ""
    if re.search(r"(noimage_|logo_|placeholder|now_printing|nowprinting)", s, re.I):
        return ""
    return s


def item_fingerprints(item: dict) -> set[tuple[str, str, str]]:
    links: list[object] = [item.get("link")]
    if isinstance(item.get("links"), list):
        links.extend(item["links"])
    if isinstance(item.get("resources"), list):
        links.extend(r.get("link") for r in item["resources"] if isinstance(r, dict))
    out = set()
    for link in links:
        fp = fingerprint(link)
        if fp[0]:
            out.add(fp)
    return out


def iter_library_movies(raw: object) -> list[dict]:
    if not isinstance(raw, dict):
        return []
    rows: list[dict] = []
    for star in raw.get("Stars") or raw.get("stars") or []:
        if not isinstance(star, dict):
            continue
        for movie in star.get("Movies") or star.get("movies") or []:
            if isinstance(movie, dict):
                rows.append(movie)
    for movie in raw.get("Movies") or raw.get("movies") or []:
        if isinstance(movie, dict):
            rows.append(movie)
    return rows


def build_new_item(
    code: str,
    link: str,
    orig: dict,
    source: dict,
    catalog_genres: dict,
    used_ids: set[str],
    now_ms: int,
) -> dict:
    fp = fingerprint(link)
    ftype, _fsize, _fhash = fp
    name = _link_name(link) or str(orig.get("linkName") or "").strip()
    size = _link_size(link) or int(orig.get("size") or 0)
    actors = clean_actors(orig.get("actors") or [])
    if not actors:
        actors = clean_actors(source.get("actors") or [])
    date = str(orig.get("date") or "").strip()
    if not date:
        cand = str(source.get("date") or "").strip()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", cand):
            date = cand
    cover = clean_cover(orig.get("cover"))
    if not cover:
        cover = clean_cover(source.get("cover"))
    genres = [
        g
        for g in (orig.get("genres") or [])
        if isinstance(g, str) and g in catalog_genres
    ]
    rid = _resource_id(link, used_ids)
    return {
        "code": code,
        "title": str(orig.get("title") or ""),
        "title_zh": str(orig.get("title_zh") or ""),
        "actors": actors,
        "date": date,
        "maker": str(orig.get("maker") or ""),
        "cover": cover,
        "url": str(orig.get("url") or ""),
        "score": orig.get("score"),
        "votes": int(orig.get("votes") or 0),
        "pending": False,
        "shot": str(orig.get("shot") or ""),
        "missing": False,
        "waiting": False,
        "added_at": now_ms,
        "director": str(orig.get("director") or ""),
        "genres": genres,
        "subtitle": orig.get("subtitle"),
        "link": link,
        "hasLink": True,
        "linkId": rid,
        "linkName": name,
        "linkPending": False,
        "linkType": ftype,
        "links": [link],
        "pending_links": [],
        "size": size,
        "rawScore": orig.get("rawScore"),
        "comments": int(orig.get("comments") or 0),
        "people": int(orig.get("people") or 0),
        "likers": int(orig.get("likers") or 0),
        "lists": int(orig.get("lists") or 0),
    }


def rebuild_totals(catalog: dict) -> None:
    actor_counts: collections.Counter[str] = collections.Counter()
    genre_counts: collections.Counter[str] = collections.Counter()
    for item in catalog.get("items") or []:
        for actor in clean_actors(item.get("actors") or []):
            actor_counts[actor] += 1
        for genre in item.get("genres") or []:
            if isinstance(genre, str) and genre:
                genre_counts[genre] += 1
    actor_list = [[k, v] for k, v in actor_counts.most_common()]
    catalog["actorTotals"] = actor_list
    catalog["actors"] = actor_list
    catalog["genreTotals"] = [[k, v] for k, v in genre_counts.most_common()]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--input",
        default=os.path.join(
            os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local")),
            "LtxDesk",
            "library.json",
        ),
        help="path to the LTX-1.6 library.json (default: %%LOCALAPPDATA%%\\LtxDesk\\library.json)",
    )
    ap.add_argument("--movies", default=str(DEFAULT_MOVIES), help="catalogue movies.json")
    ap.add_argument(
        "--orig",
        default=str(REPO_ROOT.parent / "_orig_full_items.json"),
        help="original reference catalogue for metadata of new codes",
    )
    ap.add_argument("--apply", action="store_true", help="write the catalogue (default: dry-run)")
    ap.add_argument(
        "--backup",
        default="",
        help="backup path used with --apply (default: <movies parent parent>/_movies_before_ltx_desk.json)",
    )
    args = ap.parse_args()

    try:
        lib = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        print(
            json.dumps(
                {"ok": False, "error": "library.json not found", "input": args.input},
                ensure_ascii=False,
            )
        )
        return 2
    except Exception as exc:
        print(json.dumps({"ok": False, "error": "cannot read library.json", "detail": str(exc)}, ensure_ascii=False))
        return 2

    try:
        catalog = json.loads(Path(args.movies).read_text(encoding="utf-8"))
        orig_raw = json.loads(Path(args.orig).read_text(encoding="utf-8"))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": "cannot read movies or original snapshot", "detail": str(exc)}, ensure_ascii=False))
        return 2

    orig_items = orig_raw.get("items") if isinstance(orig_raw, dict) else orig_raw
    orig_by = {norm_code(x.get("code")): x for x in (orig_items or []) if isinstance(x, dict)}
    items = catalog.get("items")
    if not isinstance(items, list):
        print(json.dumps({"ok": False, "error": "movies.json has no items array"}, ensure_ascii=False))
        return 2
    by_code = {norm_code(x.get("code")): x for x in items if isinstance(x, dict)}
    catalog_genres = catalog.get("genres") if isinstance(catalog.get("genres"), dict) else {}

    seen_fps: set[tuple[str, str, str]] = set()
    used_ids: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        seen_fps |= item_fingerprints(item)
        if isinstance(item.get("resources"), list):
            for res in item["resources"]:
                if isinstance(res, dict) and res.get("id"):
                    used_ids.add(str(res["id"]))
        if item.get("linkId"):
            used_ids.add(str(item["linkId"]))

    rows = iter_library_movies(lib)
    now_ms = int(time.time() * 1000)
    stats = collections.Counter(
        {
            "rows": 0,
            "new_items": 0,
            "resources_added": 0,
            "skip_no_code": 0,
            "skip_pending": 0,
            "skip_invalid_link": 0,
            "skip_duplicate_in_file": 0,
            "skip_duplicate_catalogue": 0,
            "skip_unknown_code": 0,
        }
    )
    new_codes: list[str] = []
    added_resources: list[dict] = []
    unknown_codes: set[str] = set()
    seen_rows: set[tuple[str, tuple[str, str, str]]] = set()
    changed = False

    for row in rows:
        stats["rows"] += 1
        code = norm_code(row.get("code"))
        link = str(row.get("link") or "").strip()
        fp = fingerprint(link)
        if not code:
            stats["skip_no_code"] += 1
            continue
        if bool(row.get("pending")):
            stats["skip_pending"] += 1
            continue
        if not fp[0]:
            stats["skip_invalid_link"] += 1
            continue
        if (code, fp) in seen_rows:
            stats["skip_duplicate_in_file"] += 1
            continue
        seen_rows.add((code, fp))
        if fp in seen_fps:
            stats["skip_duplicate_catalogue"] += 1
            continue

        existing = by_code.get(code)
        if existing is not None:
            links = existing.get("links") if isinstance(existing.get("links"), list) else []
            links = [str(x) for x in links if isinstance(x, str) and x]
            links.append(link)
            existing["links"] = links
            existing["hasLink"] = True
            normalize_item_resources(existing)
            seen_fps.add(fp)
            stats["resources_added"] += 1
            added_resources.append({"code": code, "linkType": fp[0], "linkName": _link_name(link)})
            changed = True
            continue

        orig = orig_by.get(code)
        if orig is None:
            unknown_codes.add(code)
            stats["skip_unknown_code"] += 1
            continue

        new_item = build_new_item(code, link, orig, row, catalog_genres, used_ids, now_ms)
        items.append(new_item)
        by_code[code] = new_item
        seen_fps.add(fp)
        new_codes.append(code)
        stats["new_items"] += 1
        changed = True

    report = {
        "ok": True,
        "dry_run": not args.apply,
        "changed": changed,
        "stats": dict(stats),
        "new_codes": new_codes,
        "added_resources": added_resources,
        "unknown_codes": sorted(unknown_codes),
        "total_before": len(items) - len(new_codes),
        "total_after": len(items),
    }

    if args.apply and changed:
        movie_path = Path(args.movies)
        backup = Path(args.backup) if args.backup else movie_path.parent.parent.parent / "_movies_before_ltx_desk.json"
        backup.parent.mkdir(parents=True, exist_ok=True)
        backup.write_bytes(movie_path.read_bytes())
        catalog["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        rebuild_totals(catalog)
        tmp = movie_path.with_name(movie_path.name + ".tmp")
        with tmp.open("w", encoding="utf-8", newline="\n") as fh:
            json.dump(catalog, fh, ensure_ascii=False, separators=(",", ":"))
            fh.write("\n")
        os.replace(tmp, movie_path)
        report["backup"] = str(backup)

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
