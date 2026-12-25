"""家計簿アプリのローカルサーバ（Python 標準ライブラリだけで動く）。

    python3 server.py          # http://127.0.0.1:8765 を開く
    python3 server.py 9000     # ポートを変える
    python3 server.py 8766 --data sandbox   # 別のデータで動かす（無ければ空の家計簿を作る。今のデータには触れない）
    python3 server.py 8765 --no-fetch       # 控除の金額を国税庁から取りにいかない

HTTP の受け口だけを持つ。データの読み書きは data_repository.py、シートの取り込みは import_sheet.py。
"""
import datetime
import json
import os
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # python3 -I でも同じフォルダのモジュールを読む
from data_repository import JsonFileRepository  # noqa: E402
import deduction_fetch  # noqa: E402



def data_dir(argv):
    """--data DIR があればそのフォルダ、無ければこのフォルダ（いつもの data.json）"""
    if "--data" in argv:
        i = argv.index("--data")
        if i + 1 >= len(argv) or argv[i + 1].startswith("-"):
            sys.exit("--data のあとにデータのフォルダを書いてください（例: --data sandbox）")
        return os.path.abspath(os.path.expanduser(argv[i + 1]))
    return HERE


DATA_DIR = data_dir(sys.argv)
SANDBOX = DATA_DIR != HERE  # 別のデータで動かしているか
RATES = os.path.join(DATA_DIR, deduction_fetch.FILE)  # 国税庁から取った控除の金額
RATES_LOCK = threading.Lock()


def read_rates():
    try:
        with open(RATES, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return "{}"


def update_rates(force=False):
    with RATES_LOCK:
        return deduction_fetch.update(RATES, force=force)


def rates_loop():
    """1 時間ごとに、前に取ってから 1 年たったかを確かめる（たっていなければ通信しない）。
    Mac のスリープ中は time.sleep の時計が止まるので、間隔を短くして、起きてから 1 時間以内に気づけるようにする"""
    while True:
        try:
            update_rates()
        except Exception as e:  # noqa: BLE001  取れなくても家計簿は動かし続ける
            print("控除の金額を取れませんでした:", e, file=sys.stderr)
        time.sleep(60 * 60)
REPO = JsonFileRepository(os.path.join(DATA_DIR, "data.json"), os.path.join(DATA_DIR, "backups"))


def blank_document():
    """空の家計簿。税額表などの参照表（公開の表）だけ、いつもの data.json から借りる"""
    ref = {}
    main = os.path.join(HERE, "data.json")
    if os.path.exists(main):
        with open(main, encoding="utf-8") as f:
            ref = json.load(f).get("ref", {})
    from import_sheet import DEFAULT_RESIDENT, YEAR  # noqa: E402
    return {
        "version": 1,
        "labels": ["食費", "外食費", "光熱費", "医療費", "課金", "交通費", "日用品", "その他", "計上済"],
        "overview": {"year": YEAR, "incomes": [], "expenses": []},
        "transactions": [],
        "budget": {"pattern": "normal", "items": []},
        "fixed": {"months": [datetime.date.today().strftime("%Y-%m")], "items": [], "refunds": {}, "halfAdjust": {}, "startBalance": 0},
        "salary": {"settings": {"healthRate": 5.0, "pensionRate": 9.15, "employRate": 0.5, "dependents": 0,
                                "bonusTaxRate": 20.42, "childRate": 0.115, "childFrom": "2026-05"}, "rows": []},
        "tax": {"years": {str(datetime.date.today().year): {}}, "resident": DEFAULT_RESIDENT},
        "ref": ref,
    }


def load():
    if not REPO.exists():
        if SANDBOX:
            os.makedirs(DATA_DIR, exist_ok=True)
            REPO.save(json.dumps(blank_document(), ensure_ascii=False).encode("utf-8"))
        else:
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

    def end_headers(self):
        # 画面のファイル（HTML・JS・CSS）は毎回新しいかを確かめさせる。
        # 指定が無いとブラウザが古い JS を使い続け、更新した画面が反映されないことがある
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        if self.path == "/api/data":
            return self._json(200, load())
        if self.path == "/api/deduction-rates":
            return self._json(200, read_rates())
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
        if self.path == "/api/deduction-rates/refresh":  # 「今すぐ取る」
            try:
                return self._json(200, json.dumps(update_rates(force=True), ensure_ascii=False))
            except Exception as e:  # noqa: BLE001
                return self._json(500, json.dumps({"error": str(e)}, ensure_ascii=False))
        if self.path != "/api/reimport":
            return self._json(404, '{"error":"not found"}')
        if SANDBOX:  # シートの取り込みはいつもの data.json に書くので、別のデータでは使わない
            return self._json(400, '{"error":"別のデータで動かしているときは、シートから取り込めません"}')
        r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "import_sheet.py"), "--fetch"],
                           capture_output=True, text=True)
        if r.returncode:
            return self._json(500, json.dumps({"error": r.stderr[-500:]}))
        return self._json(200, load())

    def log_message(self, fmt, *args):
        if "/api/" in str(args[0] if args else "") or "error" in fmt:
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765
    print(f"家計簿: http://127.0.0.1:{port}" + (f"（データ: {DATA_DIR}）" if SANDBOX else ""))
    if "--no-fetch" not in sys.argv:
        threading.Thread(target=rates_loop, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
