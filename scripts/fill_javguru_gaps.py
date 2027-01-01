#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fill only missing actors from public JavGuru pages.

JavGuru's public search finds an article for a code, the article's Actress
field links to romanised actress profiles, and each profile lists Japanese
aliases.  Those aliases are matched against actor names already present in
our catalogue.  When a profile has no local match, the first pure
Han-character name in the profile's name/alias order (no Latin letters or
digits) is accepted as the current Japanese stage name.  The first Japanese
alias on a profile is the current stage name; later Han aliases are former
names.  A small, manually verified slug-to-name override table is used before
the first-Han heuristic when a romanised profile has no Japanese alias that
matches the local dictionary.  Other names without any Han stage name remain
unresolved.  The
script never adds items or links and never overwrites an existing value.

Usage:
  python scripts/fill_javguru_gaps.py --limit 12 --budget 240 --gap 4.5
"""
from __future__ import annotations

import argparse
import html as htmllib
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.parse
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "movies.json")
CACHE = os.path.join(ROOT, "data", "javguru-gap-cache.json")
ACTOR_ALIASES = os.path.join(ROOT, "scripts", "javguru-actor-aliases.json")
BASE = "https://jav.guru"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36")
ACTRESS_CACHE_TTL = 30 * 86400
HAN_ALIAS_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
LATIN_OR_DIGIT_RE = re.compile(r"[A-Za-z0-9]")


class BudgetExceeded(Exception):
    pass


class RateLimited(Exception):
    pass


def clean_text(value):
    text = htmllib.unescape(str(value or ""))
    return re.sub(r"\s+", " ", text).strip()


def person_key(value):
    s = unicodedata.normalize("NFKC", clean_text(value)).casefold()
    return re.sub(r"\s+", "", s)


def is_rate_limited(status, body):
    if status in (403, 429, 503):
        return True
    low = (body or "")[:4000].lower()
    return ("just a moment" in low or "too many requests" in low
            or "cf-chl" in low or "captcha" in low)


def proxy_from_env():
    for key in ("JAVGURU_PROXY", "HTTPS_PROXY", "https_proxy",
                "HTTP_PROXY", "http_proxy"):
        val = (os.environ.get(key) or "").strip()
        if val:
            return val
    return ""


def fetch_html(url, proxy=""):
    cmd = ["curl", "-sS", "-L", "-m", "35", "--compressed", "-A", UA,
           "-H", "Accept-Language: en-US,en;q=0.9",
           "-H", "Accept: text/html,application/xhtml+xml",
           "-w", "\n__HTTP_STATUS__%{http_code}"]
    if proxy:
        cmd += ["--proxy", proxy]
    cmd.append(url)
    r = subprocess.run(cmd, capture_output=True, timeout=50)
    if r.returncode != 0:
        raise RuntimeError("curl exit %s: %s" % (
            r.returncode, r.stderr.decode("utf-8", "ignore")[:120]))
    text = r.stdout.decode("utf-8", "ignore")
    status = 0
    marker = "\n__HTTP_STATUS__"
    if marker in text:
        text, st = text.rsplit(marker, 1)
        try:
            status = int(st.strip() or 0)
        except ValueError:
            status = 0
    return status, text


class Fetcher:
    def __init__(self, proxy, gap, deadline):
        self.proxy = proxy
        self.gap = gap
        self.deadline = deadline
        self.last = 0.0
        self.requests = 0

    def get(self, url):
        wait = self.gap - (time.time() - self.last)
        if wait > 0:
            time.sleep(wait)
        for attempt in range(3):
            if self.deadline and time.time() > self.deadline:
                raise BudgetExceeded()
            status, text = fetch_html(url, self.proxy)
            self.last = time.time()
            self.requests += 1
            if status == 200 and not is_rate_limited(status, text):
                return status, text
            limited = is_rate_limited(status, text)
            if limited and attempt < 2:
                delay = 30 * (attempt + 1)
                print("WARN rate-limited status", status, "at", url,
                      "sleep", delay, flush=True)
                if self.deadline and time.time() + delay > self.deadline:
                    raise BudgetExceeded()
                time.sleep(delay)
                self.last = time.time()
                continue
            if limited:
                raise RateLimited("rate-limited status %s" % status)
            return status, text
        raise RateLimited("rate-limited")


RE_ARTICLE = re.compile(
    r'<a\b[^>]*href=["\'](https?://jav\.guru/\d+/[^"\']+)["\']', re.I)
RE_ACTRESS_LI = re.compile(
    r'<li\b[^>]*>\s*<strong[^>]*>\s*Actress(?:es)?\s*:?\s*</strong>(.*?)</li>',
    re.S | re.I)
RE_ACTRESS_LINK = re.compile(
    r'<a\b[^>]*href=["\'](?:https?:)?//(?:www\.)?jav\.guru/actress/'
    r'([^"\'/]+)/?["\'][^>]*>(.*?)</a>', re.S | re.I)


def code_variants(code):
    code = str(code or "").strip().upper()
    variants = [code]
    m = re.match(r"^\d{2,4}([A-Z]+-\d+)$", code)
    if m and m.group(1) not in variants:
        variants.append(m.group(1))
    return variants


def slug_matches(slug, code):
    c = str(code or "").lower()
    m = re.match(r"^(.*?)(\d+)$", c)
    if m:
        pattern = re.escape(m.group(1)) + r"0*" + str(int(m.group(2)))
    else:
        pattern = re.escape(c)
    return re.search(
        r"(?<![a-z0-9])" + pattern + r"(?=$|-)", slug or "") is not None


def parse_search(html, variants):
    found = []
    seen = set()
    for m in RE_ARTICLE.finditer(html or ""):
        url = htmllib.unescape(m.group(1))
        path = urllib.parse.urlparse(url).path
        segs = [s for s in path.split("/") if s]
        if len(segs) < 2:
            continue
        slug = segs[-1].lower()
        if not any(slug_matches(slug, v) for v in variants):
            continue
        if url not in seen:
            seen.add(url)
            found.append(url)
    return found


def parse_detail_actresses(html):
    m = RE_ACTRESS_LI.search(html or "")
    if not m:
        return []
    inner = m.group(1)
    rows = []
    for a in RE_ACTRESS_LINK.finditer(inner):
        slug = urllib.parse.unquote(htmllib.unescape(a.group(1))).strip("/").lower()
        name = clean_text(re.sub(r"<[^>]+>", " ", a.group(2)))
        if slug or name:
            rows.append({"slug": slug, "name": name})
    if not rows:
        text = clean_text(re.sub(r"<[^>]+>", " ", inner))
        if text.lower() not in ("", "n/a", "na", "none", "-"):
            for part in re.split(r"[,，、]", text):
                name = clean_text(part)
                if name:
                    rows.append({"slug": "", "name": name})
    out = []
    seen = set()
    for row in rows:
        key = (row["slug"], person_key(row["name"]))
        if key not in seen:
            seen.add(key)
            out.append(row)
    return out


def parse_actress_profile(html):
    primary = ""
    m = re.search(
        r'<h1\b[^>]*class=["\'][^"\']*profile-h1[^"\']*["\'][^>]*>(.*?)</h1>',
        html or "", re.S | re.I)
    if m:
        primary = clean_text(re.sub(r"<[^>]+>", " ", m.group(1)))
    aliases = []
    m = re.search(
        r'<div\b[^>]*class=["\'][^"\']*\bcp-alias-row\b[^"\']*["\'][^>]*>(.*?)</div>',
        html or "", re.S | re.I)
    if m:
        text = clean_text(re.sub(r"<[^>]+>", " ", m.group(1)))
        text = re.sub(r"^\s*Alias\s*:?\s*", "", text, flags=re.I)
        for part in re.split(r"[,，、]", text):
            part = clean_text(part)
            if part and part not in aliases:
                aliases.append(part)
    names = []
    for name in [primary] + aliases:
        if name and name not in names:
            names.append(name)
    return primary, names


def build_local_index(items):
    exact = {}
    compact = {}
    for it in items:
        for raw in it.get("actors") or []:
            name = clean_text(raw)
            if not name:
                continue
            key = unicodedata.normalize("NFKC", name).casefold()
            ckey = re.sub(r"\s+", "", key)
            exact.setdefault(key, set()).add(name)
            compact.setdefault(ckey, set()).add(name)
    return {"exact": exact, "compact": compact}


def match_local(name, index):
    key = unicodedata.normalize("NFKC", clean_text(name)).casefold()
    for mapping, lookup in ((index["exact"], key),
                            (index["compact"], re.sub(r"\s+", "", key))):
        matches = mapping.get(lookup) or set()
        if len(matches) == 1:
            return next(iter(matches))
    return ""


def profile_han_alias(row):
    """Return the profile's first pure-Han stage name in name/alias order."""
    for raw in [row.get("name")] + list(row.get("aliases") or []):
        name = clean_text(raw)
        if not name or not HAN_ALIAS_RE.search(name):
            continue
        if LATIN_OR_DIGIT_RE.search(name):
            continue
        return name
    return ""


def load_actor_overrides():
    try:
        with open(ACTOR_ALIASES, encoding="utf-8") as f:
            obj = json.load(f)
        raw = obj.get("overrides") if isinstance(obj, dict) else {}
        out = {}
        for slug, ent in (raw or {}).items():
            if isinstance(ent, dict):
                name = clean_text(ent.get("name"))
                if slug and name:
                    out[str(slug).strip().lower()] = name
        return out
    except Exception:
        return {}


ACTOR_OVERRIDES = load_actor_overrides()


def resolve_actresses(actresses, index):
    resolved = []
    unresolved = []
    for row in actresses or []:
        hit = ""
        for name in [row.get("name")] + list(row.get("aliases") or []):
            if not name:
                continue
            hit = match_local(name, index)
            if hit:
                break
        if not hit:
            slug = str(row.get("slug") or "").strip().lower()
            override = ACTOR_OVERRIDES.get(slug)
            if override:
                hit = override
        if not hit:
            hit = profile_han_alias(row)
        if hit:
            if hit not in resolved:
                resolved.append(hit)
        else:
            unresolved.append(row.get("slug") or row.get("name") or "?")
    return resolved, unresolved


def resolve_cached_entry(cached, index):
    """Use the names resolved on the original fetch when replaying a cache.

    A cache entry may be replayed by a workflow checkout whose catalogue does
    not contain the freshly filled names yet (the previous run was never
    uploaded).  Re-running name matching in that state would mark the entry
    unresolved forever.  The stored resolution was already validated against
    the local actor dictionary when it was created, so trust it on replay.
    """
    stored = cached.get("resolved")
    stored_unresolved = cached.get("unresolved")
    if isinstance(stored, list) and not stored_unresolved:
        resolved = []
        seen = set()
        for raw in stored:
            if not isinstance(raw, str):
                continue
            name = raw.strip()
            if name and name not in seen:
                seen.add(name)
                resolved.append(name)
        if resolved:
            return resolved, []
    actresses = cached.get("actresses") if isinstance(cached.get("actresses"), list) else []
    return resolve_actresses(actresses, index)


def search_code(client, code):
    variants = code_variants(code)
    tried = []
    for variant in variants:
        url = BASE + "/?s=" + urllib.parse.quote(variant)
        status, html = client.get(url)
        tried.append(variant)
        if status == 200:
            links = parse_search(html, variants)
            if links:
                return links[0], variant, tried
            continue
        if status == 404:
            continue
        raise RuntimeError("search status %s" % status)
    return None, "", tried


def detail_actresses(client, url):
    status, html = client.get(url)
    if status == 404:
        return []
    if status != 200:
        raise RuntimeError("detail status %s" % status)
    return parse_detail_actresses(html)


def actress_aliases(client, slug, actress_cache, now_ts, missing_ttl):
    if not slug:
        return []
    ent = actress_cache.get(slug)
    if isinstance(ent, dict):
        age = now_ts - int(ent.get("fetched_at") or 0)
        if ent.get("status") == "ok" and age < ACTRESS_CACHE_TTL:
            return list(ent.get("aliases") or [])
        if ent.get("status") == "missing" and age < missing_ttl * 86400:
            return []
    url = BASE + "/actress/" + urllib.parse.quote(slug) + "/"
    status, html = client.get(url)
    if status == 404:
        actress_cache[slug] = {
            "status": "missing", "fetched_at": now_ts, "aliases": []}
        return []
    if status != 200:
        raise RuntimeError("actress status %s" % status)
    primary, aliases = parse_actress_profile(html)
    actress_cache[slug] = {
        "status": "ok", "fetched_at": now_ts, "name": primary,
        "aliases": aliases}
    return aliases


def save_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=12)
    ap.add_argument("--budget", type=float, default=240)
    ap.add_argument("--gap", type=float, default=4.5)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--missing-ttl", type=float, default=7.0)
    ap.add_argument("--allow-partial", action="store_true")
    ap.add_argument("--codes", default="")
    args = ap.parse_args()

    proxy = proxy_from_env()
    data = json.load(open(DATA, encoding="utf-8-sig"))
    items = data.get("items") or []
    local_index = build_local_index(items)
    try:
        cache = json.load(open(CACHE, encoding="utf-8"))
        if not isinstance(cache, dict):
            cache = {}
    except Exception:
        cache = {}
    by_code = cache.setdefault("by_code", {})
    not_found = cache.setdefault("not_found", {})
    actress_cache = cache.setdefault("actresses", {})
    now_ts = int(time.time())
    allow = {c.strip().upper() for c in args.codes.split(",") if c.strip()}

    targets = []
    for it in items:
        code = str(it.get("code") or "").strip().upper()
        if not code or it.get("actors"):
            continue
        if allow and code not in allow:
            continue
        targets.append((int(it.get("added_at") or 0), code, it))
    targets.sort(key=lambda x: (-x[0], x[1]))

    stats = {"actors": 0}
    changed_any = False
    started_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cached_hits = 0
    skipped_missing = 0
    notfound_count = 0
    fetched = 0
    failed = 0
    budget_reached = False
    cached_filled_codes = []
    cached_skipped_existing = []
    cached_unresolved = []
    filled_codes = []
    unresolved_codes = []
    notfound_codes = []
    t0 = time.time()
    deadline = t0 + args.budget
    client = Fetcher(proxy, args.gap, deadline)
    pending = []

    for _added, code, it in targets:
        cached = by_code.get(code)
        if isinstance(cached, dict):
            actresses = cached.get("actresses") if isinstance(cached.get("actresses"), list) else []
            resolved, unresolved = resolve_cached_entry(cached, local_index)
            ready = bool(resolved) and (args.allow_partial or not unresolved)
            cached_hits += 1
            if ready:
                if not it.get("actors"):
                    if not args.dry_run:
                        it["actors"] = resolved
                        if cached.get("resolved") != resolved:
                            cached["resolved"] = resolved
                        cached["unresolved"] = list(unresolved)
                    stats["actors"] += 1
                    changed_any = True
                    cached_filled_codes.append(code)
                    print(("WOULD " if args.dry_run else "FILL ") + code
                          + " actors=" + ",".join(resolved), flush=True)
                else:
                    cached_skipped_existing.append(code)
                continue
            cached_unresolved.append([code, list(unresolved)])
            print("SKIP", code, "unresolved", ",".join(unresolved), flush=True)
            continue
        seen = not_found.get(code)
        if seen and args.missing_ttl > 0 and now_ts - int(seen.get("ts", 0)) < args.missing_ttl * 86400:
            skipped_missing += 1
            continue
        pending.append((code, it))

    pending_total = len(pending)
    if args.limit and args.limit > 0:
        pending = pending[:args.limit]

    saved_since = 0
    for code, it in pending:
        if time.time() > deadline:
            budget_reached = True
            print("WARN budget reached before", code, flush=True)
            break
        try:
            url, variant, tried = search_code(client, code)
            if not url:
                notfound_count += 1
                notfound_codes.append(code)
                if not args.dry_run:
                    not_found[code] = {"ts": now_ts, "tried": tried}
                    save_json(CACHE, cache)
                print("NOMATCH", code, "tried", tried, flush=True)
                continue
            actresses = detail_actresses(client, url)
            if not actresses:
                notfound_count += 1
                notfound_codes.append(code)
                if not args.dry_run:
                    not_found[code] = {
                        "ts": now_ts, "tried": tried, "reason": "no_actress",
                        "url": url}
                    save_json(CACHE, cache)
                print("NOMATCH", code, "reason no_actress", flush=True)
                continue
            rows = []
            for a in actresses:
                aliases = actress_aliases(
                    client, a.get("slug") or "", actress_cache,
                    now_ts, args.missing_ttl)
                rows.append({
                    "slug": a.get("slug") or "",
                    "name": a.get("name") or "",
                    "aliases": aliases,
                })
            resolved, unresolved = resolve_actresses(rows, local_index)
            ready = bool(resolved) and (args.allow_partial or not unresolved)
            entry = {
                "fetched_at": now_ts, "url": url, "search_variant": variant,
                "actresses": rows, "resolved": resolved, "unresolved": unresolved,
            }
            if not args.dry_run:
                by_code[code] = entry
                not_found.pop(code, None)
            fetched += 1
            if ready:
                if not it.get("actors"):
                    if not args.dry_run:
                        it["actors"] = resolved
                    stats["actors"] += 1
                    changed_any = True
                    filled_codes.append(code)
                    print(("WOULD " if args.dry_run else "FILL ") + code
                          + " actors=" + ",".join(resolved), flush=True)
                else:
                    cached_skipped_existing.append(code)
                    print("NOCHANGE", code, flush=True)
            else:
                unresolved_codes.append([code, list(unresolved)])
                print("UNRESOLVED", code, "slugs", ",".join(unresolved), flush=True)
            if not args.dry_run:
                saved_since += 1
                if saved_since >= 3:
                    save_json(CACHE, cache)
                    saved_since = 0
        except BudgetExceeded:
            budget_reached = True
            print("WARN budget reached during", code, flush=True)
            break
        except RateLimited as e:
            failed += 1
            print("WARN stopping on rate limit", code, repr(e), flush=True)
            break
        except Exception as e:
            failed += 1
            print("WARN", code, repr(e)[:180], flush=True)
            if failed >= 5:
                print("WARN stopping after 5 failures", flush=True)
                break

    elapsed = round(time.time() - t0, 1)
    if changed_any and not args.dry_run:
        data["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        save_json(DATA, data)
    if not args.dry_run:
        cache["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        cache["last_run"] = {
            "started_at": started_at,
            "updated_at": cache["updated_at"],
            "targets": len(targets),
            "pending_total": pending_total,
            "pending": len(pending),
            "fetched": fetched,
            "cached_hits": cached_hits,
            "filled_codes": filled_codes,
            "cached_filled_codes": cached_filled_codes,
            "cached_skipped_existing": cached_skipped_existing,
            "cached_unresolved": cached_unresolved,
            "unresolved_codes": unresolved_codes,
            "not_found_codes": notfound_codes,
            "stats": stats,
            "failed": failed,
            "budget_reached": budget_reached,
            "requests": client.requests,
            "elapsed": elapsed,
        }
        save_json(CACHE, cache)
    print(json.dumps({
        "targets": len(targets), "pending_total": pending_total,
        "pending": len(pending), "fetched": fetched,
        "cached_hits": cached_hits, "changed": changed_any, "stats": stats,
        "not_found": notfound_count, "skipped_recent_misses": skipped_missing,
        "failed": failed, "budget_reached": budget_reached,
        "requests": client.requests, "elapsed": elapsed,
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
