"""同期の置き場と、配るファイルの組み立てのテスト:  python3 tests/sync_api_test.py"""
import json
import os
import re
import sys
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path[:0] = [ROOT, os.path.join(ROOT, "aws"), os.path.join(ROOT, "tests")]
import build_app  # noqa: E402
import sync_api  # noqa: E402
from app_server import MemoryStore  # noqa: E402

R, A, B = "a" * 32, "b" * 64, "c" * 64


class Rooms(unittest.TestCase):
    def make_store(self):
        return MemoryStore(max_rooms=2)

    def setUp(self):
        self.store = self.make_store()

    def call(self, method, rev=0, body=b"", room=R, auth=A):
        return sync_api.handle(method, room, auth, rev, body, self.store)

    def test_read_and_write(self):
        self.assertEqual(self.call("GET")[0], 404)
        self.assertEqual(self.call("PUT", 0, b"one"), (200, 1, b""))
        self.assertEqual(self.call("GET", 0), (200, 1, b"one"))
        self.assertEqual(self.call("GET", 1), (204, 1, b""))
        self.assertEqual(self.call("PUT", 1, b"two"), (200, 2, b""))
        self.assertEqual(self.call("GET", 1), (200, 2, b"two"))

    def test_stale_write_is_refused(self):
        self.call("PUT", 0, b"one"); self.call("PUT", 1, b"two")  # noqa: E702
        self.assertEqual(self.call("PUT", 1, b"old")[0], 409)
        self.assertEqual(self.call("PUT", 0, b"again")[0], 409)
        self.assertEqual(self.call("GET", 0), (200, 2, b"two"))

    def test_other_code_cannot_touch(self):
        self.call("PUT", 0, b"one")
        for m in ("GET", "DELETE"):
            self.assertEqual(self.call(m, auth=B)[0], 403)
        self.assertEqual(self.call("PUT", 1, b"x", auth=B)[0], 403)
        self.assertEqual(self.call("GET", 0), (200, 1, b"one"))

    def test_limit_and_delete(self):
        self.assertEqual([self.call("PUT", 0, b"x", room=c * 32)[0] for c in "123"], [200, 200, 507])
        self.assertEqual(self.call("DELETE", room="1" * 32)[0], 204)
        self.assertEqual(self.call("GET", room="1" * 32)[0], 404)
        self.assertEqual(self.call("PUT", 5, b"x", room="1" * 32)[0], 404)  # 終わった同期を勝手に作り直さない
        self.assertEqual(self.call("PUT", 0, b"x", room="3" * 32)[0], 200)

    def test_bad_requests(self):
        self.assertEqual([self.call("PUT", 0, b"x", room=r)[0] for r in ("", "count", "../x", "A" * 32)], [400] * 4)
        self.assertEqual([self.call("GET", auth=None)[0], self.call("GET", -1)[0], self.call("PUT", 0, b"")[0]], [400] * 3)
        self.assertEqual(self.call("PUT", 0, b"x" * (sync_api.MAX_BYTES + 1))[0], 413)
        self.assertEqual(self.store.rooms if isinstance(self.store, MemoryStore) else {}, {})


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
            files = json.loads(re.search(r"FILES = (\[.*?\]);", sw)[1])
            for need in ("./", "ui/main.js", "blank.json", "vendor/jsQR.js"):
                self.assertIn(need, files)
            self.assertTrue(all(f == "./" or os.path.exists(os.path.join(out, f)) for f in files))
            self.assertNotIn("rates.json", files)
            names = {f for _, _, fs in os.walk(out) for f in fs}
            self.assertFalse(names & {"data.json", "config.json", "deduction_rates.json", "package.json"})
            v = lambda: re.search(r'VERSION = "(\w+)"', read("sw.js"))[1]  # noqa: E731
            first = v(); build_app.build(out, fetch=False)  # noqa: E702
            self.assertEqual(v(), first)  # 中身が同じなら版も同じ


if __name__ == "__main__":
    unittest.main()
