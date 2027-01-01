"""同期の置き場と、配るファイルの組み立てのテスト:  python3 tests/infrastructure/sync_api_test.py"""
import json
import os
import re
import sys
import tempfile
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402
ROOT = spec.ROOT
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

    def test_unused_rooms_give_way_only_when_full(self):
        rooms = [c * 32 for c in "123"]
        self.call("PUT", 0, b"x", room=rooms[0]); self.call("PUT", 0, b"y", room=rooms[1])  # noqa: E702
        later = time.time() + 40 * sync_api.DAY
        with mock.patch("time.time", lambda: later):
            self.assertEqual(self.call("GET", 1, room=rooms[1])[0], 204)  # 使っている組は、直していなくても残る
            self.assertEqual(self.call("GET", 0, room=rooms[0])[0], 200)
        with mock.patch("time.time", lambda: later + 10 * sync_api.DAY):
            self.assertEqual(self.call("PUT", 0, b"z", room=rooms[2])[0], 507)  # どちらも最近使われている
        with mock.patch("time.time", lambda: later + 20 * sync_api.DAY):
            self.call("GET", 1, room=rooms[1])
        with mock.patch("time.time", lambda: later + 35 * sync_api.DAY):
            self.assertEqual(self.call("PUT", 0, b"z", room=rooms[2])[0], 200)
            self.assertEqual([self.call("GET", room=r)[0] for r in rooms], [404, 200, 200])

    def test_delete_racing_a_write_leaves_nothing(self):
        self.call("PUT", 0, b"one")
        real, raced = self.store.remove, []

        def remove(room, rev):  # 版を読んだあと、消す直前に、もう一方の端末が書く
            if not raced:
                raced.append(1)
                self.assertEqual(self.call("PUT", 1, b"two")[0], 200)
            return real(room, rev)
        self.store.remove = remove
        self.assertEqual(self.call("DELETE")[0], 204)
        self.assertEqual((self.call("GET")[0], self.blobs()), (404, []))

    def blobs(self):
        return list(self.store.blobs)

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
