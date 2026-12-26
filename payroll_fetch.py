"""給与の計算に使う表と料率を、公式の資料から取ってきて読み取る（年に 1 回）。

    python3 payroll_fetch.py    # 今すぐ取って、取れたものを表示する（保存はしない）

deduction_fetch.update が、税率といっしょに deduction_rates.json の payroll に書く。送るのはページの取得だけで、家計簿のデータは送らない。

- 源泉徴収税額表の月額表・賞与の算出率の表（国税庁の Excel。甲欄だけ使う）
- 標準報酬月額の表、健康保険・介護保険・子ども・子育て支援金・厚生年金の料率（協会けんぽの保険料額表の Excel）
- 雇用保険料率（厚生労働省の案内の PDF）
読んだ値がおかしい（並びが崩れている・行が足りない）ときは ValueError を出し、使わない。
"""
import datetime
import html
import re
import time
import unicodedata
import urllib.parse
import urllib.request

import pdf_text
import sheet_reader


def norm(v):
    """全角の数字・％などをそろえ、空白を除いた文字"""
    return re.sub(r"\s", "", unicodedata.normalize("NFKC", v)) if isinstance(v, str) else ""


def _taxes(row):
    """扶養親族等の数 0〜7 人の税額（3〜10 列目）。そろっていなければ None"""
    v = row[3:11]
    return [int(x) for x in v] if len(v) == 8 and all(isinstance(x, float) and x == int(x) for x in v) else None


def withholding(sheets, year):
    """月額表 → {"from": "2027-01", "table": [[以上, 未満, [税額×8]], ...], "over": [[基準の額, [税額×8], 超えた分の率%], ...]}"""
    rows = sheets[0][1]
    if not any(f"令和{year - 2018}年分" in norm(c) for r in rows[:5] for c in r):
        raise ValueError(f"{year}年分の月額表ではない")
    table, over = [], []
    for r in rows:
        taxes = _taxes(r)
        if taxes and isinstance(r[1], float) and isinstance(r[2], float):
            table.append([int(r[1]), int(r[2]), taxes])
            continue
        base = re.fullmatch(r"([\d,]+)円", norm(r[1])) if len(r) > 3 else None
        if taxes and base:
            over.append([int(base.group(1).replace(",", "")), taxes, None])
        elif over and over[-1][2] is None and len(r) > 3:
            rate = re.search(r"超える金額の([\d.]+)%", norm(r[3]))
            if rate:
                over[-1][2] = float(rate.group(1))
    if len(table) < 200 or any(a[1] != b[0] for a, b in zip(table, table[1:])) or any(lo >= hi for lo, hi, _ in table):
        raise ValueError("月額表の行がつながっていない")
    if len(over) < 3 or over[0][0] != table[-1][1] or any(not o[2] or not 0 < o[2] < 60 for o in over) \
            or any(a[0] >= b[0] or a[2] > b[2] for a, b in zip(over, over[1:])):
        raise ValueError("月額表の、高い給与の計算式を読めない")
    lines = [t for _, _, t in table] + [t for _, t, _ in over]
    if any(x > y for a, b in zip(lines, lines[1:]) for x, y in zip(a, b)) or any(t != sorted(t, reverse=True) for t in lines):
        raise ValueError("月額表の税額の並びがおかしい")
    return {"from": f"{year}-01", "table": table, "over": over}


def bonus(sheets, year):
    """賞与の算出率の表 → {"rates": [率%, ...], "lows": [扶養の数ごとに [前月の給与の下限（千円）, ...]]}"""
    rows = sheets[0][1]
    if not any(f"令和{year - 2018}年分" in norm(c) for r in rows[:5] for c in r):
        raise ValueError(f"{year}年分の賞与の表ではない")
    got = [r for r in rows if len(r) >= 19 and isinstance(r[1], float) and isinstance(r[3], float)]
    rates = [r[1] for r in got]
    lows = [[0] + [int(r[3 + i * 2]) for r in got[1:]] for i in range(8)]
    if len(rates) < 15 or rates[0] != 0 or rates != sorted(set(rates)) or rates[-1] >= 60 or any(x != sorted(x) for x in lows):
        raise ValueError("賞与の表の並びがおかしい")
    for i in range(8):  # 行の「未満」が、次の行の「以上」と同じか
        if any(a[4 + i * 2] != b[3 + i * 2] for a, b in zip(got[1:], got[2:])):
            raise ValueError("賞与の表の行がつながっていない")
    return {"rates": rates, "lows": lows}


def _pct(v):
    """0.09849999 → 9.85（%）。小数第 3 位まで"""
    return round(v * 100, 3)


PREFS = ("北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 "
         "岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 "
         "佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県").split()


def insurance(sheets, year):
    """協会けんぽの保険料額表（全都道府県分の Excel）→ 標準報酬月額の表と、year 年度の料率（労使の合計、%）
    {"std": [[標準報酬月額, 報酬月額の下限], ...], "health": {"東京都": 9.85, ...}, "care": 1.62, "child": 0.23, "pension": 18.3, "pensionMin": 88000}"""
    out = {"std": None, "health": {}}
    for name, rows in sheets:
        pref = next((p for p in PREFS if p == name.strip() or p[:-1] == name.strip()), None)
        if not pref:
            continue
        if f"令和{year - 2018}年3月分" not in norm(rows[0][0]):
            raise ValueError(f"{year}年度の保険料額表ではない")
        top = next((i for i, r in enumerate(rows[:10]) if norm(r[0]) == "標準報酬"), 0)  # 見出しの行。その上は、いつからの率かの説明
        heads = [[norm(c) for c in r] for r in rows[top:top + 2]]
        col = lambda word: next((i for r in heads for i, c in enumerate(r) if word in c), None)  # noqa: E731
        rate_row = next(r for r in rows[:12] if norm(r[0]) == "等級")
        at = [col(w) for w in ("該当しない場合", "該当する場合", "厚生年金保険料(", "支援金")]
        if None in at[:3] or not all(isinstance(rate_row[i], float) for i in at if i is not None):
            raise ValueError(f"{name} の料率を読めない")
        health, care_all, pension = (_pct(rate_row[i]) for i in at[:3])
        child = _pct(rate_row[at[3]]) if at[3] is not None else 0  # 支援金は 2026年度から
        std, pension_min = [], None
        for r in rows:
            if isinstance(r[1], float) and r[1] >= 10000 and re.fullmatch(r"\d+(\(\d+\))?", norm(r[0]) or str(int(r[0] or 0))):
                std.append([int(r[1]), int(r[2] or 0)])
                if pension_min is None and "(" in norm(r[0]):
                    pension_min = int(r[1])
                if abs(r[5] - r[1] * health / 100) > 0.6:
                    raise ValueError(f"{name} の保険料が料率と合わない")
        same = {"std": std, "care": round(care_all - health, 3), "child": child, "pension": pension, "pensionMin": pension_min}
        if out["std"] and any(out[k] != v for k, v in same.items()):
            raise ValueError("都道府県で、同じはずの値が違う")
        out.update(same)
        out["health"][pref] = health
    if len(out["health"]) != 47:
        raise ValueError("47 都道府県がそろっていない")
    s = out["std"]
    if len(s) < 40 or s[0][1] != 0 or any(a[0] >= b[0] or a[1] >= b[1] or not a[0] < b[1] <= b[0] for a, b in zip(s, s[1:])):
        raise ValueError("標準報酬月額の表の並びがおかしい")
    if not all(5 < v < 20 for v in out["health"].values()) or not 0 < out["care"] < 5 or not 0 <= out["child"] < 3 \
            or not 10 < out["pension"] < 30 or not out["pensionMin"]:
        raise ValueError("料率がおかしい")
    return out


def employment(text, year):
    """厚生労働省「雇用保険料率のご案内」→ year 年度の労働者負担（%）。農林水産・清酒製造と建設は同じ率
    {"general": 0.5, "other": 0.6}"""
    t = norm(text)
    if not re.search(rf"令和{year - 2018}(\({year}\))?年4月1日から", t):
        raise ValueError(f"{year}年度の雇用保険料率ではない")
    a = re.search(r"労働者負担・事業主負担ともに(?:引き続き)?([\d.]+)/1,000", t)
    b = re.search(r"農林水産・清酒製造の事業及び建設の事業は([\d.]+)/1,000", t)
    if not a or not b:
        raise ValueError("雇用保険料率の文が見つからない")
    g, o = float(a.group(1)) / 10, float(b.group(1)) / 10
    if not 0.1 <= g < o <= 3:
        raise ValueError("雇用保険料率がおかしい")
    return {"general": round(g, 3), "other": round(o, 3)}


# ---------- 取得 ----------
# 資料ごとに、要る年の分がまだ無いときだけ取る。どれも年に 1 回だけ新しくなるので、取るのも年に 1 回になる
#   国税庁の表: その年の分。12月になったら、翌年 1月の給与に使う翌年の分も
#   保険料額表・雇用保険料率: 4月から使う、その年度の分
NTA = "https://www.nta.go.jp/publication/pamph/gensen/zeigakuhyo{}/01.htm"
KYOKAI = "https://www.kyoukaikenpo.or.jp/about/business/insurance_rate/premium_prefectures/{}"
MHLW = "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/0000108634.html"
NAMES = {"withholding": "源泉徴収税額表（月額表）", "bonus": "賞与の算出率の表", "insurance": "標準報酬月額の表・健康保険料率", "employment": "雇用保険料率"}
RETRY_DAYS = 1       # 取れなかったときは翌日にもう一度
RETRY_MINUTES = 10   # 人が選んだときも、試した直後は取り直さない
FETCH_SECONDS = 90   # 全部でこれだけかかったら、残りは次の日にする
MAX_DOWNLOAD = 20_000_000


def wanted(today):
    fiscal = today.year if today.month >= 4 else today.year - 1
    taxes = [today.year] + ([today.year + 1] if today.month == 12 else [])
    return [(k, y) for k in ("withholding", "bonus") for y in taxes] + [("insurance", fiscal), ("employment", fiscal)]


def missing(saved, today):
    return [(k, y) for k, y in wanted(today) if str(y) not in ((saved or {}).get(k) or {})]


def due(saved, today, this_year=False):
    if not missing(saved, today):
        return False
    tried = (saved or {}).get("triedAt")
    wait = datetime.timedelta(minutes=RETRY_MINUTES) if this_year else datetime.timedelta(days=RETRY_DAYS)
    return not tried or not datetime.timedelta(0) <= today - datetime.datetime.fromisoformat(tried) < wait


def download(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": "kakeibo-app (tax rates check)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read(MAX_DOWNLOAD + 1)
    if len(data) > MAX_DOWNLOAD:
        raise ValueError("ファイルが大きすぎる")
    return data


def _link(page_url, page, pattern, label=""):
    """ページの中のリンクから、場所（と文字）が合うものを 1 つ。よそのサイトへのリンクは使わない"""
    s = page.decode("utf-8", "replace")
    if "charset=shift_jis" in s[:3000].lower():
        s = page.decode("cp932", "replace")
    for href, text in re.findall(r'<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>', s, re.S):
        url = urllib.parse.urljoin(page_url, html.unescape(href))
        if re.search(pattern, url) and label in norm(html.unescape(re.sub(r"<[^>]+>", "", text))) \
                and urllib.parse.urlsplit(url)[:2] == urllib.parse.urlsplit(page_url)[:2]:
            return url
    raise ValueError("ページに、表へのリンクが見つからない")


def fetch_one(kind, year, get=download):
    if kind in ("withholding", "bonus"):
        page = NTA.format(year)
        url = _link(page, get(page), r"/%s\.xlsx?$" % ("01-07" if kind == "withholding" else "15-16"))
        return (withholding if kind == "withholding" else bonus)(sheet_reader.sheets(get(url)), year)
    if kind == "insurance":
        page = KYOKAI.format(f"r{year - 2018:02d}")
        return insurance(sheet_reader.sheets(get(_link(page, get(page), r"/r\d+ippan\d*\w*\.xlsx?$"))), year)
    return employment(pdf_text.text(get(_link(MHLW, get(MHLW), r"\.pdf$", f"令和{year - 2018}年度の雇用保険料率"))), year)


def refresh(saved, today, force=False, get=download):
    """無い分（force なら要る分をすべて）を取って、前に取った年の分に足す。読めなかったものは errors に残す"""
    out = {k: dict((saved or {}).get(k) or {}) for k in NAMES}
    errors, start, got = [], time.monotonic(), False
    for kind, year in (wanted(today) if force else missing(saved, today)):
        try:
            if time.monotonic() - start > FETCH_SECONDS:
                raise TimeoutError("時間がかかりすぎるので、今回はやめました")
            out[kind][str(year)] = fetch_one(kind, year, get)
            got = True
        except Exception as e:  # noqa: BLE001  通信の失敗も読めない形も「取れなかった」として残し、前の表で計算を続ける
            errors.append(f"{NAMES[kind]}（{year}年{'分' if kind in ('withholding', 'bonus') else '度'}）: {e}")
    t = today.isoformat()
    return {**out, "triedAt": t, "fetchedAt": t if got else (saved or {}).get("fetchedAt"), "errors": errors}


if __name__ == "__main__":
    r = refresh(None, datetime.datetime.now())
    for k, name in NAMES.items():
        print(name, "・".join(r[k]) or "取れませんでした")
    print("\n".join(r["errors"]))
