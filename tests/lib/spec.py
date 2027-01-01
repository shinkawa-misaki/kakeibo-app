"""Python のテストの共通設定（unittest のまま。リポジトリのルートと fixtures を読めるようにする）"""
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FIXTURES = os.path.join(ROOT, "tests", "fixtures")
for p in (ROOT, os.path.join(ROOT, "aws"), os.path.join(ROOT, "tests", "support")):
    if p not in sys.path:
        sys.path.insert(0, p)
