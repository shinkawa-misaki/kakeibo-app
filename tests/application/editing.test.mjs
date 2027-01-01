// 入力欄の式の計算と、入力セルから文書への書き込み（application/editing.js・arithmetic.js）:  node tests/application/editing.test.mjs
import { spec } from "../lib/spec.mjs";
import * as ed from "../../public/application/editing.js";
import { evalArithmetic, formulaOf } from "../../public/application/arithmetic.js";

const { describe, it, eq, done } = spec("application/editing");

describe("入力欄の式（parseNum）", () => {
  describe("数として読めるもの", () => {
    it("数字だけ", () => eq(ed.parseNum("1,234"), 1234));
    it("円記号・円・空白", () => eq(ed.parseNum(" ¥1,200円 "), 1200));
    it("足し算", () => eq(ed.parseNum("1200+800"), 2000));
    it("引き算と掛け算の順序", () => eq(ed.parseNum("1000-200*3"), 400));
    it("かっこと割り算", () => eq(ed.parseNum("(3000-500)/2"), 1250));
    it("割り切れない割り算は小数のまま", () => eq(ed.parseNum("1001/2"), 500.5));
    it("先頭の =", () => eq(ed.parseNum("=120*3"), 360));
    it("マイナス", () => eq(ed.parseNum("-500"), -500));
    it("全角", () => eq(ed.parseNum("１２００＋８００×２"), 2800));
    it("× ÷", () => eq(ed.parseNum("3000×2÷4"), 1500));
    it("万・千", () => eq(ed.parseNum("3.5万+2千"), 37000));
    it("料率の小数", () => eq(ed.parseNum("4.635"), 4.635));
    it("小数の誤差を消す", () => eq(ed.parseNum("0.1+0.2"), 0.3));
  });
  describe("読めないものは null", () => {
    it("空欄は null", () => eq(ed.parseNum(""), null));
    it("文字は null", () => eq(ed.parseNum("abc"), null));
    it("式の途中で終わる", () => eq(ed.parseNum("1200+"), null));
    it("かっこが閉じていない", () => eq(ed.parseNum("(1+2"), null));
    it("0 で割る", () => eq(ed.parseNum("100/0"), null));
    it("関数などは読まない", () => eq(ed.parseNum("alert(1)"), null));
  });
});

describe("式の計算の部品（arithmetic）", () => {
  it("parseNum と evalArithmetic は同じ値を返す", () => eq(["1,234", "3.5万+2千", "100/0", ""].map(evalArithmetic), ["1,234", "3.5万+2千", "100/0", ""].map(ed.parseNum)));
  it("null・undefined は読めない入力として null", () => eq([evalArithmetic(null), evalArithmetic(undefined)], [null, null]));
  it("符号を重ねても読める（--500 は 500）", () => eq([evalArithmetic("--500"), evalArithmetic("+-500")], [500, -500]));
  it("残す式は、計算のある入力にだけ先頭の = を付けて返す", () => eq([formulaOf("1+1"), formulaOf(" =2*3 "), formulaOf("1,200"), formulaOf("-500"), formulaOf("1+")], ["=1+1", "=2*3", null, null, null]));
});

describe("入力セルへの書き込み（setPath）", () => {
  const doc = { a: { b: 1 } };
  it("セルへの書き込みは計算した値", () => { ed.setPath(doc, "a|c", "5000+1500", false); eq(doc.a.c, 6500); });
  it("読めない入力は書き込まない", () => eq([ed.setPath(doc, "a|c", "6500+", false), doc.a.c], [false, 6500]));
  it("空欄にすると消す（自動計算に戻す）", () => eq([ed.setPath(doc, "a|c", "  ", false), "c" in doc.a], [true, false]));
  it("式: 文字の項目には残さない", () => eq([ed.setPath(doc, "a|n", "1+1", true), doc.a.n, "formulas" in doc.a], [true, "1+1", false]));
  it("文字の項目はそのまま", () => eq([ed.setPath(doc, "a|m", "メモ+", true), doc.a.m], [true, "メモ+"]));
  it("途中の入れ物が無ければ作って書き込む", () => { const d = {}; eq([ed.setPath(d, "x|y|z", "10", false), d], [true, { x: { y: { z: 10 } } }]); });
});

describe("式を残す（formulaAt）", () => {
  const fxd = { r: { values: {} } }, FX = "r|values|2026-01-27";
  const put = v => { ed.setPath(fxd, FX, v, false); return [fxd.r.values["2026-01-27"], ed.formulaAt(fxd, FX)]; };
  it("式: 値と一緒に残る", () => eq(put("1200+800"), [2000, "=1200+800"]));
  it("式: 書いたとおりに残す（先頭の = は 1 つ）", () => eq([put("＝ 1,000×2"), put("(3000-500)/2"), put("-500*2")], [[2000, "=1,000×2"], [1250, "=(3000-500)/2"], [-1000, "=-500*2"]]));
  it("式: ただの数に直すと消える", () => eq([put("1,200"), put("-500"), put("3.5万"), put("=5000"), "formulas" in fxd.r.values], [[1200, ""], [-500, ""], [35000, ""], [5000, ""], false]));
  it("式: 読めない入力では値も式も変わらない", () => { put("100+1"); eq(put("100+"), [101, "=100+1"]); });
  it("式: ほかの操作で値が変わったら、合わない式は出さない", () => { fxd.r.values["2026-01-27"] = 999; eq(ed.formulaAt(fxd, FX), ""); });
  it("式: 空欄にすると式も消える", () => { put("100+1"); eq([put(""), fxd.r.values], [[undefined, ""], {}]); });
  it("式: 割り切れなくても、保存して開き直して残る", () => eq((() => { put("1000/3"); return ed.formulaAt(JSON.parse(JSON.stringify(fxd)), FX); })(), "=1000/3"));
  it("無い場所・式の無い場所は空の文字", () => eq([ed.formulaAt({}, "a|b|c"), ed.formulaAt({ a: { b: 1 } }, "a|b")], ["", ""]));
});

await done();
