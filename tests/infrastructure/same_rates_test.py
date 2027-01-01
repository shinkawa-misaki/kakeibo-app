"""GitHub Pages に置き直すかを決める、税率の中身の比べ方のテスト:  python3 tests/infrastructure/same_rates_test.py"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402
ROOT = spec.ROOT
SCRIPT = os.path.join(ROOT, ".github", "scripts", "same_rates.py")
BASE = {"version": 3, "triedAt": "2026-12-01T03:00:00", "fetchedAt": "2026-01-05T03:00:00", "asOf": "2026-01-01",
        "items": {"basic": 580000}, "errors": [], "sources": ["https://example.com/a"],
        "payroll": {"years": {"2026": [1, 2]}, "triedAt": "2026-12-01T03:00:00", "fetchedAt": "2026-01-05T03:00:00", "errors": []}}


def changed(**parts):
    d = json.loads(json.dumps(BASE))
    for k, v in parts.items():
        if k.startswith("payroll_"):
            d["payroll"][k[8:]] = v
        else:
            d[k] = v
    return d


class SameRates(unittest.TestCase):
    def same(self, a, b):
        with tempfile.TemporaryDirectory() as t:
            pa, pb = os.path.join(t, "a.json"), os.path.join(t, "b.json")
            for p, d in ((pa, a), (pb, b)):
                with open(p, "w", encoding="utf-8") as f:
                    json.dump(d, f, ensure_ascii=False)
            return subprocess.run([sys.executable, "-I", SCRIPT, pa, pb]).returncode == 0

    def test_same_content(self):
        self.assertTrue(self.same(BASE, json.loads(json.dumps(BASE))))

    def test_try_times_and_sources_are_not_content(self):
        b = changed(triedAt="2026-12-08T03:00:00", fetchedAt="2026-12-08T03:00:00", sources=[], payroll_triedAt="2026-12-08T03:00:00",
                    payroll_fetchedAt="2026-06-01T03:00:00")
        self.assertTrue(self.same(BASE, b))

    def test_shown_year_and_unread_items_are_content(self):
        # 画面に「〇〇年の分はすべて取得済み」「⚠️ 読めなかった項目」が出るので、変われば置き直す
        self.assertFalse(self.same(BASE, changed(fetchedAt="2027-01-04T03:00:00")))
        self.assertFalse(self.same(BASE, changed(errors=["読めませんでした"])))
        self.assertFalse(self.same(changed(errors=["読めませんでした"]), BASE))
        self.assertFalse(self.same(BASE, changed(payroll_errors=["来年の表がまだ無い"])))
        self.assertFalse(self.same(BASE, changed(payroll_fetchedAt="2027-01-04T03:00:00")))

    def test_error_wording_alone_is_not_content(self):
        self.assertTrue(self.same(changed(errors=["A を取れませんでした（時間切れ）"]), changed(errors=["A を取れませんでした（503）"])))

    def test_content_changes_are_seen(self):
        self.assertFalse(self.same(BASE, changed(items={"basic": 620000})))
        self.assertFalse(self.same(BASE, changed(asOf="2027-01-01")))
        self.assertFalse(self.same(BASE, changed(payroll_years={"2026": [1, 2], "2027": [3]})))

    def test_key_order_does_not_matter(self):
        self.assertTrue(self.same(BASE, dict(reversed(list(BASE.items())))))


if __name__ == "__main__":
    unittest.main()
