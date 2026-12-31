"""スマホ・PC にインストールする版の家計簿を dist/ に組み立てる（AWS に置くファイル）。

    python3 build_app.py             # 税率は国税庁・総務省から取る
    python3 build_app.py --no-fetch  # 取らない（アプリに組み込んだ値で計算する）
    python3 build_app.py --pages     # GitHub Pages に置く版（同期のサーバが無いので、同期を出さない）

入れるのは画面のファイル・空の家計簿・公開の税率だけ。data.json や config.json は読まない。
"""
import hashlib
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import deduction_fetch  # noqa: E402
from server import blank_document  # noqa: E402

# 通信の相手を、このアプリを置いた場所だけに限る。家計簿の中身がよそへ送られることは無い
CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'")
HEAD = f"""<meta http-equiv="Content-Security-Policy" content="{CSP}">
<meta name="kakeibo-storage" content="device">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-title" content="家計簿">
<meta name="theme-color" content="#fdf6f1" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#211c21" media="(prefers-color-scheme: dark)">
"""


def write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def build(out, fetch=True, sync=True):
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(out))) as tmp:
        d = os.path.join(tmp, "dist")
        shutil.copytree(os.path.join(HERE, "public"), d, copy_function=shutil.copyfile, ignore=shutil.ignore_patterns("package.json", ".*"))
        shutil.copytree(os.path.join(HERE, "pwa"), d, copy_function=shutil.copyfile, dirs_exist_ok=True, ignore=shutil.ignore_patterns(".*"))
        index = os.path.join(d, "index.html")
        with open(index, encoding="utf-8") as f:
            html = f.read()
        mark = '<meta charset="utf-8">\n'
        if html.count(mark) != 1:
            sys.exit("index.html の <meta charset> が見つかりません")
        head = HEAD if sync else HEAD + '<meta name="kakeibo-sync" content="off">\n'
        write(index, html.replace(mark, mark + head))
        write(os.path.join(d, "blank.json"), json.dumps(blank_document(own_tables=False), ensure_ascii=False))
        # オフラインでも動くよう、端末に入れておくファイルの一覧。中身が変われば版が変わり、端末が取り直す
        files = sorted(os.path.relpath(os.path.join(p, f), d).replace(os.sep, "/") for p, _, fs in os.walk(d) for f in fs)
        files.remove("sw.js")
        h = hashlib.sha256()
        for f in files + ["sw.js"]:
            with open(os.path.join(d, f), "rb") as fp:
                h.update(f.encode() + b"\0" + fp.read())
        sw = os.path.join(d, "sw.js")
        with open(sw, encoding="utf-8") as f:
            code = f.read()
        names = ["./" if f == "index.html" else f for f in files if not f.endswith(".txt")]
        write(sw, code.replace('"__VERSION__"', json.dumps(h.hexdigest()[:16])).replace('["__FILES__"]', json.dumps(names)))
        rates = os.path.join(d, "rates.json")
        old = os.path.join(out, "rates.json")
        if os.path.exists(old):
            shutil.copyfile(old, rates)
        if fetch:
            try:
                deduction_fetch.update(rates, this_year=True)
            except Exception as e:  # noqa: BLE001  取れなくても組み込みの値で動く
                print("税率・控除の金額を取れませんでした:", e, file=sys.stderr)
        if not os.path.exists(rates):
            write(rates, "{}")
        if os.path.exists(out):
            shutil.rmtree(out)
        os.replace(d, out)
    return len(files)


if __name__ == "__main__":
    n = build(os.path.join(HERE, "dist"), fetch="--no-fetch" not in sys.argv, sync="--pages" not in sys.argv)
    print(f"dist/ に {n} 個のファイルを作りました")
