#!/usr/bin/env python3
"""Ensure every linked catalogue item carries the public hasLink flag.

The original frontend hides copy actions when hasLink is false, even though
the raw download link is always stripped from API/SSR responses.  Some merge
and backfill paths used to write a link without setting hasLink.  This pass is
idempotent and runs in the sync workflow before the compressed snapshot and
public artefacts are generated.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def has_download_link(item: dict) -> bool:
    if str(item.get("link") or "").strip():
        return True
    for link in item.get("links") or []:
        if isinstance(link, str) and link.strip():
            return True
    for res in item.get("resources") or []:
        if isinstance(res, dict) and str(res.get("link") or res.get("url") or "").strip():
            return True
    return False


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(ROOT / "data" / "movies.json"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    path = Path(args.data)
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    items = data.get("items") or []
    if not isinstance(items, list):
        raise SystemExit("movies data has no items array")

    fixed = 0
    cleared = 0
    missing_link = 0
    for item in items:
        desired = has_download_link(item)
        if not desired:
            missing_link += 1
        current = bool(item.get("hasLink"))
        if current == desired:
            continue
        if desired:
            fixed += 1
        else:
            cleared += 1
        if not args.dry_run:
            item["hasLink"] = desired

    changed = bool(fixed or cleared)
    if not args.dry_run:
        if changed:
            data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            tmp = path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            tmp.replace(path)

    print(
        json.dumps(
            {
                "items": len(items),
                "hasLink_set_true": fixed,
                "hasLink_set_false": cleared,
                "items_without_link": missing_link,
                "changed": changed,
                "dry_run": args.dry_run,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
