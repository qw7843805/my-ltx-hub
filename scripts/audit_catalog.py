#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Hard-rule audit for the public LTX catalogue.

Exit non-zero for data that must never be published:
  * an item without a valid ed2k/magnet download link;
  * duplicate normalized codes or duplicate resource fingerprints;
  * placeholder covers or unknown genre codes (local:* tags are allowed);
  * placeholder cast names such as N/A, N, A or unknown labels.

Missing optional metadata (score, date, actor, etc.) is reported as a warning
but does not fail the workflow.
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import sys
from datetime import datetime, timezone

ROOT = __file__.rsplit("\\scripts\\", 1)[0].rsplit("/scripts/", 1)[0]
DEFAULT_DATA = ROOT + "/data/movies.json"
PLACEHOLDER = re.compile(r"(noimage_|logo_|placeholder|now_printing|nowprinting)", re.I)
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_catalog import load_extra_genres
from actor_utils import valid_actor_name


def norm_code(code: object) -> str:
    c = str(code or "").strip().upper()
    m = re.match(r"^(.*?)-(\d+)$", c)
    return f"{m.group(1)}-{int(m.group(2))}" if m else c


def fingerprint(link: object):
    s = str(link or "").strip()
    if s.startswith("ed2k://|file|"):
        parts = s.split("|")
        if len(parts) >= 6 and parts[3].isdigit() and re.fullmatch(r"[0-9A-Fa-f]{32}", parts[4]):
            return ("ed2k", parts[3], parts[4].lower())
        return ("", "", "")
    m = re.search(r"xt=urn:btih:([0-9A-Fa-f]{40})(?:&|$)", s)
    if s.startswith("magnet:?") and m:
        return ("magnet", "", m.group(1).lower())
    return ("", "", "")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=DEFAULT_DATA)
    args = ap.parse_args()
    data = json.load(open(args.data, encoding="utf-8"))
    items = data.get("items")
    if not isinstance(items, list) or not items:
        print("AUDIT FAIL: missing items")
        return 1
    genres = dict(data.get("genres") or {})
    genres.update(load_extra_genres())
    issues = []
    code_owner: dict[str, str] = {}
    fp_owner: dict[tuple, str] = {}
    all_fp_owner: dict[tuple, str] = {}
    links_seen = 0
    resource_links = 0
    resource_missing = 0

    def fail(kind: str, code: str, detail: str) -> None:
        issues.append({"kind": kind, "code": code, "detail": detail})

    for idx, it in enumerate(items):
        code = str(it.get("code") or "").strip().upper()
        if not code:
            fail("missing_code", f"#{idx}", "empty code")
            continue
        ncode = norm_code(code)
        if ncode in code_owner:
            fail("duplicate_code", code, f"normalized duplicate of {code_owner[ncode]}")
        else:
            code_owner[ncode] = code

        link = str(it.get("link") or "").strip()
        if not link:
            fail("missing_link", code, "entry has no download link")
            continue
        if not it.get("hasLink"):
            fail("missing_hasLink", code, "linked entry is missing hasLink flag")
        ftype, fsize, fhash = fingerprint(link)
        if not ftype:
            fail("bad_link", code, link[:100])
        else:
            links_seen += 1
            fp = (ftype, fsize, fhash)
            if fp in fp_owner and fp_owner[fp] != code:
                fail("duplicate_fingerprint", code, f"same resource as {fp_owner[fp]}")
            else:
                fp_owner[fp] = code
            if fp in all_fp_owner and all_fp_owner[fp] != code:
                fail("duplicate_download_fingerprint", code, f"same resource as {all_fp_owner[fp]}")
            else:
                all_fp_owner[fp] = code
            if str(it.get("linkType") or "") != ftype:
                fail("link_type_mismatch", code, f"linkType={it.get('linkType')!r} link={ftype}")
            extra_link_fps = set()
            for extra in it.get("links") or []:
                etype, esize, ehash = fingerprint(extra)
                if not etype:
                    fail("bad_extra_link", code, str(extra)[:100])
                    continue
                efp = (etype, esize, ehash)
                if efp != fp:
                    extra_link_fps.add(efp)
                if efp in all_fp_owner and all_fp_owner[efp] != code:
                    fail("duplicate_extra_fingerprint", code, f"same resource as {all_fp_owner[efp]}")
                else:
                    all_fp_owner[efp] = code

            resource_fps = set()
            for res in it.get("resources") or []:
                rlink = str((res or {}).get("link") or "").strip()
                if not rlink:
                    resource_missing += 1
                    continue
                resource_links += 1
                rtype, rsize, rhash = fingerprint(rlink)
                if not rtype:
                    fail("bad_resource_link", code, f"resource {res.get('id')}: {rlink[:100]}")
                    continue
                rfp = (rtype, rsize, rhash)
                resource_fps.add(rfp)
                if rfp in all_fp_owner and all_fp_owner[rfp] != code:
                    fail("duplicate_resource_fingerprint", code, f"same resource as {all_fp_owner[rfp]}")
                else:
                    all_fp_owner[rfp] = code
            if it.get("resources"):
                if fp not in resource_fps:
                    fail("primary_not_in_resources", code, "primary link missing from resource metadata")
                for efp in extra_link_fps:
                    if efp not in resource_fps:
                        fail("extra_link_not_in_resources", code, "links[] entry missing from resources metadata")
            elif extra_link_fps:
                fail("multi_links_without_resources", code, "multiple distinct links have no resources metadata")

        cover = str(it.get("cover") or "")
        if cover and PLACEHOLDER.search(cover):
            fail("placeholder_cover", code, cover[:140])
        for g in it.get("genres") or []:
            if not isinstance(g, str) or (g not in genres and not g.startswith("local:")):
                fail("bad_genre", code, repr(g))
        for a in it.get("actors") or []:
            if not valid_actor_name(a):
                fail("placeholder_actor", code, repr(a))
        date = str(it.get("date") or "")
        if date and not DATE_RE.fullmatch(date):
            fail("bad_date", code, date)

    gaps = {
        field: sum(1 for it in items if not it.get(field))
        for field in ("title_zh", "date", "maker", "actors", "genres", "cover", "score", "votes")
    }
    summary = {
        "ok": not issues,
        "total": len(items),
        "linked": sum(1 for it in items if str(it.get("link") or "").strip()),
        "unique_codes": len(code_owner),
        "unique_fingerprints": len(fp_owner),
        "unique_download_fingerprints": len(all_fp_owner),
        "resource_links": resource_links,
        "resource_missing": resource_missing,
        "valid_links": links_seen,
        "pending": sum(1 for it in items if it.get("pending")),
        "meta_gaps": gaps,
        "issues": len(issues),
        "issue_sample": issues[:20],
        "audited_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    print(json.dumps(summary, ensure_ascii=False, separators=(",", ":")))
    return 0 if not issues else 1


if __name__ == "__main__":
    sys.exit(main())
