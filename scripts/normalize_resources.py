#!/usr/bin/env python3
"""Idempotently fill the public resources list from item.links.

Run after all collectors/mergers and before compression, chunks and catalog
generation.  Existing resources are preserved; missing links are projected as
deterministic resource entries.  See resource_utils.py for the primary-link
repair rule.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

from resource_utils import normalize_item_resources

ROOT = Path(__file__).resolve().parent.parent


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

    totals = {"items_changed": 0, "resources_added": 0, "promoted_primary": 0}
    for item in items:
        res = normalize_item_resources(item)
        for key in totals:
            totals[key] += res[key]

    changed = bool(totals["items_changed"])
    if changed and not args.dry_run:
        data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        tmp.replace(path)

    print(
        json.dumps(
            {
                "items": len(items),
                **totals,
                "items_with_resources": sum(1 for it in items if it.get("resources")),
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
