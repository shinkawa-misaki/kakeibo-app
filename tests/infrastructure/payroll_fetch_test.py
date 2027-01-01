"""給与の計算に使う表と料率の自動取得のテスト:  python3 tests/infrastructure/payroll_fetch_test.py
公式の資料と同じ並びの架空の Excel・PDF を作って、読み取り・おかしな資料の扱い・取る時期を確かめる（通信はしない）"""
import datetime
import io
import json
import os
import sys
import unittest
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402
ROOT = spec.ROOT
import payroll_fetch as p  # noqa: E402
import pdf_text  # noqa: E402
import sheet_reader  # noqa: E402

DAY = datetime.datetime


def seed(name):
    with open(os.path.join(ROOT, "seed", name), encoding="utf-8") as f:
        return json.load(f)


def xlsx(sheets):
    """[(シート名, 行の並び)] → .xlsx のバイト列"""
    col = lambda i: (chr(64 + i // 26) if i >= 26 else "") + chr(65 + i % 26)  # noqa: E731
    esc = lambda s: s.replace("&", "&amp;").replace("<", "&lt;")  # noqa: E731
    buf, main, rel = io.BytesIO(), "http://schemas.openxmlformats.org/spreadsheetml/2006/main", "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/workbook.xml", f'<workbook xmlns="{main}" xmlns:r="{rel}"><sheets>' + "".join(f'<sheet name="{n}" sheetId="{i}" r:id="r{i}"/>' for i, (n, _) in enumerate(sheets, 1)) + "</sheets></workbook>")
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(f'<Relationship Id="r{i}" Target="worksheets/s{i}.xml"/>' for i in range(1, len(sheets) + 1)) + "</Relationships>")
        for i, (_, rows) in enumerate(sheets, 1):
            body = "".join(f'<row r="{r}">' + "".join(f'<c r="{col(c)}{r}"><v>{v}</v></c>' if isinstance(v, (int, float)) else f'<c r="{col(c)}{r}" t="inlineStr"><is><t>{esc(v)}</t></is></c>'
                           for c, v in enumerate(row) if v is not None) + "</row>" for r, row in enumerate(rows, 1))
            z.writestr(f"xl/worksheets/s{i}.xml", f'<worksheet xmlns="{main}"><sheetData>{body}</sheetData></worksheet>')
    return buf.getvalue()


def pdf(text):
    """文字の対応表つきの PDF（1 文字 2 バイト）"""
    codes = {c: i for i, c in enumerate(dict.fromkeys(text), 1)}
    cmap = "beginbfchar\n" + "\n".join(f"<{i:04X}> <{c.encode('utf-16-be').hex()}>" for c, i in codes.items()) + "\nendbfchar"
    body = "/P <</Lang (ja-JP)>> BDC BT /F1 12 Tf <" + "".join(f"{codes[c]:04X}" for c in text) + "> Tj ET EMC"
    st = lambda s: f"<</Length {len(s)}>>\nstream\n{s}\nendstream"  # noqa: E731
    objs = ["<</Type /Page /Contents 2 0 R /Resources <</Font <</F1 3 0 R>>>>>>", st(body), "<</Type /Font /Subtype /Type0 /ToUnicode 4 0 R>>", st(cmap)]
    return ("%PDF-1.7\n" + "\n".join(f"{i} 0 obj\n{o}\nendobj" for i, o in enumerate(objs, 1)) + "\ntrailer <<>>").encode()


STD = seed("標準報酬月額表.json")


def premium(era=8, health=9.85, broken=False):
    def sheet(rate):
        rows = [[f"令和{era}年３月分（４月納付分）からの健康保険・厚生年金保険の保険料額表"], [None, None, None, None, None, "・子ども・子育て支援金率：令和8年4月分"],
                ["標  準  報  酬", None, "報  酬  月  額", None, None, "健康保険料", None, None, None, "子ども・子育て支援金", None, "厚生年金保険料\n（厚生年金基金加入員を除く）"],
                [None] * 5 + ["介護保険第２号被保険者\nに該当しない場合", None, "介護保険第２号被保険者\nに該当する場合"],
                ["等級", "月  額", None, None, None, rate / 100, None, (rate + 1.62) / 100, None, 0.0023, None, 0.183]]
        for i, (std, low) in enumerate(STD, 1):
            rows.append([f"{i}({i - 3})" if 4 <= i <= 35 else i, std, low or None, "～", None, std * (rate + (1 if broken else 0)) / 100])
        return rows
    return xlsx([(q[:-1] if q != "北海道" else q, sheet(round(health + i / 100, 2))) for i, q in enumerate(p.PREFS)])


GUIDE = ("令和８（2026）年４月１日から令和９（2027）年３月31日までの雇用保険料率は以下のとおりです。・失業等給付等の保険料率は、労働者負担・事業主負担ともに5/1,000に変更になります"
         "（農林水産・清酒製造の事業及び建設の事業は6/1,000に変更になります。）。")


class Read(unittest.TestCase):
    def test_premium_table(self):
        r = p.insurance(sheet_reader.sheets(premium()), 2026)
        self.assertEqual(r["std"], STD)
        self.assertEqual((r["health"]["北海道"], r["health"]["東京都"], r["care"], r["child"], r["pension"], r["pensionMin"]), (9.85, 9.97, 1.62, 0.23, 18.3, 88000))

    def test_premium_table_must_match_year_and_rate(self):
        with self.assertRaisesRegex(ValueError, "2027年度"):
            p.insurance(sheet_reader.sheets(premium()), 2027)
        with self.assertRaisesRegex(ValueError, "料率と合わない"):
            p.insurance(sheet_reader.sheets(premium(broken=True)), 2026)

    def test_employment_guide(self):
        self.assertEqual(p.employment(pdf_text.text(pdf(GUIDE)), 2026), {"general": 0.5, "other": 0.6})
        with self.assertRaises(ValueError):
            p.employment(pdf_text.text(pdf(GUIDE)), 2027)
        with self.assertRaises(ValueError):
            pdf_text.text(b"<html>")

    def test_old_excel(self):
        # 国税庁「賞与に対する源泉徴収税額の算出率の表（令和8年分）」の .xls そのもの
        with open(os.path.join(spec.FIXTURES, "nta-bonus-2026.xls"), "rb") as f:
            r = p.bonus(sheet_reader.sheets(f.read()), 2026)
        self.assertEqual({k: r[k] for k in ("rates", "lows")}, {k: seed("賞与の算出率表.json")["2026"][k] for k in ("rates", "lows")})

    def test_not_excel(self):
        for b in (b"", b"<html></html>", b"PK\x03\x04broken", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\0" * 600):
            with self.assertRaises(ValueError):
                sheet_reader.sheets(b)

    def test_link(self):
        page = '<a href="/a/01-07.xls">月額表</a><a href="https://evil.example/data/15-16.xls">賞与</a>'.encode()
        self.assertEqual(p._link("https://www.nta.go.jp/x/01.htm", page, r"/01-07\.xlsx?$"), "https://www.nta.go.jp/a/01-07.xls")
        with self.assertRaises(ValueError):
            p._link("https://www.nta.go.jp/x/01.htm", page, r"/15-16\.xlsx?$")


class When(unittest.TestCase):
    def setUp(self):
        self.orig, self.calls, self.bad = p.fetch_one, [], set()

        def one(kind, year, get=None):
            self.calls.append((kind, year))
            if (kind, year) in self.bad:
                raise ValueError("まだ無い")
            return {"y": year}
        p.fetch_one = one

    def tearDown(self):
        p.fetch_one = self.orig

    def test_once_a_year(self):
        r = p.refresh(None, DAY(2026, 5, 1))
        self.assertEqual(self.calls, [("withholding", 2026), ("bonus", 2026), ("insurance", 2026), ("employment", 2026)])
        self.assertFalse(p.due(r, DAY(2026, 11, 30)))
        self.assertTrue(p.due(r, DAY(2026, 12, 1)))  # 翌年分の税額表
        self.calls.clear()
        r = p.refresh(r, DAY(2026, 12, 1))
        self.assertEqual(self.calls, [("withholding", 2027), ("bonus", 2027)])
        self.assertFalse(p.due(r, DAY(2027, 3, 31)))
        self.calls.clear()
        r = p.refresh(r, DAY(2027, 4, 1))  # 新しい年度の保険料率
        self.assertEqual(self.calls, [("insurance", 2027), ("employment", 2027)])
        self.assertEqual(sorted(r["insurance"]), ["2026", "2027"])

    def test_retry_next_day_and_keep_others(self):
        self.bad = {("insurance", 2026)}
        r = p.refresh(None, DAY(2026, 4, 1, 9))
        self.assertEqual((len(r["errors"]), "2026" in r["employment"], r["insurance"]), (1, True, {}))
        self.assertFalse(p.due(r, DAY(2026, 4, 1, 20)))
        self.assertTrue(p.due(r, DAY(2026, 4, 1, 20), this_year=True))
        self.assertTrue(p.due(r, DAY(2026, 4, 2, 9)))
        self.bad = set()
        self.calls.clear()
        self.assertEqual(p.refresh(r, DAY(2026, 4, 2, 9))["errors"], [])
        self.assertEqual(self.calls, [("insurance", 2026)])


if __name__ == "__main__":
    unittest.main()
