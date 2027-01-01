"""年末のバックアップと空の家計簿のテスト:  python3 tests/infrastructure/yearly_backup_test.py"""
import datetime
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402
from data_repository import JsonFileRepository, extract_year  # noqa: E402
import server  # noqa: E402

D = datetime.date
tx = lambda i, d: {"id": i, "date": d, "amount": 100, "deposit": 0, "description": i, "label": "食費"}  # noqa: E731
DOC = {
    "version": 1, "labels": ["食費"],
    "overview": {"year": 2027, "incomes": [{"id": "in1", "name": "給与", "values": {
        "2026-01-10": 1, "2026-01-27": 2, "2027-01-10": 3, "2027-01-27": 4}}], "expenses": []},
    "transactions": [tx("a", "2025-12-31"), tx("b", "2026-01-01"), tx("c", "2026-12-31"), tx("d", "2027-01-01")],
    "fixed": {"months": ["2025-11", "2025-12", "2026-01", "2026-02", "2027-01"], "startBalance": 1000,
              "items": [{"id": "f", "name": "電気", "share": "half", "values": {"2025-12": 200, "2026-01": 400, "2026-02": 600}},
                        {"id": "g", "name": "PC", "share": "full", "values": {"2025-12": 50}}],
              "refunds": {"2025-12": 30, "2026-02": 5}, "halfAdjust": {"2026-01": 7}},
    "salary": {"settings": {}, "rows": [{"id": i, "ym": i} for i in ("2025-12", "2026-12", "2027-01")]},
    "tax": {"years": {"2025": {}, "2026": {}, "2027": {}}, "resident": [{"from": 2024}]}, "ref": {"stdTable": [[1, 0]]},
}


class Save(unittest.TestCase):
    def test_failed_write_keeps_previous_version(self):
        with tempfile.TemporaryDirectory() as d:
            repo = JsonFileRepository(os.path.join(d, "data.json"), os.path.join(d, "backups"))
            repo.save(b'{"v": 1}')
            real = json.dump
            def full(*a, **kw):  # noqa: ANN002
                raise OSError(28, "No space left on device")
            json.dump = full
            try:
                with self.assertRaises(OSError):
                    repo.save(b'{"v": 2}')
            finally:
                json.dump = real
            self.assertEqual(json.loads(repo.read_text()), {"v": 1})  # 本体は前の版のまま
            self.assertEqual(sorted(os.listdir(d)), ["backups", "data.json"])  # 書きかけのファイルを残さない
            repo.save(b'{"v": 3}')
            self.assertEqual(json.loads(repo.read_text()), {"v": 3})
            self.assertEqual(len(os.listdir(os.path.join(d, "backups"))), 1)  # 保存できた 2 回目の前の版だけ


class Extract(unittest.TestCase):
    def test_keeps_only_that_year(self):
        r = extract_year(DOC, 2026)
        self.assertEqual([t["id"] for t in r["transactions"]], ["b", "c"])
        self.assertEqual(r["overview"]["year"], 2026)
        self.assertEqual(r["overview"]["incomes"][0]["values"], {"2026-01-27": 2, "2027-01-10": 3})  # 12月の期は翌年 1/10 まで
        self.assertEqual(r["fixed"]["months"], ["2026-01", "2026-02"])
        self.assertEqual(r["fixed"]["refunds"], {"2026-02": 5})
        self.assertEqual([x["ym"] for x in r["salary"]["rows"]], ["2025-12", "2026-12"])  # 前の年は計算に要るので残す
        self.assertEqual(list(r["tax"]["years"]), ["2025", "2026"])
        self.assertEqual((r["ref"], r["labels"]), (DOC["ref"], DOC["labels"]))
        self.assertEqual(len(DOC["transactions"]), 4)  # 元のデータは変えない

    def test_balance_is_carried_over(self):
        # 1000 + (200/2 + 50 − 30) = 1120、2026-01 は + 400/2 + 7 = 1327
        self.assertEqual(extract_year(DOC, 2026)["fixed"]["startBalance"], 1327)


class Backup(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.repo = JsonFileRepository(os.path.join(self.dir.name, "data.json"), os.path.join(self.dir.name, "backups"), keep=2)
        self.save(DOC)

    def tearDown(self):
        self.dir.cleanup()

    def save(self, doc):
        self.repo.save(json.dumps(doc).encode())

    def read(self, year):
        with open(self.repo.yearly_path(year), encoding="utf-8") as f:
            return json.load(f)

    def test_new_years_eve_follows_the_latest_data(self):
        self.assertTrue(self.repo.backup_year(D(2026, 12, 31)))
        self.save(dict(DOC, transactions=DOC["transactions"] + [tx("e", "2026-12-31")]))
        self.repo.backup_year(D(2026, 12, 31))
        self.assertEqual([t["id"] for t in self.read(2026)["transactions"]], ["b", "c", "e"])
        self.save(dict(DOC, transactions=[]))
        self.assertIsNone(self.repo.backup_year(D(2027, 1, 1)))  # 年が明けたら書き換えない
        self.assertEqual(len(self.read(2026)["transactions"]), 3)

    def test_catches_up_when_closed_on_new_years_eve(self):
        self.assertEqual(self.repo.backup_year(D(2027, 1, 5)), self.repo.yearly_path(2026))
        self.assertEqual(len(self.read(2026)["transactions"]), 2)

    def test_yearly_files_survive_pruning(self):
        self.repo.backup_year(D(2026, 12, 31))
        for _ in range(5):
            self.save(DOC)
        self.assertTrue(os.path.exists(self.repo.yearly_path(2026)))

    def test_nothing_recorded_that_year(self):
        self.assertIsNone(self.repo.backup_year(D(2031, 12, 31)))
        self.save(server.blank_document())
        self.assertIsNone(self.repo.backup_year(D(datetime.date.today().year, 12, 31)))


class Blank(unittest.TestCase):
    def test_default_rows(self):
        o = server.blank_document()["overview"]
        self.assertEqual([r["name"] for r in o["incomes"]][:2], ["給与", "ボーナス"])  # 手取りの反映先
        self.assertTrue(all(r["group"] and r["name"] and r["values"] == {} for r in o["expenses"]))
        self.assertTrue(all(server.blank_document()["ref"][k] for k in ("stdTable", "withholding", "withholding2027", "bonusRates")))
        ids = [r["id"] for r in o["incomes"] + o["expenses"]]
        self.assertEqual(len(ids), len(set(ids)))


if __name__ == "__main__":
    unittest.main()
