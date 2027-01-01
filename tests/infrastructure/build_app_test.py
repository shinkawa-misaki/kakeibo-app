"""インストールして使う版（GitHub Pages に置くファイル）の組み立てのテスト:  python3 tests/infrastructure/build_app_test.py"""
import json
import os
import re
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402,F401  リポジトリのルートを読めるようにする
import build_app  # noqa: E402


class Build(unittest.TestCase):
    def test_contents(self):
        with tempfile.TemporaryDirectory() as t:
            out = os.path.join(t, "dist")
            build_app.build(out, fetch=False)
            def read(n):
                with open(os.path.join(out, n), encoding="utf-8") as f:
                    return f.read()
            blank, sw = json.loads(read("blank.json")), read("sw.js")
            self.assertEqual((blank["transactions"], len(blank["overview"]["expenses"]), len(blank["ref"])), ([], 16, 4))
            # 収支タブの分類はラベルから選ぶので、最初から入る支出の分類はすべてラベルにある（「振替」は分類にしない）
            groups = {r["group"] for r in blank["overview"]["expenses"]}
            self.assertTrue(groups <= set(blank["labels"]) - {"振替"}, groups - set(blank["labels"]))
            files = json.loads(re.search(r"FILES = (\[.*?\]);", sw)[1])
            for need in ("./", "ui/main.js", "blank.json", "vendor/pdfjs/pdf.js"):
                self.assertIn(need, files)
            self.assertTrue(all(f == "./" or os.path.exists(os.path.join(out, f)) for f in files))
            self.assertNotIn("rates.json", files)
            names = {f for _, _, fs in os.walk(out) for f in fs}
            self.assertFalse(names & {"data.json", "config.json", "deduction_rates.json", "package.json"})
            v = lambda: re.search(r'VERSION = "(\w+)"', read("sw.js"))[1]  # noqa: E731
            first = v(); build_app.build(out, fetch=False)  # noqa: E702
            self.assertEqual(v(), first)  # 中身が同じなら版も同じ（pages.yml の「変わっていなければ置き直さない」の前提）

    def test_no_sync(self):
        """同期は消したので、その部品も印も入らない"""
        with tempfile.TemporaryDirectory() as t:
            out = os.path.join(t, "dist")
            build_app.build(out, fetch=False)
            names = {os.path.relpath(os.path.join(p, f), out).replace(os.sep, "/") for p, _, fs in os.walk(out) for f in fs}
            self.assertFalse(names & {"vendor/qrcode.js", "vendor/jsQR.js", "application/sync.js", "infrastructure/syncRoom.js"})
            with open(os.path.join(out, "index.html"), encoding="utf-8") as f:
                self.assertNotIn("kakeibo-sync", f.read())


if __name__ == "__main__":
    unittest.main()
