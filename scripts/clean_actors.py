#!/usr/bin/env python3
"""Remove placeholder cast names and rebuild actorTotals/actors.

The cleanup runs in the cloud sync workflow after every import/backfill step
and before the catalogue artefacts are generated.  It is deterministic and
idempotent, so subsequent workflow runs leave the data untouched when there is
nothing to clean.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(SCRIPT_DIR))

from actor_utils import UNKNOWN_ACTOR, clean_actors, valid_actor_name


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

    actor_counts: Counter[str] = Counter()
    changed = 0
    removed = 0
    unknown_count = 0
    for item in items:
        before = item.get("actors")
        before_list = before if isinstance(before, list) else []
        actors = clean_actors(before_list)
        if actors != before_list:
            changed += 1
            removed += max(0, len(before_list) - len(actors))
        if not actors:
            unknown_count += 1
        else:
            for name in actors:
                actor_counts[name] += 1
        if not args.dry_run:
            item["actors"] = actors

    totals: list[list] = [[name, count] for name, count in actor_counts.most_common()]
    if unknown_count:
        totals.append([UNKNOWN_ACTOR, unknown_count])

    avatars = data.get("avatars") if isinstance(data.get("avatars"), dict) else {}
    bad_avatar_keys = [key for key in avatars if not valid_actor_name(key)]
    if not args.dry_run:
        for key in bad_avatar_keys:
            avatars.pop(key, None)
        data["actors"] = totals
        data["actorTotals"] = totals
        if changed or bad_avatar_keys:
            data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        path.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    print(
        json.dumps(
            {
                "items": len(items),
                "items_changed": changed,
                "placeholder_names_removed": removed,
                "items_without_valid_actor": unknown_count,
                "valid_distinct_actors": len(actor_counts),
                "actorTotals": len(totals),
                "unknown_bucket": unknown_count,
                "avatar_keys_removed": len(bad_avatar_keys),
                "dry_run": args.dry_run,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
