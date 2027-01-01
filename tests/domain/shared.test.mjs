// domain/shared（年月・3 者間マージ・端数処理・並べ替え）の仕様:  node tests/domain/shared.test.mjs
// ほかの層（application・infrastructure・ui）は読まない
import { spec } from "../lib/spec.mjs";
import { ymOf, addMonths, dayOf, payDates } from "../../public/domain/shared/calendar.js";
import { merge, equal } from "../../public/domain/shared/merge.js";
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

describe("3 者間マージ（merge）", () => {
  const row = (id, v) => ({ id, v });
  const ids = l => l.map(x => x.id).join("");
  describe("項目（オブジェクト）", () => {
    it("違う項目の変更は両方残る", () => eq(merge({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3 }, true), { a: 2, b: 3 }));
    it("同じ項目は、後から直した端末のほう", () => eq([merge({ a: 1 }, { a: 2 }, { a: 3 }, true), merge({ a: 1 }, { a: 2 }, { a: 3 }, false)], [{ a: 2 }, { a: 3 }]));
    it("消した欄は消えたまま・両方で足した欄は残る", () => eq(merge({ v: { p: 1, q: 1 } }, { v: { q: 1, r: 1 } }, { v: { p: 1, q: 1, s: 1 } }, true), { v: { q: 1, r: 1, s: 1 } }));
    it("片方だけ直したら、直したほうになる（どちらが後でも）", () => eq([merge(1, 1, 2, true), merge(1, 2, 1, false)], [2, 2]));
    it("両方で同じように直したら、その値", () => eq(merge({ a: 1 }, { a: 5 }, { a: 5 }, false), { a: 5 }));
    it("向こうで消した欄は消える", () => eq(merge({ a: 1, b: 1 }, { a: 1, b: 1 }, { a: 1 }, true), { a: 1 }));
  });
  describe("行の並び（id で見分ける）", () => {
    it("両方で足した行は両方残る", () => eq(ids(merge([row("a")], [row("a"), row("x")], [row("a"), row("y")], true)), "axy"));
    it("間に足した行は、その場所に入る", () => eq(ids(merge([row("a"), row("b")], [row("a"), row("x"), row("b")], [row("a"), row("b"), row("y")], true)), "axby"));
    it("先頭に足した行は先頭に入る", () => eq(ids(merge([row("a")], [row("x"), row("a")], [row("a")], true)), "xa"));
    it("片方で消した行は消える", () => eq(ids(merge([row("a"), row("b")], [row("b")], [row("a"), row("b"), row("c")], true)), "bc"));
    it("消した行を、もう片方が直していたら残す", () => eq([merge([row("a", 1), row("b", 1)], [row("b", 1)], [row("a", 2), row("b", 1)], true).length, merge([row("a", 1), row("b", 1)], [row("a", 2), row("b", 1)], [row("b", 1)], false).length], [2, 2]));
    it("同じ行の違う欄は両方残る", () => eq(merge([{ id: "a", x: 1, y: 1 }], [{ id: "a", x: 2, y: 1 }], [{ id: "a", x: 1, y: 2 }], true), [{ id: "a", x: 2, y: 2 }]));
    it("ID が重なっていても、両方で足した行は残る", () => eq(ids(merge([row("a"), row("d"), row("d")], [row("a"), row("d"), row("d"), row("L")], [row("a"), row("d"), row("d"), row("R")], true)).split("").sort().join(""), "LRadd"));
  });
  describe("文字の並び・年度の表", () => {
    it("ラベル・月の並び", () => eq([merge(["食費"], ["食費", "ペット"], ["食費", "車"], true).toSorted(), merge(["2026-01"], ["2026-01", "2026-03"], ["2026-01", "2026-02"], true)], [["ペット", "車", "食費"].toSorted(), ["2026-01", "2026-02", "2026-03"]]));
    it("住民税の設定は適用年度ごと", () => eq(merge([{ from: 2024, r: 6 }], [{ from: 2024, r: 7 }], [{ from: 2024, r: 6 }, { from: 2026, r: 8 }], true), [{ from: 2024, r: 7 }, { from: 2026, r: 8 }]));
    it("住民税の設定は年度の順に並べる", () => eq(merge([], [{ from: 2028 }], [{ from: 2024 }], true).map(r => r.from), [2024, 2028]));
    it("同じ年度が 2 行あって見分けられない表は丸ごと", () => eq(merge([[1]], [[2]], [[3]], false), [[3]]));
  });
  describe("でたらめな操作", () => {
    it("でたらめな 400 組でも同じ内容に落ち着き、足した行は残る", () => {
      let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
      let bad = 0;
      for (let t = 0; t < 400; t++) {
        const base = Array.from({ length: 5 }, (_, i) => ({ id: "b" + i, x: 0, y: 0 }));
        const edit = tag => { const l = structuredClone(base); for (let i = 0; i < 4; i++) { const k = rnd(3), at = rnd(l.length || 1); if (k === 0) l.splice(at, 0, { id: tag + i, x: 1, y: 1 }); else if (k === 1) l.splice(at, 1); else if (l[at]) l[at][rnd(2) ? "x" : "y"] = tag; } return l; };
        const A = edit("A"), B = edit("B"), b2 = merge(base, B, A, true); // A が先に送り、B がまとめて送る
        const a2 = merge(A, A, b2, false);
        if (JSON.stringify(a2) !== JSON.stringify(b2) || new Set(b2.map(r => r.id)).size !== b2.length || [...A, ...B].some(r => !r.id.startsWith("b") && !b2.some(q => q.id === r.id))) bad++;
      }
      eq(bad, 0);
    });
  });
  describe("中身が同じか（equal）", () => {
    it("キーの順と、値が undefined のキーの有無は問わない", () => eq([equal({ a: 1, b: 2 }, { b: 2, a: 1 }), equal({ a: 1, b: undefined }, { a: 1 })], [true, true]));
    it("並びは順番も比べる・null と空のオブジェクトは違う", () => eq([equal([1, 2], [2, 1]), equal(null, {}), equal([], {})], [false, false, false]));
  });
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
