"""家計簿のデータ（data.json）の読み書き。保存のたびに直前の版を backups/ に残す（最新 30 件）。
年末には、その 1 年分を backups/yearly/kakeibo-<年>.json に残す（こちらは古くなっても消さない）。

画面（public/）から見ると、このファイルがリポジトリの実体（インフラ層）。
"""
import datetime
import glob
import json
import os
import shutil
import threading


def pay_dates(year):
    """収支概要の 1 年分の支払日（各月27日と翌月10日。最後は翌年の 1月10日）"""
    out = []
    for m in range(1, 13):
        ny, nm = (year + 1, 1) if m == 12 else (year, m + 1)
        out += [f"{year}-{m:02d}-27", f"{ny}-{nm:02d}-10"]
    return out


def has_year(doc, year):
    """その年の記録（明細・収支・固定費・給与のどれか）があるか"""
    y, dates = f"{year}-", set(pay_dates(year))
    ov, fixed = doc.get("overview", {}), doc.get("fixed", {})
    return any(t.get("date", "").startswith(y) for t in doc.get("transactions", [])) \
        or any(dates & set(r.get("values", {})) for r in ov.get("incomes", []) + ov.get("expenses", [])) \
        or any(k.startswith(y) for it in fixed.get("items", []) for k in it.get("values", {})) \
        or any(k.startswith(y) for k in fixed.get("refunds", {})) \
        or any(r.get("ym", "").startswith(y) for r in doc.get("salary", {}).get("rows", []))


def extract_year(doc, year):
    """家計簿から 1 年分だけを取り出す。そのまま data.json として開ける形にする。
    給与・税金は、標準報酬月額や住民税の計算に前の年の値が要るので、その年までの分をすべて残す"""
    out = json.loads(json.dumps(doc))
    y, dates = f"{year}-", set(pay_dates(year))
    pick = lambda values, ok: {k: v for k, v in values.items() if ok(k)}  # noqa: E731
    in_year = lambda k: k.startswith(y)  # noqa: E731

    def pick_values(values, ok):
        """金額の入れ物は、その年の金額に入れた式（formulas）も残す"""
        formulas = pick(values.get("formulas", {}), ok)
        return {**pick(values, ok), **({"formulas": formulas} if formulas else {})}

    before = f"{year - 1}-12-31"  # 資産の残高は、前の年の終わりの残高から始める
    for a in out.get("assets", []):
        if not a.get("asOf") or a["asOf"] < before:
            a["balance"], a["asOf"] = asset_balance(a, out.get("transactions", []), before), before
    if "transactions" in out:
        out["transactions"] = [t for t in out["transactions"] if in_year(t.get("date", ""))]
    if "overview" in out:
        out["overview"]["year"] = year
        for r in out["overview"].get("incomes", []) + out["overview"].get("expenses", []):
            r["values"] = pick_values(r.get("values", {}), lambda k: k in dates)
    if "fixed" in out:
        f = out["fixed"]
        f["startBalance"] = balance_at_first_month(f, year)
        f["months"] = [m for m in f.get("months", []) if in_year(m)]
        for k in ("refunds", "halfAdjust"):
            f[k] = pick_values(f.get(k, {}), in_year)
        for it in f.get("items", []):
            it["values"] = pick_values(it.get("values", {}), in_year)
    if "salary" in out:
        out["salary"]["rows"] = [r for r in out["salary"].get("rows", []) if r.get("ym", "") <= f"{year}-12"]
    if "tax" in out:
        out["tax"]["years"] = pick(out["tax"].get("years", {}), lambda k: int(k) <= year)
    return out


def asset_balance(asset, transactions, until):
    """until までの明細を数えた、資産の残高（画面の assets.js と同じ計算）"""
    n = lambda v: v if isinstance(v, (int, float)) else 0  # noqa: E731
    total = n(asset.get("balance"))
    for t in transactions:
        date = t.get("date", "")
        if (asset.get("asOf") and date <= asset["asOf"]) or date > until:
            continue
        move = n(t.get("deposit")) - n(t.get("amount"))
        if t.get("asset") == asset["id"]:
            total += move
        elif t.get("transfer") == asset["id"]:
            total -= move
    return total


def balance_at_first_month(fixed, year):
    """その年の最初の月の、立て替えの残高（画面の sharedCost.js と同じ計算）。1 年分だけにしても残高が変わらないようにする"""
    n = lambda v: v if isinstance(v, (int, float)) else 0  # noqa: E731
    bal = n(fixed.get("startBalance"))
    for i, m in enumerate(fixed.get("months", [])):
        if i:
            bal += sum(n(it.get("values", {}).get(m)) / (1 if it.get("share") == "full" else 2) for it in fixed.get("items", []))
            bal += n(fixed.get("halfAdjust", {}).get(m)) - n(fixed.get("refunds", {}).get(m))
        if m.startswith(f"{year}-"):
            break
    return bal


class JsonFileRepository:
    def __init__(self, path, backup_dir, keep=30):
        self.path = path
        self.backup_dir = backup_dir
        self.keep = keep
        self.lock = threading.RLock()  # 保存と年末のバックアップが重ならないようにする

    def exists(self):
        return os.path.exists(self.path)

    def read_text(self):
        with open(self.path, encoding="utf-8") as f:
            return f.read()

    def save(self, body: bytes):
        data = json.loads(body)  # 壊れた JSON は保存しない（ValueError）
        with self.lock:
            os.makedirs(self.backup_dir, exist_ok=True)
            # 先に新しい版を書き切ってから差し替える（書けなかったときも data.json は前の版のまま残る）
            tmp = write_json(self.path + ".new", data)
            if self.exists():
                stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
                shutil.copy2(self.path, os.path.join(self.backup_dir, f"data-{stamp}.json"))
                for old in sorted(glob.glob(os.path.join(self.backup_dir, "data-*.json")))[:-self.keep]:
                    os.remove(old)
            os.replace(tmp, self.path)

    def yearly_path(self, year):
        return os.path.join(self.backup_dir, "yearly", f"kakeibo-{year}.json")

    def backup_year(self, today=None):
        """年末のバックアップ。書いたファイルの場所を返す（書かなければ None）
        - 12月31日: その年の 1 年分を書く。同じ日のうちは呼ぶたびに今の内容で書き直す
        - それ以外の日: 前の年の分がまだ無ければ書く（大みそかにアプリを開かなかったとき）。あるものは書き換えない"""
        today = today or datetime.date.today()
        year_end = (today.month, today.day) == (12, 31)
        year = today.year if year_end else today.year - 1
        path = self.yearly_path(year)
        with self.lock:
            if not self.exists() or (os.path.exists(path) and not year_end):
                return None
            doc = json.loads(self.read_text())
            if not has_year(doc, year):
                return None
            os.makedirs(os.path.dirname(path), exist_ok=True)
            write_json(path, extract_year(doc, year))
        return path


def write_json(path, data):
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    os.replace(tmp, path)
    return path
