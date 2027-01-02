"""家計簿アプリのローカルサーバ（Python 標準ライブラリだけで動く）。

    python3 server.py          # http://127.0.0.1:8765 を開く
    python3 server.py 9000     # ポートを変える
    python3 server.py 8766 --data sandbox   # 別のデータで動かす（無ければ空の家計簿を作る。今のデータには触れない）
    python3 server.py 8765 --no-fetch       # 税率・控除の金額を国税庁・総務省から自動で取りにいかない

HTTP の受け口だけを持つ。データの読み書きは data_repository.py、シートの取り込みは import_sheet.py。
"""
import datetime
import hashlib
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
RATES = os.path.join(DATA_DIR, deduction_fetch.FILE)  # 国税庁・総務省から取った税率と控除の金額
NO_FETCH = "--no-fetch" in sys.argv
RATES_LOCK = threading.Lock()


def read_rates():
    try:
        with open(RATES, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return "{}"


def update_rates(force=False, this_year=False):
    with RATES_LOCK:
        return deduction_fetch.update(RATES, force=force, this_year=this_year)


def backup_year():
    """年末のバックアップ。書けなくても家計簿は動かし続ける"""
    try:
        path = REPO.backup_year()
        if path and datetime.date.today() not in BACKED_UP:
            BACKED_UP.add(datetime.date.today())
            print("1 年分のバックアップ:", path)
    except Exception as e:  # noqa: BLE001
        print("1 年分のバックアップを書けませんでした:", e, file=sys.stderr)


def yearly_loop():
    """1 時間ごとに、年末のバックアップと、前に税率を取ってから 1 年たったかを確かめる（たっていなければ通信しない）。
    Mac のスリープ中は time.sleep の時計が止まるので、間隔を短くして、起きてから 1 時間以内に気づけるようにする"""
    while True:
        backup_year()
        try:
            if not NO_FETCH:
                update_rates()
        except Exception as e:  # noqa: BLE001  取れなくても家計簿は動かし続ける
            print("税率・控除の金額を取れませんでした:", e, file=sys.stderr)
        time.sleep(60 * 60)


BACKED_UP = set()  # 知らせを出した日（大みそかは保存のたびに書き直すので、知らせは 1 回だけ）
REPO = JsonFileRepository(os.path.join(DATA_DIR, "data.json"), os.path.join(DATA_DIR, "backups"))


# 空の家計簿に最初から入れておく収支の項目（金額は空）。「給与」「ボーナス」は給与タブの手取りの反映先と同じ名前
DEFAULT_INCOMES = ["給与", "ボーナス", "副業", "その他の収入"]
# 分類は、ラベル（DEFAULT_LABELS）の名前にそろえる（収支タブの分類はラベルから選ぶ）
DEFAULT_LABELS = ["食費", "外食費", "住居費", "光熱費", "通信費", "医療費", "課金", "交通費", "日用品", "娯楽費", "その他", "振替"]
DEFAULT_EXPENSES = [
    ("住居費", ["家賃・住宅ローン"]),
    ("光熱費", ["電気", "ガス", "水道"]),
    ("通信費", ["スマホ", "インターネット"]),
    ("食費", ["食費"]),
    ("日用品", ["日用品"]),
    ("交通費", ["交通費"]),
    ("医療費", ["医療費"]),
    ("課金", ["サブスク"]),
    ("娯楽費", ["趣味・交際"]),
    ("その他", ["保険料", "貯金・投資", "クレジットカード", "その他"]),
]


def default_overview(year):
    rows = [(group, name) for group, names in DEFAULT_EXPENSES for name in names]
    return {"year": year,
            "incomes": [{"id": f"in{i}", "name": n, "account": "", "values": {}} for i, n in enumerate(DEFAULT_INCOMES, 1)],
            "expenses": [{"id": f"ex{i}", "group": g, "name": n, "budget": None, "values": {}} for i, (g, n) in enumerate(rows, 1)]}


def blank_document(own_tables=True):
    """空の家計簿。収支の項目と、税額表などの参照表（公開の表）だけ入れておく。
    参照表は seed/ のもの。own_tables なら、いつもの data.json にある表を優先する"""
    from import_sheet import DEFAULT_RESIDENT, load_seed_json  # noqa: E402
    ref = {
        "stdTable": load_seed_json("標準報酬月額表.json"),
        "withholding": load_seed_json("源泉徴収税額表(R8).json"),
        "withholding2027": load_seed_json("源泉徴収税額表(R9).json"),
        "bonusRates": load_seed_json("賞与の算出率表.json"),
    }
    main = os.path.join(HERE, "data.json")
    if own_tables and os.path.exists(main):
        with open(main, encoding="utf-8") as f:
            ref.update(json.load(f).get("ref", {}))
    return {
        "version": 1,
        "setup": True,  # 最初に開いたとき、初期設定の画面を出す（終えると消える）
        "labels": list(DEFAULT_LABELS),
        "migrations": ["groups"],  # 分類はもうラベルの名前なので、置き換え（domain/ledger/document.js の repairLedger）は要らない
        "overview": default_overview(datetime.date.today().year),
        "transactions": [],
        "assets": [{"id": "as1", "name": "現金", "kind": "cash", "asOf": ""}, {"id": "as2", "name": "銀行口座", "kind": "bank", "asOf": ""}],
        "budget": {"pattern": "normal", "items": [], "useAverage": True},  # 最初に開いたとき、画面が全国平均の項目を入れる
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


def version_of(text):
    """家計簿の版（ETag）。中身が変われば変わる。見ている年（overview.year）だけの違いは数えない"""
    try:
        doc = json.loads(text)
        doc.get("overview", {}).pop("year", None)
        text = json.dumps(doc, sort_keys=True)
    except (ValueError, AttributeError, TypeError):
        pass
    return '"' + hashlib.sha256(text.encode("utf-8")).hexdigest()[:32] + '"'


LAST_SAVE = (None, None)  # 最後に保存したタブの印と、そのときの版


def save_document(body, base=None, client=None):
    """家計簿を保存して新しい版を返す。base（もとにした版）が今の版と違えば、別のタブが書いているので保存せずに None。
    最後に書いたのが同じタブなら、自分の保存が重なっただけなので保存する。base が無ければ確かめない"""
    global LAST_SAVE
    with REPO.lock:
        if base and REPO.exists():
            now = version_of(REPO.read_text())
            if base != now and (not client or LAST_SAVE != (client, now)):
                return None
        REPO.save(body)
        saved = version_of(REPO.read_text())
        LAST_SAVE = (client, saved)
        return saved


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=os.path.join(HERE, "public"), **kw)

    def _json(self, code, text, etag=None):
        b = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        if etag:
            self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def end_headers(self):
        # 画面のファイル（HTML・JS・CSS）は毎回新しいかを確かめさせる。
        # 指定が無いとブラウザが古い JS を使い続け、更新した画面が反映されないことがある
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _foreign(self):
        """ほかのサイトからの要求なら True（403 を返し終えている）
        - Host: DNS の向け直し（リバインディング）で、ほかのサイトの画面からデータを読まれないように、自分の住所だけを受ける
        - 書き込み: Origin が自分でないものと、JSON と名乗らないもの（ほかのサイトのフォームや no-cors の fetch）は受けない"""
        port = self.server.server_address[1]
        mine = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        bad = self.headers.get("Host") not in mine
        if self.command in ("PUT", "POST"):
            bad = bad or (origin is not None and origin not in {f"http://{h}" for h in mine}) \
                or not (self.headers.get("Content-Type") or "").startswith("application/json")
        if bad:
            self._json(403, '{"error":"forbidden"}')
        return bad

    def do_GET(self):
        if self._foreign():
            return None
        if self.path == "/api/data":
            text = load()
            return self._json(200, text, version_of(text))
        if self.path == "/api/deduction-rates":
            return self._json(200, read_rates())
        return super().do_GET()

    def do_PUT(self):
        if self._foreign():
            return None
        if self.path != "/api/data":
            return self._json(404, '{"error":"not found"}')
        n = int(self.headers.get("Content-Length", 0))
        try:
            saved = save_document(self.rfile.read(n), self.headers.get("If-Match"), self.headers.get("X-Kakeibo-Client"))
        except ValueError as e:
            return self._json(400, json.dumps({"error": str(e)}))
        except OSError as e:  # ディスクがいっぱいなど。data.json は前の版のまま残っている
            return self._json(500, json.dumps({"error": str(e)}, ensure_ascii=False))
        if saved is None:
            return self._json(409, '{"error":"別のタブで家計簿が変わっています"}')
        today = datetime.date.today()
        if (today.month, today.day) == (12, 31):  # 大みそかの入力も 1 年分のバックアップに入れる
            backup_year()
        return self._json(200, '{"ok":true}', saved)

    def do_POST(self):
        if self._foreign():
            return None
        if self.path == "/api/deduction-rates/this-year" and NO_FETCH:
            return self._json(200, read_rates())
        if self.path in ("/api/deduction-rates/refresh", "/api/deduction-rates/this-year"):  # 「今すぐ取る」／自治体を選んだとき
            force = self.path.endswith("/refresh")
            try:
                return self._json(200, json.dumps(update_rates(force=force, this_year=not force), ensure_ascii=False))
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
    os.makedirs(DATA_DIR, exist_ok=True)  # 新しいデータのフォルダなら、税率を書く前に作っておく
    threading.Thread(target=yearly_loop, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
