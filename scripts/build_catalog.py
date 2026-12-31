#!/usr/bin/env python3
"""Build the slim runtime catalogue used by the site / Cloudflare Pages Functions.

`data/movies.json` keeps the full merged database (including every resource
variant).  The original ltxlib.dpdns.org frontend only needs one canonical
item shape, so this script trims fields the modern frontend never reads and
keeps `resources` only for titles that actually have more than one resource.
The result (`data/catalog.json`) is what the SSR pages and `/api/items*`
endpoints serve.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "movies.json"
DST = ROOT / "data" / "catalog.json"
EXTRA_GENRES = Path(__file__).resolve().parent / "genre-dictionary-extra.json"
SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))

from actor_utils import UNKNOWN_ACTOR, clean_actors, valid_actor_name

# Hosts the browser can load directly (same as the original site's SSR output).
DIRECT_IMAGE_HOSTS = {
    "c0.jdbstatic.com",
    "c1.jdbstatic.com",
    "c2.jdbstatic.com",
    "c3.jdbstatic.com",
    "c4.jdbstatic.com",
    "c5.jdbstatic.com",
    "pics.dmm.co.jp",
    "cf.javfree.me",
}


def direct_image(url: str) -> str:
    """Unwrap our /api/img proxy URL for hosts that allow direct hotlinking."""
    if not isinstance(url, str) or not url.startswith("/api/img?"):
        return url
    target = parse_qs(urlparse(url).query).get("u", [""])[0]
    if target and urlparse(target).hostname in DIRECT_IMAGE_HOSTS:
        return target
    return url

ITEM_FIELDS = (
    "code",
    "title",
    "title_zh",
    "actors",
    "date",
    "maker",
    "cover",
    "url",
    "score",
    "votes",
    "pending",
    "shot",
    "missing",
    "waiting",
    "added_at",
    "director",
    "genres",
    "subtitle",
    "link",
    "hasLink",
    "linkId",
    "linkName",
    "linkPending",
    "linkType",
    "size",
    "rawScore",
    "comments",
    "people",
    "likers",
    "lists",
    "series",
)

GENRE_KEY_RE = re.compile(r"^(?:c\d+=\d+|tag=[A-Za-z0-9_\-+/]+={0,2})$")


def load_extra_genres() -> dict:
    """Original-site dictionary entries that the local mirror does not carry."""
    if not EXTRA_GENRES.exists():
        return {}
    try:
        src = json.loads(EXTRA_GENRES.read_text(encoding="utf-8"))
    except Exception as exc:
        raise SystemExit(f"cannot read {EXTRA_GENRES}: {exc}")
    if not isinstance(src, dict):
        raise SystemExit(f"{EXTRA_GENRES} must contain an object")
    out = {}
    for key, value in src.items():
        if not isinstance(key, str) or not GENRE_KEY_RE.match(key):
            continue
        if not isinstance(value, list) or len(value) < 2:
            continue
        if not all(isinstance(x, str) and x for x in value[:2]):
            continue
        out[key] = value
    return out


def clean_genres(raw: dict, extra: dict | None = None) -> dict:
    """Keep only real genre-code dictionaries (c1=103 -> [zh, en, ja]).

    Mirrors occasionally add tag-like keys ("短髮": ["短髮", ...]) that the
    original site never had; they bloat the SSR init payload and the filter
    dictionary.  Items keep their own genre strings untouched.
    """
    src = raw.get("genres") or {}
    out = {}
    if not isinstance(src, dict):
        return out
    for key, value in src.items():
        if not isinstance(key, str) or not GENRE_KEY_RE.match(key):
            continue
        if not isinstance(value, list) or len(value) < 2:
            continue
        if not all(isinstance(x, str) and x for x in value[:2]):
            continue
        out[key] = value
    for key, value in (extra or {}).items():
        if isinstance(key, str) and GENRE_KEY_RE.match(key):
            out[key] = value
    return out


def slim_item(item: dict) -> dict:
    out = {k: item[k] for k in ITEM_FIELDS if k in item}
    if "actors" in out:
        out["actors"] = clean_actors(out.get("actors"))
    if "cover" in out:
        out["cover"] = direct_image(out["cover"])
    if "shot" in out:
        out["shot"] = direct_image(out["shot"])

    resources = item.get("resources") or []
    if len(resources) > 1:
        out["resources"] = [
            {k: r[k] for k in ("id", "name", "link", "type", "size", "pending", "added_at") if k in r}
            for r in resources
        ]
    elif len(resources) == 1 and not out.get("link"):
        # Single resource hidden behind `resources` -> collapse to `link`.
        r = resources[0]
        out["link"] = r.get("link", "")
        out["linkType"] = r.get("type") or out.get("linkType")
        out["size"] = r.get("size") or out.get("size", 0)
        if r.get("pending"):
            out["linkPending"] = True

    # The public frontend decides whether to render copy actions from hasLink
    # after the raw link is stripped from the response. Keep it derived from
    # the actual link data so mirror/backfill paths cannot hide valid links.
    out["hasLink"] = bool(out.get("link") or out.get("resources"))
    return out


def main() -> None:
    if not SRC.exists():
        sys.exit(f"missing {SRC}")
    raw = json.loads(SRC.read_text(encoding="utf-8"))
    items = raw.get("items") or []
    extra_genres = load_extra_genres()
    actor_counts = Counter()
    genre_counts = Counter()
    unknown_actor_count = 0
    for it in items:
        actors = clean_actors(it.get("actors"))
        if actors:
            for a in actors:
                actor_counts[a] += 1
        else:
            unknown_actor_count += 1
        for g in (it.get("genres") or []):
            if g:
                genre_counts[str(g)] += 1
    actor_list = [[k, v] for k, v in actor_counts.most_common()]
    if unknown_actor_count:
        actor_list.append([UNKNOWN_ACTOR, unknown_actor_count])
    genre_list = [[k, v] for k, v in genre_counts.most_common()]
    updated_raw = raw.get("updated_at")
    if isinstance(updated_raw, str) and updated_raw:
        try:
            updated_ms = int(datetime.fromisoformat(updated_raw.replace("Z", "+00:00")).timestamp() * 1000)
        except Exception:
            updated_ms = updated_raw
    else:
        updated_ms = updated_raw
    out = {
        "avatars": {
            k: direct_image(v)
            for k, v in (raw.get("avatars") or {}).items()
            if valid_actor_name(k)
        },
        "buzz": raw.get("buzz") or {},
        "genres": clean_genres(raw, extra_genres),
        "nyaa": raw.get("nyaa"),
        "updated_at": updated_ms,
        "actorTotals": actor_list,
        "actors": actor_list,
        "genreTotals": genre_list,
        "items": [slim_item(it) for it in items],
    }
    DST.write_text(
        json.dumps(out, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"catalog: {len(out['items'])} items -> {DST} ({DST.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
