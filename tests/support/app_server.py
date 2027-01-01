"""インストールして使う版（dist）と同期の置き場を、手元で動かすサーバ（テスト・試用のため。預かった暗号文はメモリの中だけ）

    python3 build_app.py && python3 tests/support/app_server.py 8790   # http://127.0.0.1:8790
"""
import os
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
sys.path.insert(0, os.path.join(ROOT, "aws"))
from sync_api import handle  # noqa: E402


class MemoryStore:
    """AwsStore と同じ約束の、メモリの中の置き場"""

    def __init__(self, max_rooms=5):
        self.rooms, self.blobs, self.max_rooms, self.lock = {}, {}, max_rooms, threading.Lock()

    def meta(self, room):
        m = self.rooms.get(room)
        return m and dict(m)

    def create(self, room, digest, key):
        with self.lock:
            if room in self.rooms or len(self.rooms) >= self.max_rooms:
                return False
            self.rooms[room] = {"auth": digest, "rev": 1, "key": key, "used": time.time()}
            return True

    def advance(self, room, rev, key):
        with self.lock:
            m = self.rooms.get(room)
            if not m or m["rev"] != rev:
                return False
            m.update(rev=rev + 1, key=key, used=time.time())
            return True

    def touch(self, room):
        with self.lock:
            if room in self.rooms:
                self.rooms[room]["used"] = time.time()

    def expire(self, before):
        old = [(k, m["rev"], m["key"]) for k, m in list(self.rooms.items()) if m["used"] < before]
        gone = [key for room, rev, key in old if self.remove(room, rev)]
        for key in gone:
            self.delete(key)
        return len(gone)

    def remove(self, room, rev):
        with self.lock:
            if self.rooms.get(room, {}).get("rev") != rev:
                return False
            del self.rooms[room]
            return True

    def put(self, key, body):
        self.blobs[key] = body

    def get(self, key):
        return self.blobs.get(key)

    def delete(self, key):
        self.blobs.pop(key, None)


def make_server(port, dist, store):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=dist, **kw)

        def end_headers(self):
            self.send_header("Cache-Control", "no-cache")
            super().end_headers()

        def sync(self):
            u = urlsplit(self.path)
            if not u.path.startswith("/api/sync/"):
                return self.send_error(404)
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            code, rev, data = handle(self.command, u.path.rsplit("/", 1)[-1], self.headers.get("x-kakeibo-auth"),
                                     int(parse_qs(u.query).get("rev", ["0"])[0]), body, store)
            self.send_response(code)
            self.send_header("x-kakeibo-rev", str(rev))
            if code != 204:
                self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_PUT = do_DELETE = sync

        def do_GET(self):
            return self.sync() if self.path.startswith("/api/") else super().do_GET()

        def log_message(self, *a):
            pass
    Handler.extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json", ".js": "text/javascript"}
    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
    print(f"家計簿（インストールする版）: http://127.0.0.1:{port}", flush=True)
    make_server(port, sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "dist"), MemoryStore()).serve_forever()
