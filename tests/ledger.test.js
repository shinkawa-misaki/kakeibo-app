// 家計（明細・収支概要・予算・固定費）と、給与→収支概要の反映のテスト:  node tests/ledger.test.js
// データはすべて架空
var path = require("path");
var P = function (m) { return require(path.join(__dirname, "..", "public", m)); };
var cal = P("domain/shared/calendar.js");
var tx = P("domain/ledger/transaction.js");
var cf = P("domain/ledger/cashflow.js");
var bu = P("domain/ledger/budget.js");
var sc = P("domain/ledger/sharedCost.js");
var ps = P("domain/payroll/payslip.js");
var np = P("domain/payroll/netPayReflection.js");
var paste = P("infrastructure/pasteText.js");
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
eq("重複（表記ゆれも同じとみなす）", tx.isDuplicate(list, { date: "2026-11-03", amount: 800, deposit: 0, description: "SUPER MARKET" }), true);
eq("金額が違えば重複ではない", tx.isDuplicate(list, { date: "2026-11-03", amount: 801, description: "SUPER MARKET" }), false);
eq("ラベル別の合計（空は未分類）", tx.labelTotals(list), { "食費": 2000, "日用品": 500, "未分類": 3000 });
eq("明細のある月（新しい順）", tx.transactionMonths(list), ["2026-12", "2026-11"]);
var h = { amount: 1001, memo: "" }; tx.halve(h);
eq("割り勘", h, { amount: 500.5, memo: "折半" });

// --- 収支概要 ---
var O = { year: 2026, incomes: [{ name: "給与", values: { "2026-01-27": 300000 } }, { name: "ボーナス", values: { "2026-02-10": 100000 } }],
          expenses: [{ name: "家賃", budget: 80000, values: { "2026-01-27": 80000, "2026-02-10": 5000 } }] };
var s = cf.summarizeCashflow(O);
eq("1月期は 1/27 と 2/10 の合計", s.months[0], { m: 1, inc: 400000, exp: 85000, diff: 315000 });
eq("予算の合計", s.budgetExp, 80000);
eq("27日より前は前月の期", cf.currentPeriodMonth(new Date(2026, 10, 26), 2026), 10);
eq("27日からは当月の期", cf.currentPeriodMonth(new Date(2026, 10, 27), 2026), 11);
eq("1月の 27日より前は期なし", cf.currentPeriodMonth(new Date(2026, 0, 5), 2026), null);
eq("別の年は期なし", cf.currentPeriodMonth(new Date(2027, 5, 30), 2026), null);
var made = 0, row = cf.incomeRowNamed(O, "立替金精算", function () { made++; return "in9"; });
eq("無い収入の行は作る", [made, row.id, O.incomes.length], [1, "in9", 3]);
eq("ある行はそのまま", cf.incomeRowNamed(O, "給与", function () { throw new Error("作らない"); }).name, "給与");

// --- 予算 ---
var B = { pattern: "normal", items: [{ name: "食費", normal: 3000, saving: 2000, labels: ["食費"] }, { name: "雑費", normal: 1000, saving: 500, labels: [] }] };
var rep = bu.budgetReport(B, list, "2026-11");
eq("予算と実績", rep.rows.map(function (r) { return [r.plan, r.actual, r.has]; }), [[3000, 2000, true], [1000, 0, false]]);
eq("紐づかないラベル", rep.unmapped, [["日用品", 500]]);
eq("パターンの合計", [rep.sumP("normal"), rep.sumP("saving")], [4000, 2500]);
eq("紐づく項目だけの合計", [rep.planT, rep.actT], [3000, 2000]);
eq("ラベルの入力を分ける", bu.parseLabelList("食費、外食費, 日用品  "), ["食費", "外食費", "日用品"]);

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

// --- 給与明細 ---
var rows = [{ ym: "2026-03", kind: "給与", gross: 300000 }, { ym: "2026-05", kind: "給与", gross: 310000 }, { ym: "2026-06", kind: "賞与", gross: 500000 }];
eq("次の月の給与は最後の給与の翌月・同じ額", ps.nextSalary(rows, "sl1", 2026), { id: "sl1", ym: "2026-06", kind: "給与", gross: 310000, commute: 0, note: "見込み" });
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

console.log("OK " + ok + " / NG " + ng);
process.exit(ng ? 1 : 0);
