"""家計簿アプリのローカルサーバ（Python 標準ライブラリだけで動く）。

    python3 server.py          # http://127.0.0.1:8765 を開く
    python3 server.py 9000     # ポートを変える

HTTP の受け口だけを持つ。データの読み書きは data_repository.py、シートの取り込みは import_sheet.py。
"""
import json
import os
import subprocess
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # python3 -I でも同じフォルダのモジュールを読む
from data_repository import JsonFileRepository  # noqa: E402

REPO = JsonFileRepository(os.path.join(HERE, "data.json"), os.path.join(HERE, "backups"))


def load():
    if not REPO.exists():
        subprocess.run([sys.executable, "-I", os.path.join(HERE, "import_sheet.py")], check=True)
    return REPO.read_text()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=os.path.join(HERE, "public"), **kw)

    def _json(self, code, text):
        b = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path == "/api/data":
            return self._json(200, load())
        return super().do_GET()

    def do_PUT(self):
        if self.path != "/api/data":
            return self._json(404, '{"error":"not found"}')
        n = int(self.headers.get("Content-Length", 0))
        try:
            REPO.save(self.rfile.read(n))
        except ValueError as e:
            return self._json(400, json.dumps({"error": str(e)}))
        return self._json(200, '{"ok":true}')

    def do_POST(self):
        if self.path != "/api/reimport":
            return self._json(404, '{"error":"not found"}')
        r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "import_sheet.py"), "--fetch"],
                           capture_output=True, text=True)
        if r.returncode:
            return self._json(500, json.dumps({"error": r.stderr[-500:]}))
        return self._json(200, load())

    def log_message(self, fmt, *args):
        if "/api/" in str(args[0] if args else "") or "error" in fmt:
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f"家計簿: http://127.0.0.1:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
