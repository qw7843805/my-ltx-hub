#!/usr/bin/env python3
"""Audit public metadata assets for accidental download-link exposure.

The sync workflow regenerates the manifest, public chunks and RSS from
data/movies.json.  This gate runs before commit so a future change that leaks
raw links into one of those public files, or weakens their route/cache guard,
stops the workflow instead of publishing the data.
"""
import json
import re
import sys
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
MANIFEST = DATA / "movies-manifest.json"
CHUNKS = DATA / "chunks"
RSS = ROOT / "rss.xml"

MARKER_RE = re.compile(r"(?i)(ed2k://|magnet:\?)")
STRONG_LINK_RE = re.compile(
    r"(?i)(?:ed2k://\|file\|[^|\r\n]{1,300}\|\d+\|[0-9a-f]{32}"
    r"|magnet:\?[^\s\"'<>]{0,500}xt=urn:btih:[0-9a-f]{40})"
)
EXPECTED_PUBLIC_DATA_FILES = {
    "/data/movies-manifest.json",
    "/data/code-index.json",
    "/data/dmm-cover-map.json",
    "/data/jb-cover-map.json",
}
EXTRA_PUBLIC_JSON = [
    "data/code-index.json",
    "data/dmm-cover-map.json",
    "data/jb-cover-map.json",
]
HTML_WITH_ATTRIBUTE_CHECK = ("v2.html", "v2playlist.html")


def read_text(path):
    return path.read_text(encoding="utf-8-sig")


def audit_manifest_and_chunks(root, failures):
    manifest_path = root / "data" / "movies-manifest.json"
    chunks_dir = root / "data" / "chunks"
    stats = {"manifest_total": 0, "chunks": 0, "chunk_items": 0}
    try:
        text = read_text(manifest_path)
    except OSError as exc:
        failures.append(f"manifest unreadable: {exc}")
        return stats
    if MARKER_RE.search(text):
        failures.append("manifest contains raw download marker")
    try:
        manifest = json.loads(text)
    except json.JSONDecodeError as exc:
        failures.append(f"manifest is not valid JSON: {exc}")
        return stats
    if "items" in manifest:
        failures.append("manifest contains an embedded items list")
    entries = manifest.get("chunks")
    if not isinstance(entries, list) or not entries:
        failures.append("manifest chunks list is missing or empty")
        return stats
    stats["manifest_total"] = int(manifest.get("total") or 0)
    listed_names = set()
    for entry in entries:
        if not isinstance(entry, dict):
            failures.append("manifest chunks entry is not an object")
            continue
        rel = str(entry.get("u") or "")
        if not rel.startswith("data/chunks/"):
            failures.append(f"unexpected chunk path {rel!r}")
            continue
        chunk_path = root / rel
        listed_names.add(chunk_path.name)
        try:
            chunk_text = read_text(chunk_path)
        except OSError as exc:
            failures.append(f"{rel}: unreadable: {exc}")
            continue
        if MARKER_RE.search(chunk_text):
            failures.append(f"{rel}: raw download marker")
        try:
            chunk = json.loads(chunk_text)
        except json.JSONDecodeError as exc:
            failures.append(f"{rel}: invalid JSON: {exc}")
            continue
        items = chunk.get("items")
        if not isinstance(items, list):
            failures.append(f"{rel}: items is not a list")
            continue
        stats["chunks"] += 1
        stats["chunk_items"] += len(items)
        if int(entry.get("n") or -1) != len(items):
            failures.append(f"{rel}: declared count {entry.get('n')} != {len(items)}")
        for item in items:
            code = str(item.get("code") or "?") if isinstance(item, dict) else "?"
            if not isinstance(item, dict):
                failures.append(f"{rel}: non-object item")
                continue
            if str(item.get("link") or "").strip():
                failures.append(f"{rel} {code}: non-empty link field")
            if "links" in item or "pending_links" in item:
                failures.append(f"{rel} {code}: raw links collection present")
            resources = item.get("resources")
            if isinstance(resources, list):
                for res in resources:
                    if isinstance(res, dict) and str(res.get("link") or "").strip():
                        failures.append(f"{rel} {code}: resource link field present")
    actual_names = {p.name for p in chunks_dir.glob("*.json")} if chunks_dir.is_dir() else set()
    if actual_names != listed_names:
        failures.append(
            f"chunk files mismatch: extra={sorted(actual_names - listed_names)[:5]}"
            f" missing={sorted(listed_names - actual_names)[:5]}"
        )
    if stats["chunk_items"] != stats["manifest_total"]:
        failures.append(
            f"chunk item total {stats['chunk_items']} != manifest total {stats['manifest_total']}"
        )
    return stats


def audit_other_public_assets(root, failures):
    stats = {"public_json": 0, "html_files": 0, "public_links_html": 0, "rss_items": 0}
    for rel in EXTRA_PUBLIC_JSON:
        path = root / rel
        stats["public_json"] += 1
        try:
            text = read_text(path)
        except OSError as exc:
            failures.append(f"{rel}: unreadable: {exc}")
            continue
        if MARKER_RE.search(text):
            failures.append(f"{rel}: raw download marker")
        try:
            json.loads(text)
        except json.JSONDecodeError as exc:
            failures.append(f"{rel}: invalid JSON: {exc}")

    for path in sorted(root.glob("*.html")):
        text = read_text(path)
        stats["html_files"] += 1
        if STRONG_LINK_RE.search(text):
            failures.append(f"{path.name}: embedded raw download link")
        if path.name in HTML_WITH_ATTRIBUTE_CHECK:
            if "data-link=" in text or "dataset.link" in text:
                failures.append(f"{path.name}: raw-link attribute/reference present")

    rss_path = root / "rss.xml"
    try:
        rss_text = read_text(rss_path)
    except OSError as exc:
        failures.append(f"rss.xml unreadable: {exc}")
    else:
        if MARKER_RE.search(rss_text):
            failures.append("rss.xml contains raw download marker")
        if re.search(r"<enclosure\b", rss_text, re.I):
            failures.append("rss.xml contains an enclosure")
        try:
            tree = ElementTree.fromstring(rss_text)
            channel = tree.find("channel")
            if channel is None:
                failures.append("rss.xml has no channel")
            else:
                stats["rss_items"] = len(channel.findall("item"))
        except ElementTree.ParseError as exc:
            failures.append(f"rss.xml is not well-formed XML: {exc}")

    routes_path = root / "_routes.json"
    headers_path = root / "_headers"
    try:
        routes = json.loads(read_text(routes_path))
        include = routes.get("include") or []
        exclude = routes.get("exclude") or []
        if "/data/*" not in include:
            failures.append("_routes.json does not route /data/* through Pages Functions")
        if any(e == "/*" or e.startswith("/data") for e in exclude):
            failures.append("_routes.json excludes a protected data path")
    except (OSError, json.JSONDecodeError) as exc:
        failures.append(f"_routes.json unreadable: {exc}")
    try:
        headers_text = read_text(headers_path)
        match = re.search(r"(?m)^/data/\*\s*$\n((?:[ \t]+[^\n]*\n?)*)", headers_text)
        if not match or not re.search(r"(?im)^\s*Cache-Control:\s*no-store\b", match.group(1)):
            failures.append("/_headers does not force no-store for /data/*")
    except OSError as exc:
        failures.append(f"_headers unreadable: {exc}")

    worker = root / "functions" / "[[path]].js"
    try:
        worker_text = read_text(worker)
        match = re.search(
            r"const\s+PUBLIC_DATA_FILES\s*=\s*new\s+Set\(\s*\[(.*?)\]\s*\)",
            worker_text,
            re.S,
        )
        if not match:
            failures.append("PUBLIC_DATA_FILES whitelist not found")
        else:
            allowed = set(re.findall(r"['\"]([^'\"]+)['\"]", match.group(1)))
            extra = allowed - EXPECTED_PUBLIC_DATA_FILES
            missing = EXPECTED_PUBLIC_DATA_FILES - allowed
            if extra or missing:
                failures.append(
                    f"public data whitelist changed: extra={sorted(extra)} missing={sorted(missing)}"
                )
    except OSError as exc:
        failures.append(f"Pages Functions worker unreadable: {exc}")
    return stats


def audit_root(root=ROOT):
    root = Path(root)
    failures = []
    stats = audit_manifest_and_chunks(root, failures)
    stats.update(audit_other_public_assets(root, failures))
    return {"ok": not failures, **stats, "failures": failures}


def main():
    report = audit_root()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
