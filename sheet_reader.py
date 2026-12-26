"""Excel のファイル（.xls・.xlsx）から、セルの値だけを読む（Python 標準ライブラリだけで動く）。

    sheets(バイト列) → [(シートの名前, [[セルの値, ...], ...]), ...]    数は float、文字は str、空は None

国税庁・日本年金機構などが配る表を読むためのもの。書式・数式は読まない（数式のセルは、保存されている計算結果）。
"""
import io
import re
import struct
import xml.etree.ElementTree as ET
import zipfile

MAX_BYTES = 20_000_000  # 展開したあとの大きさの上限（壊れたファイルでメモリを使い切らない）
MAX_ROWS, MAX_COLS = 20000, 500


def sheets(data):
    try:
        if data[:4] == b"PK\x03\x04":
            return _xlsx(data)
        if data[:8] == bytes.fromhex("d0cf11e0a1b11ae1"):
            return _xls(data)
    except (struct.error, KeyError, IndexError, UnicodeDecodeError, ET.ParseError, zipfile.BadZipFile) as e:
        raise ValueError(f"Excel のファイルを読めない: {e}") from None
    raise ValueError("Excel のファイルではない")


def _rows(cells):
    """{(行, 列): 値} → 行の並び"""
    cells = {k: v for k, v in cells.items() if k[0] < MAX_ROWS and k[1] < MAX_COLS and v not in (None, "")}
    if not cells:
        return []
    h, w = max(r for r, _ in cells) + 1, max(c for _, c in cells) + 1
    out = [[None] * w for _ in range(h)]
    for (r, c), v in cells.items():
        out[r][c] = v
    return out


# ---------- .xlsx（XML を zip にまとめたもの） ----------
def _xlsx(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    if sum(i.file_size for i in z.infolist()) > MAX_BYTES:
        raise ValueError("ファイルが大きすぎる")

    def xml(name):
        raw = z.read(name)
        if b"<!DOCTYPE" in raw[:2000]:  # 表に要らない。入れ子の展開でメモリを使い切るファイルを避ける
            raise ValueError("読めない形の XML")
        return ET.fromstring(raw)
    tag = lambda e: e.tag.rsplit("}", 1)[-1]  # noqa: E731
    texts = lambda e: "".join(t.text or "" for t in _outside_ruby(e, tag))  # noqa: E731
    shared = [texts(si) for si in xml("xl/sharedStrings.xml")] if "xl/sharedStrings.xml" in z.namelist() else []
    rels = {r.get("Id"): r.get("Target") for r in xml("xl/_rels/workbook.xml.rels")}
    out = []
    for s in (e for e in xml("xl/workbook.xml").iter() if tag(e) == "sheet"):
        rid = next(v for k, v in s.attrib.items() if k.endswith("}id"))
        target, cells = rels[rid].lstrip("/"), {}
        for c in (e for e in xml(target if target.startswith("xl/") else "xl/" + target).iter() if tag(e) == "c"):
            m = re.fullmatch(r"([A-Z]+)(\d+)", c.get("r", ""))
            if not m:
                continue
            col = 0
            for ch in m.group(1):
                col = col * 26 + ord(ch) - 64
            kind, v = c.get("t"), next((x.text for x in c if tag(x) == "v"), None)
            if kind == "inlineStr":
                v = texts(c)
            elif v is not None:
                v = shared[int(v)] if kind == "s" else v if kind in ("str", "e") else float(v)
            cells[int(m.group(2)) - 1, col - 1] = v
        out.append((s.get("name"), _rows(cells)))
    return out


def _outside_ruby(e, tag):
    """文字（t）のうち、ふりがな（rPh）の中のものを除く"""
    for x in e:
        if tag(x) == "t":
            yield x
        elif tag(x) != "rPh":
            yield from _outside_ruby(x, tag)


# ---------- .xls（BIFF8。複合ドキュメントの中の Workbook） ----------
def _workbook(data):
    """複合ドキュメントから Workbook の中身を取り出す"""
    size, mini = 1 << struct.unpack_from("<H", data, 30)[0], 1 << struct.unpack_from("<H", data, 32)[0]
    if size not in (512, 4096) or mini != 64:
        raise ValueError("複合ドキュメントの形が違う")
    n_fat, dir_start, cutoff, mini_start = (struct.unpack_from("<I", data, o)[0] for o in (44, 48, 56, 60))
    more, n_more = struct.unpack_from("<II", data, 68)
    sector = lambda i: data[(i + 1) * size:(i + 2) * size]  # noqa: E731
    ints = lambda b: struct.unpack(f"<{len(b) // 4}I", b)  # noqa: E731
    fats = [i for i in ints(data[76:512])]
    for _ in range(n_more):
        part = ints(sector(more))
        fats += part[:-1]
        more = part[-1]
    fat = [v for i in fats[:n_fat] for v in ints(sector(i))]

    def chain(i, table, get):
        out, seen = [], set()
        while i < 0xFFFFFFFA:
            if i in seen:
                raise ValueError("ファイルのつながりが壊れている")
            seen.add(i)
            out.append(get(i))
            i = table[i]
        return b"".join(out)
    entries, root = chain(dir_start, fat, sector), None
    for o in range(0, len(entries), 128):
        e = entries[o:o + 128]
        name = e[:max(0, struct.unpack_from("<H", e, 64)[0] - 2)].decode("utf-16-le")
        start, length = struct.unpack_from("<II", e, 116)
        if e[66] == 5:
            root = start
        if name in ("Workbook", "Book"):
            if length >= cutoff:
                return chain(start, fat, sector)[:length]
            small = chain(root, fat, sector)
            return chain(start, ints(chain(mini_start, fat, sector)), lambda i: small[i * 64:i * 64 + 64])[:length]
    raise ValueError("Workbook が無い")


def _records(book, pos=0):
    while pos + 4 <= len(book):
        kind, n = struct.unpack_from("<HH", book, pos)
        yield kind, book[pos + 4:pos + 4 + n], pos
        pos += 4 + n


def _strings(parts):
    """共有の文字列（SST）。長いと CONTINUE に分かれ、文字の途中で切れると次の先頭に 1 バイトの印が付く"""
    total, i, pos, out = struct.unpack_from("<I", parts[0], 4)[0], 0, 8, []

    def take(n):
        nonlocal i, pos
        got = b""
        while len(got) < n:
            if pos >= len(parts[i]):
                i, pos = i + 1, 0
            b = parts[i][pos:pos + n - len(got)]
            got += b
            pos += len(b)
        return got
    for _ in range(total):
        n, flag = struct.unpack("<HB", take(3))
        runs = struct.unpack("<H", take(2))[0] if flag & 8 else 0
        ext = struct.unpack("<I", take(4))[0] if flag & 4 else 0
        s, wide = "", flag & 1
        while n:
            if pos >= len(parts[i]):
                i, pos = i + 1, 1
                wide = parts[i][0] & 1
            k = min(n, (len(parts[i]) - pos) // (2 if wide else 1))
            if not k:
                raise ValueError("文字列が壊れている")
            s += take(k * 2).decode("utf-16-le") if wide else take(k).decode("latin-1")
            n -= k
        take(runs * 4 + ext)
        out.append(s)
    return out


def _rk(v):
    x = float(struct.unpack("<i", struct.pack("<I", v))[0] >> 2) if v & 2 else struct.unpack("<d", struct.pack("<Q", (v & 0xFFFFFFFC) << 32))[0]
    return x / 100 if v & 1 else x


def _xls(data):
    book, found, sst, last = _workbook(data), [], [], None
    for kind, b, _ in _records(book):
        if kind == 0x2F:
            raise ValueError("パスワードのかかったファイル")
        if kind == 0x85:  # シートの場所と名前
            n, wide = b[6], b[7] & 1
            found.append((struct.unpack_from("<I", b)[0], b[8:8 + n * 2].decode("utf-16-le") if wide else b[8:8 + n].decode("latin-1")))
        elif kind == 0xFC or (kind == 0x3C and last == 0xFC):
            sst.append(b)
            kind = 0xFC
        elif kind == 0x0A:
            break
        last = kind
    words, out = _strings(sst) if sst else [], []
    for start, name in found:
        cells = {}
        for kind, b, _ in _records(book, start):
            if kind == 0x0A:
                break
            if kind in (0xFD, 0x203, 0x27E, 0x06, 0xBD):
                r, c = struct.unpack_from("<HH", b)
                if kind == 0xFD:
                    cells[r, c] = words[struct.unpack_from("<I", b, 6)[0]]
                elif kind == 0x203:
                    cells[r, c] = struct.unpack_from("<d", b, 6)[0]
                elif kind == 0x27E:
                    cells[r, c] = _rk(struct.unpack_from("<I", b, 6)[0])
                elif kind == 0x06:
                    if b[12:14] != b"\xff\xff":  # 0xFFFF は文字・真偽の結果。数の結果だけ使う
                        cells[r, c] = struct.unpack_from("<d", b, 6)[0]
                else:
                    for i in range((len(b) - 6) // 6):
                        cells[r, c + i] = _rk(struct.unpack_from("<I", b, 6 + i * 6)[0])
        out.append((name, _rows(cells)))
    return out
