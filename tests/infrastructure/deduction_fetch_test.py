"""控除の金額の自動取得のテスト:  python3 tests/infrastructure/deduction_fetch_test.py
国税庁のページを模した架空の HTML で、表の読み取り・形が変わったときの扱い・取り直す時期を確かめる（通信はしない）"""
import datetime
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402
import deduction_fetch as d  # noqa: E402

d.payroll_fetch.refresh = lambda saved, today, force=False: {"triedAt": today.isoformat(), "errors": []}  # 給与の表は payroll_fetch_test.py で確かめる


def page(*tables, before="", note=""):
    t = "".join(f"<p>{b}</p><table>{''.join('<tr>' + ''.join(f'<td>{c}</td>' for c in row) + '</tr>' for row in rows)}</table>"
                for b, rows in tables)
    return wrap(before + t, note)


def wrap(content, note=""):
    return f"<div>メニュー 99万円</div><p>[令和8年4月1日現在法令等]</p><h2>対象税目</h2>{content}<p>{note}</p><h2>根拠法令等</h2>"


BANDS = [(62, 95), (95, 100), (100, 105), (105, 110), (110, 115), (115, 120), (120, 125), (125, 130), (130, 133)]
AMTS = [(38, 26, 13), (36, 24, 12), (31, 21, 11), (26, 18, 9), (21, 14, 7), (16, 11, 6), (11, 8, 4), (6, 4, 2), (3, 2, 1)]
SPECIAL = [["", "900万円以下", "900万円超　950万円以下", "950万円超　1,000万円以下"]] + \
    [[f"{lo}万円超　{hi}万円以下"] + [f"{a}万円" for a in amt] for (lo, hi), amt in zip(BANDS, AMTS)]
BRACKET = [["課税される所得金額", "税率", "控除額"], ["1,000円 から 1,949,000円まで", "5％", "0円"], ["1,950,000円 から 3,299,000円まで", "10％", "97,500円"],
           ["3,300,000円 から 6,949,000円まで", "20％", "427,500円"], ["6,950,000円 から 8,999,000円まで", "23％", "636,000円"], ["9,000,000円 以上", "33％", "1,536,000円"]]
# 国税庁の表と同じく、セルを縦に結合している
BASIC = """<table><tr><th rowspan="2">合計所得金額</th><th colspan="4">控除額</th></tr>
<tr><td>令和6年分<br>以前</td><td>令和7年分</td><td>令和8年分<br>令和9年分</td><td>令和10年分以後</td></tr>
<tr><td>132万円以下</td><td rowspan="3">48万円</td><td>95万円</td><td rowspan="2">104万円</td><td>99万円</td></tr>
<tr><td>132万円超 489万円以下</td><td>88万円</td><td rowspan="2">62万円</td></tr>
<tr><td>489万円超2,500万円以下</td><td>58万円</td><td>62万円</td></tr>
<tr><td>2,500万円超</td><td>０円</td><td>０円</td><td>０円</td><td>０円</td></tr></table>"""
SALARY = lambda v: [["給与等の収入金額", "給与所得控除額"], ["2,200,000円まで", v], ["2,200,001円以上", "収入金額×30％+80,000円"]]  # noqa: E731
RESIDENT = ("<p>所得割の税率は、所得に対して10％（道府県民税が4％、市町村民税が6％）※1とされており、税額は4,000円（道府県民税が1,000円、市町村民税が3,000円）※2です。"
            "※1 政令指定都市については、道府県民税が2％、市民税が8％になります。※2 森林環境税（国税）が1,000円徴収されます。</p>")
PAGES = {
    "2260": page(("", BRACKET)),
    "1199": wrap(BASIC),
    "1410": page(("令和8年分・令和9年分 （注1）", SALARY("740,000円")), ("令和7年分", SALARY("650,000円")), ("令和2年分から令和6年分", SALARY("550,000円"))),
    "1140": page(("", [["年間の支払保険料等", "控除額"], ["20,000円以下", "支払保険料等の全額"], ["20,000円超 40,000円以下", "支払保険料等×1/2+10,000円"],
                       ["40,000円超 80,000円以下", "支払保険料等×1/4+20,000円"], ["80,000円超", "一律40,000円"]]), before="合計額が120,000円を超える場合には、120,000円"),
    "1145": page(("", [["区分", "保険料", "控除額"], ["(1)地震保険料", "50,000円以下", "支払金額の全額"], ["50,000円超", "一律50,000円"]])),
    "1160": page(("", [["区分", "控除額"], ["障害者", "27万円"], ["特別障害者", "40万円"]])),
    "resident": RESIDENT,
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

    def test_reads_tax_rates(self):
        items, _, _ = d.parse(PAGES, 2027)
        self.assertEqual(items["bracket"]["rows"][1:3], [[3299000, 10, 97500], [6949000, 20, 427500]])
        self.assertEqual(items["bracket"]["rows"][-1], [None, 33, 1536000])
        self.assertEqual(items["basic"]["years"], [
            [2025, [[1320000, 950000], [4890000, 880000], [25000000, 580000]]],
            [2026, [[1320000, 1040000], [4890000, 1040000], [25000000, 620000]]],
            [2028, [[1320000, 990000], [4890000, 620000], [25000000, 620000]]]])
        self.assertEqual(items["salaryMin"], {"from": 2025, "years": {"2025": 650000, "2026": 740000, "2027": 740000}, "onward": None})
        self.assertEqual(items["life"], {"from": 2026, "rows": [[20000, 1, 0], [40000, 0.5, 10000], [80000, 0.25, 20000]], "max": 40000, "total": 120000})
        self.assertEqual(items["quake"]["value"], 50000)
        self.assertEqual(items["disability"], {"from": 2026, "general": 270000, "special": 400000})
        self.assertEqual(items["resident"], {"from": 2027, "city": 6, "pref": 4, "desCity": 8, "desPref": 2, "flatCity": 3000, "flatPref": 1000, "forest": 1000})

    def test_inconsistent_rates_are_rejected(self):
        bad = [r[:] for r in BRACKET]
        bad[2][1] = "12％"  # 速算表の控除額と合わない
        items, errors, _ = d.parse(dict(PAGES, **{"2260": page(("", bad)), "resident": RESIDENT.replace("6％", "7％")}))
        self.assertNotIn("bracket", items)
        self.assertNotIn("resident", items)
        self.assertEqual(len(errors), 2)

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

    def test_choosing_a_municipality_fetches_only_if_this_year_is_missing(self):
        t = datetime.datetime(2026, 12, 20)
        d.update(self.path, self.get, today=t)
        n = self.calls
        d.update(self.path, self.get, today=t + datetime.timedelta(days=5), this_year=True)
        self.assertEqual(self.calls, n)
        d.update(self.path, self.fail, today=datetime.datetime(2027, 1, 5), this_year=True)
        n = self.calls
        d.update(self.path, self.get, today=datetime.datetime(2027, 1, 5, 0, 5), this_year=True)
        self.assertEqual(self.calls, n)  # 試した直後は、選び直しても待たせない
        d.update(self.path, self.get, today=datetime.datetime(2027, 1, 5, 0, 30), this_year=True)  # 失敗した日でも、少したてば取りにいく
        with open(self.path, encoding="utf-8") as f:
            self.assertEqual(json.load(f)["fetchedAt"][:4], "2027")

    def test_partial_failure_is_retried_in_a_week(self):
        t = datetime.datetime(2026, 1, 10)
        no_2260 = lambda no: self.fail(no) if no == "2260" else self.get(no)  # noqa: E731
        self.assertEqual(len(d.update(self.path, no_2260, today=t)["errors"]), 2)
        self.assertNotIn("bracket", d.update(self.path, self.get, today=t + datetime.timedelta(days=3))["items"])
        self.assertIn("bracket", d.update(self.path, self.get, today=t + datetime.timedelta(days=7))["items"])

    def test_same_value_keeps_its_first_year(self):
        d.update(self.path, self.get, today=datetime.datetime(2026, 1, 10))
        r = d.update(self.path, self.get, today=datetime.datetime(2027, 2, 1))
        self.assertEqual(r["items"]["resident"]["from"], 2026)
        changed = lambda no: RESIDENT.replace("税（国税）が1,000円", "税（国税）が1,500円") if no == "resident" else PAGES[no]  # noqa: E731
        r = d.update(self.path, changed, today=datetime.datetime(2028, 2, 5))
        self.assertEqual((r["items"]["resident"]["from"], r["items"]["resident"]["forest"]), (2028, 1500))

    def test_changed_value_keeps_the_earlier_one(self):
        """値が変わっても、前の年分に使う値は past に残す（同じ年に取り直した分は増えない）"""
        at = lambda y, tax: d.update(self.path, lambda no: RESIDENT.replace("税（国税）が1,000円", f"税（国税）が{tax}円") if no == "resident" else PAGES[no],  # noqa: E731
                                     force=True, today=datetime.datetime(y, 2, 1))["items"]["resident"]
        at(2026, "1,000")
        at(2027, "1,500")
        at(2027, "1,600")
        r = at(2028, "2,000")
        self.assertEqual([(p["from"], p["forest"]) for p in [*r["past"], r]], [(2026, 1000), (2027, 1600), (2028, 2000)])
        self.assertTrue(all("past" not in p for p in r["past"]))

    def test_pages_build_checks_again_after_a_month(self):
        """GitHub Pages に置くときは、年の途中で載った税率も取る。確かめ直しで読めなかっただけなら、前のものを残す"""
        t = datetime.datetime(2026, 1, 3)
        up = lambda get, days: d.update(self.path, get, today=t + datetime.timedelta(days=days), this_year=True, monthly=True)  # noqa: E731
        up(self.get, 0)
        n = self.calls
        up(self.get, 20)
        self.assertEqual(self.calls, n)
        r = up(self.fail, 40)
        self.assertEqual((r["errors"], r["fetchedAt"][:10]), ([], "2026-01-03"))
        self.assertEqual(up(self.get, 47)["fetchedAt"][:10], "2026-02-19")
        # 年の途中で変わった住民税の標準の率は来年度の分なので、今年の分は入れ替えない。年が変われば取り直す
        new = lambda no: RESIDENT.replace("税（国税）が1,000円", "税（国税）が1,500円") if no == "resident" else PAGES[no]  # noqa: E731
        self.assertEqual(up(new, 300)["items"]["resident"]["forest"], 1000)
        r = up(new, 370)["items"]["resident"]
        self.assertEqual([(p["from"], p["forest"]) for p in [*r["past"], r]], [(2026, 1000), (2027, 1500)])

    def test_older_file_is_fetched_again(self):
        t = datetime.datetime(2026, 1, 10)
        r = d.update(self.path, self.get, today=t)
        del r["version"]  # 税率を取っていなかった前の版のファイル
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump(r, f)
        self.assertEqual(d.update(self.path, self.get, today=t)["version"], d.VERSION)

    def test_creates_the_data_folder(self):
        path = os.path.join(self.dir.name, "new", d.FILE)
        d.update(path, self.get, today=datetime.datetime(2026, 1, 10))
        self.assertTrue(os.path.exists(path))

    def test_force(self):
        t0 = datetime.datetime(2026, 1, 10)
        d.update(self.path, self.get, today=t0)
        n = self.calls
        d.update(self.path, self.get, force=True, today=t0)
        self.assertGreater(self.calls, n)


if __name__ == "__main__":
    unittest.main()
