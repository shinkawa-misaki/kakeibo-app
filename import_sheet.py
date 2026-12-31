"""家計簿のスプレッドシートの CSV を data.json に変換する。

スプレッドシートの ID などは config.json に書く（git には入れない。config.example.json を写して使う）。

使い方:
    python3 import_sheet.py            # seed/*.csv から data.json を作る（既存は data.backup-*.json に退避）
    python3 import_sheet.py --fetch    # 先に Google スプレッドシートから CSV を取り直す
    python3 import_sheet.py --add-missing  # 今の data.json は残し、無いセクション（給与・税金など）だけ足す
"""
import csv
import datetime
import json
import os
import shutil
import sys
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SEED = os.path.join(HERE, "seed")
DATA = os.path.join(HERE, "data.json")
CONFIG = os.path.join(HERE, "config.json")
YEAR = 2026
# 住民税の自治体設定（from 年度以降に適用）の既定値: 標準税率（市町村 6%・道府県 4%）、指定都市でない。
# 均等割は 2024年度から 市町村 3,000円＋森林環境税 1,000円、道府県 1,000円。実際の自治体の値は config.json か画面で設定する
DEFAULT_RESIDENT = [
    {"from": 2021, "cityRate": 6, "prefRate": 4, "designated": False, "flatCity": 3500, "flatPref": 1500},
    {"from": 2024, "cityRate": 6, "prefRate": 4, "designated": False, "flatCity": 4000, "flatPref": 1000},
]


def load_config():
    if not os.path.exists(CONFIG):
        return {}
    with open(CONFIG, encoding="utf-8") as f:
        return json.load(f)


CFG = load_config()
STD_SHEET = CFG.get("stdTableSheet", "標準月額報酬")
SHEETS = ["収支概要", "11月の明細", "予算表", "固定・光熱費", "給与", "給与計算(未来予測)", "税金計算",
          STD_SHEET, "給与所得の源泉徴収税額表(R7)"]


def fetch():
    sheet_id = os.environ.get("KAKEIBO_SHEET_ID") or CFG.get("sheetId")
    if not sheet_id:
        sys.exit("config.json に sheetId（スプレッドシートの ID）を書いてください（config.example.json 参照）")
    os.makedirs(SEED, exist_ok=True)
    for s in SHEETS:
        url = (f"https://docs.google.com/spreadsheets/d/{sheet_id}/gviz/tq"
               f"?tqx=out:csv&sheet={urllib.parse.quote(s)}")
        with urllib.request.urlopen(url) as r, open(os.path.join(SEED, s + ".csv"), "wb") as f:
            f.write(r.read())
        print("fetched", s)


def rows(name):
    with open(os.path.join(SEED, name + ".csv"), encoding="utf-8") as f:
        return list(csv.reader(f))


def num(s):
    s = (s or "").strip().replace(",", "").replace("¥", "").replace("￥", "")
    if not s:
        return None
    neg = s.startswith("(") and s.endswith(")")
    s = s.strip("()")
    try:
        v = float(s)
    except ValueError:
        return None
    v = -v if neg else v
    return int(v) if v == int(v) else v


def pay_dates(year):
    """収支概要の列順: 各月27日 → 翌月10日"""
    out = []
    for m in range(1, 13):
        out.append(datetime.date(year, m, 27).isoformat())
        ny, nm = (year + 1, 1) if m == 12 else (year, m + 1)
        out.append(datetime.date(ny, nm, 10).isoformat())
    return out


_id = 0


def nid(prefix):
    global _id
    _id += 1
    return f"{prefix}{_id}"


def parse_overview():
    r = rows("収支概要")
    dates = pay_dates(YEAR)
    incomes, expenses = [], []
    section = None
    group = ""
    for row in r:
        row = row + [""] * 30
        a, b, c = row[1].strip(), row[2].strip(), row[3].strip()
        if a == "収入分類":
            section = "income"
            continue
        if a == "支出分類":
            section = "expense"
            continue
        if a in ("合計", "支出合計"):
            section = None
            continue
        if not section or not (a or b):
            continue
        values = {}
        for i, d in enumerate(dates):
            v = num(row[4 + i])
            if v is not None:
                values[d] = v
        if section == "income":
            incomes.append({"id": nid("in"), "name": a, "account": "" if c == "ー" else c, "values": values})
        else:
            if a:
                group = a
            expenses.append({"id": nid("ex"), "group": group, "name": b or a,
                             "budget": num(c), "values": values})
    return {"year": YEAR, "incomes": incomes, "expenses": expenses}


def parse_transactions():
    out = []
    for row in rows("11月の明細")[1:]:
        row = row + [""] * 12
        d = row[1].strip()
        if not d:
            continue
        out.append({
            "id": nid("tx"),
            "date": d.replace("/", "-"),
            "amount": num(row[2]) or 0,
            "deposit": num(row[3]) or 0,
            "description": row[4].strip(),
            "balance": num(row[5]),
            "memo": row[6].strip(),
            "label": "振替" if row[7].strip() == "計上済" else row[7].strip(),  # 前の名前「計上済」は「振替」にそろえる
        })
    out.sort(key=lambda t: t["date"], reverse=True)
    return out


# 明細のラベル → 予算項目 の対応（アプリ上で変更可）
LABEL_MAP = {
    "食費 合計": ["食費", "外食費"],
    "水道光熱費": ["光熱費"],
    "健康・医療 合計": ["医療費"],
    "課金": ["課金"],
}


def parse_budget():
    items = []
    for row in rows("予算表")[1:]:
        row = row + [""] * 6
        name = row[1].strip()
        if not name:
            break
        items.append({"id": nid("bg"), "name": name,
                      "normal": num(row[2]) or 0, "saving": num(row[3]) or 0, "super": num(row[4]) or 0,
                      "labels": LABEL_MAP.get(name, [])})
    return {"pattern": "normal", "items": items}


MAX_SEARCH_ITEMS = 20  # 2^20 通りまで（数秒）


def full_share_items(items, totals):
    """シートの「合計」(totals: 月 → 額) に入っていない項目（全額請求）の番号の組。少ないほうから探す（どれも全額でない組から）。
    比べる「合計」が無いときと、項目が多すぎて組み合わせが増えすぎるときは探さず、すべて折半とみなす（()）"""
    if not totals:
        return ()
    if len(items) > MAX_SEARCH_ITEMS:
        print(f"固定費の項目が {len(items)} 個あり、全額請求の項目を探せないので、すべて折半にします", file=sys.stderr)
        return ()
    import itertools
    v = lambda i, m: items[i]["values"].get(m, 0) or 0  # noqa: E731
    whole = {m: sum(v(i, m) for i in range(len(items))) for m in totals}
    return next((c for k in range(len(items) + 1) for c in itertools.combinations(range(len(items)), k)
                 if all(abs(whole[m] - sum(v(i, m) for i in c) - t) < 0.01 for m, t in totals.items())), ())


def parse_fixed():
    r = rows("固定・光熱費")
    header = r[1]
    months = []
    for h in header[2:]:
        h = h.strip()
        if not h:
            continue
        y, m = h.replace("月", "").split("年")
        months.append(f"{int(y):04d}-{int(m):02d}")
    items, refunds, half, sheet_total = [], {}, {}, {}
    start_balance = 0
    for row in r[2:]:
        row = row + [""] * 30
        name = row[1].strip()
        vals = row[2:2 + len(months)]
        if name == "合計":
            sheet_total = {m: num(v) for m, v in zip(months, vals) if num(v) is not None}
            continue
        if name in ("残高", ""):
            continue
        if name == "折半":
            for m, v in zip(months, vals):
                if num(v) is not None:
                    half[m] = num(v)
            continue
        if name == "返金":
            for m, v in zip(months, vals):
                if num(v) is not None:
                    refunds[m] = num(v)
            continue
        values = {m: num(v) for m, v in zip(months, vals) if num(v) is not None}
        items.append({"id": nid("fx"), "name": name, "share": "half", "values": values})
    # 先頭月の「折半」セルは期首の残高として使われている（例: ¥492,906）
    if months and months[0] in half:
        start_balance = half.pop(months[0])
    # シートの「合計」に入っていない項目は折半せず全額請求している（Mac Book など）。
    # 全月で「全項目の和 − 合計」と一致する項目の組み合わせを探す
    best = full_share_items(items, {m: t for m, t in sheet_total.items() if m != months[0]})
    for i in best:
        items[i]["share"] = "full"

    # 請求額 = 折半項目の和 / 2 + 全額項目の和 + 調整。シートの値と合うように調整額を逆算する
    adjust = {}
    for m in months[1:]:
        base = sum((it["values"].get(m, 0) or 0) / (1 if it["share"] == "full" else 2) for it in items)
        if m in half:
            diff = round(half[m] - base, 1)
            if diff:
                adjust[m] = int(diff) if diff == int(diff) else diff
    return {"months": months, "items": items, "refunds": refunds,
            "halfAdjust": adjust, "startBalance": start_balance}


def month_of(label):
    """'5月(決算賞与)' → (5, '賞与')"""
    m = int(label.split("月")[0])
    return m, ("賞与" if "賞与" in label else "給与")


def parse_salary():
    rows_out = []
    # 実績（給与シート = R8 = 2026年）
    for row in rows("給与")[1:]:
        row = row + [""] * 12
        label = row[1].strip()
        if not label or label == "合計":
            continue
        m, kind = month_of(label)
        rows_out.append({
            "id": nid("sl"), "ym": f"{YEAR}-{m:02d}", "kind": kind,
            "gross": num(row[2]) or 0, "commute": num(row[3]) or 0,
            "std": num(row[4]), "health": num(row[5]), "pension": num(row[6]), "employ": num(row[7]),
            "incomeTax": num(row[9]), "residentTax": num(row[10]), "note": "実績",
        })
    # 見込み（給与計算(未来予測) の R9 以降。総支給だけ取り込み、控除はアプリで計算）
    for row in rows("給与計算(未来予測)")[2:]:
        row = row + [""] * 15
        era, label, gross = row[1].strip(), row[2].strip(), num(row[3])
        if not era.startswith("R") or not gross:
            continue
        y = 2018 + int(era[1:])
        if y <= YEAR:
            continue
        m, kind = month_of(label)
        rows_out.append({"id": nid("sl"), "ym": f"{y}-{m:02d}", "kind": kind,
                         "gross": gross, "commute": 0, "note": "見込み"})
    return {
        # 料率は本人負担分（%）。既定値は健保 10%・厚年 18.3% の折半。自分の料率は config.json の salarySettings に書く
        "settings": {**{"healthRate": 5.0, "pensionRate": 9.15, "employRate": 0.5, "dependents": 0,
                        "bonusTaxRate": 20.42, "childRate": 0.115, "childFrom": "2026-05"},
                     **CFG.get("salarySettings", {})},
        "rows": rows_out,
    }


def parse_std_table():
    out = []
    for row in rows(STD_SHEET)[3:]:
        row = row + [""] * 16
        std = num(row[2])
        if std is None or not row[1].strip():
            continue
        out.append([std, num(row[3]) or 0])  # [標準報酬月額, 報酬月額の下限]
    return out


def parse_withholding():
    table, over = [], []
    bases = [740000, 780000, 950000, 1700000, 2170000, 2210000, 2250000, 3500000]
    rates = [20.42, 23.483, 33.693, 40.84, 40.84, 40.84, 40.84, 45.945]
    for row in rows("給与所得の源泉徴収税額表(R7)")[1:]:
        row = row + [""] * 12
        lo, hi = num(row[1]), num(row[2])
        taxes = [num(v) or 0 for v in row[3:11]]
        if lo is not None:
            table.append([lo, hi or lo, taxes])
        elif any(taxes) and len(over) < len(bases):
            over.append([bases[len(over)], taxes, rates[len(over)]])
    return {"table": table, "over": over}


def load_seed_json(name):
    # 国税庁の原本（PDF/Excel）から作った表。シートには無いので seed に JSON で置いている
    with open(os.path.join(HERE, "seed", name), encoding="utf-8") as f:
        return json.load(f)


def parse_tax():
    r = rows("税金計算")
    get = lambda i: [num(v) for v in (r[i] + [""] * 13)[3:13]]
    years = [2018 + int(v.strip()[1:]) for v in r[0][3:13]]
    # 「所得税額」(行3) が実際の源泉徴収額、「源泉徴収税額」(行41) はシートが計算した年税額
    salary, social, kaigo, quake, furusato, withheld = get(1), get(4), get(5), get(7), get(21), get(3)
    out = {}
    for i, y in enumerate(years):
        e = {"furusato": furusato[i] or 0, "lifeKaigo": kaigo[i] or 0, "quake": quake[i] or 0}
        if y < YEAR:  # 給与の明細がない年は、シートの年額を手入力値として持つ
            e.update({"salary": salary[i], "social": social[i], "withheld": withheld[i]})
        out[str(y)] = e
    return out


def main():
    if "--fetch" in sys.argv:
        fetch()
    data = {
        "version": 1,
        "labels": ["食費", "外食費", "光熱費", "医療費", "課金", "交通費", "日用品", "その他", "振替"],
        "overview": parse_overview(),
        "transactions": parse_transactions(),
        "budget": parse_budget(),
        "fixed": parse_fixed(),
        "salary": parse_salary(),
        "tax": {
            "years": parse_tax(),
            "resident": CFG.get("resident", DEFAULT_RESIDENT),
        },
        "ref": {
            "stdTable": parse_std_table(),
            "withholding": parse_withholding(),  # 令和8年分（2026年の支払分まで）
            "withholding2027": load_seed_json("源泉徴収税額表(R9).json"),  # 2027年1月の支払分から
            "bonusRates": load_seed_json("賞与の算出率表.json"),
        },
    }
    if "--add-missing" in sys.argv and os.path.exists(DATA):
        # 今のデータは残し、無いセクションだけ足す
        with open(DATA, encoding="utf-8") as f:
            cur = json.load(f)
        for k, v in data.items():
            cur.setdefault(k, v)
        for k, v in data["ref"].items():  # 参照表は中身ごとに足す（後から増えた表も入る）
            cur["ref"].setdefault(k, v)
        data = cur
    if os.path.exists(DATA):
        bk = os.path.join(HERE, "data.backup-" + datetime.datetime.now().strftime("%Y%m%d-%H%M%S") + ".json")
        shutil.copy(DATA, bk)
        print("backup:", bk)
    with open(DATA, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print("wrote", DATA,
          f"(収入{len(data['overview']['incomes'])} 支出{len(data['overview']['expenses'])}"
          f" 明細{len(data['transactions'])} 予算{len(data['budget']['items'])}"
          f" 固定費{len(data['fixed']['items'])} 給与{len(data['salary']['rows'])}"
          f" 税金{len(data['tax']['years'])}年 源泉表{len(data['ref']['withholding']['table'])}行)")


if __name__ == "__main__":
    main()
