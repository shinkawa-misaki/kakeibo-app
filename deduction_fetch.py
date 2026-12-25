"""配偶者控除・扶養控除などの金額を国税庁のタックスアンサーから取ってくる（年に 1 回）

    python3 deduction_fetch.py            # 今すぐ取って、結果を表示する（保存はしない）

server.py が起動中に 1 時間ごとに、前に取ってから 1 年たったかを確かめ、たっていれば取り直して
データのフォルダの deduction_rates.json に書く。画面はそれを読み、所得税の金額をその年分から差し替える。
- 国税庁のページは所得税だけ。住民税は扶養の所得要件と勤労学生の所得要件だけを、所得税の翌年度から同じ値にする
  （令和7・8年度の改正はどちらもそうなった）。住民税の金額は画面に組み込んだ値のまま。
- ページの形が変わって読めない項目は使わず、errors に理由を残す（前に取れた値はそのまま使う）。
- 送るのはページの取得だけで、家計簿のデータはどこにも送らない。
"""
import datetime
import html
import json
import os
import re
import sys
import urllib.request

BASE = "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/"
PAGES = {"spouse": "1191", "special": "1195", "dep": "1180", "widow": "1170", "single": "1171", "student": "1175"}
FILE = "deduction_rates.json"
REFETCH_DAYS = 365  # 前に取ってからこれだけたったら取り直す
RETRY_DAYS = 1      # 取れなかったときは翌日にもう一度


def reiwa(n):
    return 2018 + int(n)


def man(s):
    """「38万円」「1,000万円」→ 円"""
    return int(re.sub(r"[,\s]|万円$", "", s)) * 10000


def body(page):
    """本文（対象税目〜根拠法令）だけ。ページの周りのメニューを読まないため"""
    i, j = page.find("対象税目"), page.find("根拠法令")
    return page[i:j] if i >= 0 and j > i else page


def text(fragment):
    t = re.sub(r"<(script|style).*?</\1>", "", fragment, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"\s+", " ", t)


def tables(page):
    """[(表の前の文, [セルの文字, ...]), ...]。表の前の文は、その表がいつの分かを見るのに使う"""
    out, last = [], 0
    for m in re.finditer(r"<table.*?</table>", page, flags=re.S):
        cells = [text(c).strip() for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", m.group(0), flags=re.S)]
        out.append((text(page[last:m.start()])[-300:], cells))
        last = m.end()
    return out


def amounts(cells):
    """セルのうち、金額だけ（「38万円」）のもの。「900万円以下」のような区分のセルは除く"""
    return [man(c) for c in cells if re.fullmatch(r"[\d,]+万円", c.replace(" ", ""))]


def as_of_year(page):
    m = re.search(r"令和(\d+)年\d+月\d+日現在法令等", page)
    return reiwa(m.group(1)) if m else None


def table_year(before, default):
    """表の直前に「令和8年分以降」「令和2年分以後」があればその年"""
    found = re.findall(r"令和(\d+)年分以[降後]", before)
    return reiwa(found[-1]) if found else default


def ok_amount(v):
    return 10000 <= v <= 1000000


def parse(pages):
    """pages: {"1191": html, ...} → (items, errors, as_of)"""
    items, errors = {}, []
    as_of = next((as_of_year(p) for p in pages.values() if as_of_year(p)), None)
    year = as_of or datetime.date.today().year

    def first_table(no):
        t = tables(body(pages.get(no, "")))
        if not t:
            raise ValueError("表が見つからない")
        return t[0]

    def item(name, no, f):
        try:
            if no not in pages:
                raise ValueError("ページを取れなかった")
            items[name] = f()
        except (ValueError, IndexError, KeyError) as e:
            errors.append(f"{name}（No.{no}）: {e}")

    # 配偶者特別控除: 1 行目の「62万円超 95万円以下」の下限が、扶養・同一生計配偶者の所得要件
    def special():
        before, cells = first_table(PAGES["special"])
        y = table_year(before, year)
        bands = [(lo, hi) for lo, hi in ((man(a), man(b)) for a, b in
                 (re.fullmatch(r"([\d,]+)万円超\s*([\d,]+)万円以下", c.replace("\u3000", " ")).groups()
                  for c in cells if re.fullmatch(r"[\d,]+万円超\s*[\d,]+万円以下", c.replace("\u3000", " ")))
                 ) if hi <= 3000000]  # 見出しの「900万円超 950万円以下」（本人の所得の区分）は除く
        v = amounts(cells)
        if len(bands) != 9 or len(v) != 27:
            raise ValueError(f"表の形が違う（区分 {len(bands)}・金額 {len(v)}）")
        rows = [[bands[i][1]] + v[i * 3:i * 3 + 3] for i in range(9)]
        if not all(ok_amount(x) for x in v) or any(r[1] < r[2] or r[2] < r[3] for r in rows) \
                or any(rows[i][0] >= rows[i + 1][0] or rows[i][1] < rows[i + 1][1] for i in range(8)):
            raise ValueError("金額の並びがおかしい")
        if not 300000 <= bands[0][0] <= 2000000:
            raise ValueError(f"所得要件 {bands[0][0]} がおかしい")
        items["limit"] = {"from": y, "value": bands[0][0]}
        return {"from": y, "rows": rows}
    item("special", PAGES["special"], special)

    def spouse():
        before, cells = first_table(PAGES["spouse"])
        v = amounts(cells)
        if len(v) != 6 or not all(ok_amount(x) for x in v):
            raise ValueError(f"表の形が違う（金額 {len(v)}）")
        return {"from": table_year(before, year), "general": v[0::2], "elderly": v[1::2]}
    item("spouse", PAGES["spouse"], spouse)

    def dep():
        before, cells = first_table(PAGES["dep"])
        v = amounts(cells)
        if len(v) != 4 or not all(ok_amount(x) for x in v):
            raise ValueError(f"表の形が違う（金額 {len(v)}）")
        return {"from": table_year(before, year), "general": v[0], "specific": v[1], "elderly": v[2], "parent": v[3]}
    item("dep", PAGES["dep"], dep)

    def one(no):
        def f():
            before, cells = first_table(no)
            v = amounts(cells)
            if not v or not ok_amount(v[0]):
                raise ValueError("金額が見つからない")
            return {"from": table_year(before, year), "value": v[0]}
        return f
    item("widow", PAGES["widow"], one(PAGES["widow"]))
    item("singleParent", PAGES["single"], one(PAGES["single"]))
    item("student", PAGES["student"], one(PAGES["student"]))

    # 勤労学生の所得要件: 改正の注（「令和8年分から適用される金額は「89万円以下」」）があればそれ、無ければ本文の要件
    def student_max():
        t = text(body(pages[PAGES["student"]]))
        m = re.search(r"令和(\d+)年分から適用される金額は「([\d,]+)万円以下」", t)
        if m:
            return {"from": reiwa(m.group(1)), "value": man(m.group(2))}
        m = re.search(r"合計所得金額が([\d,]+)万円以下", t)
        if not m:
            raise ValueError("所得要件が見つからない")
        return {"from": year, "value": man(m.group(1))}
    item("studentMax", PAGES["student"], student_max)
    return items, errors, as_of


def download(no, timeout=20):
    req = urllib.request.Request(BASE + no + ".htm", headers={"User-Agent": "kakeibo-app (deduction amounts check)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def fetch(get=download):
    """全ページを取って読む。取れなかったページはその項目だけ errors に入る"""
    pages, errors = {}, []
    for no in sorted(set(PAGES.values())):
        try:
            pages[no] = get(no)
        except Exception as e:  # noqa: BLE001  通信の失敗はどれも「取れなかった」として残す
            errors.append(f"No.{no} を取れなかった: {e}")
    items, errs, as_of = parse(pages)
    return {"items": items, "errors": errors + errs, "asOf": as_of,
            "sources": [BASE + no + ".htm" for no in sorted(set(PAGES.values()))]}


def now():
    return datetime.datetime.now().replace(microsecond=0)


def due(saved, today=None):
    """取り直す時期か。前に取れた日から 1 年、失敗した日から 1 日"""
    today = today or now()
    if not saved:
        return True
    def age(k):
        v = saved.get(k)
        return (today - datetime.datetime.fromisoformat(v)).days if v else None
    tried, got = age("triedAt"), age("fetchedAt")
    if tried is not None and tried < RETRY_DAYS:
        return False
    return got is None or got >= REFETCH_DAYS


def update(path, get=download, force=False, today=None):
    """必要なら取り直して path に書く。前に取れた項目は、今回読めなかったぶんだけ残す。書いた内容を返す"""
    saved = None
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                saved = json.load(f)
        except (OSError, ValueError):
            saved = None
    if not force and not due(saved, today):
        return saved
    r = fetch(get)
    t = (today or now()).isoformat()
    out = {"triedAt": t, "fetchedAt": (saved or {}).get("fetchedAt"), "asOf": r["asOf"] or (saved or {}).get("asOf"),
           "items": dict((saved or {}).get("items", {})), "errors": r["errors"], "sources": r["sources"]}
    out["items"].update(r["items"])
    if r["items"]:
        out["fetchedAt"] = t
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
    return out


if __name__ == "__main__":
    json.dump(fetch(), sys.stdout, ensure_ascii=False, indent=1)
    print()
