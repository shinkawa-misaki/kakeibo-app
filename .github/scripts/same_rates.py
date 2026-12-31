"""pages.yml から使う: 2 つの rates.json の中身（税率と給与の表）が同じなら 0、違えば 1 で終わる。
取り直した時刻と読めなかった項目の知らせは、中身ではないので比べない"""
import json
import sys

NOISE = ("triedAt", "fetchedAt", "errors", "sources")


def body(path):
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    for part in (d, d.get("payroll") if isinstance(d.get("payroll"), dict) else {}):
        for k in NOISE:
            part.pop(k, None)
    return d


if __name__ == "__main__":
    sys.exit(0 if body(sys.argv[1]) == body(sys.argv[2]) else 1)
