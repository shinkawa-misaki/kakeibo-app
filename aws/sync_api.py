"""端末どうしの同期の置き場（AWS Lambda）。届いた暗号文を預かり、同じ合言葉を持つ端末に返すだけ。
暗号の鍵はどこにも届かないので、ここでは家計簿の中身を読めない。

    GET    /api/sync/<番号>?rev=N   N より新しければ 200（暗号文）、同じなら 204
    PUT    /api/sync/<番号>?rev=N   版が N のままなら書く。進んでいれば 409。N=0 は新しい置き場を作る
    DELETE /api/sync/<番号>         置き場を消す
合言葉は x-kakeibo-auth、版の番号は x-kakeibo-rev で渡す。
"""
import base64
import hashlib
import hmac
import os
import re
import time
import uuid

MAX_BYTES = 4_000_000  # Lambda が一度に受け取れる大きさ（6MB、base64 で 3 割増える）に収める
DAY = 86400
UNUSED = 30 * DAY  # 数が上限のとき、これだけ使われていない置き場は片付けて、新しい組に譲る


def handle(method, room, auth, rev, body, store):
    """(状態コード, 版の番号, 本文) を返す。store は AwsStore か、テスト用の MemoryStore"""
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


class AwsStore:
    """版の番号は DynamoDB（同時に書かれても 1 つだけ通す）、暗号文は S3 に置く"""

    def __init__(self, table, bucket, max_rooms, prefix="sync/"):
        import boto3
        self.db, self.s3 = boto3.client("dynamodb"), boto3.client("s3")
        self.table, self.bucket, self.max_rooms, self.prefix = table, bucket, max_rooms, prefix

    def _key(self, room):
        return {"id": {"S": room}}

    def meta(self, room):
        i = self.db.get_item(TableName=self.table, Key=self._key(room), ConsistentRead=True).get("Item")
        return i and {"auth": i["auth"]["S"], "rev": int(i["rev"]["N"]), "key": i["key"]["S"], "used": int(i.get("used", {}).get("N", 0))}

    def create(self, room, digest, key):
        """置き場を作る。数が上限なら False（住所を知った他人に、際限なく作られて費用がかからないように）"""
        try:
            self.db.transact_write_items(TransactItems=[
                {"Update": {"TableName": self.table, "Key": self._key("count"), "UpdateExpression": "ADD n :one",
                            "ConditionExpression": "attribute_not_exists(n) OR n < :max",
                            "ExpressionAttributeValues": {":one": {"N": "1"}, ":max": {"N": str(self.max_rooms)}}}},
                {"Put": {"TableName": self.table, "ConditionExpression": "attribute_not_exists(id)",
                         "Item": {**self._key(room), "auth": {"S": digest}, "rev": {"N": "1"}, "key": {"S": key}, "used": {"N": str(int(time.time()))}}}}])
            return True
        except self.db.exceptions.TransactionCanceledException as e:
            if any(r.get("Code") == "ConditionalCheckFailed" for r in e.response.get("CancellationReasons", [])):
                return False
            raise

    def advance(self, room, rev, key):
        try:
            self.db.update_item(TableName=self.table, Key=self._key(room), UpdateExpression="SET rev = :new, #k = :key, used = :now",
                                ConditionExpression="rev = :old", ExpressionAttributeNames={"#k": "key"},
                                ExpressionAttributeValues={":new": {"N": str(rev + 1)}, ":old": {"N": str(rev)}, ":key": {"S": key},
                                                           ":now": {"N": str(int(time.time()))}})
            return True
        except self.db.exceptions.ConditionalCheckFailedException:
            return False

    def touch(self, room):
        try:
            self.db.update_item(TableName=self.table, Key=self._key(room), UpdateExpression="SET used = :now", ConditionExpression="attribute_exists(id)",
                                ExpressionAttributeValues={":now": {"N": str(int(time.time()))}})
        except self.db.exceptions.ConditionalCheckFailedException:
            pass  # ちょうど消された

    def expire(self, before):
        """before より前から使われていない置き場を消す。消した数を返す"""
        n = 0
        for i in self.db.scan(TableName=self.table, ConsistentRead=True).get("Items", []):  # 置き場は多くても MaxRooms 個
            if "auth" in i and int(i.get("used", {}).get("N", 0)) < before and self.remove(i["id"]["S"], int(i["rev"]["N"])):
                self.delete(i["key"]["S"])
                n += 1
        return n

    def remove(self, room, rev):
        """版が rev のままなら置き場を消す。進んでいたか、もう無ければ False"""
        try:
            self.db.transact_write_items(TransactItems=[
                {"Delete": {"TableName": self.table, "Key": self._key(room), "ConditionExpression": "rev = :rev",
                            "ExpressionAttributeValues": {":rev": {"N": str(rev)}}}},
                {"Update": {"TableName": self.table, "Key": self._key("count"), "UpdateExpression": "ADD n :less",
                            "ExpressionAttributeValues": {":less": {"N": "-1"}}}}])
            return True
        except self.db.exceptions.TransactionCanceledException as e:
            if any(r.get("Code") == "ConditionalCheckFailed" for r in e.response.get("CancellationReasons", [])):
                return False
            raise

    def put(self, key, body):
        self.s3.put_object(Bucket=self.bucket, Key=self.prefix + key, Body=body)

    def get(self, key):
        try:
            return self.s3.get_object(Bucket=self.bucket, Key=self.prefix + key)["Body"].read()
        except self.s3.exceptions.NoSuchKey:
            return None

    def delete(self, key):
        self.s3.delete_object(Bucket=self.bucket, Key=self.prefix + key)


STORE = None


def handler(event, _context):
    global STORE
    STORE = STORE or AwsStore(os.environ["TABLE"], os.environ["BUCKET"], int(os.environ["MAX_ROOMS"]))
    body = event.get("body") or ""
    raw = base64.b64decode(body) if event.get("isBase64Encoded") else body.encode()
    rev = (event.get("queryStringParameters") or {}).get("rev", "0")
    code, new_rev, data = handle(event["requestContext"]["http"]["method"], event["rawPath"].rsplit("/", 1)[-1],
                                 event["headers"].get("x-kakeibo-auth"), int(rev) if re.fullmatch(r"\d{1,9}", rev) else -1, raw, STORE)
    return {"statusCode": code, "isBase64Encoded": True, "body": base64.b64encode(data).decode(),
            "headers": {"content-type": "application/octet-stream", "cache-control": "no-store", "x-kakeibo-rev": str(new_rev)}}
