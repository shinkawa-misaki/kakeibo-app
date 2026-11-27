"""家計簿アプリのローカルサーバ（Python 標準ライブラリだけで動く）。

    python3 server.py          # http://127.0.0.1:8765 を開く
    python3 server.py 9000     # ポートを変える

データは同じフォルダの data.json に保存する。保存のたびに直前の内容を backups/ に残す（最新 30 件）。
"""
import datetime
import glob
import json
import os
import subprocess
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data.json")
BACKUPS = os.path.join(HERE, "backups")
KEEP = 30


def load():
    if not os.path.exists(DATA):
        subprocess.run([sys.executable, "-I", os.path.join(HERE, "import_sheet.py")], check=True)
    with open(DATA, encoding="utf-8") as f:
        return f.read()


def save(body: bytes):
    data = json.loads(body)  # 壊れた JSON は保存しない
    os.makedirs(BACKUPS, exist_ok=True)
    if os.path.exists(DATA):
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        os.replace(DATA, os.path.join(BACKUPS, f"data-{stamp}.json"))
        for old in sorted(glob.glob(os.path.join(BACKUPS, "data-*.json")))[:-KEEP]:
            os.remove(old)
    tmp = DATA + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, DATA)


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
            save(self.rfile.read(n))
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
