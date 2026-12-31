#!/usr/bin/env python3
"""Split data/movies.json into a small manifest + ordered item chunks.

The site frontend loads the manifest and the first chunk to render the first
screen quickly, then fetches the remaining chunks in the background.

Chunks are public static files (routed through functions/[[path]].js), so they
must never contain real download URLs.  They keep only metadata plus the
`hasLink` flag; links are fetched lazily through the claim API.

Run after data/movies.json changes:
    python scripts/gen_chunks.py
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SRC = DATA / "movies.json"
OUT_DIR = DATA / "chunks"
MANIFEST = DATA / "movies-manifest.json"
CHUNK_SIZE = 600
LINK_MARKER_RE = re.compile(r"(?i)(ed2k://|magnet:\?)")
sys.path.insert(0, str(Path(__file__).resolve().parent))

from actor_utils import UNKNOWN_ACTOR, clean_actors


def public_resource(res):
    """Return a resource without its private URL, or None if unclaimable."""
    if not isinstance(res, dict) or not str(res.get("link") or "").strip():
        return None
    return {k: v for k, v in res.items() if k != "link"}


def public_item(item):
    """Strip every download URL while preserving claim-related metadata."""
    out = {k: v for k, v in item.items() if k not in ("link", "links", "pending_links")}
    out["link"] = ""
    out["actors"] = clean_actors(item.get("actors"))
    resources = item.get("resources")
    if isinstance(resources, list):
        available = [r for r in (public_resource(x) for x in resources) if r]
        if len(available) > 1:
            out["resources"] = available
        else:
            out.pop("resources", None)
    else:
        out.pop("resources", None)
    out["hasLink"] = bool(item.get("link") or item.get("links") or item.get("resources"))
    return out


def assert_no_link_markers(obj, label):
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    if LINK_MARKER_RE.search(text):
        raise SystemExit(f"refusing to publish {label}: raw download URL detected")


def build_manifest(data, items):
    # Same stats tc(items) uses on the client: mean score and 25th-percentile
    # votes among items that have a score. Bundled here so every chunk can be
    # scored identically without waiting for the whole dataset.
    scored = [it for it in items if it.get("score") is not None]
    if scored:
        mean = sum(it["score"] for it in scored) / len(scored)
        votes = sorted(int(it.get("votes") or 0) for it in scored)
        votes_q = max(1, votes[len(votes) // 4])
        score_stats = {"mean": mean, "votesQ": votes_q}
    else:
        score_stats = None

    actor_counts = {}
    genre_counts = {}
    for it in items:
        actors = clean_actors(it.get("actors"))
        for name in actors if actors else [UNKNOWN_ACTOR]:
            actor_counts[name] = actor_counts.get(name, 0) + 1
        for code in it.get("genres") or []:
            genre_counts[code] = genre_counts.get(code, 0) + 1

    # Same ordering rule as the client's oc list.
    actor_order = sorted(
        [[name, count] for name, count in actor_counts.items()],
        key=lambda pair: (1 if pair[0] == UNKNOWN_ACTOR else 0, -pair[1], pair[0]),
    )

    manifest = {k: v for k, v in data.items() if k != "items"}
    manifest.update(
        {
            "chunkSize": CHUNK_SIZE,
            "total": len(items),
            "chunks": None,  # filled in below
            "scoreStats": score_stats,
            "actorCounts": actor_counts,
            "actorOrder": actor_order,
            "genreCounts": genre_counts,
        }
    )
    return manifest


def main():
    data = json.loads(SRC.read_text(encoding="utf-8-sig"))
    items = data.get("items") or []
    manifest = build_manifest(data, items)
    public_items = [public_item(it) for it in items]
    assert_no_link_markers(manifest, "movie manifest")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for old in OUT_DIR.glob("*.json"):
        old.unlink()

    chunks = []
    for i in range(0, len(public_items), CHUNK_SIZE):
        part = public_items[i : i + CHUNK_SIZE]
        name = f"{i // CHUNK_SIZE:03d}.json"
        assert_no_link_markers(part, f"chunk {name}")
        (OUT_DIR / name).write_text(
            json.dumps({"items": part}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        chunks.append({"u": f"data/chunks/{name}", "n": len(part)})

    manifest["chunks"] = chunks
    MANIFEST.write_text(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    total_bytes = sum(p.stat().st_size for p in [MANIFEST, *OUT_DIR.glob("*.json")])
    print(
        f"Wrote {MANIFEST.relative_to(ROOT)} ({MANIFEST.stat().st_size} bytes, "
        f"{len(items)} items, {len(chunks)} chunks of {CHUNK_SIZE}); "
        f"all outputs {total_bytes} bytes"
    )


if __name__ == "__main__":
    sys.exit(main())
