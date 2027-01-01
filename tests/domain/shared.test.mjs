// domain/shared（年月・3 者間マージ・端数処理・並べ替え）の仕様:  node tests/domain/shared.test.mjs
// ほかの層（application・infrastructure・ui）は読まない
import { spec } from "../lib/spec.mjs";
import { ymOf, addMonths, dayOf, payDates } from "../../public/domain/shared/calendar.js";
import { equal } from "../../public/domain/shared/equal.js";
import { floor, f100, f1000, nz, pick } from "../../public/domain/shared/rounding.js";
import { moveItem } from "../../public/domain/shared/order.js";

const { describe, it, eq, ok, done } = spec("domain/shared");

describe("年月（calendar）", () => {
  describe("n か月後（addMonths）", () => {
    it("翌月", () => eq(addMonths("2026-12", 1), "2027-01"));
    it("前月", () => eq(addMonths("2027-01", -1), "2026-12"));
    it("00 月の翌月は 1 月", () => eq(addMonths("2026-00", 1), "2026-01"));
    it("0 か月後は同じ月", () => eq(addMonths("2026-05", 0), "2026-05"));
    it("1 年を超えて進める・戻せる", () => eq([addMonths("2026-01", 25), addMonths("2026-01", -13)], ["2028-02", "2024-12"]));
  });
  describe("日付から年月（ymOf）", () => {
    it("日付の年月の部分を返す", () => eq(ymOf("2026-11-03"), "2026-11"));
  });
  describe("その月の日（dayOf）", () => {
    it("ある日はそのまま 2 桁で", () => eq(dayOf("2026-01", 5), "2026-01-05"));
    it("無い日は月末にする（うるう年も）", () => eq([dayOf("2026-02", 30), dayOf("2028-02", 31), dayOf("2026-04", 31)], ["2026-02-28", "2028-02-29", "2026-04-30"]));
  });
  describe("収支概要の欄の名前（payDates）", () => {
    it("支払日は 27日と翌10日の 24 個", () => eq(payDates(2026).length, 24));
    it("支払日の最後は翌年 1/10", () => eq(payDates(2026).slice(-2), ["2026-12-27", "2027-01-10"]));
    it("支払日の最初は 1/27 と 2/10", () => eq(payDates(2026).slice(0, 2), ["2026-01-27", "2026-02-10"]));
  });
});

describe("中身が同じか（equal）", () => {
  it("キーの順と、値が undefined のキーの有無は問わない", () => eq([equal({ a: 1, b: 2 }, { b: 2, a: 1 }), equal({ a: 1, b: undefined }, { a: 1 })], [true, true]));
  it("並びは順番も比べる・null と空のオブジェクトは違う", () => eq([equal([1, 2], [2, 1]), equal(null, {}), equal([], {})], [false, false, false]));
});

describe("端数処理（rounding）", () => {
  it("小数の誤差で 1 円ずれないよう切り捨てる", () => eq([floor(0.57 * 100), floor(1.9), floor(499.9999999)], [57, 1, 500]));
  it("100円未満・1000円未満の切り捨て", () => eq([f100(12399), f100(99), f1000(1999), f1000(2000)], [12300, 0, 1000, 2000]));
  it("空欄（null・undefined・\"\"・数字でない）は null、それ以外は数値", () => eq([nz(null), nz(undefined), nz(""), nz("abc"), nz("12"), nz(0), nz("0")], [null, null, null, null, 12, 0, 0]));
  it("空欄なら既定値（0 は空欄ではない）", () => eq([pick("", 5), pick(null, 5), pick(0, 5), pick("3", 5)], [5, 5, 0, 3]));
});

describe("並べ替え（moveItem）", () => {
  const moved = (list, from, to) => { const a = [...list]; return [moveItem(a, from, to), a]; };
  it("下へ動かすと、間の要素が 1 つずつ上がる", () => eq(moved(["a", "b", "c", "d"], 0, 2), [true, ["b", "c", "a", "d"]]));
  it("上へ動かすと、間の要素が 1 つずつ下がる", () => eq(moved(["a", "b", "c", "d"], 3, 1), [true, ["a", "d", "b", "c"]]));
  it("範囲の外の行き先は端に寄せる", () => eq([moved(["a", "b", "c"], 1, 9), moved(["a", "b", "c"], 1, -3)], [[true, ["a", "c", "b"]], [true, ["b", "a", "c"]]]));
  it("動かない・元の番号が範囲の外・整数でない・一覧でないときは、何もせず false", () => eq(
    [moved(["a", "b"], 1, 1), moved(["a", "b"], 2, 0), moved(["a", "b"], -1, 0), moved(["a", "b"], 0.5, 1), moved(["a", "b"], 0, "1"), moveItem(null, 0, 1), moved([], 0, 0)],
    [[false, ["a", "b"]], [false, ["a", "b"]], [false, ["a", "b"]], [false, ["a", "b"]], [false, ["a", "b"]], false, [false, []]]));
  it("要素そのもの（同じオブジェクト）を動かす", () => { const x = { id: 1 }, a = [x, { id: 2 }]; moveItem(a, 0, 1); ok(a[1] === x); });
});

await done();
