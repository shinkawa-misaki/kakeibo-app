"""税率・控除の金額を年 1 回取り直して、配るファイル（S3 の app/rates.json）を更新する（AWS Lambda。週 1 回動く）。
今年の分がすべて取れていれば通信しない。読めなかった項目があるときだけ、次の週も試す。"""
import os

import deduction_fetch

KEY, PATH = "app/rates.json", "/tmp/rates.json"


def handler(_event, _context):
    import boto3
    s3, bucket = boto3.client("s3"), os.environ["BUCKET"]
    try:
        before = s3.get_object(Bucket=bucket, Key=KEY)["Body"].read()
        with open(PATH, "wb") as f:
            f.write(before)
    except s3.exceptions.NoSuchKey:
        before = None
        if os.path.exists(PATH):
            os.remove(PATH)
    r = deduction_fetch.update(PATH, this_year=True)
    with open(PATH, "rb") as f:
        after = f.read()
    if after != before:
        s3.put_object(Bucket=bucket, Key=KEY, Body=after, ContentType="application/json; charset=utf-8", CacheControl="no-cache")
    return {"items": len(r.get("items", {})), "errors": r.get("errors", []), "fetchedAt": r.get("fetchedAt"), "updated": after != before}
