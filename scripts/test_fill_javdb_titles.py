#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Regression tests for JavDB title parsing and title_zh write guards."""
from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import fill_javdb_gaps as javdb


class JavdbTitleTests(unittest.TestCase):
    def test_origin_title_without_current_title_has_no_title_zh(self):
        html = (
            '<h2><span class="origin-title">'
            "Layers ; Gate HD+DVD (DVD+Blu-ray Disc 2)</span></h2>"
        )
        detail = javdb.parse_detail(html)
        self.assertEqual(
            detail.get("title"),
            "Layers ; Gate HD+DVD (DVD+Blu-ray Disc 2)",
        )
        self.assertNotIn("title_zh", detail)

    def test_current_title_is_kept_as_translation(self):
        html = (
            '<h2><strong class="current-title">中文标题</strong>'
            '<span class="origin-title">日本語のタイトル</span></h2>'
        )
        detail = javdb.parse_detail(html)
        self.assertEqual(detail.get("title"), "日本語のタイトル")
        self.assertEqual(detail.get("title_zh"), "中文标题")

    def test_current_title_only_is_used_as_title(self):
        html = '<h2><strong class="current-title">中文标题</strong></h2>'
        detail = javdb.parse_detail(html)
        self.assertEqual(detail.get("title"), "中文标题")
        self.assertNotIn("title_zh", detail)

    def test_apply_fields_still_rejects_non_chinese_title_zh(self):
        item = {"title": "Layers ; Gate HD+DVD", "title_zh": ""}
        stats = {}
        changed = javdb.apply_fields(
            item,
            {"title_zh": "Layers ; Gate"},
            {},
            stats,
        )
        self.assertFalse(changed)
        self.assertEqual(item["title_zh"], "")
        self.assertNotIn("title_zh", stats)


if __name__ == "__main__":
    unittest.main()
