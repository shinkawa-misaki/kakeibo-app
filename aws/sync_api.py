"""端末どうしの同期の置き場。届いた暗号文を預かり、同じ合言葉を持つ端末に返すだけ。
暗号の鍵はどこにも届かないので、ここでは家計簿の中身を読めない。

    GET    /api/sync/<番号>?rev=N   N より新しければ 200（暗号文）、同じなら 204
    PUT    /api/sync/<番号>?rev=N   版が N のままなら書く。進んでいれば 409。N=0 は新しい置き場を作る
    DELETE /api/sync/<番号>         置き場を消す
合言葉は x-kakeibo-auth、版の番号は x-kakeibo-rev で渡す。
"""
import hashlib
import hmac
import re
import time
import uuid

MAX_BYTES = 4_000_000  # Lambda が一度に受け取れる大きさ（6MB、base64 で 3 割増える）に収める
DAY = 86400
UNUSED = 30 * DAY  # 数が上限のとき、これだけ使われていない置き場は片付けて、新しい組に譲る


def handle(method, room, auth, rev, body, store):
    """(状態コード, 版の番号, 本文) を返す。store は暗号文と版の番号を持つ置き場（tests/app_server.py の MemoryStore を参照）"""
    if not re.fullmatch(r"[0-9a-f]{32}", room or "") or not re.fullmatch(r"[0-9a-f]{64}", auth or "") or rev < 0:
        return 400, 0, b""
    digest = hashlib.sha256(auth.encode()).hexdigest()
    if method == "PUT" and not body:
        return 400, 0, b""
    if method == "PUT" and len(body) > MAX_BYTES:
        return 413, 0, b""
    if method == "PUT" and rev == 0:
        if store.meta(room):
            return 409, 0, b""
        key = f"{room}/{uuid.uuid4().hex}"
        store.put(key, body)
        if store.create(room, digest, key) or (store.expire(time.time() - UNUSED) and store.create(room, digest, key)):
            return 200, 1, b""
        store.delete(key)
        return 507, 0, b""

    for _ in range(3):
        meta = store.meta(room)
        if not meta:
            return 404, 0, b""
        if not hmac.compare_digest(meta["auth"], digest):
            return 403, 0, b""
        if method == "GET":
            if time.time() - meta["used"] > DAY:
                store.touch(room)  # 使っている印。書き込みを増やさないよう 1 日 1 回だけ
            if meta["rev"] == rev:
                return 204, rev, b""
            data = store.get(meta["key"])
            if data is None:
                continue  # 読む直前に別の端末が書き換えた。新しい版を読み直す
            return 200, meta["rev"], data
        if method == "PUT":
            if meta["rev"] != rev:
                return 409, meta["rev"], b""
            key = f"{room}/{uuid.uuid4().hex}"
            store.put(key, body)
            if not store.advance(room, rev, key):
                store.delete(key)
                return 409, 0, b""
            store.delete(meta["key"])
            return 200, rev + 1, b""
        if method == "DELETE":
            if not store.remove(room, meta["rev"]):
                continue  # 消す直前に別の端末が書いた。新しい暗号文も消せるよう、読み直してから消す
            store.delete(meta["key"])
            return 204, 0, b""
        return 405, 0, b""
    return 503, 0, b""
