"""別のタブの入力を、古い画面からの保存で消さないことのテスト（server.py）:  python3 tests/infrastructure/server_save_test.py"""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402, F401
import server  # noqa: E402
from data_repository import JsonFileRepository  # noqa: E402


class StaleSave(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        server.REPO = JsonFileRepository(os.path.join(self.dir.name, "data.json"), os.path.join(self.dir.name, "backups"))
        server.REPO.save(b'{"n": 0}')
        server.LAST_SAVE = (None, None)
        server.Handler.log_message = lambda *a: None
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}/api/data"

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.dir.cleanup()

    def load(self):
        with urllib.request.urlopen(self.url) as r:
            return json.load(r)["n"], r.headers["ETag"]

    def put(self, n, base=None, client=None):
        h = {"Content-Type": "application/json", **({"If-Match": base} if base else {}), **({"X-Kakeibo-Client": client} if client else {})}
        try:
            with urllib.request.urlopen(urllib.request.Request(self.url, json.dumps({"n": n}).encode(), h, method="PUT")) as r:
                return r.status, r.headers["ETag"]
        except urllib.error.HTTPError as e:
            e.close()
            return e.code, None

    def test_stale_tab_is_refused(self):
        _, v0 = self.load()
        code, v1 = self.put(1, v0, "B")
        self.assertEqual((code, self.load()), (200, (1, v1)))
        self.assertEqual(self.put(2, v0, "A")[0], 409)   # B の前に開いたタブ
        self.assertEqual(self.load()[0], 1)
        self.assertEqual(self.put(3, v1, "A")[0], 200)   # 読み込み直せば書ける

    def test_overlapping_saves_of_one_tab_are_accepted(self):
        _, v0 = self.load()
        self.assertEqual([self.put(n, v0, "A")[0] for n in (1, 2)], [200, 200])
        server.REPO.save(b'{"n": 9}')  # シートの取り込みなど、ほかからの変更のあとは断る
        self.assertEqual(self.put(3, v0, "A")[0], 409)

    def test_only_the_viewed_year_is_not_a_change(self):
        v = [server.version_of(json.dumps({"overview": {"year": y, "incomes": [n]}})) for y, n in ((2026, 1), (2027, 1), (2027, 2))]
        self.assertEqual((v[0] == v[1], v[1] == v[2]), (True, False))

    def test_without_a_version_is_not_checked(self):
        self.assertEqual(self.put(5)[0], 200)


if __name__ == "__main__":
    unittest.main()
