#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 data/movies.json 生成 rss.xml（最新入库作品）。

RSS 只输出作品页链接与公开元数据，不包含真实下载链接；下载链接继续由
站内按账号/IP 的每日额度领取，避免 RSS 变成绕过额度的全量直链出口。
只依赖 Python 标准库，不访问网络。

用法:
    python scripts/gen_rss.py

环境变量:
    LTX_RSS_LIMIT   最多输出多少条（默认 100）
"""

import html
import json
import os
import urllib.parse
from datetime import datetime, timezone
from email.utils import format_datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_FILE = os.path.join(ROOT, "data", "movies.json")
OUT_FILE = os.path.join(ROOT, "rss.xml")
SITE = "https://msinc-ltx-hub-4xz.pages.dev/"
SITE_NAME = "Jasna-LTX 资源库"
DEFAULT_LIMIT = 100


def get_limit():
    try:
        return max(1, int(os.environ.get("LTX_RSS_LIMIT", DEFAULT_LIMIT)))
    except ValueError:
        return DEFAULT_LIMIT


def esc(value):
    return html.escape("" if value is None else str(value), quote=True)


def rfc822(ms, default=""):
    try:
        return format_datetime(
            datetime.fromtimestamp(int(ms) / 1000, tz=timezone.utc), usegmt=True
        )
    except (TypeError, ValueError, OverflowError, OSError):
        return default


def day_of(ms):
    try:
        return datetime.fromtimestamp(int(ms) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def main():
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)

    items = data.get("items") or []
    latest = [
        it
        for it in items
        if isinstance(it.get("link"), str) and it["link"].strip() and str(it.get("code") or "")
    ]
    latest.sort(
        key=lambda it: (it.get("added_at") or 0, str(it.get("code") or "")),
        reverse=True,
    )
    latest = latest[: get_limit()]

    updated_at = data.get("updated_at") or ""
    try:
        build_dt = datetime.fromisoformat(str(updated_at).replace("Z", "+00:00"))
        if build_dt.tzinfo is None:
            build_dt = build_dt.replace(tzinfo=timezone.utc)
        build_date = format_datetime(build_dt.astimezone(timezone.utc), usegmt=True)
    except ValueError:
        build_date = format_datetime(datetime.now(timezone.utc), usegmt=True)

    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        "  <channel>",
        f"    <title>{esc(SITE_NAME + ' · 最新入库')}</title>",
        f"    <link>{esc(SITE)}</link>",
        "    <description>msinc-ltx-hub 最新入库作品；仅含作品页链接与公开元数据，下载请前往站内按额度领取。</description>",
        "    <language>zh-CN</language>",
        f"    <lastBuildDate>{esc(build_date)}</lastBuildDate>",
        "    <ttl>30</ttl>",
        f'    <atom:link href="{esc(SITE + "rss.xml")}" rel="self" type="application/rss+xml" />',
    ]

    for it in latest:
        code = str(it.get("code") or "")
        page_url = SITE + "movie/" + urllib.parse.quote(code, safe="")
        item_title = str(it.get("title_zh") or it.get("title") or "").strip()
        title = "[%s] %s" % (code, item_title) if item_title else code
        pub = rfc822(it.get("added_at"), build_date)
        actors = it.get("actors") if isinstance(it.get("actors"), list) else []
        desc_lines = [
            "番号：" + code,
            "标题：" + str(it.get("title_zh") or it.get("title") or ""),
        ]
        if actors:
            desc_lines.append("女优：" + "、".join(str(a) for a in actors))
        if it.get("date"):
            desc_lines.append("发行：" + str(it.get("date")))
        if it.get("maker"):
            desc_lines.append("片商：" + str(it.get("maker")))
        if day_of(it.get("added_at")):
            desc_lines.append("入库：" + day_of(it.get("added_at")))
        desc_lines.append("站内：" + page_url)

        lines += [
            "    <item>",
            f"      <title>{esc(title)}</title>",
            f"      <link>{esc(page_url)}</link>",
            f'      <guid isPermaLink="false">ltx-{esc(code)}</guid>',
            f"      <pubDate>{esc(pub)}</pubDate>",
            f"      <description>{esc(chr(10).join(desc_lines))}</description>",
            "    </item>",
        ]

    lines += ["  </channel>", "</rss>", ""]
    xml = "\n".join(lines)

    with open(OUT_FILE, "w", encoding="utf-8", newline="\n") as f:
        f.write(xml)

    print(
        "Wrote %s: %d items, %d bytes (data updated_at=%s)"
        % (OUT_FILE, len(latest), os.path.getsize(OUT_FILE), updated_at)
    )


if __name__ == "__main__":
    main()
