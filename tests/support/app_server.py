"""インストールして使う版（dist）を、手元で配るサーバ（テスト・試用のため）

    python3 build_app.py && python3 tests/support/app_server.py 8790   # http://127.0.0.1:8790
"""
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")


def make_server(port, dist):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=dist, **kw)

        def end_headers(self):
            self.send_header("Cache-Control", "no-cache")
            super().end_headers()

        def log_message(self, *a):
            pass
    Handler.extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json", ".js": "text/javascript"}
    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
    print(f"家計簿（インストールする版）: http://127.0.0.1:{port}", flush=True)
    make_server(port, sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "dist")).serve_forever()
