"""PDF から文字だけを取り出す（Python 標準ライブラリだけで動く）。

    text(バイト列) → 書かれている順の文字。空白・改行・位置は残さない

厚生労働省の「雇用保険料率のご案内」を読むためのもの。文字の対応表（ToUnicode）の入った PDF だけ読める。
"""
import re
import struct
import zlib

MAX_BYTES = 20_000_000  # 1 つの中身を展開したあとの大きさの上限


def _stream(raw):
    """オブジェクトの中のストリーム。圧縮されていれば展開する"""
    m = re.search(rb"stream\r?\n", raw)
    if not m:
        return b""
    head, data = raw[:m.start()], raw[m.end():raw.rfind(b"endstream")]
    if b"/FlateDecode" not in head:
        return data
    try:
        return zlib.decompressobj().decompress(data, MAX_BYTES)
    except zlib.error:
        return b""


def _objects(data):
    if b"/Encrypt" in data[-4096:]:
        raise ValueError("暗号のかかった PDF")
    objs = {int(m.group(1)): m.group(2) for m in re.finditer(rb"(?<!\d)(\d+)\s+0\s+obj\b(.*?)endobj", data, re.S)}
    for raw in list(objs.values()):  # いくつかのオブジェクトをまとめて圧縮したもの
        if b"/ObjStm" in raw[:400]:
            body, first, n = _stream(raw), int(re.search(rb"/First\s+(\d+)", raw).group(1)), int(re.search(rb"/N\s+(\d+)", raw).group(1))
            nums = [int(x) for x in body[:first].split()[:n * 2]]
            ends = nums[3::2] + [len(body) - first]
            for num, at, end in zip(nums[0::2], nums[1::2], ends):
                objs.setdefault(num, body[first + at:first + end])
    return objs


def _cmap(body):
    """文字の番号 → 文字"""
    out, u = {}, lambda h: bytes.fromhex(h.decode()).decode("utf-16-be", "replace")
    for part in re.findall(rb"beginbfchar(.*?)endbfchar", body, re.S):
        for a, b in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", part):
            out[int(a, 16)] = u(b)
    for part in re.findall(rb"beginbfrange(.*?)endbfrange", body, re.S):
        for a, b, one, many in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[(.*?)\])", part, re.S):
            lo, hi = int(a, 16), min(int(b, 16), int(a, 16) + 65535)
            if one:
                s = u(one)
                out.update({i: s[:-1] + chr(ord(s[-1]) + i - lo) for i in range(lo, hi + 1)})
            else:
                out.update({lo + i: u(h) for i, h in enumerate(re.findall(rb"<([0-9A-Fa-f]+)>", many))})
    return out


def _literal(s):
    esc = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f"}
    return re.sub(rb"\\([0-7]{1,3}|.)", lambda m: bytes([int(m.group(1), 8) & 255]) if m.group(1).isdigit() else esc.get(m.group(1), m.group(1)), s, flags=re.S)


def text(data):
    if data[:5] != b"%PDF-":
        raise ValueError("PDF ではない")
    try:
        return _text(_objects(data))
    except (AttributeError, IndexError, KeyError, struct.error, RecursionError) as e:
        raise ValueError(f"PDF を読めない: {e}") from None


def _text(objs):
    def value(raw, key):
        """辞書の中の値。ほかのオブジェクトを指していれば、その中身"""
        m = re.search(key + rb"\s*(?:(\d+)\s+0\s+R|(<<.*))", raw, re.S)
        return b"" if not m else objs.get(int(m.group(1)), b"") if m.group(1) else m.group(2)

    def fonts(page):
        area = value(value(page, rb"/Resources"), rb"/Font(?![A-Za-z])")
        table = {}
        for name, num in re.findall(rb"/([^\s/<>\[\]()]+)\s+(\d+)\s+0\s+R", area.split(b">>")[0]):
            f = objs.get(int(num), b"")
            m = re.search(rb"/ToUnicode\s+(\d+)\s+0\s+R", f)
            table[name] = (_cmap(_stream(objs.get(int(m.group(1)), b""))) if m else {}, b"/Type0" in f)
        return table
    out = []
    for page in (o for _, o in sorted(objs.items()) if re.search(rb"/Type\s*/Page(?![A-Za-z])", o)):
        m, table = re.search(rb"/Contents\s*(?:\[(.*?)\]|(\d+)\s+0\s+R)", page, re.S), fonts(page)
        ids = re.findall(rb"(\d+)\s+0\s+R", m.group(1)) if m.group(1) else [m.group(2)]
        body, (cmap, wide) = b"\n".join(_stream(objs.get(int(i), b"")) for i in ids), ({}, False)
        body = re.sub(rb"<<.*?>>\s*BDC", b"", body, flags=re.S)  # 印（言語の名前など）は、書かれた文字ではない
        for t in re.finditer(rb"/([^\s/<>\[\]()]+)\s+[-\d.]+\s+Tf|<([0-9A-Fa-f\s]*)>(?!>)|\(((?:\\.|[^\\()])*)\)", body, re.S):
            if t.group(1) is not None:
                cmap, wide = table.get(t.group(1), ({}, False))
                continue
            s = bytes.fromhex(t.group(2).decode()) if t.group(2) is not None else _literal(t.group(3))
            codes = [int.from_bytes(s[i:i + 2], "big") for i in range(0, len(s), 2)] if wide else s
            out += [cmap.get(c, "" if wide else chr(c)) for c in codes]
    return re.sub(r"\s", "", "".join(out))
