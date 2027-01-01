"""シートの取り込みのテスト:  python3 tests/infrastructure/import_sheet_test.py"""
import os
import sys
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib"))
import spec  # noqa: E402
import import_sheet  # noqa: E402

it = lambda **v: {"values": v}  # noqa: E731


class FullShare(unittest.TestCase):
    def test_finds_items_left_out_of_total(self):
        items = [it(a=100, b=100), it(a=50, b=0), it(a=30, b=30)]
        self.assertEqual(import_sheet.full_share_items(items, {"a": 130, "b": 130}), (1,))

    def test_all_half_when_total_matches(self):
        items = [it(a=100), it(a=30)]
        self.assertEqual(import_sheet.full_share_items(items, {"a": 130}), ())

    def test_no_total_means_all_half(self):
        self.assertEqual(import_sheet.full_share_items([it(a=100), it(a=30)], {}), ())

    def test_too_many_items_are_not_searched(self):
        items = [it(a=i + 1) for i in range(import_sheet.MAX_SEARCH_ITEMS + 5)]
        t = time.time()
        self.assertEqual(import_sheet.full_share_items(items, {"a": -1}), ())
        self.assertLess(time.time() - t, 1)


if __name__ == "__main__":
    unittest.main()
