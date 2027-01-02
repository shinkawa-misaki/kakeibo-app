// domain/ledger（家計: 明細・資産・収支概要・予算・固定費・初期設定・文書・1 年分のバックアップ）の仕様:  node tests/domain/ledger.test.mjs
// データはすべて架空。ほかの層（application・infrastructure・ui）は読まない
import { spec } from "../lib/spec.mjs";
import * as tx from "../../public/domain/ledger/transaction.js";
import * as cf from "../../public/domain/ledger/cashflow.js";
import * as bu from "../../public/domain/ledger/budget.js";
import * as su from "../../public/domain/ledger/setupCheck.js";
import * as fs from "../../public/domain/ledger/firstSteps.js";
import * as na from "../../public/domain/ledger/nationalAverage.js";
import * as as from "../../public/domain/ledger/assets.js";
import { needsSetup, isLedger, sameLedger, newLedger, repairLedger } from "../../public/domain/ledger/document.js";
import { extractYear, hasYear, yearToArchive } from "../../public/domain/ledger/yearArchive.js";

const { describe, it, eq, done } = spec("domain/ledger");

const list = () => [
  { date: "2026-11-01", amount: 1200, deposit: 0, description: "V123456 SUPER  MARKET", label: "食費" },
  { date: "2026-11-03", amount: 800, deposit: 0, description: "super market", label: "食費" },
  { date: "2026-11-05", amount: 500, deposit: 0, description: "SUPER MARKET", label: "日用品" },
  { date: "2026-12-01", amount: 3000, deposit: 0, description: "ELECTRIC", label: "" },
];

/* ---------- 明細 ---------- */
describe("明細（transaction）", () => {
  const past = () => [
    { date: "2026-11-25", amount: 7358, deposit: 0, description: "PE ﾐﾄﾞﾘﾃﾞﾝｷ", label: "光熱費" },
    { date: "2026-11-23", amount: 1300, deposit: 0, description: "パソコン振込 ﾔﾏﾀﾞ ﾀﾛｳ", label: "その他" },
    { date: "2026-11-26", amount: 0, deposit: 70000, description: "振込　ﾔﾏﾀﾞ ﾀﾛｳ", label: "振替" },
    { date: "2026-11-20", amount: 0, deposit: 1000, description: "振込　ﾔﾏﾀﾞ ﾀﾛｳ", label: "その他" },
    { date: "2026-11-22", amount: 5000, deposit: 0, description: "V400004 MOBILE SUICA", label: "交通費" },
    { date: "2026-12-21", amount: 0, deposit: 55000, description: "カード　ATM180001", label: "振替" },
    { date: "2026-11-25", amount: 76000, deposit: 0, description: "パソコン振込 ｶ)ｻｸﾗｼﾖｳｼﾞ", label: "ローン" },
  ];
  const card = () => [{ date: "2026-11-25", amount: 270, deposit: 0, description: "V300001 MIDORI CLINIC", label: "医療費" }];
  const dup = () => [
    { date: "2026-11-26", amount: 1099, deposit: 0, description: "V400002 AMAZON CO JP", label: "食費", memo: "" },
    { date: "2026-11-26", amount: 1099, deposit: 0, description: "V400003 AMAZON CO JP", label: "食費", memo: "" },
    { date: "2026-11-20", amount: 8382.5, deposit: 0, description: "V400001 BISTRO SAMPLE", label: "外食費", memo: "" },
    { date: "2026-11-26", amount: 1099, deposit: 0, description: "V400002　ＡＭＡＺＯＮ．ＣＯ．ＪＰ", label: "", memo: "" },
    { date: "2026-11-20", amount: 16765, deposit: 0, description: "V400001　ビストロサンプル", label: "", memo: "" },
    { date: "2026-11-21", amount: 10510, deposit: 0, description: "PE ｻﾝﾌﾟﾙﾛ-ﾝ", label: "ローン", memo: "" },
    { date: "2026-11-25", amount: 10510, deposit: 0, description: "PE ｻﾝﾌﾟﾙﾛ-ﾝ", label: "ローン", memo: "" },
  ];
  const gone = () => [
    { date: "2026-12-01", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "喫茶" },
    { date: "2026-12-02", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "喫茶" },
    { date: "2026-11-01", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "外食費" },
    { date: "2026-12-03", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "" },
  ];
  const mine = () => [
    { date: "2026-12-01", amount: 500, deposit: 0, description: "V100001 CAFE A", label: "" },
    { date: "2026-12-02", amount: 600, deposit: 0, description: "V100002 cafe a", label: "" },
    { date: "2026-12-03", amount: 700, deposit: 0, description: "CAFE A", label: "食費" },
    { date: "2026-12-04", amount: 0, deposit: 700, description: "CAFE A", label: "" },
    { date: "2026-12-05", amount: 800, deposit: 0, description: "CAFE B", label: "" },
  ];

  describe("内容の表記ゆれ・推測のキー", () => {
    it("内容の表記ゆれをそろえる", () => eq(tx.normalizeDescription("V123456 super   market "), "SUPER MARKET"));
    it("空の内容は空の文字", () => eq([tx.normalizeDescription(undefined), tx.normalizeDescription(null), tx.labelKey("")], ["", "", ""]));
    it("カードと銀行の明細が同じキーになる", () => eq(tx.labelKey("V400005　ＡＭＡＺＯＮ．ＣＯ．ＪＰ"), tx.labelKey("V400006 AMAZON CO JP")));
    it("末尾の支払い方法は無視", () => eq(tx.labelKey("V500001　さくら薬局駅前店／ｉＤ"), "さくら薬局駅前店"));
    it("カードの番号は先頭の V と 6 桁だけ（全角も読む）", () => eq([tx.cardRef("V123456 SHOP"), tx.cardRef("Ｖ１２３４５６ SHOP"), tx.cardRef("SHOP V123456"), tx.cardRef("")], ["123456", "123456", "", ""]));
  });

  describe("ラベルの推測（guessLabel）", () => {
    it("材料を 1 回だけ作る labelGuesser は、1 件ずつの guessLabel と同じ答え", () => {
      const l = past(), qs = [{ description: "PE ミドリデンキ", amount: 9000 }, { description: "カード ATM190001", deposit: 30000 }, { description: "V111111 MOBILE SUICA APPLE", amount: 3000 }, "UNKNOWN", ""];
      const guess = tx.labelGuesser(l);
      eq(qs.map(guess), qs.map(q => tx.guessLabel(l, q)));
    });
    it("推測する明細そのものは、材料に数えない", () => {
      const l = [{ date: "2026-12-01", amount: 100, description: "ONLY ONE", label: "食費" }];
      eq([tx.guessLabel(l, l[0]), tx.labelGuesser(l)(l[0])], ["", ""]);
    });
    it("ラベルは一番多いもの", () => eq(tx.guessLabel(list(), "Super Market"), "食費"));
    it("知らない内容は空", () => eq(tx.guessLabel(list(), "UNKNOWN"), ""));
    it("内容が空なら推測しない", () => eq(tx.guessLabel(list(), ""), ""));
    it("全角・半角の違いはそろえる", () => eq(tx.guessLabel(past(), { description: "PE ミドリデンキ", amount: 9000 }), "光熱費"));
    it("毎回変わる番号は無視", () => eq(tx.guessLabel(past(), { description: "カード ATM190001", deposit: 30000 }), "振替"));
    it("同数なら新しい日付のラベル", () => eq(tx.guessLabel(past(), { description: "振込 ﾔﾏﾀﾞ ﾀﾛｳ", deposit: 500 }), "振替"));
    it("先頭がよく似た内容からも推測", () => eq(tx.guessLabel(past(), { description: "V111111 MOBILE SUICA APPLE", amount: 3000 }), "交通費"));
    it("先頭が少し同じだけでは推測しない", () => eq(tx.guessLabel(past(), { description: "パソコン振込 ｶ)ﾎｼﾉｼﾖｳｶｲ", amount: 5292 }), ""));
    it("カードの番号と金額が同じ明細のラベルを使う", () => eq(tx.guessLabel(card(), { description: "V300001　みどりクリニック　自動精算機", amount: 270 }), "医療費"));
    it("出金と入金の向きが同じ明細を優先する", () => {
      const l = [{ date: "2026-12-01", amount: 100, deposit: 0, description: "SHOP X", label: "食費" }, { date: "2026-12-02", amount: 0, deposit: 100, description: "SHOP X", label: "返金" }];
      eq([tx.guessLabel(l, { description: "SHOP X", amount: 50 }), tx.guessLabel(l, { description: "SHOP X", deposit: 50 })], ["食費", "返金"]);
    });
    it("ラベルの一覧を渡すと、一覧に無いラベルは推測に使わない", () => { const g = gone(); eq([tx.guessLabel(g, "CAFE SAMPLE"), tx.guessLabel(g, "CAFE SAMPLE", ["外食費"]), tx.guessLabel(g, "CAFE SAMPLE", ["食費"])], ["喫茶", "外食費", ""]); });
  });

  describe("自動のラベル（autoLabel）・ラベルの反映（applyLabel）", () => {
    it("未分類に自動でラベル", () => { const un = [{ date: "2026-12-01", amount: 500, deposit: 0, description: "V111111 ＡＭＡＺＯＮ．ＣＯ．ＪＰ", label: "" }, ...card(), dup()[0]]; eq([tx.autoLabel(un), un[0].label], [1, "食費"]); });
    it("推測で付けたラベルを次の推測の材料にしない", () => {
      const chain = [
        { date: "2026-12-01", amount: 300, deposit: 0, description: "V111111 MIDORI", label: "医療費" },
        { date: "2026-12-01", amount: 300, deposit: 0, description: "V111111　みどり病院", label: "" },
        { date: "2026-12-05", amount: 500, deposit: 0, description: "V222222　みどり病院", label: "" },
      ];
      eq([tx.autoLabel(chain), chain.map(t => t.label)], [1, ["医療費", "医療費", ""]]);
    });
    it("自動のラベルも、一覧にあるラベルだけ付ける", () => { const g = gone(); eq([tx.autoLabel(g, ["外食費", "振替"]), g[3].label], [1, "外食費"]); });
    it("推測できなければ何も付けない", () => { const l = [{ date: "2026-12-01", amount: 1, description: "NEW SHOP", label: "" }]; eq([tx.autoLabel(l), l[0].label], [0, ""]); });
    it("ラベルを同じ内容の未分類の明細に反映（付いているもの・入金・別の内容は変えない）", () => { const m = mine(); eq([tx.applyLabel(m, m[0], "外食費"), m.map(t => t.label)], [1, ["外食費", "外食費", "食費", "", ""]]); });
    it("未分類に戻すときは他を変えない", () => { const m = mine(); tx.applyLabel(m, m[0], "外食費"); eq([tx.applyLabel(m, m[0], ""), m.map(t => t.label)], [0, ["", "外食費", "食費", "", ""]]); });
    it("内容の無い明細にラベルを付けても、ほかへは広げない", () => { const l = [{ date: "d", amount: 1, description: "", label: "" }, { date: "d", amount: 2, description: "", label: "" }]; eq([tx.applyLabel(l, l[0], "食費"), l.map(t => t.label)], [0, ["食費", ""]]); });
  });

  describe("ラベルの一覧と「振替」", () => {
    it("前の名前「計上済」は「振替」にそろえる（一覧に振替があれば重ねない）", () => {
      const old = { transactions: [{ label: "計上済" }, { label: "食費" }], labels: ["食費", "振替", "その他", "計上済"], budget: { items: [{ labels: ["計上済", "振替"] }, { labels: [] }] } };
      eq([tx.renameAlreadyCounted(old), old.transactions.map(t => t.label), old.labels, old.budget.items.map(it => it.labels), tx.renameAlreadyCounted(old)],
        [true, ["振替", "食費"], ["食費", "振替", "その他"], [["振替"], []], false]);
    });
    it("一覧に振替が無ければ、計上済の場所を振替にする", () => { const old2 = { transactions: [], labels: ["食費", "計上済"], budget: { items: [] } }; tx.renameAlreadyCounted(old2); eq(old2.labels, ["食費", "振替"]); });
    it("予算が無い家計簿でも、計上済をそろえられる", () => { const d = { transactions: [{ label: "計上済" }], labels: [] }; eq([tx.renameAlreadyCounted(d), d.transactions[0].label], [true, "振替"]); });
    it("明細で選べるラベルは一覧と「振替」", () => eq([tx.labelChoices(["食費"]), tx.labelChoices(["食費", "振替", "その他"])], [["食費", "振替"], ["食費", "振替", "その他"]]));
  });

  describe("重複（sameTransaction・isDuplicate・findDuplicates・dropAdjacentDuplicates）", () => {
    it("同じ日・同じ金額でもカードの番号が違えば別の買い物", () => { const d = dup(); eq(tx.sameTransaction(d[0], d[1]), false); });
    it("カードの明細と銀行の明細の二重を見つける（番号が同じなら半分の金額も）", () => eq(
      tx.findDuplicates(dup()).map(p => [p.keep.description, p.drop.description]),
      [["V400002 AMAZON CO JP", "V400002　ＡＭＡＺＯＮ．ＣＯ．ＪＰ"], ["V400001 BISTRO SAMPLE", "V400001　ビストロサンプル"]]));
    it("番号の無い明細は「折半」のメモがあれば半分の金額でも同じ", () => {
      const a = { date: "2026-12-01", amount: 1000, deposit: 0, description: "GAS" };
      eq([tx.sameTransaction(a, { ...a, amount: 500 }), tx.sameTransaction(a, { ...a, amount: 500, memo: "折半" })], [false, true]);
    });
    it("日付が違えば、同じ内容・同じ金額でも二重にしない。同じ日の 3 件目も、残した 1 件目の二重", () => {
      const a = { date: "2026-12-01", amount: 500, description: "SHOP" }, b = { ...a, date: "2026-12-02" }, c = { ...a }, d = { ...a };
      eq(tx.findDuplicates([a, b, c, d]).map(p => [p.keep, p.drop]), [[a, c], [a, d]]);
    });
    it("明細が無ければ二重も無い", () => eq([tx.findDuplicates([]), tx.isDuplicate([], { date: "d", amount: 1 })], [[], false]));
    it("重複（表記ゆれも同じとみなす）", () => eq(tx.isDuplicate(list(), { date: "2026-11-03", amount: 800, deposit: 0, description: "SUPER MARKET" }), true));
    it("金額が違えば重複ではない", () => eq(tx.isDuplicate(list(), { date: "2026-11-03", amount: 801, description: "SUPER MARKET" }), false));
    const a = { date: "2026-11-03", amount: 800, deposit: 0, description: "SUPER MARKET", balance: null };
    const o = { ...a, amount: 500, description: "OTHER" };
    const r = () => { const x1 = { ...a, amount: 100, description: "X1" }, x2 = { ...a, amount: 200, description: "X2" }; return tx.dropAdjacentDuplicates([a, { ...a, description: "super  market" }, x1, x2, { ...a }]); };
    it("続けて同じ明細は除く（表記ゆれも同じ）", () => eq([r().kept.length, r().dropped.length], [4, 1]));
    it("3 件以上離れた同じ明細は残す", () => eq(r().kept.map(x => x.amount), [800, 100, 200, 800]));
    it("1 件はさんだ前後が同じなら後ろを除く（ラベル・残高は見ない）", () => { const g = tx.dropAdjacentDuplicates([{ ...a, balance: 10000, label: "食費" }, { ...o, balance: 9500 }, { ...a, balance: 8700, label: "" }]); eq([g.kept.map(x => x.amount), g.dropped.length], [[800, 500], 1]); });
    it("日が違えば残す", () => eq(tx.dropAdjacentDuplicates([a, o, { ...a, date: "2026-11-04" }]).kept.length, 3));
    it("続けて同じなら残高が違っても除く・金額が違えば残す", () => { const c = tx.dropAdjacentDuplicates([{ ...a, balance: 10000 }, { ...a, balance: 9200 }, { ...a, amount: 801 }]); eq([c.kept.length, c.dropped.length], [2, 1]); });
    it("空の取り込みは空", () => eq(tx.dropAdjacentDuplicates([]), { kept: [], dropped: [] }));
  });

  describe("集計（labelTotals・transactionMonths）", () => {
    it("ラベル別の合計（空は未分類）", () => eq(tx.labelTotals(list()), { "食費": 2000, "日用品": 500, "未分類": 3000 }));
    it("明細のある月（新しい順）", () => eq(tx.transactionMonths(list()), ["2026-12", "2026-11"]));
    it("明細が無ければ合計も月も空", () => eq([tx.labelTotals([]), tx.transactionMonths([])], [{}, []]));
    it("未分類の名前は「未分類」", () => eq(tx.UNLABELED, "未分類"));
  });

  describe("明細を足す（newTransaction）", () => {
    it("決めていない欄は空の値で作る", () => eq(tx.newTransaction("t1", { date: "2026-12-01" }), { id: "t1", date: "2026-12-01", amount: 0, deposit: 0, description: "", balance: null, memo: "", label: "" }));
    it("式があれば式も持つ・資産が無ければ振替の相手も持たない", () => eq([tx.newTransaction("t", { date: "d", formulas: { amount: "=1+1" } }).formulas, "transfer" in tx.newTransaction("t", { date: "d", transfer: "w" })], [{ amount: "=1+1" }, false]));
  });
});

/* ---------- 資産と振替 ---------- */
describe("資産と振替（assets）", () => {
  const A = { id: "a", name: "銀行", balance: 100000, asOf: "2026-11-30" }, W = { id: "w", name: "現金", asOf: "" }, C = { id: "c", name: "カード" };
  const T = (date, amount, deposit, o) => ({ id: date + amount, date, amount, deposit, description: "x", label: "", ...o });
  const L = () => [T("2026-11-30", 999, 0, { asset: "a" }), T("2026-12-01", 10000, 0, { asset: "a", transfer: "w" }), T("2026-12-02", 800, 0, { asset: "w", label: "食費" }),
    T("2026-12-03", 3000, 0, { asset: "c", label: "食費" }), T("2026-12-10", 3000, 0, { asset: "a", transfer: "c" }), T("2026-12-11", 0, 500, { asset: "w", transfer: "a" }), T("2026-12-20", 7, 0, {}), T("2027-01-05", 1, 0, { asset: "w" })];
  const bal = until => { const l = L(); return [A, W, C].map(x => as.assetBalance(x, l, until)); };
  const Bk = { id: "b2", name: "みずほ", kind: "bank" };
  const leg = T("2026-12-03", 0, 10000, { asset: "w", description: "ATM" });

  describe("資産の種類", () => {
    it("資産の種類: 名前から推測し、決めた種類を優先する", () => eq([...["現金", "三井住友銀行", "楽天カード", "PayPay", "PayPay銀行", "へそくり"].map(name => as.kindOf({ name })), as.kindOf(Bk)], ["cash", "bank", "card", "emoney", "bank", "other", "bank"]));
    it("貯金・投資の名前は貯金・投資、名前が無ければその他", () => eq([as.guessKind("SBI証券"), as.guessKind("つみたてNISA"), as.guessKind(""), as.guessKind(undefined)], ["saving", "saving", "other", "other"]));
    it("現金と銀行口座は 1 件ずつ要る（名前が空なら数えない）", () => eq([as.missingKinds(undefined), as.missingKinds([W, Bk]), as.missingKinds([{ ...W, kind: "cash", name: " " }, Bk]), as.isLastRequired([W, Bk], W), as.isLastRequired([W, Bk, A], Bk), as.isLastRequired([C], C)], [["cash", "bank"], [], ["cash"], true, false, false]));
    it("種類を書いておく: 名前で決まる種類だけ。書いてあれば何もしない", () => eq([as.settledKind({ name: "みずほ銀行" }), as.settledKind({ name: "新しい資産" }), as.settledKind(Bk), as.settledKind({ name: "現金", kind: "x" })], ["bank", "", "", "cash"]));
    it("種類を固定する資産は、一番上の現金と一番上の銀行口座だけ", () => { const B2 = { id: "b2", name: "りそな", kind: "bank" }; eq([as.fixedKind([W, Bk, B2], W), as.fixedKind([W, Bk, B2], Bk), as.fixedKind([W, Bk, B2], B2), as.fixedKind([B2, W, Bk], B2), as.fixedKind([B2, W, Bk], Bk), as.fixedKind([W, Bk, C], C)], [true, true, false, true, false, false]); });
    it("最後の 1 件: 名前の無い同じ種類の資産は数えない（足りない種類と同じ数え方）", () => eq([as.isLastRequired([W, Bk, { id: "e", name: "", kind: "bank" }], Bk), as.isLastRequired([W, Bk, { id: "e", name: "りそな", kind: "bank" }], Bk)], [true, false]));
    it("新しい資産は名前「新しい資産」と基準日だけで作る", () => eq(as.newAsset("n1", "2026-12-31"), { id: "n1", name: "新しい資産", asOf: "2026-12-31" }));
  });

  describe("収支の項目の口座・使っている数", () => {
    it("収支の項目の口座: 選んだ資産が先、無ければ同じ名前の資産", () => eq([as.rowAsset({ asset: "x", account: "銀行" }, [A]), as.rowAsset({ account: "銀行" }, [A]), as.rowAsset({ account: "ほか" }, [A]), as.rowAsset({}, [{ id: "n" }])], ["x", "a", "", ""]));
    it("どこから・どこへは、資産が 2 件そろってから", () => eq([undefined, [], [A], [A, W]].map(as.canRoute), [false, false, false, true]));
    it("使っている数は、明細（振替の相手も）と収支の項目（文字で入れた口座も）", () => {
      const doc = { assets: [A, W], transactions: L(), overview: { incomes: [{ account: "銀行" }], expenses: [{ asset: "a" }, { asset: "w" }] } };
      eq([as.assetUses(doc, "a"), as.assetUses(doc, "c")], [{ tx: 4, rows: 2 }, { tx: 2, rows: 0 }]);
    });
  });

  describe("残高", () => {
    it("資産: 基準日の翌日から数え、振替は両方を動かす。入金の振替は相手から出る", () => eq(bal("2026-12-31"), [86500, 9700, 0]));
    it("資産: 先の日付の明細は数えない", () => eq(bal("2026-12-03"), [90000, 9200, -3000]));
    it("資産: 振替は合計を変えない", () => eq(bal("2026-12-31").reduce((x, y) => x + y), 100000 - 800 - 3000));
    it("基準日が空なら、残高 0 から入れた明細をすべて数える", () => eq(as.assetBalance({ id: "w" }, [T("2020-01-01", 100, 0, { asset: "w" }), T("2020-01-02", 0, 50, { asset: "w" })], "2099-12-31"), -50));
    it("お金が出ていく明細か（出金と入金が同じなら出ていくほう）", () => eq([as.isOutgoing({ amount: 100, deposit: 0 }), as.isOutgoing({ amount: 0, deposit: 100 }), as.isOutgoing({})], [true, false, true]));
    it("振替か（相手の資産があるか）", () => eq([as.isTransfer({ transfer: "w" }), as.isTransfer({ transfer: "" }), as.isTransfer({})], [true, false, false]));
  });

  describe("振替", () => {
    it("振替: ラベル別の合計に入らない", () => eq(tx.labelTotals(L()), { "未分類": 1007, "食費": 3800 }));
    it("振替: 予算の実績に入らない", () => eq(bu.budgetReport({ pattern: "normal", items: [{ name: "食費", normal: 1, labels: ["食費"] }] }, L(), "2026-12", ["食費"]).actT, 3800));
    it("振替: 相手側の口座の明細は、もう入っているとみなす（3 日まで・違う口座や違う額は別）", () => { const l = L(); eq([tx.isDuplicate(l, leg), tx.isDuplicate(l, { ...leg, date: "2026-12-05" }), tx.isDuplicate(l, { ...leg, asset: "c" }), tx.isDuplicate(l, { ...leg, deposit: 9999 }), tx.isDuplicate(l, { ...leg, asset: undefined })], [true, false, false, false, false]); });
    it("振替: 相手側も同じ振替なら、もう入っているとみなす", () => { const l = L(); eq([tx.isDuplicate(l, { ...leg, transfer: "a" }), tx.isDuplicate(l, { ...leg, transfer: "c" })], [true, false]); });
    it("同じ額の振替が続いても、相手側はどれも取り込まない", () => {
      const t = d => ({ ...L()[0], date: d, amount: 50000, deposit: 0, asset: "a", transfer: "b", description: "振込" }), p = d => ({ date: d, amount: 0, deposit: 50000, description: "入金", asset: "b" });
      eq([tx.importDuplicates([t("2026-05-01"), t("2026-05-03")], [p("2026-05-03"), p("2026-05-05")]).size, tx.importDuplicates([t("2026-05-01")], [p("2026-05-03"), p("2026-05-01")]).size], [2, 1]);
    });
    it("まとめて取り込むとき、振替 1 件の相手側は日付の近い 1 件だけ（同じ額のほかの入金は別）", () => { const sale = { ...leg, date: "2026-12-04", description: "フリマ売上" }, near = { ...leg, date: "2026-12-01" }; eq([[...tx.importDuplicates(L(), [sale, near])], [...tx.importDuplicates([...L(), sale], [near, { ...sale }])].length], [[near], 2]); });
    it("振替: もう入っている相手側の明細を見つける", () => { const src = T("2026-12-04", 10000, 0, { asset: "a" }); eq([as.findOtherLeg([src, leg], src, "w") === leg, as.findOtherLeg([src, leg], src, "c"), as.findOtherLeg([leg, src], leg, "a") === src], [true, null, true]); });
    it("相手側の明細が 2 件あれば、日付の近いほう", () => {
      const src = T("2026-12-04", 10000, 0, { asset: "a" }), far = { ...leg, id: "far", date: "2026-12-01" }, near = { ...leg, id: "near", date: "2026-12-05" };
      eq(as.findOtherLeg([src, far, near], src, "w").id, "near");
    });
    it("別の口座の同じ明細は、二重とみなさない", () => eq([tx.sameTransaction({ ...leg }, { ...leg, asset: "a" }), tx.sameTransaction(leg, { ...leg, asset: undefined })], [false, true]));
    it("振替には自動でラベルを付けない", () => { const g = [T("2026-12-01", 5, 0, { asset: "a", transfer: "w" }), T("2026-12-01", 6, 0, {}), T("2026-12-01", 7, 0, { label: "食費" })]; tx.autoLabel(g); eq(g.map(t => t.label), ["", "食費", "食費"]); });
    it("明細を足す: 資産が無ければ欄も作らない", () => eq([tx.newTransaction("1", { date: "d" }), tx.newTransaction("1", { date: "d", asset: "a", transfer: "w" })].map(t => [t.asset, t.transfer, "asset" in t]), [[undefined, undefined, false], ["a", "w", true]]));
    it("1 年分のバックアップでも、資産の残高は変わらない", () => {
      const y = extractYear({ transactions: L(), assets: [A, W], overview: { incomes: [], expenses: [] }, fixed: { months: [], items: [] }, salary: { rows: [] }, tax: { years: {} } }, 2027);
      eq(y.assets.map(x => [x.balance, x.asOf, as.assetBalance(x, y.transactions, "2027-12-31")]), [[86500, "2026-12-31", 86500], [9700, "2026-12-31", 9699]]);
    });
  });
});

/* ---------- 収支概要 ---------- */
describe("収支概要（cashflow）", () => {
  const O = () => ({ year: 2026, incomes: [{ name: "給与", values: { "2026-01-27": 300000 } }, { name: "ボーナス", values: { "2026-02-10": 100000 } }],
    expenses: [{ name: "家賃", budget: 80000, values: { "2026-01-27": 80000, "2026-02-10": 5000 } }] });
  const pm = (y, m, d, set) => { const p = cf.currentPeriod(new Date(y, m - 1, d), set); return [p.y, p.m]; };
  const set = { payday: 25, lastDebit: 5 }, same = { payday: 1, lastDebit: 28 }, ends = { payday: 31, lastDebit: 30 };

  describe("月の収支", () => {
    it("1月期は 1/27 と 2/10 の合計", () => eq(cf.summarizeCashflow(O()).months[0], { m: 1, inc: 400000, exp: 85000, diff: 315000 }));
    it("予算の合計", () => eq(cf.summarizeCashflow(O()).budgetExp, 80000));
    it("12 か月と 24 の欄。数字でない金額は 0 と数える", () => {
      const s = cf.summarizeCashflow({ year: 2026, incomes: [{ values: { "2026-03-27": "1000", "2026-04-10": "x" } }], expenses: [] });
      eq([s.months.length, s.perDate.length, s.months[2].inc], [12, 24, 1000]);
    });
  });

  describe("月の区切り（給料日と固定費最終引き落とし日）", () => {
    it("最終引き落とし日（10日）まではその月、過ぎたら次の月", () => eq([pm(2027, 1, 10), pm(2027, 1, 11), pm(2027, 1, 27), pm(2026, 12, 25)], [[2026, 12], [2027, 1], [2027, 1], [2026, 12]]));
    it("決めた日で切り替わる", () => eq([pm(2027, 1, 5, set), pm(2027, 1, 6, set)], [[2026, 12], [2027, 1]]));
    it("引き落としが同じ月のうちに終わるとき", () => eq([cf.periodOf(same, "2026-12"), pm(2026, 12, 28, same), pm(2026, 12, 29, same)], [{ start: "2026-12-01", end: "2026-12-28" }, [2026, 12], [2027, 1]]));
    it("無い日は月末にする", () => eq(cf.periodOf(ends, "2027-01"), { start: "2027-01-31", end: "2027-02-28" }));
    it("決めていない・おかしい値なら 27日と翌月10日", () => eq([cf.periodOf({}, "2026-12"), cf.periodOf({ payday: 0, lastDebit: "x" }, "2026-12").start], [{ start: "2026-12-27", end: "2027-01-10" }, "2026-12-27"]));
    it("ふだんの日は、決めていなければ 27日・10日（1〜31 以外は使わない）", () => eq([cf.usualDay({}, "payday"), cf.usualDay({}, "lastDebit"), cf.usualDay({ payday: 32 }, "payday"), cf.usualDay({ payday: 20 }, "payday")], [27, 10, 27, 20]));
    it("別の年なら今の月は無い", () => eq([cf.currentPeriodMonth(new Date(2027, 0, 5), 2026), cf.currentPeriodMonth(new Date(2027, 0, 5), 2027)], [12, null]));
    it("欄の名前から実際の日付", () => eq([cf.slotDate(set, "2026-12-27"), cf.slotDate(set, "2027-01-10"), cf.slotDate(same, "2027-01-10")], ["2026-12-25", "2027-01-05", "2026-12-28"]));
  });

  describe("月ごとに日を変える（setDay・setAllDays・dayFor）", () => {
    const each = (...steps) => { const e = { payday: 27, lastDebit: 10 }; steps.forEach(s => s(e)); return e; };
    const s12 = e => cf.setDay(e, "lastDebit", "2026-12", 12);
    it("引き落とし日は、その月だけ変わる", () => { const e = each(s12); eq([cf.periodOf(e, "2026-12").end, cf.periodOf(e, "2026-11").end, pm(2027, 1, 12, e), pm(2027, 1, 13, e)], ["2027-01-12", "2026-12-10", [2026, 12], [2027, 1]]); });
    it("ふだんの日に戻すと、変えていない月になる", () => eq(each(s12, e => cf.setDay(e, "lastDebit", "2026-12", 10)).lastDebits, {}));
    it("すべての月をそろえる", () => { const e = each(s12, e => cf.setDay(e, "lastDebit", "2026-12", 10), e => cf.setDay(e, "lastDebit", "2026-11", 5), e => cf.setAllDays(e, "lastDebit", 8)); eq([cf.dayFor(e, "lastDebit", "2026-11"), cf.dayFor(e, "lastDebit", "2027-03")], [8, 8]); });
    const pays = (...steps) => { const p = {}; steps.forEach(([ym, d]) => cf.setDay(p, "payday", ym, d)); return p; };
    const pd = p => ["2026-11", "2026-12", "2027-01", "2027-06"].map(k => cf.dayFor(p, "payday", k));
    const S1 = ["2026-12", 25], S2 = ["2027-06", 20], S3 = ["2027-01", 15], S4 = ["2027-01", 25], S5 = ["2026-12", 27];
    it("給料日は、変えた月から先すべてに効き、前の月は変わらない", () => { const p = pays(S1); eq([pd(p), cf.slotDate(p, "2027-01-27")], [[27, 25, 25, 25], "2027-01-25"]); });
    it("先の月でもう一度変えられる", () => eq(pd(pays(S1, S2)), [27, 25, 25, 20]));
    it("前の月で変えると、先の月で決めた日もそろう", () => { const p = pays(S1, S2, S3); eq([pd(p), p.paydays], [[27, 25, 15, 15], { "2026-12": 25, "2027-01": 15 }]); });
    it("前の月と同じ日に戻すと、変え目が消える", () => eq(pays(S1, S2, S3, S4).paydays, { "2026-12": 25 }));
    it("ふだんの日に戻す", () => { const p = pays(S1, S2, S3, S4, S5); eq([pd(p), p.paydays], [[27, 27, 27, 27], {}]); });
  });

  describe("収入の行", () => {
    it("無い収入の行は作る", () => { const o = O(); let made = 0; const row = cf.incomeRowNamed(o, "立替金精算", () => { made++; return "in9"; }); eq([made, row.id, o.incomes.length], [1, "in9", 3]); });
    it("ある行はそのまま", () => eq(cf.incomeRowNamed(O(), "給与", () => { throw new Error("作らない"); }).name, "給与"));
    it("新しい収入・支出の行", () => eq([cf.newIncome("i1"), cf.newExpense("e1")], [{ id: "i1", name: "新しい収入", account: "", values: {} }, { id: "e1", group: "", name: "新しい支出", budget: null, values: {} }]));
  });

  describe("前月をコピー", () => {
    const CP = () => ({ incomes: [{ id: "i1", name: "給与", values: { "2026-02-27": 300000, "2026-03-27": 310000 } }],
      expenses: [{ id: "e1", name: "家賃", values: { "2026-02-27": 80000, "2026-03-10": 5000, formulas: { "2026-03-10": "=2000+3000" } } },
        { id: "e2", name: "スマホ", values: { "2026-02-27": 0, "2026-03-27": "" } }, { id: "e3", name: "空", values: {} }] });
    it("月の欄は給料日の欄と翌月の引き落とし日の欄（12月は翌年 1月）", () => eq([cf.slotsOf("2026-03"), cf.slotsOf("2026-12")], [["2026-03-27", "2026-04-10"], ["2026-12-27", "2027-01-10"]]));
    it("写す計画: 空いている欄だけ（入っている 3月の給与は写さない。0 は金額として写す）", () => eq(cf.prevMonthCopies(CP(), "2026-03").map(c => [c[0].id, c[1], c[2]]),
      [["e1", "2026-02-27", "2026-03-27"], ["e1", "2026-03-10", "2026-04-10"], ["e2", "2026-02-27", "2026-03-27"]]));
    it("写した欄の数", () => eq(cf.copyPrevMonth(CP(), "2026-03"), 3));
    it("金額と式を写し、入っていた金額はそのまま", () => { const c = CP(); cf.copyPrevMonth(c, "2026-03"); eq([c.incomes[0].values["2026-03-27"], c.expenses[0].values["2026-03-27"], c.expenses[0].values["2026-04-10"], c.expenses[0].values.formulas, c.expenses[1].values["2026-03-27"]],
      [310000, 80000, 5000, { "2026-03-10": "=2000+3000", "2026-04-10": "=2000+3000" }, 0]); });
    it("2 回目は写すものが無い", () => { const c = CP(); cf.copyPrevMonth(c, "2026-03"); eq(cf.copyPrevMonth(c, "2026-03"), 0); });
    it("1月は前の年の 12月から写す", () => { const JAN = { incomes: [{ id: "i1", values: { "2026-12-27": 1, "2027-01-10": 2 } }], expenses: [] }; eq([cf.copyPrevMonth(JAN, "2027-01"), JAN.incomes[0].values["2027-01-27"], JAN.incomes[0].values["2027-02-10"]], [2, 1, 2]); });
  });
});

/* ---------- 予算 ---------- */
describe("予算（budget・nationalAverage）", () => {
  const B = () => ({ pattern: "normal", items: [{ name: "食費", normal: 3000, saving: 2000, labels: ["食費"] }, { name: "雑費", normal: 1000, saving: 500, labels: [] }] });
  const NB = () => { let nn = 0; const d = { labels: ["食費", "その他", "振替"], budget: { pattern: "normal", items: [] } }; na.fillAverageBudget(d, () => "b" + ++nn); return d; };

  describe("全国平均", () => {
    it("全国平均の予算を入れる（ラベルは「その他」の前に足す）", () => { let nn = 0; const d = { labels: ["食費", "その他", "振替"], budget: { pattern: "normal", items: [] } }; eq([na.fillAverageBudget(d, () => "b" + ++nn), d.budget.items.length, d.labels[0], d.labels.slice(-2)], [true, 10, "食費", ["その他", "振替"]]); });
    it("項目があれば入れない", () => eq(na.fillAverageBudget(NB(), () => "x"), false));
    it("「その他」が無ければラベルは最後に足す", () => { const d = { labels: ["食費"], budget: { items: [] } }; na.fillAverageBudget(d, () => "x"); eq([d.labels[0], d.labels.at(-1), d.budget.household], ["食費", "その他", "all"]); });
    it("10 費目の合計が消費支出と合う", () => { const d = NB(); eq([["all", 259880], ["single", 173042], ["family", 314001]].map(h => { na.changeHousehold(d.budget, h[0]);
      return Math.abs(d.budget.items.reduce((a, i) => a + i.normal, 0) - h[1]) <= 2; }), [true, true, true]); });
    const living = () => { const d = NB(); na.changeHousehold(d.budget, "single"); const lv = d.budget.items.filter(i => ["housing", "medical", "education"].indexOf(i.avg) < 0); return { d, lv, tot: k => lv.reduce((a, i) => a + bu.planOf(i, k), 0) }; };
    it("超節約は単身の生活扶助 77,240円とほぼ同じ（3% 以内）で、節約より少ない", () => { const { tot } = living(); eq([Math.abs(tot("super") / 77240 - 1) < 0.03, tot("super") < tot("saving"), tot("saving") < tot("normal")], [true, true, true]); });
    it("住居・医療・教育は減らさない", () => { const { d, lv } = living(); eq(d.budget.items.filter(i => lv.indexOf(i) < 0).every(i => bu.planOf(i, "super") === i.normal), true); });
    it("世帯を変えても、自分で直した額は変えない", () => { const d = NB(); d.budget.items[0].normal = 12345; na.changeHousehold(d.budget, "single"); eq([d.budget.items[0].normal, d.budget.items[1].normal], [12345, 21667]); });
    it("前の版が入れた平均額の写しだけ消す", () => { const OB = { items: [{ avg: "food", normal: 80000, saving: 77394, super: 77394 }, { avg: "housing", normal: 1, saving: 5, super: 19824 }] };
      eq([na.dropCopiedAverages(OB), OB.items, na.dropCopiedAverages(OB)], [true, [{ avg: "food", normal: 80000 }, { avg: "housing", normal: 1, saving: 5, super: 19824 }], false]); });
    it("自分で足した項目に平均は無い", () => eq(na.averageOf(NB().budget, { name: "雑費" }), null));
    it("知らない世帯なら、すべての世帯の平均", () => eq(na.averageOf({ household: "x" }, { avg: "food" }), 77394));
    it("どの費目か分からない項目の率は 1、率の一覧は 10 費目", () => eq([na.rateOf({ name: "謎" }, "super"), na.rateOf({ avg: "leisure" }, "super"), na.RATES.length], [1, 0.2, 10]));
  });

  describe("パターンごとの予算（planOf）", () => {
    it("手で入れた額を優先・0 も有効・ラベルから費目が分かれば率を使う・分からなければ減らさない", () => eq([bu.planOf({ normal: 1000, saving: 700, labels: ["食費"] }, "saving"), bu.planOf({ normal: 1000, super: 0 }, "super"), bu.planOf({ normal: 10000, labels: ["外食費"] }, "super"), bu.planOf({ normal: 12345, labels: ["謎"] }, "super")], [700, 0, 7000, 12345]));
    it("足した項目の率も名前から", () => eq(bu.planOf({ name: "外食費", normal: 10000, labels: [] }, "super"), 7000));
    it("率を掛けた額は 100円未満を四捨五入する", () => eq([bu.derivedPlan({ normal: 12345, labels: ["食費"] }, "super"), bu.derivedPlan({ normal: 12345, labels: ["食費"] }, "saving")], [8600, 10500]));
    it("手で入れた節約・超節約の額を消すと、通常からの計算に戻る", () => { const b = B(); bu.resetDerived(b); eq([b.items[0].saving, bu.planOf(b.items[0], "saving")], [undefined, 2600]); });
    it("新しい予算の項目は 0 円・ラベルなし", () => eq(bu.newBudgetItem("b1"), { id: "b1", name: "新しい項目", normal: 0, labels: [] }));
  });

  describe("予算と実績（budgetReport）", () => {
    const rep = () => bu.budgetReport(B(), list(), "2026-11");
    it("予算と実績", () => eq(rep().rows.map(r => [r.plan, r.actual, r.has]), [[3000, 2000, true], [1000, 0, false]]));
    it("紐づかないラベル", () => eq(rep().unmapped, [["日用品", 500]]));
    it("パターンの合計", () => { const r = rep(); eq([r.sumP("normal"), r.sumP("saving")], [4000, 2500]); });
    it("紐づく項目だけの合計", () => { const r = rep(); eq([r.planT, r.actT], [3000, 2000]); });
    it("足した項目は同じ名前のラベルに結びつく（ほかの項目が使っているラベル・無いラベルには結びつかない）", () => {
      const LB = { pattern: "normal", items: [{ name: "食費", normal: 1, labels: ["食費"] }, { name: "日用品", normal: 1, labels: [] }, { name: "日用品", normal: 1 }, { name: "食費", normal: 1, labels: [] }, { name: "家賃", normal: 1, labels: [] }] };
      eq(bu.budgetReport(LB, list(), "2026-11", ["食費", "日用品"]).rows.map(r => r.labels), [["食費"], ["日用品"], [], [], []]);
    });
    it("「振替」のラベルは紐づかないラベルに出さない", () => eq(bu.budgetReport({ pattern: "normal", items: [] }, [{ date: "2026-11-01", amount: 5, label: "振替" }], "2026-11").unmapped, []));
  });
});

/* ---------- 初期設定で、次の段へ進む前にそろえること ---------- */
describe("初期設定の段（setupCheck）", () => {
  const Y = 2027, YM = "2027-01"; // 日付を渡して、今日の日付で結果が変わらないようにする
  const call = (k, d) => k === "insurance" ? su.SETUP_NEEDS[k](d, YM) : k === "resident" ? su.SETUP_NEEDS[k](d, Y) : su.SETUP_NEEDS[k](d);
  const doc = () => ({ assets: [{ id: "as1", name: "財布", kind: "cash" }, { id: "as2", name: "みずほ", kind: "bank" }],
    overview: { incomes: [{ id: "in1", name: "給与", asset: "as2" }], expenses: [{ id: "ex1", group: "生活", name: "食費", asset: "as1" }, { id: "ex2", group: "", name: "" }] },
    labels: ["食費", "振替"], budget: { pattern: "normal", items: [{ name: "食費", normal: 40000 }] },
    tax: { resident: [{ from: 2021 }, { from: 2024, pref: "東京都", city: "新宿区" }] },
    salary: { settings: { healthKind: "協会けんぽ", healthPref: "東京都", pensionRate: 9.15, employRate: 0.5 } } });
  const gaps = d => Object.keys(su.SETUP_NEEDS).map(k => call(k, d));
  const no = (f, k) => { const d = doc(); f(d); return call(k, d); };
  const rs = f => { const d = doc(); f(d); return su.SETUP_NEEDS.resident(d, 2026); };
  const ins = f => no(f, "insurance");
  it("そろっていれば、どの段も進める", () => eq(gaps(doc()), ["", "", "", "", "", "", ""]));
  it("現金・銀行口座が無いと進めない", () => eq(no(d => { d.assets[1].name = ""; }, "assets").includes("「銀行口座」"), true));
  it("資産が無ければ、現金と銀行口座の両方を知らせる", () => eq(no(d => { d.assets = []; }, "assets"), "「現金」と「銀行口座」がまだありません。＋ のボタンで足すか、名前と種類を確かめてください。"));
  it("月の区切りは、決めなくても進める", () => eq(su.SETUP_NEEDS.days({}), ""));
  it("収入の項目が無いと進めない", () => eq(no(d => { d.overview.incomes[0].name = " "; }, "overview"), "収入の項目を 1 つ以上入れてください。"));
  it("収入の入る先を選んでいないと進めない", () => eq(no(d => { delete d.overview.incomes[0].asset; }, "overview"), "「給与」の入る先を選んでください。使わない項目は ✕ で消せます。"));
  it("消した資産を入る先にしていても進めない", () => eq(no(d => { d.overview.incomes[0].asset = "as9"; }, "overview"), "「給与」の入る先を選んでください。使わない項目は ✕ で消せます。"));
  it("入る先は、すべての収入で選ぶ（多いときは 3 件まで名前を出す）", () => eq(no(d => { d.overview.incomes.push(...["賞与", "副業", "家賃収入", "利子"].map((name, i) => ({ id: "in" + (i + 2), name }))); }, "overview"),
    "「賞与」「副業」「家賃収入」ほか 1 件の入る先を選んでください。使わない項目は ✕ で消せます。"));
  it("支払い元も、すべての支出で選ぶ（名前の無い行は数えない）", () => eq([no(d => { delete d.overview.expenses[0].asset; }, "overview"), no(d => { d.overview.expenses[1].name = "日用品"; }, "overview")],
    ["「食費」の支払い元を選んでください。使わない項目は ✕ で消せます。", "「日用品」の支払い元を選んでください。使わない項目は ✕ で消せます。"]));
  it("前に文字で入れた口座が資産にあれば、入る先として数える", () => eq(no(d => { delete d.overview.incomes[0].asset; d.overview.incomes[0].account = "みずほ"; }, "overview"), ""));
  it("支出の項目が無いと進めない", () => eq(no(d => { d.overview.expenses = []; }, "overview"), "支出の項目を 1 つ以上入れてください。"));
  it("「振替」だけでは、ラベルが無いのと同じ", () => eq(no(d => { d.labels = ["振替"]; }, "labels"), "ラベルを 1 つ以上足してください。"));
  it("住民税は、その年の設定で市区町村まで選んでいないと進めない", () => eq([rs(() => {}), rs(d => { d.tax.resident[1].city = ""; }), rs(d => { d.tax.resident[1].from = 2027; })],
    ["", "住民税の自治体を、都道府県と市区町村まで選んでください。", "住民税の自治体を、都道府県と市区町村まで選んでください。"]));
  it("社会保険: 種類を選んでいないと進めない（前の版の \"\" も、選び直してもらう）", () => eq([ins(d => { delete d.salary.settings.healthKind; }), ins(d => { d.salary.settings.healthKind = ""; })], Array(2).fill("健康保険の種類を選んでください。")));
  it("社会保険: 協会けんぽは支部を選ぶ", () => eq(ins(d => { d.salary.settings.healthPref = ""; }), "協会けんぽの支部（都道府県）を選んでください。"));
  it("社会保険: 手入力の種類は料率を入れる（共済・一覧に無い健保組合）", () => eq([ins(d => { d.salary.settings.healthKind = "共済組合・その他"; }), ins(d => { d.salary.settings = { healthKind: "健康保険組合", healthUnion: "" }; }), ins(d => { d.salary.settings = { healthKind: "共済組合・その他", healthRate: 4.6 }; })],
    ["健康保険料率を入れてください。", "健康保険料率を入れてください。", ""]));
  it("社会保険: 国民健康保険・国民年金は、料率が無くても進める", () => eq(ins(d => { d.salary.settings = { healthKind: "国民健康保険・国民年金" }; }), ""));
  it("社会保険: 組み込みの健保組合・船員保険は、料率を入れなくても進める", () => eq([ins(d => { d.salary.settings = { healthKind: "健康保険組合", healthUnion: "日立健康保険組合" }; }), ins(d => { d.salary.settings = { healthKind: "船員保険" }; })], ["", ""]));
  it("予算の額が 0 だけでは進めない", () => eq([no(d => { d.budget.items[0].normal = 0; }, "budget"), no(d => { d.budget.items = []; }, "budget")], Array(2).fill("予算の額を 1 つ以上入れてください。")));
});

/* ---------- はじめにやること ---------- */
describe("はじめにやること（firstSteps）", () => {
  const blank = () => ({ transactions: [], salary: { rows: [] }, overview: { incomes: [{ values: {} }], expenses: [{ values: { "2026-01-25": "" } }] } });
  const withTx = () => { const d = blank(); d.transactions.push({ date: "2026-01-02", amount: 500 }); return d; };
  it("はじめにやること: 空の家計簿は 4 つとも未済", () => { const r0 = fs.firstSteps(blank()); eq([r0.count, r0.allDone, r0.steps.map(s => s.id)], [0, false, ["tx", "label", "salary", "overview"]]); });
  it("はじめにやること: 明細があれば取り込みは済み、ラベルはまだ", () => eq(fs.firstSteps(withTx()).steps.map(s => s.ok), [true, false, false, false]));
  it("はじめにやること: ラベル・給与・収支の金額がそろえばすべて済み", () => {
    const d = withTx(); d.transactions.push({ date: "2026-01-03", amount: 800, label: "食費" }); d.salary.rows.push({ ym: "2026-01" }); d.overview.expenses[0].values["2026-01-25"] = 1200;
    const r1 = fs.firstSteps(d); eq([r1.count, r1.allDone], [4, true]);
  });
  it("はじめにやること: 収支の金額が 0 だけなら、まだ", () => { const z = blank(); z.overview.incomes[0].values["2026-01-25"] = 0; eq(fs.firstSteps(z).steps[3].ok, false); });
  it("はじめにやること: 収入の欄に金額があれば収支は済み", () => { const z = blank(); z.overview.incomes[0].values["2026-01-27"] = "300000"; eq(fs.firstSteps(z).steps[3].ok, true); });
  it("どの項目も、移る先のタブと説明を持つ", () => eq(fs.FIRST_STEPS.map(s => [s.tab, !!s.name, !!s.how]), [["tx", true, true], ["tx", true, true], ["salary", true, true], ["overview", true, true]]));
});

/* ---------- 家計簿の文書 ---------- */
describe("家計簿の文書（document）", () => {
  const led = (o = {}) => ({ labels: [], transactions: [], overview: { year: 2026, incomes: [], expenses: [] }, budget: { items: [] }, fixed: { months: [], items: [], refunds: {}, halfAdjust: {} }, salary: { settings: {}, rows: [] }, tax: { years: {}, resident: [] }, ref: {}, ...o });
  const y = n => led({ overview: { year: n, incomes: [], expenses: [] } });
  it("中身の足りない家計簿を補う: 収支の行の金額の欄を空で作り、住民税の設定が無ければ標準の税率の行（2023 年度までと 2024 年度から）を足す。足りていれば何もしない", () => {
    const d = led({ overview: { year: 2026, incomes: [{ id: "a" }], expenses: [{ id: "b", values: { "2026-01-27": 5 } }] } });
    const first = repairLedger(d, 2027);
    eq([first, d.overview.incomes[0].values, d.overview.expenses[0].values, d.tax.resident], [true, {}, { "2026-01-27": 5 }, [
      { from: 2000, designated: false, cityRate: 6, prefRate: 4, flatCity: 3500, flatPref: 1500 },
      { from: 2024, designated: false, cityRate: 6, prefRate: 4, flatCity: 3000, flatPref: 2000 }]]);
    eq(repairLedger(d, 2027), false);
  });
  it("前の雛形のままの支出の分類をラベルの名前にそろえる。無いラベルは「振替」の前に足す。手で変えた行・2 回目は変えない", () => {
    const e = (group, name) => ({ id: name, group, name, values: {} });
    const d = led({ labels: ["食費", "光熱費", "振替"], overview: { year: 2026, incomes: [], expenses: [e("水道光熱", "電気"), e("住居", "家賃・住宅ローン"), e("水道光熱", "灯油"), e("その他", "その他"), e("生活", "食費")] } });
    d.tax.resident = [{ from: 2024 }];
    eq([repairLedger(d, 2026), d.overview.expenses.map(r => r.group), d.labels], [true, ["光熱費", "住居費", "水道光熱", "その他", "食費"], ["食費", "光熱費", "住居費", "振替"]]);
    eq(repairLedger(d, 2026), false); // その他|その他 は名前が同じなので、毎回変えたことにはしない
    d.overview.expenses[4].group = "生活"; // 置き換えたあと、わざと前の分類に戻した行は、もう置き換えない
    eq([repairLedger(d, 2026), d.overview.expenses[4].group, d.migrations], [false, "生活", ["groups"]]);
  });
  it("初期設定: 空の家計簿だけで出す。使い始めていれば出さない", () => { const d = (setup, t = [], r = []) => needsSetup({ setup, transactions: t, salary: { rows: r } }); eq([d(true), d(undefined), d(true, [1]), d(true, [], [1])], [true, false, false, false]); });
  it("家計簿の形か", () => eq([isLedger(led()), isLedger({}), isLedger(null), isLedger([]), isLedger({ ...led(), transactions: {} })], [true, false, false, false, false]));
  it("見ている年だけが違えば、同じ家計簿（年を切り替えただけでバックアップを増やさない）", () => eq(sameLedger(y(2025), y(2026)), true));
  it("見ている年のほかが違えば、同じ家計簿ではない", () => eq(sameLedger(led(), led({ labels: ["食費"] })), false));
  it("新しい家計簿は、渡した日の年と月から始める", () => {
    const blank = led({ overview: { year: 0, incomes: [], expenses: [] }, fixed: { months: [], items: [], refunds: {}, halfAdjust: {} } });
    const d = newLedger(blank, new Date(2027, 2, 15));
    eq([d.overview.year, d.fixed.months, d.tax.years, blank.overview.year], [2027, ["2027-03"], { 2027: {} }, 0]);
  });
});

/* ---------- 年末の 1 年分のバックアップ ---------- */
describe("1 年分のバックアップ（yearArchive）", () => {
  const doc = () => ({
    transactions: [{ date: "2025-12-31", amount: 1 }, { date: "2026-01-01", amount: 2 }],
    overview: { year: 2026, incomes: [{ values: { "2025-12-27": 1, "2026-01-27": 2, "2027-01-10": 3, formulas: { "2026-01-27": "=1+1", "2025-12-27": "=1" } } }], expenses: [] },
    fixed: { startBalance: 100, months: ["2025-12", "2026-01", "2026-02"], items: [{ share: "half", values: { "2025-12": 10, "2026-01": 20, "2026-02": 30 } }], refunds: { "2026-02": 5 }, halfAdjust: {} },
    salary: { rows: [{ ym: "2025-12" }, { ym: "2026-12" }, { ym: "2027-01" }] },
    tax: { years: { 2025: {}, 2026: {}, 2027: {} } },
  });
  it("どの年を残すか", () => eq([yearToArchive(new Date(2026, 11, 31)), yearToArchive(new Date(2027, 0, 1))], [{ year: 2026, rewrite: true }, { year: 2026, rewrite: false }]));
  it("12月30日は、前の年を（無ければ）作る", () => eq(yearToArchive(new Date(2026, 11, 30)), { year: 2025, rewrite: false }));
  it("その年の記録があるか（明細・収支・固定費・給与のどれか）", () => eq([2024, 2025, 2026, 2027, 2028].map(y => hasYear(doc(), y)), [false, true, true, true, false]));
  it("空の家計簿には、どの年の記録も無い", () => eq(hasYear({}, 2026), false));
  it("1 年分には、その年の明細・金額・式・月だけ残る", () => {
    const y = extractYear(doc(), 2026);
    eq([y.transactions.map(t => t.date), y.overview.year, y.overview.incomes[0].values, y.fixed.months, y.fixed.refunds],
      [["2026-01-01"], 2026, { "2026-01-27": 2, "2027-01-10": 3, formulas: { "2026-01-27": "=1+1" } }, ["2026-01", "2026-02"], { "2026-02": 5 }]);
  });
  it("立て替えの残高は、その年の最初の月の残高から始める", () => eq(extractYear(doc(), 2026).fixed.startBalance, 100 + 20 / 2));
  it("給与・税金は、その年までの分をすべて残す", () => { const y = extractYear(doc(), 2026); eq([y.salary.rows.map(r => r.ym), Object.keys(y.tax.years)], [["2025-12", "2026-12"], ["2025", "2026"]]); });
  it("元の家計簿は変えない", () => { const d = doc(); extractYear(d, 2026); eq(d.transactions.length, 2); });
});

describe("収支概要: 支出を分類ごとにまとめる（収支タブの見せ方）", () => {
  const rows = () => [["住居", "家賃"], ["生活", "食費"], ["住居", "管理費"], ["", "雑費"], [" 生活 ", "日用品"]].map(([group, name], i) => ({ id: "e" + i, group, name, values: {} }));
  const view = list => cf.expenseGroups(list).map(g => [g.group, g.rows.map(r => r.name)]);
  it("分類は最初に出てきた順、同じ分類の中は家計簿の並び。前後の空白は同じ分類、分類なしは \"\" にまとまる", () =>
    eq(view(rows()), [["住居", ["家賃", "管理費"]], ["生活", ["食費", "日用品"]], ["", ["雑費"]]]));
  it("画面の並びの番号で動かし、落とした先の行の分類に入る。家計簿の並びも、まとまった並びにそろう", () => {
    // 画面の並び: 家賃・管理費・食費・日用品・雑費。家賃を 2 番目（食費の位置）へ → 食費の次に入る
    const list = rows(); eq(cf.moveGroupedExpense(list, 0, 2), true);
    eq([view(list), list.map(r => r.name), list.find(r => r.name === "家賃").group], [[["住居", ["管理費"]], ["生活", ["食費", "家賃", "日用品"]], ["", ["雑費"]]], ["管理費", "食費", "家賃", "日用品", "雑費"], "生活"]);
  });
  it("分類を見出しの並びの番号で動かすと、小分類もいっしょに動く。同じ位置・範囲の外では動かさない", () => {
    const list = rows(); eq(cf.moveExpenseGroup(list, 2, 0), true);
    eq([view(list), cf.moveExpenseGroup(list, 1, 1), cf.moveExpenseGroup(list, 0, 3)], [[["", ["雑費"]], ["住居", ["家賃", "管理費"]], ["生活", ["食費", "日用品"]]], false, false]);
  });
  it("同じ位置・範囲の外・整数でない番号では動かさない", () => {
    const list = rows(), before = list.map(r => r.name);
    eq([cf.moveGroupedExpense(list, 1, 1), cf.moveGroupedExpense(list, 0, 9), cf.moveGroupedExpense(list, -1, 0), cf.moveGroupedExpense(list, 0.5, 1), list.map(r => r.name)], [false, false, false, false, before]);
  });
  it("分類の名前を変えると、その分類の行がすべて変わる（前後の空白は落とす）。同じ名前なら 0", () => {
    const list = rows();
    eq([cf.renameExpenseGroup(list, "生活", " 暮らし "), list.map(r => r.group), cf.renameExpenseGroup(list, "住居", "住居")], [2, ["住居", "暮らし", "住居", "", "暮らし"], 0]);
  });
  it("行の分類を変えると、新しい分類の最後へ移る（分類の並びは飛ばない）。同じ分類なら何もしない", () => {
    const list = rows(), r = list[0];
    eq([cf.setExpenseGroup(list, r, "生活"), view(list), cf.setExpenseGroup(list, r, " 生活 ")], [true, [["住居", ["管理費"]], ["生活", ["食費", "日用品", "家賃"]], ["", ["雑費"]]], false]);
  });
  it("同じ名前への名前変えは、行に手を付けない", () => { const list = rows(); eq([cf.renameExpenseGroup(list, "生活", "生活"), list[4].group], [0, " 生活 "]); });
  it("分類に足す行は、その分類の最後に入る。まだ無い分類なら一覧の最後", () => {
    const list = rows(); cf.addGroupedExpense(list, { id: "n1", name: "修繕", values: {} }, "住居"); cf.addGroupedExpense(list, { id: "n2", name: "本", values: {} }, "趣味");
    eq([list.map(r => r.name), list[3].group, list.at(-1).group], [["家賃", "食費", "管理費", "修繕", "雑費", "日用品", "本"], "住居", "趣味"]);
  });
});

await done();
