#!/usr/bin/env python3
"""Project catalogue download links into the public resource list.

The original site exposes multiple files for a work through
``item.resources`` (opaque id, display name, type, size, added_at and link).
Several ingest paths only extend ``item.links``.  Without a resource entry
those secondary download links are invisible in the frontend picker.

This module fills the missing projection deterministically, preserving any
existing resource metadata.  It also repairs the legacy case where
``linkName`` describes a later link while the older link is still primary:
when the named file is present in ``links`` it becomes primary so the public
label, ``linkId`` and claim default all describe the same file.
"""

from __future__ import annotations

import hashlib
import re
import urllib.parse
from typing import Any

ED2K_PREFIX = "ed2k://|file|"


def fingerprint(link: object) -> tuple[str, str, str]:
    """Return (type, size, hash) using the same identity as audit_catalog."""
    s = str(link or "").strip()
    if s.startswith(ED2K_PREFIX):
        parts = s.split("|")
        if len(parts) >= 6 and parts[3].isdigit() and re.fullmatch(r"[0-9A-Fa-f]{32}", parts[4] or ""):
            return ("ed2k", parts[3], parts[4].lower())
        return ("", "", "")
    if s.startswith("magnet:?"):
        m = re.search(r"xt=urn:btih:([0-9A-Fa-f]{40})(?:&|$)", s)
        if m:
            return ("magnet", "", m.group(1).lower())
    return ("", "", "")


def link_type(link: object) -> str:
    return fingerprint(link)[0]


def _link_name(link: str) -> str:
    try:
        if link.startswith(ED2K_PREFIX):
            parts = link.split("|")
            if len(parts) > 2:
                return urllib.parse.unquote(parts[2]).strip()
        elif link.startswith("magnet:?"):
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(link).query)
            dn = query.get("dn", [""])[0]
            return urllib.parse.unquote(str(dn)).strip()
    except Exception:
        pass
    return ""


def _link_size(link: str) -> int:
    try:
        if link.startswith(ED2K_PREFIX):
            parts = link.split("|")
            if len(parts) > 3 and parts[3].isdigit():
                return int(parts[3])
        elif link.startswith("magnet:?"):
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(link).query)
            xl = (query.get("xl") or ["0"])[0]
            if str(xl).isdigit():
                return int(xl)
    except Exception:
        pass
    return 0


def _resource_id(link: str, used: set[str]) -> str:
    for attempt in range(1000):
        seed = link if attempt == 0 else f"{link}\x00{attempt}"
        rid = "res:" + hashlib.sha256(seed.encode("utf-8")).hexdigest()[:16]
        if rid not in used:
            used.add(rid)
            return rid
    raise RuntimeError("could not allocate a unique resource id")


def _make_resource(
    link: str,
    rid: str,
    name: str,
    size: int,
    added_at: Any,
    pending: bool,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": rid,
        "name": name,
        "link": link,
        "type": link_type(link),
    }
    if size > 0:
        out["size"] = int(size)
    if pending:
        out["pending"] = True
    if isinstance(added_at, (int, float)) and added_at > 0:
        out["added_at"] = int(added_at)
    return out


def normalize_item_resources(item: dict[str, Any]) -> dict[str, int]:
    """Fill item.resources from item.links in place; return change counters."""
    result = {"items_changed": 0, "resources_added": 0, "promoted_primary": 0}
    if not isinstance(item, dict):
        return result

    raw_links = item.get("links") if isinstance(item.get("links"), list) else []
    links: list[str] = []
    seen_fps: set[tuple[str, str, str]] = set()
    candidates = list(raw_links)
    current_link = str(item.get("link") or "").strip()
    candidates.append(current_link)
    for raw in candidates:
        link = str(raw or "").strip()
        fp = fingerprint(link)
        if not fp[0] or fp in seen_fps:
            continue
        seen_fps.add(fp)
        links.append(link)

    existing = item.get("resources")
    if isinstance(existing, list) and existing:
        resources = existing
        resource_fps: set[tuple[str, str, str]] = set()
        used_ids: set[str] = set()
        for res in resources:
            if not isinstance(res, dict):
                continue
            rid = str(res.get("id") or "").strip()
            if rid:
                used_ids.add(rid)
            fp = fingerprint(res.get("link"))
            if fp[0]:
                resource_fps.add(fp)
        added = 0
        for link in links:
            fp = fingerprint(link)
            if fp in resource_fps:
                continue
            rid = _resource_id(link, used_ids)
            name = _link_name(link) or str(item.get("linkName") or item.get("code") or "").strip()
            pending = bool(item.get("linkPending")) and link == current_link
            resources.append(
                _make_resource(link, rid, name, _link_size(link), item.get("added_at"), pending)
            )
            resource_fps.add(fp)
            added += 1
        if added:
            item["resources"] = resources
            result["items_changed"] = 1
            result["resources_added"] = added
        return result

    # With zero or one link there is no resource picker; the primary link
    # already represents the whole item.
    if len(links) < 2:
        return result

    primary = current_link if fingerprint(current_link)[0] and fingerprint(current_link) in seen_fps else links[0]
    if primary not in links:
        links.insert(0, primary)
    parsed_names = {link: _link_name(link) for link in links}
    label = str(item.get("linkName") or "").strip()
    promoted = False
    if label and parsed_names.get(primary) != label:
        named = [link for link in links if parsed_names.get(link) == label]
        if named:
            declared_type = str(item.get("linkType") or "").strip()
            declared_size = int(item.get("size") or 0)
            named.sort(
                key=lambda link: (
                    0 if declared_type and link_type(link) == declared_type else 1,
                    0 if declared_size > 0 and _link_size(link) == declared_size else 1,
                )
            )
            new_primary = named[0]
            if fingerprint(new_primary) != fingerprint(primary):
                primary = new_primary
                promoted = True
    primary_fp = fingerprint(primary)
    ordered = [primary] + [link for link in links if fingerprint(link) != primary_fp]

    used_ids: set[str] = set()
    old_id = str(item.get("linkId") or "").strip()
    if old_id:
        used_ids.add(old_id)
    primary_id = old_id or _resource_id(primary, used_ids)
    primary_name = label or parsed_names.get(primary) or str(item.get("code") or "").strip()
    primary_size = _link_size(primary) or int(item.get("size") or 0)
    resources = [
        _make_resource(
            primary,
            primary_id,
            primary_name,
            primary_size,
            item.get("added_at"),
            bool(item.get("linkPending")),
        )
    ]
    for link in ordered[1:]:
        rid = _resource_id(link, used_ids)
        name = parsed_names.get(link) or str(item.get("code") or "").strip()
        resources.append(
            _make_resource(link, rid, name, _link_size(link), item.get("added_at"), False)
        )

    item["resources"] = resources
    item["hasLink"] = True
    if promoted:
        item["link"] = primary
        item["linkType"] = link_type(primary)
        if primary_size > 0:
            item["size"] = primary_size
        result["promoted_primary"] = 1
    result["items_changed"] = 1
    result["resources_added"] = len(resources)
    return result

