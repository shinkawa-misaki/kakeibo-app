// 家計（明細・収支概要・予算・固定費）と、給与→収支概要の反映のテスト:  node tests/ledger.test.js
// データはすべて架空
var path = require("path");
var P = function (m) { return require(path.join(__dirname, "..", "public", m)); };
var cal = P("domain/shared/calendar.js");
var tx = P("domain/ledger/transaction.js");
var cf = P("domain/ledger/cashflow.js");
var bu = P("domain/ledger/budget.js");
var su = P("domain/ledger/setupCheck.js");
var fs = P("domain/ledger/firstSteps.js");
var sc = P("domain/ledger/sharedCost.js");
var ps = P("domain/payroll/payslip.js");
var np = P("domain/payroll/netPayReflection.js");
var paste = P("infrastructure/pasteText.js");
var ed = P("application/editing.js");
var ok = 0, ng = 0;
function eq(name, got, want) {
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) ok++; else { ng++; console.log("NG " + name + ":\n  got  " + g + "\n  want " + w); }
}

// --- 年月 ---
eq("翌月", cal.addMonths("2026-12", 1), "2027-01");
eq("前月", cal.addMonths("2027-01", -1), "2026-12");
eq("00 月の翌月は 1 月", cal.addMonths("2026-00", 1), "2026-01");
eq("支払日は 27日と翌10日の 24 個", cal.payDates(2026).length, 24);
eq("支払日の最後は翌年 1/10", cal.payDates(2026).slice(-2), ["2026-12-27", "2027-01-10"]);

// --- 明細 ---
var list = [
  { date: "2026-11-01", amount: 1200, deposit: 0, description: "V123456 SUPER  MARKET", label: "食費" },
  { date: "2026-11-03", amount: 800, deposit: 0, description: "super market", label: "食費" },
  { date: "2026-11-05", amount: 500, deposit: 0, description: "SUPER MARKET", label: "日用品" },
  { date: "2026-12-01", amount: 3000, deposit: 0, description: "ELECTRIC", label: "" },
];
eq("内容の表記ゆれをそろえる", tx.normalizeDescription("V123456 super   market "), "SUPER MARKET");
eq("ラベルは一番多いもの", tx.guessLabel(list, "Super Market"), "食費");
eq("知らない内容は空", tx.guessLabel(list, "UNKNOWN"), "");
{
  const past = [
    { date: "2026-11-25", amount: 7358, deposit: 0, description: "PE ﾐﾄﾞﾘﾃﾞﾝｷ", label: "光熱費" },
    { date: "2026-11-23", amount: 1300, deposit: 0, description: "パソコン振込 ﾔﾏﾀﾞ ﾀﾛｳ", label: "その他" },
    { date: "2026-11-26", amount: 0, deposit: 70000, description: "振込　ﾔﾏﾀﾞ ﾀﾛｳ", label: "振替" },
    { date: "2026-11-20", amount: 0, deposit: 1000, description: "振込　ﾔﾏﾀﾞ ﾀﾛｳ", label: "その他" },
    { date: "2026-11-22", amount: 5000, deposit: 0, description: "V400004 MOBILE SUICA", label: "交通費" },
    { date: "2026-12-21", amount: 0, deposit: 55000, description: "カード　ATM180001", label: "振替" },
    { date: "2026-11-25", amount: 76000, deposit: 0, description: "パソコン振込 ｶ)ｻｸﾗｼﾖｳｼﾞ", label: "ローン" },
  ];
  eq("全角・半角の違いはそろえる", tx.guessLabel(past, { description: "PE ミドリデンキ", amount: 9000 }), "光熱費");
  eq("毎回変わる番号は無視", tx.guessLabel(past, { description: "カード ATM190001", deposit: 30000 }), "振替");
  eq("同数なら新しい日付のラベル", tx.guessLabel(past, { description: "振込 ﾔﾏﾀﾞ ﾀﾛｳ", deposit: 500 }), "振替");
  eq("先頭がよく似た内容からも推測", tx.guessLabel(past, { description: "V111111 MOBILE SUICA APPLE", amount: 3000 }), "交通費");
  eq("先頭が少し同じだけでは推測しない", tx.guessLabel(past, { description: "パソコン振込 ｶ)ﾎｼﾉｼﾖｳｶｲ", amount: 5292 }), "");
  eq("カードと銀行の明細が同じキーになる", tx.labelKey("V400005　ＡＭＡＺＯＮ．ＣＯ．ＪＰ"), tx.labelKey("V400006 AMAZON CO JP"));
  eq("末尾の支払い方法は無視", tx.labelKey("V500001　さくら薬局駅前店／ｉＤ"), "さくら薬局駅前店");
  const card = [{ date: "2026-11-25", amount: 270, deposit: 0, description: "V300001 MIDORI CLINIC", label: "医療費" }];
  eq("カードの番号と金額が同じ明細のラベルを使う", tx.guessLabel(card, { description: "V300001　みどりクリニック　自動精算機", amount: 270 }), "医療費");
  const dup = [
    { date: "2026-11-26", amount: 1099, deposit: 0, description: "V400002 AMAZON CO JP", label: "食費", memo: "" },
    { date: "2026-11-26", amount: 1099, deposit: 0, description: "V400003 AMAZON CO JP", label: "食費", memo: "" },
    { date: "2026-11-20", amount: 8382.5, deposit: 0, description: "V400001 BISTRO SAMPLE", label: "外食費", memo: "" },
    { date: "2026-11-26", amount: 1099, deposit: 0, description: "V400002　ＡＭＡＺＯＮ．ＣＯ．ＪＰ", label: "", memo: "" },
    { date: "2026-11-20", amount: 16765, deposit: 0, description: "V400001　ビストロサンプル", label: "", memo: "" },
    { date: "2026-11-21", amount: 10510, deposit: 0, description: "PE ｻﾝﾌﾟﾙﾛ-ﾝ", label: "ローン", memo: "" },
    { date: "2026-11-25", amount: 10510, deposit: 0, description: "PE ｻﾝﾌﾟﾙﾛ-ﾝ", label: "ローン", memo: "" },
  ];
  eq("同じ日・同じ金額でもカードの番号が違えば別の買い物", tx.sameTransaction(dup[0], dup[1]), false);
  eq("カードの明細と銀行の明細の二重を見つける（番号が同じなら半分の金額も）",
    tx.findDuplicates(dup).map(p => [p.keep.description, p.drop.description]),
    [["V400002 AMAZON CO JP", "V400002　ＡＭＡＺＯＮ．ＣＯ．ＪＰ"], ["V400001 BISTRO SAMPLE", "V400001　ビストロサンプル"]]);
  const un = [{ date: "2026-12-01", amount: 500, deposit: 0, description: "V111111 ＡＭＡＺＯＮ．ＣＯ．ＪＰ", label: "" }, ...card, dup[0]];
  eq("未分類に自動でラベル", [tx.autoLabel(un), un[0].label], [1, "食費"]);
  const chain = [
    { date: "2026-12-01", amount: 300, deposit: 0, description: "V111111 MIDORI", label: "医療費" },
    { date: "2026-12-01", amount: 300, deposit: 0, description: "V111111　みどり病院", label: "" },
    { date: "2026-12-05", amount: 500, deposit: 0, description: "V222222　みどり病院", label: "" },
  ];
  eq("推測で付けたラベルを次の推測の材料にしない", [tx.autoLabel(chain), chain.map(t => t.label)], [1, ["医療費", "医療費", ""]]);
  const gone = [
    { date: "2026-12-01", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "喫茶" },
    { date: "2026-12-02", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "喫茶" },
    { date: "2026-11-01", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "外食費" },
    { date: "2026-12-03", amount: 800, deposit: 0, description: "CAFE SAMPLE", label: "" },
  ];
  eq("ラベルの一覧を渡すと、一覧に無いラベルは推測に使わない", [tx.guessLabel(gone, "CAFE SAMPLE"), tx.guessLabel(gone, "CAFE SAMPLE", ["外食費"]), tx.guessLabel(gone, "CAFE SAMPLE", ["食費"])], ["喫茶", "外食費", ""]);
  eq("自動のラベルも、一覧にあるラベルだけ付ける", [tx.autoLabel(gone, ["外食費", "振替"]), gone[3].label], [1, "外食費"]);
  const old = { transactions: [{ label: "計上済" }, { label: "食費" }], labels: ["食費", "振替", "その他", "計上済"], budget: { items: [{ labels: ["計上済", "振替"] }, { labels: [] }] } };
  eq("前の名前「計上済」は「振替」にそろえる（一覧に振替があれば重ねない）", [tx.renameAlreadyCounted(old), old.transactions.map(t => t.label), old.labels, old.budget.items.map(it => it.labels), tx.renameAlreadyCounted(old)],
    [true, ["振替", "食費"], ["食費", "振替", "その他"], [["振替"], []], false]);
  const old2 = { transactions: [], labels: ["食費", "計上済"], budget: { items: [] } }; tx.renameAlreadyCounted(old2);
  eq("一覧に振替が無ければ、計上済の場所を振替にする", old2.labels, ["食費", "振替"]);
  eq("明細で選べるラベルは一覧と「振替」", [tx.labelChoices(["食費"]), tx.labelChoices(["食費", "振替", "その他"])], [["食費", "振替"], ["食費", "振替", "その他"]]);
  const mine = [
    { date: "2026-12-01", amount: 500, deposit: 0, description: "V100001 CAFE A", label: "" },
    { date: "2026-12-02", amount: 600, deposit: 0, description: "V100002 cafe a", label: "" },
    { date: "2026-12-03", amount: 700, deposit: 0, description: "CAFE A", label: "食費" },
    { date: "2026-12-04", amount: 0, deposit: 700, description: "CAFE A", label: "" },
    { date: "2026-12-05", amount: 800, deposit: 0, description: "CAFE B", label: "" },
  ];
  eq("ラベルを同じ内容の未分類の明細に反映（付いているもの・入金・別の内容は変えない）",
    [tx.applyLabel(mine, mine[0], "外食費"), mine.map(t => t.label)], [1, ["外食費", "外食費", "食費", "", ""]]);
  eq("未分類に戻すときは他を変えない", [tx.applyLabel(mine, mine[0], ""), mine.map(t => t.label)], [0, ["", "外食費", "食費", "", ""]]);
}
eq("重複（表記ゆれも同じとみなす）", tx.isDuplicate(list, { date: "2026-11-03", amount: 800, deposit: 0, description: "SUPER MARKET" }), true);
{
  const a = { date: "2026-11-03", amount: 800, deposit: 0, description: "SUPER MARKET", balance: null };
  const x1 = {...a, amount: 100, description: "X1"}, x2 = {...a, amount: 200, description: "X2"};
  const r = tx.dropAdjacentDuplicates([a, {...a, description: "super  market"}, x1, x2, {...a}]);
  eq("続けて同じ明細は除く（表記ゆれも同じ）", [r.kept.length, r.dropped.length], [4, 1]);
  eq("3 件以上離れた同じ明細は残す", r.kept.map(x => x.amount), [800, 100, 200, 800]);
  const o = { ...a, amount: 500, description: "OTHER" };
  const g = tx.dropAdjacentDuplicates([{...a, balance: 10000, label: "食費"}, {...o, balance: 9500}, {...a, balance: 8700, label: ""}]);
  eq("1 件はさんだ前後が同じなら後ろを除く（ラベル・残高は見ない）", [g.kept.map(x => x.amount), g.dropped.length], [[800, 500], 1]);
  const h = tx.dropAdjacentDuplicates([a, o, {...a, date: "2026-11-04"}]);
  eq("日が違えば残す", h.kept.length, 3);
  const c = tx.dropAdjacentDuplicates([{...a, balance: 10000}, {...a, balance: 9200}, {...a, amount: 801}]);
  eq("続けて同じなら残高が違っても除く・金額が違えば残す", [c.kept.length, c.dropped.length], [2, 1]);
}
eq("金額が違えば重複ではない", tx.isDuplicate(list, { date: "2026-11-03", amount: 801, description: "SUPER MARKET" }), false);
eq("ラベル別の合計（空は未分類）", tx.labelTotals(list), { "食費": 2000, "日用品": 500, "未分類": 3000 });
eq("明細のある月（新しい順）", tx.transactionMonths(list), ["2026-12", "2026-11"]);

// --- 収支概要 ---
var O = { year: 2026, incomes: [{ name: "給与", values: { "2026-01-27": 300000 } }, { name: "ボーナス", values: { "2026-02-10": 100000 } }],
          expenses: [{ name: "家賃", budget: 80000, values: { "2026-01-27": 80000, "2026-02-10": 5000 } }] };
var s = cf.summarizeCashflow(O);
eq("1月期は 1/27 と 2/10 の合計", s.months[0], { m: 1, inc: 400000, exp: 85000, diff: 315000 });
eq("予算の合計", s.budgetExp, 80000);
var pm = function (y, m, d, set) { var p = cf.currentPeriod(new Date(y, m - 1, d), set); return [p.y, p.m]; };
eq("最終引き落とし日（10日）まではその月、過ぎたら次の月", [pm(2027, 1, 10), pm(2027, 1, 11), pm(2027, 1, 27), pm(2026, 12, 25)], [[2026, 12], [2027, 1], [2027, 1], [2026, 12]]);
var set = { payday: 25, lastDebit: 5 }, same = { payday: 1, lastDebit: 28 }, ends = { payday: 31, lastDebit: 30 };
eq("決めた日で切り替わる", [pm(2027, 1, 5, set), pm(2027, 1, 6, set)], [[2026, 12], [2027, 1]]);
eq("引き落としが同じ月のうちに終わるとき", [cf.periodOf(same, "2026-12"), pm(2026, 12, 28, same), pm(2026, 12, 29, same)], [{ start: "2026-12-01", end: "2026-12-28" }, [2026, 12], [2027, 1]]);
eq("無い日は月末にする", cf.periodOf(ends, "2027-01"), { start: "2027-01-31", end: "2027-02-28" });
eq("決めていない・おかしい値なら 27日と翌月10日", [cf.periodOf({}, "2026-12"), cf.periodOf({ payday: 0, lastDebit: "x" }, "2026-12").start], [{ start: "2026-12-27", end: "2027-01-10" }, "2026-12-27"]);
var each = { payday: 27, lastDebit: 10 }; cf.setDay(each, "lastDebit", "2026-12", 12);
eq("引き落とし日は、その月だけ変わる", [cf.periodOf(each, "2026-12").end, cf.periodOf(each, "2026-11").end, pm(2027, 1, 12, each), pm(2027, 1, 13, each)], ["2027-01-12", "2026-12-10", [2026, 12], [2027, 1]]);
cf.setDay(each, "lastDebit", "2026-12", 10); eq("ふだんの日に戻すと、変えていない月になる", each.lastDebits, {});
cf.setDay(each, "lastDebit", "2026-11", 5); cf.setAllDays(each, "lastDebit", 8); eq("すべての月をそろえる", [cf.dayFor(each, "lastDebit", "2026-11"), cf.dayFor(each, "lastDebit", "2027-03")], [8, 8]);
var pays = {}; cf.setDay(pays, "payday", "2026-12", 25);
var pd = function () { return ["2026-11", "2026-12", "2027-01", "2027-06"].map(function (k) { return cf.dayFor(pays, "payday", k); }); };
eq("給料日は、変えた月から先すべてに効き、前の月は変わらない", [pd(), cf.slotDate(pays, "2027-01-27")], [[27, 25, 25, 25], "2027-01-25"]);
cf.setDay(pays, "payday", "2027-06", 20); eq("先の月でもう一度変えられる", pd(), [27, 25, 25, 20]);
cf.setDay(pays, "payday", "2027-01", 15); eq("前の月で変えると、先の月で決めた日もそろう", [pd(), pays.paydays], [[27, 25, 15, 15], { "2026-12": 25, "2027-01": 15 }]);
cf.setDay(pays, "payday", "2027-01", 25); eq("前の月と同じ日に戻すと、変え目が消える", pays.paydays, { "2026-12": 25 });
cf.setDay(pays, "payday", "2026-12", 27); eq("ふだんの日に戻す", [pd(), pays.paydays], [[27, 27, 27, 27], {}]);
eq("欄の名前から実際の日付", [cf.slotDate(set, "2026-12-27"), cf.slotDate(set, "2027-01-10"), cf.slotDate(same, "2027-01-10")], ["2026-12-25", "2027-01-05", "2026-12-28"]);
eq("別の年なら今の月は無い", [cf.currentPeriodMonth(new Date(2027, 0, 5), 2026), cf.currentPeriodMonth(new Date(2027, 0, 5), 2027)], [12, null]);
var made = 0, row = cf.incomeRowNamed(O, "立替金精算", function () { made++; return "in9"; });
eq("無い収入の行は作る", [made, row.id, O.incomes.length], [1, "in9", 3]);
eq("ある行はそのまま", cf.incomeRowNamed(O, "給与", function () { throw new Error("作らない"); }).name, "給与");

// --- 前月をコピー ---
eq("月の欄は給料日の欄と翌月の引き落とし日の欄（12月は翌年 1月）", [cf.slotsOf("2026-03"), cf.slotsOf("2026-12")], [["2026-03-27", "2026-04-10"], ["2026-12-27", "2027-01-10"]]);
var CP = { incomes: [{ id: "i1", name: "給与", values: { "2026-02-27": 300000, "2026-03-27": 310000 } }],
           expenses: [{ id: "e1", name: "家賃", values: { "2026-02-27": 80000, "2026-03-10": 5000, formulas: { "2026-03-10": "=2000+3000" } } },
                      { id: "e2", name: "スマホ", values: { "2026-02-27": 0, "2026-03-27": "" } }, { id: "e3", name: "空", values: {} }] };
eq("写す計画: 空いている欄だけ（入っている 3月の給与は写さない。0 は金額として写す）", cf.prevMonthCopies(CP, "2026-03").map(function (c) { return [c[0].id, c[1], c[2]]; }),
  [["e1", "2026-02-27", "2026-03-27"], ["e1", "2026-03-10", "2026-04-10"], ["e2", "2026-02-27", "2026-03-27"]]);
eq("写した欄の数", cf.copyPrevMonth(CP, "2026-03"), 3);
eq("金額と式を写し、入っていた金額はそのまま", [CP.incomes[0].values["2026-03-27"], CP.expenses[0].values["2026-03-27"], CP.expenses[0].values["2026-04-10"], CP.expenses[0].values.formulas, CP.expenses[1].values["2026-03-27"]],
  [310000, 80000, 5000, { "2026-03-10": "=2000+3000", "2026-04-10": "=2000+3000" }, 0]);
eq("2 回目は写すものが無い", cf.copyPrevMonth(CP, "2026-03"), 0);
var JAN = { incomes: [{ id: "i1", values: { "2026-12-27": 1, "2027-01-10": 2 } }], expenses: [] };
eq("1月は前の年の 12月から写す", [cf.copyPrevMonth(JAN, "2027-01"), JAN.incomes[0].values["2027-01-27"], JAN.incomes[0].values["2027-02-10"]], [2, 1, 2]);

// --- 予算 ---
var B = { pattern: "normal", items: [{ name: "食費", normal: 3000, saving: 2000, labels: ["食費"] }, { name: "雑費", normal: 1000, saving: 500, labels: [] }] };
var na = P("domain/ledger/nationalAverage.js"), nn = 0, NB = { labels: ["食費", "その他", "振替"], budget: { pattern: "normal", items: [] } };
eq("全国平均の予算を入れる（ラベルは「その他」の前に足す）", [na.fillAverageBudget(NB, function () { return "b" + ++nn; }), NB.budget.items.length, NB.labels[0], NB.labels.slice(-2)], [true, 10, "食費", ["その他", "振替"]]);
eq("項目があれば入れない", na.fillAverageBudget(NB, function () { return "x"; }), false);
// 家計調査 2025年平均の消費支出 259,880・173,042・314,001 円（費目の四捨五入で 2 円まで違う）
eq("10 費目の合計が消費支出と合う", [["all", 259880], ["single", 173042], ["family", 314001]].map(function (h) { na.changeHousehold(NB.budget, h[0]);
  return Math.abs(NB.budget.items.reduce(function (a, i) { return a + i.normal; }, 0) - h[1]) <= 2; }), [true, true, true]);
na.changeHousehold(NB.budget, "single");
var living = NB.budget.items.filter(function (i) { return ["housing", "medical", "education"].indexOf(i.avg) < 0; }), tot = function (k) { return living.reduce(function (a, i) { return a + bu.planOf(i, k); }, 0); };
eq("超節約は単身の生活扶助 77,240円とほぼ同じ（3% 以内）で、節約より少ない", [Math.abs(tot("super") / 77240 - 1) < 0.03, tot("super") < tot("saving"), tot("saving") < tot("normal")], [true, true, true]);
eq("住居・医療・教育は減らさない", NB.budget.items.filter(function (i) { return living.indexOf(i) < 0; }).every(function (i) { return bu.planOf(i, "super") === i.normal; }), true);
eq("手で入れた額を優先・0 も有効・ラベルから費目が分かれば率を使う・分からなければ減らさない", [bu.planOf({ normal: 1000, saving: 700, labels: ["食費"] }, "saving"), bu.planOf({ normal: 1000, super: 0 }, "super"), bu.planOf({ normal: 10000, labels: ["外食費"] }, "super"), bu.planOf({ normal: 12345, labels: ["謎"] }, "super")], [700, 0, 7000, 12345]);
var OB = { items: [{ avg: "food", normal: 80000, saving: 77394, super: 77394 }, { avg: "housing", normal: 1, saving: 5, super: 19824 }] };
eq("前の版が入れた平均額の写しだけ消す", [na.dropCopiedAverages(OB), OB.items, na.dropCopiedAverages(OB)], [true, [{ avg: "food", normal: 80000 }, { avg: "housing", normal: 1, saving: 5, super: 19824 }], false]);
eq("自分で足した項目に平均は無い", na.averageOf(NB.budget, { name: "雑費" }), null);
var rep = bu.budgetReport(B, list, "2026-11");
eq("予算と実績", rep.rows.map(function (r) { return [r.plan, r.actual, r.has]; }), [[3000, 2000, true], [1000, 0, false]]);
eq("紐づかないラベル", rep.unmapped, [["日用品", 500]]);
eq("パターンの合計", [rep.sumP("normal"), rep.sumP("saving")], [4000, 2500]);
eq("紐づく項目だけの合計", [rep.planT, rep.actT], [3000, 2000]);
var LB = { pattern: "normal", items: [{ name: "食費", normal: 1, labels: ["食費"] }, { name: "日用品", normal: 1, labels: [] }, { name: "日用品", normal: 1 }, { name: "食費", normal: 1, labels: [] }, { name: "家賃", normal: 1, labels: [] }] };
eq("足した項目は同じ名前のラベルに結びつく（ほかの項目が使っているラベル・無いラベルには結びつかない）", bu.budgetReport(LB, list, "2026-11", ["食費", "日用品"]).rows.map(function (r) { return r.labels; }), [["食費"], ["日用品"], [], [], []]);
eq("足した項目の率も名前から", bu.planOf({ name: "外食費", normal: 10000, labels: [] }, "super"), 7000);

// --- 固定・光熱費 ---
var F = { startBalance: 1000, months: ["2026-01", "2026-02", "2026-03"], halfAdjust: { "2026-02": 100 }, refunds: { "2026-03": 500 },
          items: [{ name: "電気", share: "half", values: { "2026-01": 4000, "2026-02": 4000, "2026-03": 4000 } },
                  { name: "ネット", share: "full", values: { "2026-01": 3000, "2026-02": 3000, "2026-03": 3000 } }] };
var bs = sc.balanceSchedule(F);
eq("最初の月は期首残高", bs[0].bal, 1000);
eq("請求額 = 折半÷2 + 全額 + 調整", bs[1].half, 4000 / 2 + 3000 + 100);
eq("残高 = 前月 + 請求 − 返金", [bs[1].bal, bs[2].bal], [1000 + 5100, 1000 + 5100 + 5000 - 500]);
sc.appendNextMonth(F, "2026-11");
eq("次の月を足す", F.months.at(-1), "2026-04");
eq("2 か月同じ額の項目は写す", [F.items[0].values["2026-04"], F.items[1].values["2026-04"]], [4000, 3000]);
var F2 = { months: [], items: [], halfAdjust: {} }; sc.appendNextMonth(F2, "2026-11");
eq("月が無ければ今月の翌月から", F2.months, ["2026-12"]);

// --- 初期設定 ---
{ const n = P("domain/ledger/document.js").needsSetup, d = (setup, t = [], r = []) => n({ setup, transactions: t, salary: { rows: r } });
  eq("初期設定: 空の家計簿だけで出す。使い始めていれば出さない", [d(true), d(undefined), d(true, [1]), d(true, [], [1])], [true, false, false, false]); }

// --- 資産と振替 ---
{ const as = P("domain/ledger/assets.js"), bud = P("domain/ledger/budget.js");
  const A = { id: "a", name: "銀行", balance: 100000, asOf: "2026-11-30" }, W = { id: "w", name: "現金", asOf: "" }, C = { id: "c", name: "カード" };
  const T = (date, amount, deposit, o) => ({ id: date + amount, date, amount, deposit, description: "x", label: "", ...o });
  const L = [T("2026-11-30", 999, 0, { asset: "a" }), T("2026-12-01", 10000, 0, { asset: "a", transfer: "w" }), T("2026-12-02", 800, 0, { asset: "w", label: "食費" }),
    T("2026-12-03", 3000, 0, { asset: "c", label: "食費" }), T("2026-12-10", 3000, 0, { asset: "a", transfer: "c" }), T("2026-12-11", 0, 500, { asset: "w", transfer: "a" }), T("2026-12-20", 7, 0, {}), T("2027-01-05", 1, 0, { asset: "w" })];
  const bal = until => [A, W, C].map(x => as.assetBalance(x, L, until));
  const Bk = { id: "b2", name: "みずほ", kind: "bank" };
  eq("資産の種類: 名前から推測し、決めた種類を優先する", [...["現金", "三井住友銀行", "楽天カード", "PayPay", "PayPay銀行", "へそくり"].map(name => as.kindOf({ name })), as.kindOf(Bk)], ["cash", "bank", "card", "emoney", "bank", "other", "bank"]);
  eq("現金と銀行口座は 1 件ずつ要る（名前が空なら数えない）", [as.missingKinds(undefined), as.missingKinds([W, Bk]), as.missingKinds([{ ...W, kind: "cash", name: " " }, Bk]), as.isLastRequired([W, Bk], W), as.isLastRequired([W, Bk, A], Bk), as.isLastRequired([C], C)], [["cash", "bank"], [], ["cash"], true, false, false]);
  eq("種類を書いておく: 名前で決まる種類だけ。書いてあれば何もしない", [as.settledKind({ name: "みずほ銀行" }), as.settledKind({ name: "新しい資産" }), as.settledKind(Bk), as.settledKind({ name: "現金", kind: "x" })], ["bank", "", "", "cash"]);
  { const B2 = { id: "b2", name: "りそな", kind: "bank" }; eq("種類を固定する資産は、一番上の現金と一番上の銀行口座だけ", [as.fixedKind([W, Bk, B2], W), as.fixedKind([W, Bk, B2], Bk), as.fixedKind([W, Bk, B2], B2), as.fixedKind([B2, W, Bk], B2), as.fixedKind([B2, W, Bk], Bk), as.fixedKind([W, Bk, C], C)], [true, true, false, true, false, false]); }
  eq("最後の 1 件: 名前の無い同じ種類の資産は数えない（足りない種類と同じ数え方）", [as.isLastRequired([W, Bk, { id: "e", name: "", kind: "bank" }], Bk), as.isLastRequired([W, Bk, { id: "e", name: "りそな", kind: "bank" }], Bk)], [true, false]);
  eq("収支の項目の口座: 選んだ資産が先、無ければ同じ名前の資産", [as.rowAsset({ asset: "x", account: "銀行" }, [A]), as.rowAsset({ account: "銀行" }, [A]), as.rowAsset({ account: "ほか" }, [A]), as.rowAsset({}, [{ id: "n" }])], ["x", "a", "", ""]);
  eq("どこから・どこへは、資産が 2 件そろってから", [undefined, [], [A], [A, W]].map(as.canRoute), [false, false, false, true]);
  eq("資産: 基準日の翌日から数え、振替は両方を動かす。入金の振替は相手から出る", bal("2026-12-31"), [86500, 9700, 0]);
  eq("資産: 先の日付の明細は数えない", bal("2026-12-03"), [90000, 9200, -3000]);
  eq("資産: 振替は合計を変えない", bal("2026-12-31").reduce((x, y) => x + y), 100000 - 800 - 3000);
  eq("振替: ラベル別の合計に入らない", tx.labelTotals(L), { "未分類": 1007, "食費": 3800 });
  eq("振替: 予算の実績に入らない", bud.budgetReport({ pattern: "normal", items: [{ name: "食費", normal: 1, labels: ["食費"] }] }, L, "2026-12", ["食費"]).actT, 3800);
  const leg = T("2026-12-03", 0, 10000, { asset: "w", description: "ATM" });
  eq("振替: 相手側の口座の明細は、もう入っているとみなす（3 日まで・違う口座や違う額は別）", [tx.isDuplicate(L, leg), tx.isDuplicate(L, { ...leg, date: "2026-12-05" }), tx.isDuplicate(L, { ...leg, asset: "c" }), tx.isDuplicate(L, { ...leg, deposit: 9999 }), tx.isDuplicate(L, { ...leg, asset: undefined })], [true, false, false, false, false]);
  eq("振替: 相手側も同じ振替なら、もう入っているとみなす", [tx.isDuplicate(L, { ...leg, transfer: "a" }), tx.isDuplicate(L, { ...leg, transfer: "c" })], [true, false]);
  const src = T("2026-12-04", 10000, 0, { asset: "a" }); eq("振替: もう入っている相手側の明細を見つける", [as.findOtherLeg([src, leg], src, "w") === leg, as.findOtherLeg([src, leg], src, "c"), as.findOtherLeg([leg, src], leg, "a") === src], [true, null, true]);
  eq("別の口座の同じ明細は、二重とみなさない", [tx.sameTransaction({ ...leg }, { ...leg, asset: "a" }), tx.sameTransaction(leg, { ...leg, asset: undefined })], [false, true]);
  const g = [T("2026-12-01", 5, 0, { asset: "a", transfer: "w" }), T("2026-12-01", 6, 0, {}), T("2026-12-01", 7, 0, { label: "食費" })]; tx.autoLabel(g); eq("振替には自動でラベルを付けない", g.map(t => t.label), ["", "食費", "食費"]);
  eq("明細を足す: 資産が無ければ欄も作らない", [tx.newTransaction("1", { date: "d" }), tx.newTransaction("1", { date: "d", asset: "a", transfer: "w" })].map(t => [t.asset, t.transfer, "asset" in t]), [[undefined, undefined, false], ["a", "w", true]]);
  const y = P("domain/ledger/yearArchive.js").extractYear({ transactions: L, assets: [A, W], overview: { incomes: [], expenses: [] }, fixed: { months: [], items: [] }, salary: { rows: [] }, tax: { years: {} } }, 2027);
  eq("1 年分のバックアップでも、資産の残高は変わらない", y.assets.map(x => [x.balance, x.asOf, as.assetBalance(x, y.transactions, "2027-12-31")]), [[86500, "2026-12-31", 86500], [9700, "2026-12-31", 9699]]);
}

// --- 給与明細 ---
var rows = [{ ym: "2026-03", kind: "給与", gross: 300000 }, { ym: "2026-05", kind: "給与", gross: 310000 }, { ym: "2026-06", kind: "賞与", gross: 500000 }];
eq("次の月の給与は最後の給与の翌月・同じ額", ps.nextSalary(rows, "sl1", 2026), { id: "sl1", ym: "2026-06", kind: "給与", gross: 310000, commute: 0, note: "見込み" });
var src = { id: "a", ym: "2026-12", kind: "給与", gross: 320000, commute: 9000, reimburse: 1500, note: "実績", health: 1, incomeTax: 2, yearEnd: 3, formulas: { reimburse: "=1000+500", health: "=1" } };
eq("行のコピー: 入力した額と式だけを翌月（年またぎ）に写し、控除の実績は写さない", ps.copyToNextMonth([src], src, "b"), { id: "b", ym: "2027-01", kind: "給与", gross: 320000, commute: 9000, reimburse: 1500, note: "見込み", formulas: { reimburse: "=1000+500" } });
eq("行のコピー: 翌月に同じ種別があれば作らない（賞与だけなら作る）・メモは写す", [ps.copyToNextMonth([src, { ym: "2027-01", kind: "給与" }], src, "b"), ps.copyToNextMonth([src, { ym: "2027-01", kind: "賞与" }], { ...src, note: "時短" }, "b").note], [null, "時短"]);
eq("給与が無ければその年の 1 月", ps.nextSalary([], "sl2", 2027).ym, "2027-01");
var r = { ym: "2026-12", kind: "給与", note: "見込み" };
ps.confirmAsActual(r, { std: 1, health: 2, pension: 3, employ: 4, child: 5, incomeTax: 6, residentTax: 7, yearEnd: 8, auto: { yearEnd: true } });
eq("✓ で計算値を書き込み実績にする", r, { ym: "2026-12", kind: "給与", note: "実績", std: 1, health: 2, pension: 3, employ: 4, child: 5, incomeTax: 6, residentTax: 7, yearEnd: 8 });
var r2 = { ym: "2026-12", kind: "給与", yearEnd: 99 };
ps.confirmAsActual(r2, { std: 1, health: 2, pension: 3, employ: 4, child: 5, incomeTax: 6, residentTax: 7, yearEnd: 8, auto: {} });
eq("手入力の年末調整は残す", r2.yearEnd, 99);

// --- 手取り → 収支概要 ---
var O2 = { year: 2026, incomes: [{ name: "給与", values: { "2026-11-27": 300000 } }] };
var srows = [{ id: "a", ym: "2026-11", kind: "給与" }, { id: "b", ym: "2026-12", kind: "給与" }, { id: "c", ym: "2026-12", kind: "賞与" }, { id: "d", ym: "2025-12", kind: "給与" }];
var computed = { rows: { a: { net: 300000 }, b: { net: 350000 }, c: { net: 200000 }, d: { net: 1 } } };
eq("違う所だけ・賞与は翌月10日・別の年の給与は入れない", np.planNetPayReflection(O2, srows, computed),
   [["給与", "2026-12-27", 350000], ["ボーナス", "2027-01-10", 200000]]);

// --- 貼り付けの読み取り ---
eq("貼り付け（出金・入金・残高）", paste.parsePastedText("2026/11/23\t5599\t\tPAYPAY\t7552\n見出し\t\n2026/11/24\t\t1,000\tATM\t8552"),
   [{ date: "2026-11-23", amount: 5599, deposit: 0, description: "PAYPAY", balance: 7552 },
    { date: "2026-11-24", amount: 0, deposit: 1000, description: "ATM", balance: 8552 }]);

// --- 入力欄の式 ---
eq("数字だけ", ed.parseNum("1,234"), 1234);
eq("円記号・円・空白", ed.parseNum(" ¥1,200円 "), 1200);
eq("足し算", ed.parseNum("1200+800"), 2000);
eq("引き算と掛け算の順序", ed.parseNum("1000-200*3"), 400);
eq("かっこと割り算", ed.parseNum("(3000-500)/2"), 1250);
eq("割り切れない割り算は小数のまま", ed.parseNum("1001/2"), 500.5);
eq("先頭の =", ed.parseNum("=120*3"), 360);
eq("マイナス", ed.parseNum("-500"), -500);
eq("全角", ed.parseNum("１２００＋８００×２"), 2800);
eq("× ÷", ed.parseNum("3000×2÷4"), 1500);
eq("万・千", ed.parseNum("3.5万+2千"), 37000);
eq("料率の小数", ed.parseNum("4.635"), 4.635);
eq("小数の誤差を消す", ed.parseNum("0.1+0.2"), 0.3);
eq("空欄は null", ed.parseNum(""), null);
eq("文字は null", ed.parseNum("abc"), null);
eq("式の途中で終わる", ed.parseNum("1200+"), null);
eq("かっこが閉じていない", ed.parseNum("(1+2"), null);
eq("0 で割る", ed.parseNum("100/0"), null);
eq("関数などは読まない", ed.parseNum("alert(1)"), null);
var doc = { a: { b: 1 } };
P("application/editing.js").setPath(doc, "a|c", "5000+1500", false);
eq("セルへの書き込みは計算した値", doc.a.c, 6500);
eq("読めない入力は書き込まない", [ed.setPath(doc, "a|c", "6500+", false), doc.a.c], [false, 6500]);
eq("空欄にすると消す（自動計算に戻す）", [ed.setPath(doc, "a|c", "  ", false), "c" in doc.a], [true, false]);
// 式を残す
const fxd = { r: { values: {} } }, FX = "r|values|2026-01-27", put = v => { ed.setPath(fxd, FX, v, false); return [fxd.r.values["2026-01-27"], ed.formulaAt(fxd, FX)]; };
eq("式: 値と一緒に残る", put("1200+800"), [2000, "=1200+800"]);
eq("式: 書いたとおりに残す（先頭の = は 1 つ）", [put("＝ 1,000×2"), put("(3000-500)/2"), put("-500*2")], [[2000, "=1,000×2"], [1250, "=(3000-500)/2"], [-1000, "=-500*2"]]);
eq("式: ただの数に直すと消える", [put("1,200"), put("-500"), put("3.5万"), put("=5000"), "formulas" in fxd.r.values], [[1200, ""], [-500, ""], [35000, ""], [5000, ""], false]);
put("100+1"); eq("式: 読めない入力では値も式も変わらない", put("100+"), [101, "=100+1"]);
fxd.r.values["2026-01-27"] = 999; eq("式: ほかの操作で値が変わったら、合わない式は出さない", ed.formulaAt(fxd, FX), "");
put("100+1"); eq("式: 空欄にすると式も消える", [put(""), fxd.r.values], [[undefined, ""], {}]);
eq("式: 割り切れなくても、保存して開き直して残る", (() => { put("1000/3"); return ed.formulaAt(JSON.parse(JSON.stringify(fxd)), FX); })(), "=1000/3");
eq("式: 文字の項目には残さない", [ed.setPath(doc, "a|n", "1+1", true), doc.a.n, "formulas" in doc.a], [true, "1+1", false]);
eq("文字の項目はそのまま", [ed.setPath(doc, "a|m", "メモ+", true), doc.a.m], [true, "メモ+"]);

/* ---------- 初期設定で、次の段へ進む前にそろえること ---------- */
{
  const doc = () => ({ assets: [{ id: "as1", name: "財布", kind: "cash" }, { id: "as2", name: "みずほ", kind: "bank" }],
    overview: { incomes: [{ id: "in1", name: "給与", asset: "as2" }], expenses: [{ id: "ex1", group: "生活", name: "食費", asset: "as1" }, { id: "ex2", group: "", name: "" }] },
    labels: ["食費", "振替"], budget: { pattern: "normal", items: [{ name: "食費", normal: 40000 }] },
    tax: { resident: [{ from: 2021 }, { from: 2024, pref: "東京都", city: "新宿区" }] },
    salary: { settings: { healthKind: "協会けんぽ", healthPref: "東京都", pensionRate: 9.15, employRate: 0.5 } } });
  const gaps = d => Object.values(su.SETUP_NEEDS).map(f => f(d));
  eq("そろっていれば、どの段も進める", gaps(doc()), ["", "", "", "", "", "", ""]);
  const no = (f, k) => { const d = doc(); f(d); return su.SETUP_NEEDS[k](d); };
  eq("現金・銀行口座が無いと進めない", no(d => { d.assets[1].name = ""; }, "assets").includes("「銀行口座」"), true);
  eq("収入の項目が無いと進めない", no(d => { d.overview.incomes[0].name = " "; }, "overview"), "収入の項目を 1 つ以上入れてください。");
  eq("収入の入る先を選んでいないと進めない", no(d => { delete d.overview.incomes[0].asset; }, "overview"), "「給与」の入る先を選んでください。使わない項目は ✕ で消せます。");
  eq("消した資産を入る先にしていても進めない", no(d => { d.overview.incomes[0].asset = "as9"; }, "overview"), "「給与」の入る先を選んでください。使わない項目は ✕ で消せます。");
  eq("入る先は、すべての収入で選ぶ（多いときは 3 件まで名前を出す）", no(d => { d.overview.incomes.push(...["賞与", "副業", "家賃収入", "利子"].map((name, i) => ({ id: "in" + (i + 2), name }))); }, "overview"),
    "「賞与」「副業」「家賃収入」ほか 1 件の入る先を選んでください。使わない項目は ✕ で消せます。");
  eq("支払い元も、すべての支出で選ぶ（名前の無い行は数えない）", [no(d => { delete d.overview.expenses[0].asset; }, "overview"), no(d => { d.overview.expenses[1].name = "日用品"; }, "overview")],
    ["「食費」の支払い元を選んでください。使わない項目は ✕ で消せます。", "「日用品」の支払い元を選んでください。使わない項目は ✕ で消せます。"]);
  eq("前に文字で入れた口座が資産にあれば、入る先として数える", no(d => { delete d.overview.incomes[0].asset; d.overview.incomes[0].account = "みずほ"; }, "overview"), "");
  eq("支出の項目が無いと進めない", no(d => { d.overview.expenses = []; }, "overview"), "支出の項目を 1 つ以上入れてください。");
  eq("「振替」だけでは、ラベルが無いのと同じ", no(d => { d.labels = ["振替"]; }, "labels"), "ラベルを 1 つ以上足してください。");
  const rs = f => { const d = doc(); f(d); return su.SETUP_NEEDS.resident(d, 2026); };
  eq("住民税は、その年の設定で市区町村まで選んでいないと進めない", [rs(() => {}), rs(d => { d.tax.resident[1].city = ""; }), rs(d => { d.tax.resident[1].from = 2027; })],
    ["", "住民税の自治体を、都道府県と市区町村まで選んでください。", "住民税の自治体を、都道府県と市区町村まで選んでください。"]);
  const ins = f => no(f, "insurance");
  eq("社会保険: 種類を選んでいないと進めない（前の版の \"\" も、選び直してもらう）", [ins(d => { delete d.salary.settings.healthKind; }), ins(d => { d.salary.settings.healthKind = ""; })], Array(2).fill("健康保険の種類を選んでください。"));
  eq("社会保険: 協会けんぽは支部を選ぶ", ins(d => { d.salary.settings.healthPref = ""; }), "協会けんぽの支部（都道府県）を選んでください。");
  eq("社会保険: 手入力の種類は料率を入れる（共済・一覧に無い健保組合）", [ins(d => { d.salary.settings.healthKind = "共済組合・その他"; }), ins(d => { d.salary.settings = { healthKind: "健康保険組合", healthUnion: "" }; }), ins(d => { d.salary.settings = { healthKind: "共済組合・その他", healthRate: 4.6 }; })],
    ["健康保険料率を入れてください。", "健康保険料率を入れてください。", ""]);
  eq("社会保険: 国民健康保険・国民年金は、料率が無くても進める", ins(d => { d.salary.settings = { healthKind: "国民健康保険・国民年金" }; }), "");
  eq("予算の額が 0 だけでは進めない", [no(d => { d.budget.items[0].normal = 0; }, "budget"), no(d => { d.budget.items = []; }, "budget")], Array(2).fill("予算の額を 1 つ以上入れてください。"));
}

/* ---------- はじめにやること ---------- */
{
  var blank = function () { return { transactions: [], salary: { rows: [] }, overview: { incomes: [{ values: {} }], expenses: [{ values: { "2026-01-25": "" } }] } }; };
  var r0 = fs.firstSteps(blank());
  eq("はじめにやること: 空の家計簿は 4 つとも未済", [r0.count, r0.allDone, r0.steps.map(function (s) { return s.id; })], [0, false, ["tx", "label", "salary", "overview"]]);
  var d = blank(); d.transactions.push({ date: "2026-01-02", amount: 500 });
  eq("はじめにやること: 明細があれば取り込みは済み、ラベルはまだ", fs.firstSteps(d).steps.map(function (s) { return s.ok; }), [true, false, false, false]);
  d.transactions.push({ date: "2026-01-03", amount: 800, label: "食費" }); d.salary.rows.push({ ym: "2026-01" }); d.overview.expenses[0].values["2026-01-25"] = 1200;
  var r1 = fs.firstSteps(d);
  eq("はじめにやること: ラベル・給与・収支の金額がそろえばすべて済み", [r1.count, r1.allDone], [4, true]);
  var z = blank(); z.overview.incomes[0].values["2026-01-25"] = 0;
  eq("はじめにやること: 収支の金額が 0 だけなら、まだ", fs.firstSteps(z).steps[3].ok, false);
}

console.log("OK " + ok + " / NG " + ng);
process.exit(ng ? 1 : 0);
