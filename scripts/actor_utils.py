#!/usr/bin/env python3
"""Shared cast-name cleanup helpers.

Upstream JavDB pages occasionally return ``N/A`` for an unknown cast.  The
old parser split on ``/`` and stored the tokens ``N`` and ``A`` as actors,
which leaked into chunks, search and the actor dictionary.  Both the importers
and the existing-data cleanup use the same filter so the corruption cannot
come back on the next sync.
"""

from __future__ import annotations

import re

UNKNOWN_ACTOR = "（未知女优）"
PLACEHOLDER_ACTORS = {
    "n",
    "a",
    "n/a",
    "na",
    "unknown",
    "未知",
    "不明",
    "（未知女优）",
    "(未知女优)",
    "未知女优",
    "-",
    "—",
}


def normalize_actor(value) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", value).strip()


def valid_actor_name(name) -> bool:
    """Return False for empty values, N/A tokens and placeholder labels."""
    s = normalize_actor(name)
    if not s:
        return False
    if s.lower() in PLACEHOLDER_ACTORS:
        return False
    if len(s) == 1 and s.isascii() and s.isalpha():
        return False
    return True


def clean_actors(value) -> list[str]:
    """Return normalized, de-duplicated valid actor names while preserving order."""
    if isinstance(value, str):
        values = [value]
    elif isinstance(value, (list, tuple)):
        values = value
    else:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for raw in values:
        name = normalize_actor(raw)
        if not name or name in seen or not valid_actor_name(name):
            continue
        seen.add(name)
        out.append(name)
    return out
