"""控除の金額の自動取得のテスト:  python3 tests/deduction_fetch_test.py
国税庁のページを模した架空の HTML で、表の読み取り・形が変わったときの扱い・取り直す時期を確かめる（通信はしない）"""
import datetime
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import deduction_fetch as d  # noqa: E402


def page(*tables, before="", note=""):
    t = "".join(f"<p>{b}</p><table>{''.join('<tr>' + ''.join(f'<td>{c}</td>' for c in row) + '</tr>' for row in rows)}</table>"
                for b, rows in tables)
    return f"<div>メニュー 99万円</div><p>[令和8年4月1日現在法令等]</p><h2>対象税目</h2>{before}{t}<p>{note}</p><h2>根拠法令等</h2>"


BANDS = [(62, 95), (95, 100), (100, 105), (105, 110), (110, 115), (115, 120), (120, 125), (125, 130), (130, 133)]
AMTS = [(38, 26, 13), (36, 24, 12), (31, 21, 11), (26, 18, 9), (21, 14, 7), (16, 11, 6), (11, 8, 4), (6, 4, 2), (3, 2, 1)]
SPECIAL = [["", "900万円以下", "900万円超　950万円以下", "950万円超　1,000万円以下"]] + \
    [[f"{lo}万円超　{hi}万円以下"] + [f"{a}万円" for a in amt] for (lo, hi), amt in zip(BANDS, AMTS)]
PAGES = {
    "1191": page(("", [["本人の合計所得金額", "一般", "老人"], ["900万円以下", "38万円", "48万円"],
                       ["900万円超950万円以下", "26万円", "32万円"], ["950万円超1,000万円以下", "13万円", "16万円"]])),
    "1195": page(("令和8年分以降", SPECIAL), ("令和7年分", SPECIAL)),
    "1180": page(("", [["一般", "38万円"], ["特定扶養親族", "63万円"], ["老人扶養親族", "同居老親等以外の者", "48万円"], ["同居老親等", "58万円"]])),
    "1170": page(("寡婦控除の金額（令和2年分以後）", [["寡婦控除", "27万円"]])),
    "1171": page(("", [["ひとり親控除", "35万円"]])),
    "1175": page(("", [["勤労学生控除", "27万円"]]),
                 note="合計所得金額が85万円以下（注） （注）令和8年12月1日に施行され、令和8年分から適用される金額は「89万円以下」です。"),
}


class Parse(unittest.TestCase):
    def test_reads_every_table(self):
        items, errors, as_of = d.parse(PAGES)
        self.assertEqual(errors, [])
        self.assertEqual(as_of, 2026)
        self.assertEqual(items["spouse"], {"from": 2026, "general": [380000, 260000, 130000], "elderly": [480000, 320000, 160000]})
        self.assertEqual(items["dep"], {"from": 2026, "general": 380000, "specific": 630000, "elderly": 480000, "parent": 580000})
        self.assertEqual(items["limit"], {"from": 2026, "value": 620000})  # 配偶者特別控除の表の 1 行目の下限
        self.assertEqual(items["special"]["rows"][0], [950000, 380000, 260000, 130000])
        self.assertEqual(items["special"]["rows"][-1], [1330000, 30000, 20000, 10000])
        self.assertEqual(items["widow"], {"from": 2020, "value": 270000})  # 表の前の「令和2年分以後」
        self.assertEqual(items["singleParent"]["value"], 350000)
        self.assertEqual(items["studentMax"], {"from": 2026, "value": 890000})  # 改正の注を本文より優先

    def test_changed_layout_is_skipped_not_guessed(self):
        broken = dict(PAGES, **{"1180": page(("", [["一般", "38万円"], ["特定扶養親族", "63万円"]])), "1171": "<p>ページが移転しました</p>"})
        items, errors, _ = d.parse(broken)
        self.assertNotIn("dep", items)
        self.assertNotIn("singleParent", items)
        self.assertEqual(len(errors), 2)
        self.assertIn("spouse", items)

    def test_implausible_amounts_are_rejected(self):
        bad = [row[:] for row in SPECIAL]
        bad[3][1] = "380万円"  # 下の行の方が多い
        items, errors, _ = d.parse(dict(PAGES, **{"1195": page(("令和8年分以降", bad))}))
        self.assertNotIn("special", items)
        self.assertNotIn("limit", items)
        self.assertTrue(any("special" in e for e in errors))


class Update(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, d.FILE)
        self.calls = 0

    def tearDown(self):
        self.dir.cleanup()

    def get(self, no):
        self.calls += 1
        return PAGES[no]

    def fail(self, no):
        self.calls += 1
        raise OSError("network down")

    def test_fetches_once_a_year(self):
        t0 = datetime.datetime(2026, 1, 10)
        r = d.update(self.path, self.get, today=t0)
        self.assertEqual(r["fetchedAt"], "2026-01-10T00:00:00")
        n = self.calls
        d.update(self.path, self.get, today=t0 + datetime.timedelta(days=200))
        self.assertEqual(self.calls, n)  # 1 年たっていない
        d.update(self.path, self.get, today=t0 + datetime.timedelta(days=366))
        self.assertGreater(self.calls, n)
        with open(self.path, encoding="utf-8") as f:
            self.assertEqual(json.load(f)["fetchedAt"], "2027-01-11T00:00:00")

    def test_failure_keeps_old_values_and_retries_next_day(self):
        t0 = datetime.datetime(2026, 1, 10)
        d.update(self.path, self.get, today=t0)
        t1 = t0 + datetime.timedelta(days=400)
        r = d.update(self.path, self.fail, today=t1)
        self.assertEqual(r["fetchedAt"], "2026-01-10T00:00:00")  # 取れた日は前のまま
        self.assertEqual(r["items"]["dep"]["general"], 380000)   # 前に取れた値を使い続ける
        self.assertTrue(r["errors"])
        n = self.calls
        d.update(self.path, self.get, today=t1 + datetime.timedelta(hours=5))
        self.assertEqual(self.calls, n)  # 失敗した日のうちは取りにいかない
        r = d.update(self.path, self.get, today=t1 + datetime.timedelta(days=1))
        self.assertEqual(r["errors"], [])

    def test_force(self):
        t0 = datetime.datetime(2026, 1, 10)
        d.update(self.path, self.get, today=t0)
        n = self.calls
        d.update(self.path, self.get, force=True, today=t0)
        self.assertGreater(self.calls, n)


if __name__ == "__main__":
    unittest.main()
