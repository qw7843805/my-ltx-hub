#!/usr/bin/env python3
"""Daily incremental update of the LTX catalogue from liqman/ltx-catalogue.

The site's data/movies.json is a merged catalogue.  This script keeps every
existing record and its rich metadata, then overlays the fresh fields from
liqman/ltx-catalogue's daily CSV and appends codes that are not present yet.
It never deletes records, so a temporarily incomplete upstream snapshot cannot
shrink the site.

Only LTX catalogue rows are consumed. New rows must carry a valid download
link, and every newly added resource is deduplicated by ed2k size+md4 or
magnet btih against all existing resources.

Only the Python standard library is required.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

sys.stdout.reconfigure(encoding="utf-8")

DEFAULT_URLS = (
    "https://raw.githubusercontent.com/liqman/ltx-catalogue/main/data/ltx_catalogue.csv",
    "https://cdn.jsdelivr.net/gh/liqman/ltx-catalogue@main/data/ltx_catalogue.csv",
)

BAD_HTML = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f<>"`]')
CODE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# A sanity check against a truncated/broken download.  The upstream catalogue
# has had more than 11,000 rows since October 2026.
MIN_EXPECTED_ROWS = 1000
REQUIRED_COLUMNS = {"code", "title", "links", "cover", "added_at"}


def is_empty(value) -> bool:
    return value is None or value == "" or value == [] or value == {}


def clean_code(value) -> str:
    if not isinstance(value, str):
        return ""
    value = value.strip()
    return value if value and CODE_RE.fullmatch(value) else ""


def norm_code(value: str) -> str:
    c = clean_code(value).upper()
    m = re.match(r"^([A-Z0-9]+)-(\d+)$", c)
    return m.group(1) + "-" + str(int(m.group(2))) if m else c


def load_original_allowlist():
    """Optional 1:1 code allow-list harvested from the original site."""
    path = Path(__file__).resolve().parent.parent / "data" / "original-codes.json"
    if not path.exists():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if isinstance(raw, list) and raw:
        return {norm_code(str(x)) for x in raw if str(x).strip()}
    return None


def safe_url(value, *, allow_local_api: bool = False) -> str:
    if not isinstance(value, str):
        return ""
    value = value.strip()
    if not value or BAD_HTML.search(value):
        return ""
    if allow_local_api and (value.startswith("/api/img?") or value.startswith("/api/proxy?")):
        return value
    parts = urlsplit(value)
    if parts.scheme.lower() in ("http", "https") and parts.netloc:
        return value
    return ""


def safe_text(value) -> str:
    if not isinstance(value, str):
        return ""
    return BAD_HTML.sub("", value).strip()


def clean_actor(value) -> str:
    if not isinstance(value, str):
        return ""
    value = value.strip()
    if not value or value.startswith("<") or value == "画像を拡大する":
        return ""
    return re.sub(r"\s+", " ", value)


def clean_actor_list(value) -> list[str]:
    if isinstance(value, str):
        value = value.split(" | ")
    if not isinstance(value, list):
        return []
    out: list[str] = []
    seen = set()
    for raw in value:
        name = clean_actor(raw)
        if name and name not in seen:
            seen.add(name)
            out.append(name)
    return out


def valid_link(value) -> bool:
    if not isinstance(value, str):
        return False
    if not (value.startswith("ed2k://|file|") or value.startswith("magnet:?")):
        return False
    return not BAD_HTML.search(value)


def clean_links(value) -> list[str]:
    if isinstance(value, str):
        value = value.split(" | ")
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for raw in value:
        if valid_link(raw) and raw not in out:
            out.append(raw)
    return out


def parse_float(value):
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def parse_int(value, default=0) -> int:
    if value is None:
        return default
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return int(value)
    text = str(value).strip()
    if not text:
        return default
    try:
        return int(float(text))
    except ValueError:
        return default


def parse_added(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value)
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    if text.isdigit():
        return int(text)
    try:
        dt = datetime.strptime(text[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return int(dt.timestamp() * 1000)


def ed2k_size(link: str) -> int:
    if not link.startswith("ed2k://|file|"):
        return 0
    parts = link.split("|")
    if len(parts) > 3:
        try:
            return int(parts[3])
        except ValueError:
            pass
    return 0


def link_type(link: str) -> str:
    if link.startswith("ed2k://"):
        return "ed2k"
    if link.startswith("magnet:?"):
        return "magnet"
    return ""


def link_key(link: str) -> str:
    """Stable identity of one resource: ed2k size+md4 or magnet btih."""
    if not isinstance(link, str):
        return ""
    link = link.strip()
    if link.startswith("ed2k://|file|"):
        parts = link.split("|")
        if len(parts) > 4:
            return "ed2k:%s:%s" % (parts[3].strip(), parts[4].strip().lower())
        return "ed2k:" + link.lower()
    if link.startswith("magnet:?"):
        m = re.search(r"[?&]xt=urn:btih:([^&]+)", link, re.I)
        return "magnet:" + (m.group(1).lower() if m else link.lower())
    return link.lower()


def new_item_template() -> dict:
    # Keep the same field set/order as the merged data consumed by the Vue app.
    return {
        "actors": [],
        "added_at": 0,
        "comments": 0,
        "cover": "",
        "date": "",
        "director": "",
        "genres": [],
        "likers": 0,
        "link": "",
        "linkPending": False,
        "linkType": "",
        "links": [],
        "lists": 0,
        "maker": "",
        "missing": False,
        "pending": True,
        "pending_links": [],
        "people": 0,
        "rawScore": 0.0,
        "score": 0.0,
        "shot": "",
        "size": 0,
        "subtitle": "",
        "title": "",
        "title_zh": "",
        "url": "",
        "votes": 0,
        "waiting": False,
    }


def finalize_new_item(code: str, item: dict) -> dict:
    item["code"] = code
    item["title"] = str(item.get("title") or "")
    item["title_zh"] = str(item.get("title_zh") or "")
    for key in ("maker", "date", "director"):
        item[key] = safe_text(item.get(key))
    item["actors"] = clean_actor_list(item.get("actors"))
    for key in ("cover", "shot", "subtitle", "url"):
        item[key] = safe_url(item.get(key), allow_local_api=(key == "cover"))

    links = clean_links(item.get("links"))
    if not links and valid_link(item.get("link")):
        links = [item["link"]]
    item["links"] = links
    if links:
        item["link"] = links[0]
        item["linkType"] = link_type(links[0])
        item["size"] = ed2k_size(links[0])
        item["pending"] = False
    else:
        item["link"] = ""
        item["linkType"] = ""
        item["pending"] = True
    item["hasLink"] = bool(links or item.get("resources"))
    item["size"] = parse_int(item.get("size"), 0)
    item["votes"] = parse_int(item.get("votes"), 0)
    item["score"] = parse_float(item.get("score")) or 0.0
    item["rawScore"] = parse_float(item.get("rawScore")) or item["score"]
    item["added_at"] = parse_int(item.get("added_at"), 0)
    item["linkPending"] = bool(item.get("linkPending", False))
    item["missing"] = bool(item.get("missing", False))
    item["waiting"] = bool(item.get("waiting", False))
    for key in ("comments", "likers", "lists", "people"):
        item[key] = parse_int(item.get(key), 0)
    if not isinstance(item.get("pending_links"), list):
        item["pending_links"] = []
    return item


def apply_row(item: dict, row: dict, *, is_new: bool, stats: Counter, code: str = "", key_owner: dict | None = None) -> None:
    """Overlay non-empty fresh fields; keep richer existing fields as fallback."""
    for key in ("title", "title_zh", "maker", "date", "director"):
        value = (row.get(key) or "").strip()
        if not value:
            continue
        if key == "date" and not DATE_RE.fullmatch(value):
            stats["bad_dates"] += 1
            continue
        if key in ("maker", "director"):
            value = safe_text(value)
            if not value:
                continue
        # Existing records come from the original site snapshot (or richer
        # mirrors); only fill blanks, never overwrite curated metadata.
        if not is_new and item.get(key):
            continue
        item[key] = value

    # Covers and screenshots are curated locally.  Upstream may use a smaller
    # mirror or lack the cover entirely; only fill an empty field, never
    # replace an existing image URL (or the hourly job would churn covers).
    for key in ("cover", "shot", "url"):
        value = safe_url(row.get(key))
        if key in ("cover", "shot") and re.search(r"(noimage_|logo_|placeholder|now_printing|nowprinting)", value, re.I):
            continue
        if value and not item.get(key):
            item[key] = value
            if key == "cover":
                stats["filled_missing_covers"] += 1

    actors_raw = (row.get("actors") or "").strip()
    if actors_raw:
        actors = clean_actor_list(actors_raw)
        if actors and (is_new or not item.get("actors")):
            item["actors"] = actors

    raw_links = [part.strip() for part in (row.get("links") or "").split(" | ") if part.strip()]
    good_links = clean_links(raw_links)
    if len(good_links) != len(raw_links):
        stats["invalid_links"] += len(raw_links) - len(good_links)
    if good_links:
        existing_links = clean_links(item.get("links"))
        if not is_new and not existing_links:
            stats["filled_missing_links"] += 1
        # Upstream is one source, not an authority to delete locally verified
        # resources.  Keep every old link and append new upstream links.
        merged_links = list(existing_links)
        for link in good_links:
            k = link_key(link)
            owner = key_owner.get(k) if isinstance(key_owner, dict) else None
            if owner is not None and owner != code:
                stats["skipped_duplicate_links"] += 1
                continue
            if link not in merged_links:
                merged_links.append(link)
                if isinstance(key_owner, dict) and k:
                    key_owner[k] = code
                if not is_new:
                    stats["added_links"] += 1
        if merged_links:
            primary = item.get("link")
            if not valid_link(primary) or primary not in merged_links:
                primary = merged_links[0]
            item["links"] = merged_links
            item["link"] = primary
            item["linkType"] = link_type(primary)
            item["hasLink"] = True
            if is_new or not item.get("size"):
                item["size"] = ed2k_size(primary)
            if is_new or not existing_links:
                item["pending"] = False
                item["linkPending"] = False
                item["missing"] = False
                item["waiting"] = False

    score = parse_float(row.get("score"))
    if score is not None and (is_new or not item.get("score")):
        item["score"] = score
        if is_new or not item.get("rawScore"):
            item["rawScore"] = score
    votes_raw = (row.get("votes") or "").strip()
    if votes_raw and (is_new or not item.get("votes")):
        item["votes"] = parse_int(votes_raw)
    added = parse_added(row.get("added_at"))
    if added and (is_new or not item.get("added_at")):
        item["added_at"] = added


def fetch_csv(urls: list[str]) -> tuple[bytes, str]:
    errors = []
    for url in urls:
        try:
            print(f"下载目录: {url}", flush=True)
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "pcshmily-ltx-daily-sync/1.0",
                    "Accept": "text/csv,*/*",
                },
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                raw = resp.read()
            if len(raw) < 100_000:
                raise ValueError(f"下载内容过小: {len(raw)} 字节")
            return raw, url
        except Exception as exc:  # try the next mirror
            errors.append(f"{url}: {exc}")
            print(f"下载失败: {exc}", file=sys.stderr, flush=True)
    raise RuntimeError("所有目录源都下载失败:\n" + "\n".join(errors))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="每日增量更新 movies.json")
    parser.add_argument("--data", default="data/movies.json", help="要更新的 movies.json")
    parser.add_argument("--output", default=None, help="输出路径（默认原地更新 --data）")
    parser.add_argument("--csv-file", default=None, help="用本地 CSV 代替联网下载（测试用）")
    parser.add_argument("--csv-url", action="append", default=[], help="覆盖 CSV 下载地址，可重复")
    parser.add_argument("--dry-run", action="store_true", help="只计算，不写文件")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    data_path = Path(args.data)
    out_path = Path(args.output) if args.output else data_path

    with data_path.open("r", encoding="utf-8-sig") as fh:
        data = json.load(fh)
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        raise ValueError("现有 movies.json 结构不正确：缺少 items 数组")

    items: dict[str, dict] = {}
    for raw in data["items"]:
        code = clean_code(raw.get("code"))
        if not code:
            raise ValueError(f"现有数据中有非法番号: {raw.get('code')!r}")
        if code in items:
            raise ValueError(f"现有数据中有重复番号: {code}")
        items[code] = raw
    existing_count = len(items)
    norm_index: dict[str, str] = {}
    for _c in items:
        norm_index.setdefault(norm_code(_c), _c)
    key_owner: dict[str, str] = {}
    for c, existing in items.items():
        for link in clean_links(existing.get("links")):
            k = link_key(link)
            if k and k not in key_owner:
                key_owner[k] = c
        if valid_link(existing.get("link")):
            k = link_key(existing["link"])
            if k and k not in key_owner:
                key_owner[k] = c

    if args.csv_file:
        raw = Path(args.csv_file).read_bytes()
        source = str(Path(args.csv_file).resolve())
    else:
        raw, source = fetch_csv(args.csv_url or list(DEFAULT_URLS))
    source_sha256 = hashlib.sha256(raw).hexdigest()

    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError(f"CSV 不是 UTF-8: {exc}") from exc
    reader = csv.DictReader(io.StringIO(text))
    columns = set(reader.fieldnames or [])
    missing_columns = REQUIRED_COLUMNS - columns
    if missing_columns:
        raise ValueError(f"CSV 缺少列: {sorted(missing_columns)}")
    rows = list(reader)
    if len(rows) < MIN_EXPECTED_ROWS:
        raise ValueError(f"CSV 只有 {len(rows)} 行，低于安全下限 {MIN_EXPECTED_ROWS}，拒绝更新")

    stats = Counter()
    new_codes: list[str] = []
    changed_codes: list[str] = []
    seen_csv: set[str] = set()

    for row in rows:
        code = clean_code(row.get("code"))
        if not code:
            stats["invalid_codes"] += 1
            continue
        if code in seen_csv:
            stats["duplicate_csv_codes"] += 1
            continue
        seen_csv.add(code)

        target_code = code if code in items else norm_index.get(norm_code(code))
        if target_code is not None:
            item = items[target_code]
            before = json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            apply_row(item, row, is_new=False, stats=stats, code=target_code, key_owner=key_owner)
            after = json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            if after != before:
                changed_codes.append(target_code)
        else:
            item = new_item_template()
            apply_row(item, row, is_new=True, stats=stats, code=code, key_owner=None)
            if not item.get("links"):
                # 本站只保留有下载链接的作品；上游无链接的新行不入库。
                stats["skipped_unlinked"] += 1
                continue
            item = finalize_new_item(code, item)
            unique_links = []
            for link in clean_links(item.get("links")):
                k = link_key(link)
                if k and k in key_owner:
                    stats["skipped_duplicate_resources"] += 1
                    continue
                if link not in unique_links:
                    unique_links.append(link)
            if not unique_links:
                stats["skipped_duplicate_items"] += 1
                continue
            item["links"] = unique_links
            item["link"] = unique_links[0]
            item["linkType"] = link_type(unique_links[0])
            item["size"] = ed2k_size(unique_links[0]) or parse_int(item.get("size"), 0)
            item["pending"] = False
            item["linkPending"] = False
            item["missing"] = False
            item["waiting"] = False
            for link in unique_links:
                k = link_key(link)
                if k:
                    key_owner[k] = code
            items[code] = item
            norm_index.setdefault(norm_code(code), code)
            new_codes.append(code)

    final_items = sorted(
        items.values(),
        key=lambda m: (-parse_int(m.get("added_at"), 0), str(m.get("code") or "")),
    )
    data["items"] = final_items
    changed = bool(new_codes or changed_codes)
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if changed:
        data["updated_at"] = now_iso
    elif not data.get("updated_at"):
        data["updated_at"] = now_iso
        changed = True

    if not args.dry_run:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = out_path.with_name(out_path.name + ".tmp")
        with tmp_path.open("w", encoding="utf-8", newline="\n") as fh:
            json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
            fh.write("\n")
        os.replace(tmp_path, out_path)

    report = {
        "source": source,
        "source_sha256": source_sha256,
        "csv_rows": len(rows),
        "csv_unique_codes": len(seen_csv),
        "existing_before": existing_count,
        "new_items": len(new_codes),
        "updated_items": len(changed_codes),
        "filled_missing_links": stats["filled_missing_links"],
        "filled_missing_covers": stats["filled_missing_covers"],
        "added_links": stats["added_links"],
        "total": len(final_items),
        "with_links": sum(bool(m.get("links")) for m in final_items),
        "without_links": sum(not m.get("links") for m in final_items),
        "pending": sum(bool(m.get("pending")) for m in final_items),
        "changed": changed,
        "updated_at": data.get("updated_at"),
        "new_sample": new_codes[:10],
        "updated_sample": changed_codes[:10],
        "warnings": {
            "invalid_codes": stats["invalid_codes"],
            "duplicate_csv_codes": stats["duplicate_csv_codes"],
            "invalid_links": stats["invalid_links"],
            "bad_dates": stats["bad_dates"],
            "skipped_unlinked_new_items": stats["skipped_unlinked"],
            "skipped_duplicate_resources": stats["skipped_duplicate_resources"],
            "skipped_duplicate_resource_items": stats["skipped_duplicate_items"],
            "skipped_not_in_original": stats.get("skipped_not_in_original", 0),
        },
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))

    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as fh:
            fh.write("### Jasna-LTX 每日数据同步\n\n")
            fh.write(f"- 上游目录：{len(rows)} 行，{len(seen_csv)} 个番号\n")
            fh.write(f"- 新增：{len(new_codes)} 条；更新：{len(changed_codes)} 条；补齐缺失下载链接：{stats['filled_missing_links']} 条\n")
            fh.write(f"- 因没有下载链接而跳过的新条目：{stats['skipped_unlinked']} 条\n")
            fh.write(f"- 当前总计：{len(final_items)} 条；有链接：{report['with_links']} 条；待确认：{report['without_links']} 条\n")
            fh.write(f"- 本次有变更：{'是' if changed else '否'}\n")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
