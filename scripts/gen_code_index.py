#!/usr/bin/env python3
"""Rebuild data/code-index.json (CODE -> chunk path) from the generated chunks."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
man = json.loads((DATA / "movies-manifest.json").read_text(encoding="utf-8"))
index = {}
for c in man.get("chunks", []):
    u = c["u"]
    arr = json.loads((ROOT / u).read_text(encoding="utf-8")).get("items", [])
    for it in arr:
        code = str(it.get("code", "")).upper()
        if code:
            index[code] = u
(DATA / "code-index.json").write_text(
    json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
)
print("code-index:", len(index), "codes")
