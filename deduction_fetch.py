"""税率と控除の金額を、国税庁のタックスアンサーと総務省のページから取ってくる（年に 1 回）

    python3 deduction_fetch.py            # 今すぐ取って、結果を表示する（保存はしない）

server.py が起動中に 1 時間ごとに、前に取ってから 1 年たったかを確かめ、たっていれば取り直して
データのフォルダの deduction_rates.json に書く。画面はそれを読み、所得税の金額をその年分から差し替える。
- 所得税（国税庁）: 税率表、基礎控除、給与所得控除の最低額、生命保険料・地震保険料・障害者・配偶者・扶養などの控除
- 住民税（総務省）: 標準税率（所得割・均等割・森林環境税・指定都市の割り振り）。自治体ごとの上乗せの額は、
  国がまとめて機械で読める形にした資料が無いので、画面の municipalityData.js の値を標準税率に足す。
- 国税庁のページは所得税だけ。住民税の控除は扶養の所得要件と勤労学生の所得要件だけを、所得税の翌年度から同じ値にする
  （令和7・8年度の改正はどちらもそうなった）。住民税の金額は画面に組み込んだ値のまま。
- ページの形が変わって読めない項目は使わず、errors に理由を残す（前に取れた値はそのまま使う）。
- 給与の計算に使う表と料率（payroll）は payroll_fetch.py が取る。要る年の分が無いときだけ取るので、時期は税率とは別。
- 送るのはページの取得だけで、家計簿のデータはどこにも送らない。
"""
import datetime
import html
import json
import os
import re
import sys
import time
import unicodedata
import urllib.request

import payroll_fetch

BASE = "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/"
PAGES = {"spouse": "1191", "special": "1195", "dep": "1180", "widow": "1170", "single": "1171", "student": "1175",
         "bracket": "2260", "basic": "1199", "salaryMin": "1410", "life": "1140", "quake": "1145", "disability": "1160"}
RESIDENT = "resident"  # 住民税の標準税率のページ（総務省「個人住民税」）
RESIDENT_URL = "https://www.soumu.go.jp/main_sosiki/jichi_zeisei/czaisei/czaisei_seido/150790_06.html"
SOURCES = sorted(set(PAGES.values())) + [RESIDENT]
VERSION = 2  # 取る項目を増やしたら上げる（前の版で取ったファイルは、1 年を待たずに取り直す）
FILE = "deduction_rates.json"
REFETCH_DAYS = 365  # 前に取ってからこれだけたったら取り直す
MONTHLY_DAYS = 28   # GitHub Pages に置くものは、年の途中でもこれだけたったら取り直す
RETRY_DAYS = 1      # 取れなかったときは翌日にもう一度
RETRY_CHOICE_MINUTES = 10  # 自治体を選んだときも、試してからこれだけは取り直さない（選ぶたびに待たせない）
FETCH_SECONDS = 60  # 全ページでこれだけかかったら、残りはあきらめる（答えないサイトを待ち続けない）
RETRY_PART_DAYS = 7  # 一部の項目だけ読めなかったときは 1 週間後にもう一度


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


def yen(s):
    """「97,500円」「0円」→ 円"""
    m = re.fullmatch(r"([\d,]+)円", s.replace(" ", ""))
    if not m:
        raise ValueError(f"金額が読めない: {s}")
    return int(m.group(1).replace(",", ""))


def grid(table):
    """表を、rowspan・colspan で結合したセルを埋めた行と列にする"""
    out, hang = [], {}  # hang: 列 → [残りの行数, 文字]（上の行から続くセル）
    for tr in re.findall(r"<tr.*?</tr>", table, flags=re.S):
        row, cells = [], re.findall(r"<t[dh]([^>]*)>(.*?)</t[dh]>", tr, flags=re.S)
        while cells or len(row) in hang:
            c = len(row)
            if c in hang:
                row.append(hang[c][1])
                hang[c][0] -= 1
                if not hang[c][0]:
                    del hang[c]
                continue
            attr, inner = cells.pop(0)
            span = lambda k: int((re.search(k + r'="?(\d+)', attr) or [0, 1])[1])  # noqa: E731
            v, rows, cols = text(inner).strip(), span("rowspan"), span("colspan")
            for i in range(cols):
                row.append(v)
                if rows > 1:
                    hang[c + i] = [rows - 1, v]
        out.append(row)
    return out


def ok_amount(v):
    return 10000 <= v <= 1000000


def ok_basic(v):
    return 0 < v <= 3000000


def parse(pages, fetched_year=None):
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
        except (ValueError, IndexError, KeyError, AttributeError, TypeError) as e:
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

    # 所得税の税率表: [[課税所得の上限（最後は null）, 税率 %, 控除額], ...]
    def bracket():
        before, cells = first_table(PAGES["bracket"])
        rows = []
        for a, b, c in zip(*[iter(cells[3:])] * 3):
            m = re.search(r"から\s*([\d,]+円)まで", a)
            rows.append([yen(m.group(1)) if m else None, float(re.fullmatch(r"([\d.]+)[%％]", b).group(1)), yen(c)])
        ups = [r[0] for r in rows]
        if not 5 <= len(rows) <= 12 or None in ups[:-1] or ups[-1] is not None or ups[:-1] != sorted(set(ups[:-1])):
            raise ValueError("税率表の区分の形が違う")
        if any(not 0 < r[1] <= 60 for r in rows) or any(a[1] >= b[1] for a, b in zip(rows, rows[1:])):
            raise ValueError("税率の並びがおかしい")
        # 区分の境目で税額がつながる（速算表の控除額が正しい）こと
        for a, b in zip(rows, rows[1:]):
            x = a[0] + 1000
            if abs((x * a[1] / 100 - a[2]) - (x * b[1] / 100 - b[2])) > 1:
                raise ValueError("税率と控除額が合わない")
        return {"from": table_year(before, year), "rows": rows}
    item("bracket", PAGES["bracket"], bracket)

    # 基礎控除: {"years": [[その年分から, [[合計所得の上限, 控除額], ...]], ...]}（最後の上限を超えると 0 円）
    def basic():
        m = re.search(r"<table.*?</table>", body(pages[PAGES["basic"]]), flags=re.S)
        g = grid(m.group(0)) if m else []
        if len(g) < 5 or len({len(r) for r in g}) != 1:
            raise ValueError("表の形が違う")
        years = []
        for c in range(1, len(g[1])):
            head = g[1][c]
            found = re.findall(r"令和(\d+)年分", head)
            if not found:
                raise ValueError(f"年分が読めない: {head}")
            if "以前" in head:
                continue
            rows = []
            for r in g[2:]:
                up = re.search(r"([\d,]+)万円以下", r[0])
                if up:
                    rows.append([man(up.group(1)), man(unicodedata.normalize("NFKC", r[c]))])
            v = [x[1] for x in rows]
            if len(rows) < 3 or rows != sorted(rows, key=lambda x: x[0]) or v != sorted(v, reverse=True) or not all(ok_basic(x) for x in v):
                raise ValueError("金額の並びがおかしい")
            years.append([reiwa(found[0]), rows])
        if not years:
            raise ValueError("年分の列が無い")
        return {"from": min(y for y, _ in years), "years": years}
    item("basic", PAGES["basic"], basic)

    # 給与所得控除の最低額: {"years": {"2026": 740000, ...}, "onward": [その年分から, 金額] か null}
    def salary_min():
        years, onward = {}, None
        for before, cells in tables(body(pages[PAGES["salaryMin"]])):
            head = re.search(r"((?:令和\d+年分[・、\s]*)+)(以[降後])?\s*(?:（注\d*）)?\s*$", before)
            if len(cells) < 4 or cells[1] != "給与所得控除額" or not head or re.search(r"から\s*$", before[:head.start()]):
                continue  # 「令和2年分から令和6年分」のような前の年分は組み込みの値を使う
            if not re.fullmatch(r"[\d,]+円まで", cells[2]):
                raise ValueError("表の形が違う")
            v = yen(cells[3])
            if not 300000 <= v <= 2000000:
                raise ValueError(f"最低額 {v} がおかしい")
            ys = [reiwa(n) for n in re.findall(r"令和(\d+)年分", head.group(1))]
            for y in ys:
                years[str(y)] = v
            if head.group(2):
                onward = [ys[-1], v]
        if not years:
            raise ValueError("年分の表が見つからない")
        return {"from": min(int(y) for y in years), "years": years, "onward": onward}
    item("salaryMin", PAGES["salaryMin"], salary_min)

    # 生命保険料控除（新契約）: [[保険料の上限, 掛ける率, 足す額], ...] と、それを超えたときの額・合計の上限
    def life():
        before, cells = first_table(PAGES["life"])
        rows = []
        for a, b in zip(cells[2:8:2], cells[3:8:2]):
            up = yen(re.search(r"([\d,]+円)以下", a).group(1)) if "以下" in a else None
            m = re.search(r"×1/(\d+)\+([\d,]+円)", b)
            if up is None or not (m or b.endswith("全額")):
                raise ValueError("表の形が違う")
            rows.append([up, 1 / int(m.group(1)), yen(m.group(2))] if m else [up, 1, 0])
        cap = re.fullmatch(r"一律([\d,]+円)", cells[9])
        total = re.search(r"合計額が([\d,]+円)を超える場合", text(body(pages[PAGES["life"]])))
        if not cap or not total or any(abs((a[0] * a[1] + a[2]) - (a[0] * b[1] + b[2])) > 1 for a, b in zip(rows, rows[1:])):
            raise ValueError("計算式がつながらない")
        return {"from": year, "rows": rows, "max": yen(cap.group(1)), "total": yen(total.group(1))}
    item("life", PAGES["life"], life)

    def quake():
        t = " ".join(tables(body(pages[PAGES["quake"]]))[0][1])
        m = re.search(r"\(1\)地震保険料 ([\d,]+円)以下 支払金額の全額 ([\d,]+円)超 一律([\d,]+円)", unicodedata.normalize("NFKC", t))
        if not m or len(set(m.groups())) != 1:
            raise ValueError("表の形が違う")
        return {"from": year, "value": yen(m.group(1))}
    item("quake", PAGES["quake"], quake)

    def disability():
        before, cells = first_table(PAGES["disability"])
        d = dict(zip(cells[0::2], cells[1::2]))
        g, s = man(d["障害者"]), man(d["特別障害者"])
        if not (ok_amount(g) and ok_amount(s) and g < s):
            raise ValueError("金額がおかしい")
        return {"from": year, "general": g, "special": s}
    item("disability", PAGES["disability"], disability)

    # 住民税の標準税率（総務省）。ページに年度が書かれていないので、取った年の年度からの値とする
    def resident():
        t = re.sub(r"\s", "", unicodedata.normalize("NFKC", text(pages[RESIDENT])))
        n = lambda pat: [float(x.replace(",", "")) for x in re.search(pat, t).groups()]  # noqa: E731
        try:
            all_, pref, city = n(r"所得に対して([\d.]+)%\(道府県民税が([\d.]+)%、市町村民税が([\d.]+)%\)")
            flat, flat_pref, flat_city = n(r"税額は([\d,]+)円\(道府県民税が([\d,]+)円、市町村民税が([\d,]+)円\)")
            des_pref, des_city = n(r"政令指定都市については、道府県民税が([\d.]+)%、市民税が([\d.]+)%")
            forest, = n(r"森林環境税\(国税\)が([\d,]+)円")
        except AttributeError:
            raise ValueError("標準税率の文が見つからない") from None
        if abs(pref + city - all_) > 1e-9 or abs(des_pref + des_city - all_) > 1e-9 or flat_pref + flat_city != flat \
                or not 0 < all_ <= 30 or not 0 < flat <= 50000 or not 0 <= forest <= 50000:
            raise ValueError("税率の合計が合わない")
        return {"from": fetched_year or datetime.date.today().year, "city": city, "pref": pref, "desCity": des_city, "desPref": des_pref,
                "flatCity": int(flat_city), "flatPref": int(flat_pref), "forest": int(forest)}
    item("resident", RESIDENT, resident)
    return items, errors, as_of


def url_of(no):
    return RESIDENT_URL if no == RESIDENT else BASE + no + ".htm"


def download(no, timeout=20):
    req = urllib.request.Request(url_of(no), headers={"User-Agent": "kakeibo-app (tax rates check)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("cp932" if no == RESIDENT else "utf-8", "replace")


def fetch(get=download, fetched_year=None):
    """全ページを取って読む。取れなかったページはその項目だけ errors に入る"""
    pages, errors, start = {}, [], time.monotonic()
    for no in SOURCES:
        try:
            if time.monotonic() - start > FETCH_SECONDS:
                raise TimeoutError("時間がかかりすぎるので、今回はやめました")
            pages[no] = get(no)
        except Exception as e:  # noqa: BLE001  通信の失敗はどれも「取れなかった」として残す
            errors.append(f"No.{no} を取れなかった: {e}")
    items, errs, as_of = parse(pages, fetched_year)
    return {"items": items, "errors": errors + errs, "asOf": as_of,
            "sources": [url_of(no) for no in SOURCES]}


def now():
    return datetime.datetime.now().replace(microsecond=0)


def due(saved, today=None, this_year=False, monthly=False):
    """取り直す時期か。前に取れた日から 1 年、失敗した日から 1 日（一部だけの失敗なら 1 週間）。
    this_year（自治体を選んだとき）は、今年まだ取れていないか、読めなかった項目があれば取り直す（試した直後は除く）。
    monthly（GitHub Pages に置くとき）は、それに加えて、前に取ってからひと月たっていれば取り直す（年の途中で載った税率を、次の年まで待たせない）"""
    today = today or now()
    if not saved or saved.get("version") != VERSION:
        return True
    if this_year:
        tried = saved.get("triedAt")
        if tried and datetime.timedelta(0) <= today - datetime.datetime.fromisoformat(tried) < datetime.timedelta(minutes=RETRY_CHOICE_MINUTES):
            return False
        got = saved.get("fetchedAt")
        old = monthly and got and today - datetime.datetime.fromisoformat(got) >= datetime.timedelta(days=MONTHLY_DAYS)
        return (got or "")[:4] != str(today.year) or bool(saved.get("errors")) or bool(old)
    def age(k):
        v = saved.get(k)
        return (today - datetime.datetime.fromisoformat(v)).days if v else None
    tried, got = age("triedAt"), age("fetchedAt")
    if tried is not None and tried < RETRY_DAYS:
        return False
    if saved.get("errors") and tried is not None and tried >= RETRY_PART_DAYS:
        return True
    return got is None or got >= REFETCH_DAYS


def keep_since(old, new):
    """前に取った値と同じなら、その値が使われ始めた年（from）は前のままにする。
    取り直すたびに from が新しくなって、間の年分が組み込みの値に戻るのを防ぐ。
    値が変わったら、前の値は past に残す（前の年分の計算に使う）"""
    if not old:
        return new
    bare = {k: v for k, v in old.items() if k != "past"}
    if {**bare, "from": 0} == {**new, "from": 0} and old.get("from", 9999) < new["from"]:
        return old
    past = [p for p in [*old.get("past", []), bare] if p.get("from", 9999) < new["from"]]
    return {**new, "past": past} if past else new


def update(path, get=download, force=False, today=None, this_year=False, monthly=False):
    """必要なら取り直して path に書く（monthly は due を参照）。前に取れた項目は、今回読めなかったぶんだけ残す。書いた内容を返す"""
    saved = None
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                saved = json.load(f)
        except (OSError, ValueError):
            saved = None
    today = today or now()
    pay = (saved or {}).get("payroll")
    taxes, payroll = force or due(saved, today, this_year, monthly), force or payroll_fetch.due(pay, today, this_year)
    if not taxes and not payroll:
        return saved
    if payroll:
        pay = payroll_fetch.refresh(pay, today, force)
    out = fetch_taxes(saved, get, today) if taxes else dict(saved)
    # 住民税の標準の率のページには年度が書いていない。年の途中で変わるのは来年度の分なので、今年の分が取れていれば次の年まで入れ替えない
    had = (saved or {}).get("items", {}).get("resident")
    if taxes and monthly and not force and had and not saved.get("errors") and (saved.get("fetchedAt") or "")[:4] == str(today.year):
        out["items"]["resident"] = had
    if taxes and out["errors"] and not force and not due(saved, today, this_year):
        out = dict(saved)  # ひと月ごとの確かめ直しで読めなかっただけなら、そろっている前のものを使い続ける
    out["payroll"] = pay
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)  # 起動中にフォルダが移されていても書けるように
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    os.replace(tmp, path)
    return out


def fetch_taxes(saved, get, today):
    r = fetch(get, today.year)
    t = today.isoformat()
    out = {"version": VERSION, "triedAt": t, "fetchedAt": (saved or {}).get("fetchedAt"), "asOf": r["asOf"] or (saved or {}).get("asOf"),
           "items": dict((saved or {}).get("items", {})), "errors": r["errors"], "sources": r["sources"]}
    out["items"].update({k: keep_since(out["items"].get(k), v) for k, v in r["items"].items()})
    if r["items"]:
        out["fetchedAt"] = t
    return out


if __name__ == "__main__":
    json.dump(fetch(), sys.stdout, ensure_ascii=False, indent=1)
    print()
