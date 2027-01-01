"""pages.yml から使う: 2 つの rates.json の中身が同じなら 0、違えば 1 で終わる。
取り直した時刻（triedAt）と取り先の一覧（sources）は比べない。取得日（fetchedAt）は年だけ比べる（中身が同じなら、
税のタブの取得日は前のままになる）。読めなかった項目があるか（errors が空か）は比べる。errors の文言は実行ごとに変わり得るので、あるかどうかだけ見る"""
import json
import sys


def shape(part):
    part = dict(part)
    part.pop("triedAt", None)
    part.pop("sources", None)
    part["fetchedAt"] = (part.get("fetchedAt") or "")[:4]
    part["errors"] = bool(part.get("errors"))
    return part


def body(path):
    with open(path, encoding="utf-8") as f:
        d = shape(json.load(f))
    if isinstance(d.get("payroll"), dict):
        d["payroll"] = shape(d["payroll"])
    return d


if __name__ == "__main__":
    sys.exit(0 if body(sys.argv[1]) == body(sys.argv[2]) else 1)
