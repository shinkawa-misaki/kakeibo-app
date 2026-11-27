"""家計簿のデータ（data.json）の読み書き。保存のたびに直前の版を backups/ に残す（最新 30 件）。

画面（public/）から見ると、このファイルがリポジトリの実体（インフラ層）。
"""
import datetime
import glob
import json
import os


class JsonFileRepository:
    def __init__(self, path, backup_dir, keep=30):
        self.path = path
        self.backup_dir = backup_dir
        self.keep = keep

    def exists(self):
        return os.path.exists(self.path)

    def read_text(self):
        with open(self.path, encoding="utf-8") as f:
            return f.read()

    def save(self, body: bytes):
        data = json.loads(body)  # 壊れた JSON は保存しない（ValueError）
        os.makedirs(self.backup_dir, exist_ok=True)
        if self.exists():
            stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            os.replace(self.path, os.path.join(self.backup_dir, f"data-{stamp}.json"))
            for old in sorted(glob.glob(os.path.join(self.backup_dir, "data-*.json")))[:-self.keep]:
                os.remove(old)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)
