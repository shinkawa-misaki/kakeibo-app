// 非機能: 信頼性・互換性:  node tests/nfr/reliability.test.mjs
//   前の版の家計簿を読める・壊れた入力で例外を投げない・計算は入力を書き換えない・お金の計算に浮動小数の誤差が出ない
import { join } from "node:path";
import { spec, PUBLIC } from "../lib/spec.mjs";
import { currentLedger, legacyLedger } from "./support/ledgers.mjs";
import { renderAll } from "./support/render.mjs";

const { describe, it, eq, ok, done } = spec("nfr/reliability");
const P = f => import(join(PUBLIC, f));
const T = await P("domain/ledger/transaction.js");
const CF = await P("domain/ledger/cashflow.js");
const { budgetReport } = await P("domain/ledger/budget.js");
const { balanceSchedule } = await P("domain/ledger/sharedCost.js");
const { SETUP_NEEDS } = await P("domain/ledger/setupCheck.js");
const { firstSteps } = await P("domain/ledger/firstSteps.js");
const DOC = await P("domain/ledger/document.js");
const A = await P("domain/ledger/assets.js");
const { extractYear } = await P("domain/ledger/yearArchive.js");
const PT = await P("domain/payroll/payrollTables.js");
const { computeAll } = await P("domain/payroll/payrollYear.js");
const { salaryRow } = await P("domain/payroll/payslip.js");
const { planNetPayReflection } = await P("domain/payroll/netPayReflection.js");
const C = await P("infrastructure/bankCsv.js");
const { parsePastedText } = await P("infrastructure/pasteText.js");
const { evalArithmetic } = await P("application/arithmetic.js");

// 計算結果の数のうち、整数でないもの（率の欄 xxxRate を除く）
const fractions = (v, path = "") => typeof v === "number" ? (Number.isInteger(v) || /Rate$/.test(path) ? [] : [`${path}=${v}`])
  : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => fractions(x, path ? `${path}.${k}` : k)) : [];

describe("前の版の家計簿（資産・健康保険の種類・setup が無い、ラベル「計上済」）を読んでも壊れない", () => {
  it("家計簿として開ける形と判定し、初期設定の画面は出さない（setup が無い＝使い始めている）", () => {
    const L = legacyLedger();
    eq([DOC.isLedger(L), DOC.needsSetup(L)], [true, false]);
  });
  it("ラベル「計上済」を、ラベルの一覧・明細・予算の項目で「振替」にそろえ、2 回目は何も変えない", () => {
    const L = legacyLedger();
    eq(T.renameAlreadyCounted(L), true);
    eq([L.labels, L.transactions[1].label, L.budget.items[1].labels], [["食費", "振替", "光熱費"], "振替", ["振替"]]);
    eq(T.renameAlreadyCounted(L), false);
  });
  it("「振替」にそろえたあとは、家賃の明細が予算の実績と変動費の集計から外れず、予算の項目に数える", () => {
    const L = legacyLedger(); T.renameAlreadyCounted(L);
    const r = budgetReport(L.budget, L.transactions, "2025-11", L.labels);
    eq(r.rows.map(x => [x.it.name, x.plan, x.actual]), [["食費", 40000, 1500], ["家賃", 80000, 80000]]);
    eq(r.unmapped, [["未分類", 700]]);
  });
  it("健康保険の種類が無い設定（前の版の手入力の料率）や、前の版の「健康保険組合・共済など」は「共済組合・その他」として、手で入れた料率で計算する", () => {
    const L = legacyLedger();
    eq(PT.healthKindOf(L.salary.settings), PT.OTHER);
    eq(PT.healthKindOf({ healthKind: "健康保険組合・共済など" }), PT.OTHER);
    eq(PT.healthKindOf({ healthKind: "" }), PT.OTHER);
    eq(PT.ratesFor(L.salary.settings, "2025-11").healthRate, 5);
  });
  it("資産の無い家計簿: 足りない資産の種類を知らせ、振替は使わず、収入の行の口座は空のまま（例外を投げない）", () => {
    const L = legacyLedger();
    eq([A.missingKinds(L.assets), A.canRoute(L.assets), A.rowAsset(L.overview.incomes[0], L.assets || [])], [["cash", "bank"], false, ""]);
    eq(T.labelTotals(L.transactions), { 食費: 1500, 計上済: 80000, 未分類: 700 });
  });
  it("収支の集計・固定費の残高（期首残高なし）・はじめにやること・初期設定の不足の知らせを計算できる", () => {
    const L = legacyLedger();
    eq(CF.summarizeCashflow(L.overview).months[10], { m: 11, inc: 280000 + 93333, exp: 80000 + 26667, diff: 280000 + 93333 - 80000 - 26667 });
    eq(balanceSchedule(L.fixed), [{ m: "2025-11", total: 5000, shared: 5000, half: 2500, refund: 0, bal: 0 }]);
    eq(firstSteps(L).count, 4);
    for (const [k, f] of Object.entries(SETUP_NEEDS)) ok(typeof f(L, "2025-11", 2025) === "string", `初期設定の ${k}`);
    eq(SETUP_NEEDS.insurance(L, "2025-11"), "健康保険の種類を選んでください。");
  });
  it("給与・税金の計算（computeAll）ができ、金額はすべて整数", () => {
    const R = computeAll(legacyLedger());
    eq(Object.keys(R.rows), ["s1", "s2", "s3"]);
    ok(R.rows.s1.health === Math.floor(R.rows.s1.std * 5 / 100) - R.rows.s1.child, "手で入れた 5% で健康保険料を計算");
    eq(fractions(R), []);
  });
  it("前の版の家計簿と今の形の家計簿を、同期でまとめられる（例外を投げず、家計簿として開ける形になる）", () => {
    const m = DOC.mergeLedgers(legacyLedger(), legacyLedger(), currentLedger(), true);
    eq(DOC.isLedger(m), true);
    eq(DOC.isLedger(DOC.mergeLedgers(currentLedger(), legacyLedger(), currentLedger(), false)), true);
  });
  it("前の版の家計簿で、すべてのタブ・初期設定の各段・取り込みのダイアログを描いても、例外を投げない", async () => {
    const { html, errors } = await renderAll(legacyLedger());
    eq(errors, {});
    ok(Object.keys(html).length >= 15 && Object.values(html).every(h => h.length > 0), "描けない画面がある");
  });
});

describe("中身の足りない家計簿でも、描く前に補えば、すべての画面が描ける", () => {
  it("住民税の設定が 1 つも無い・収支の行に金額の欄が無い家計簿", async () => {
    const d = currentLedger(); d.tax.resident = []; d.overview.incomes.forEach(r => delete r.values); d.overview.expenses.forEach(r => delete r.values);
    ok(DOC.repairLedger(d, 2027), "補った");
    const { errors } = await renderAll(d);
    eq(errors, {});
  });
});

describe("壊れた・途中の入力でも例外を投げず、決まった結果を返す", () => {
  const csv = text => { const rows = C.parseCSV(text); return C.toTransactions(rows, C.guessMapping(rows)); };
  it("空の CSV・見出しだけの CSV・空の貼り付け・空のファイルは、明細 0 件", () => {
    eq([csv(""), csv("\n\n"), csv("日付,内容,出金\n"), parsePastedText(""), parsePastedText("ただの文章です")], [[], [], [], [], []]);
    eq(C.decode(new Uint8Array()), { text: "", encoding: "utf-8" });
    eq(C.guessMapping([]).date, -1);
  });
  it("数字でない金額・無い日付（2/30）・欄の足りない行だけを飛ばし、ほかの行は読む", () => {
    const good = Array.from({ length: 10 }, (_, i) => `2026/01/${String(i + 10)},スーパー${i},${100 * (i + 1)},,${5000 - i}`);
    const out = csv(["日付,摘要,支払い金額,預かり金額,差引残高", "2026/01/05,スーパー,abc,,1000", "2026/02/30,スーパー,500,,900", "2026/01/09,電気", ...good].join("\n"));
    eq(out.map(t => [t.date, t.amount]), good.map((_, i) => [`2026-01-${i + 10}`, 100 * (i + 1)]));
  });
  it("金額・日付の読み取りは、読めない文字に null を返す", () => {
    eq(["", "abc", "12a", "--5", null, undefined].map(C.parseAmount), [null, null, null, null, null, null]);
    eq(["", "abc", "2026/02/30", "2026/13/01", "1899/01/01", null, undefined].map(C.parseDate), [null, null, null, null, null, null, null]);
  });
  it("入力欄の式は、読めない・割り切れない（0 で割る）・大きすぎる式に null を返す", () => {
    eq(["", "abc", "1/0", "((1)", "1+", "9".repeat(400), "9".repeat(200) + "*" + "9".repeat(200)].map(evalArithmetic), [null, null, null, null, null, null, null]);
  });
  it("金額の読み取りは、大きすぎる数（Infinity になる桁）に null を返す", () => {
    eq([C.parseAmount("9".repeat(309)), C.parseAmount("9".repeat(400))], [null, null]);
  });
  it("収支の集計は、数字でない金額・空の金額を 0 として数える", () => {
    const O = { year: 2026, incomes: [{ id: "a", values: { "2026-01-27": "abc", "2026-02-10": null, "2026-02-27": "" } }], expenses: [{ id: "b", values: { "2026-01-27": "1200" } }] };
    const r = CF.summarizeCashflow(O);
    eq([r.months[0], r.months[1].inc, r.budgetExp], [{ m: 1, inc: 0, exp: 1200, diff: -1200 }, 0, 0]);
  });
  it("収支の集計は、金額の欄（values）の無い行があっても例外を投げない", () => {
    eq(CF.summarizeCashflow({ year: 2026, incomes: [{ id: "a", name: "x" }], expenses: [] }).months[0].inc, 0);
  });
  it("明細の集計・推測・重複探しは、金額・内容・日付の欠けた明細でも例外を投げない", () => {
    const broken = [{}, { amount: "abc", label: "食費" }, { amount: null, label: "食費" }, { date: "2026-01-01" }, { description: null, label: "x" }];
    eq(T.labelTotals(broken), { 未分類: 0, 食費: 0, x: 0 });
    eq([T.guessLabel(broken, {}), T.guessLabel(broken, ""), T.guessLabel([], "セブンイレブン")], ["", "", ""]);
    // 日付・金額・内容の無い明細どうし（{} と、金額 null・内容 null の明細）は同じとみなす。金額が読めない（"abc"）明細と日付のある明細は別
    eq(T.findDuplicates(broken).map(p => [broken.indexOf(p.keep), broken.indexOf(p.drop)]), [[0, 2], [0, 4]]);
    eq(T.isDuplicate(broken, {}), true);
    eq(T.autoLabel(structuredClone(broken), ["食費"]), 0);
  });
  it("家計簿として開けない形（null・文字・配列・欄の足りないもの）は、例外ではなく false を返す", () => {
    eq([null, undefined, 1, "x", [], {}, { labels: "x" }, { ...currentLedger(), tax: { years: [], resident: [] } }].map(DOC.isLedger), [false, false, false, false, false, false, false, false]);
  });
  it("給与の計算は、数字でない総支給・空の行・とても大きな総支給でも例外を投げず、金額は有限の整数", () => {
    const base = currentLedger();
    const run = rows => computeAll({ salary: { settings: base.salary.settings, rows }, ref: base.ref, tax: { years: {}, resident: base.tax.resident } });
    eq(Object.keys(run([]).rows), []);
    const r = run([{ id: "a", ym: "2026-01", kind: "給与", gross: "abc" }, { id: "b", ym: "2026-02", kind: "給与" }, { id: "c", ym: "2026-03", kind: "給与", gross: 1e10 }]);
    eq([r.rows.a.gross, r.rows.a.incomeTax, r.rows.b.gross, r.rows.b.incomeTax], [0, 0, 0, 0]);
    ok(Object.values(r.rows.c).every(v => typeof v !== "number" || Number.isFinite(v)), "有限");
    eq(fractions(r.rows), []);
  });
  it("住民税の設定が 1 つも無い家計簿でも、給与の計算は例外を投げず、標準の税率で計算する", () => {
    const base = currentLedger();
    const R = computeAll({ salary: base.salary, ref: base.ref, tax: { years: {}, resident: [] } });
    const std = computeAll({ salary: base.salary, ref: base.ref, tax: { years: {}, resident: [{ from: 2000, designated: false, cityRate: 6, prefRate: 4, flatCity: 3000, flatPref: 2000 }] } });
    ok(R.rows.s1, "給与の行を計算した");
    const y = Object.keys(std.tax).at(-1);
    eq([R.tax[y].preCity, R.tax[y].prePref, R.tax[y].flatCity], [std.tax[y].preCity, std.tax[y].prePref, std.tax[y].flatCity]);
  });
});

describe("計算は入力の家計簿を書き換えない（純粋な関数）", () => {
  const cases = [
    ["summarizeCashflow", d => CF.summarizeCashflow(d.overview)],
    ["periodOf・currentPeriod・prevMonthCopies", d => [CF.periodOf(d.overview, "2026-03"), CF.currentPeriod(new Date(2026, 2, 15), d.overview), CF.prevMonthCopies(d.overview, "2026-03")]],
    ["budgetReport", d => budgetReport(d.budget, d.transactions, "2026-03", d.labels)],
    ["labelTotals・transactionMonths", d => [T.labelTotals(d.transactions), T.transactionMonths(d.transactions)]],
    ["guessLabel・isDuplicate・findDuplicates・dropAdjacentDuplicates", d => [T.guessLabel(d.transactions, d.transactions.at(-1), d.labels), T.isDuplicate(d.transactions, d.transactions[0]), T.findDuplicates(d.transactions), T.dropAdjacentDuplicates(d.transactions)]],
    ["assetBalance・missingKinds", d => [A.assetBalance((d.assets || [{ id: "as1" }])[0], d.transactions, "2026-12-31"), A.missingKinds(d.assets)]],
    ["balanceSchedule", d => balanceSchedule(d.fixed)],
    ["computeAll", d => computeAll(d)],
    ["planNetPayReflection", d => planNetPayReflection(d.overview, d.salary.rows, computeAll(d))],
    ["ratesFor・dependentsFor", d => [PT.ratesFor(d.salary.settings, "2026-05"), PT.dependentsFor(d.salary.settings, d.tax.years[2026], 2026, 4200000)]],
    ["firstSteps・SETUP_NEEDS", d => [firstSteps(d), Object.values(SETUP_NEEDS).map(f => f(d, "2026-03", 2026))]],
    ["isLedger・sameLedger・mergeLedgers", d => [DOC.isLedger(d), DOC.sameLedger(d, d), DOC.mergeLedgers(d, d, d, true)]],
    ["extractYear", d => extractYear(d, 2026)],
  ];
  for (const [name, f] of cases) {
    it(`${name} は、渡した家計簿（今の形・前の版の形）を変えない`, () => {
      for (const make of [currentLedger, legacyLedger]) {
        const d = make(), before = structuredClone(d);
        f(d);
        eq(d, before, make.name);
      }
    });
  }
  it("mergeLedgers は、3 つの家計簿（前に同期した内容・こちら・向こう）のどれも変えない", () => {
    const b = currentLedger(), l = currentLedger(), r = currentLedger();
    l.transactions.push({ id: "L", date: "2026-04-01", amount: 1 }); r.transactions[0].memo = "向こう"; r.labels.push("新しい");
    const copies = structuredClone([b, l, r]);
    DOC.mergeLedgers(b, l, r, true); DOC.mergeLedgers(b, l, r, false);
    eq([b, l, r], copies);
  });
});

describe("お金の計算に浮動小数の誤差が出ない（円未満は切り捨て）", () => {
  // 料率（%）を 100 万倍した整数で、正確に切り捨てた額
  const exact = (amount, rate) => { const [i, f = ""] = String(rate).split("."); return Number(BigInt(amount) * BigInt(i + f.padEnd(6, "0")) / 100000000n); };
  const RATES = [0.45, 0.5, 0.55, 0.6, 0.7, 1.15, 3.91, 4.635, 4.925, 4.95, 5, 9.15, 0.115, 0.23];
  const AMOUNTS = Array.from({ length: 300 }, (_, i) => 5000 + i * 3000);
  it("この範囲には、素直に Math.floor(額 × 率 ÷ 100) とすると 1 円ずれる組がある（確かめる意味がある）", () => {
    let n = 0; for (const a of AMOUNTS) for (const r of RATES) if (Math.floor(a * r / 100) !== exact(a, r)) n++;
    ok(n > 50, `ずれる組 ${n}`);
  });
  it("給与 1 回分の雇用保険・子ども・子育て支援金・健康保険（別々に計算する協会けんぽ）・厚生年金は、正確に円未満を切り捨てた額", () => {
    const ref = currentLedger().ref, bad = [];
    for (const a of AMOUNTS) for (const r of RATES) {
      const S = { healthRate: r, childRate: r, pensionRate: r, employRate: r, separate: true, pensionMin: 0, dependents: 0 };
      const c = salaryRow({ ym: "2026-06", kind: "給与", gross: a, commute: 0, std: a }, S, ref, null, null);
      const want = { employ: exact(a, r), child: exact(a, r), health: exact(a, r), pension: exact(Math.min(a, 650000), r) };
      for (const k of Object.keys(want)) if (c[k] !== want[k]) bad.push(`${k} 額 ${a} 率 ${r}: ${c[k]}（正しくは ${want[k]}）`);
    }
    ok(!bad.length, `${bad.length} 件ずれた:\n     ${bad.slice(0, 5).join("\n     ")}`);
  });
  it("健康保険組合など（健保＋支援金の料率の額から支援金を引く）も、正確に円未満を切り捨てた額の差", () => {
    const ref = currentLedger().ref, bad = [];
    for (const a of AMOUNTS) for (const [h, k] of [[4.885, 0.115], [4.635, 0.115], [3.91, 0.23], [5.25, 0.115]]) {
      const c = salaryRow({ ym: "2026-06", kind: "給与", gross: a, std: a }, { healthRate: h, childRate: k, pensionRate: 9.15, employRate: 0.5, separate: false, dependents: 0 }, ref, null, null);
      const want = exact(a, Math.round((h + k) * 1e6) / 1e6) - exact(a, k);
      if (c.health !== want) bad.push(`額 ${a} 健保 ${h} 支援金 ${k}: ${c.health}（正しくは ${want}）`);
    }
    ok(!bad.length, bad.slice(0, 5).join("\n     "));
  });
  it("給与・賞与・年ごとの税金（computeAll）の金額は、どれも整数（率の欄を除く）", () => {
    eq(fractions(computeAll(currentLedger())), []);
  });
  it("協会けんぽなどの料率の折半は、小数の誤差を残さない（例: 9.85 ÷ 2 = 4.925）", () => {
    for (const kind of [PT.KYOKAI, PT.SEAMEN]) for (const ym of ["2025-05", "2026-05", "2027-05"]) for (const care of ["", "40〜64歳"]) {
      const q = PT.ratesFor({ healthKind: kind, healthPref: "東京都", care }, ym);
      for (const k of ["healthRate", "pensionRate", "childRate", "employRate"]) ok(Math.abs(q[k] * 1e6 - Math.round(q[k] * 1e6)) < 1e-6, `${kind} ${ym} ${k}=${q[k]}`);
    }
  });
  it("入力欄の式の小数は、誤差を残さない（0.1+0.2 = 0.3、1.1×3 = 3.3、3.5万 = 35000）", () => {
    eq(["0.1+0.2", "1.1*3", "3.5万", "1000/3*3", "19.99*100"].map(evalArithmetic), [0.3, 3.3, 35000, 1000, 1999]);
  });
  it("収支の集計の金額は、欄の整数をそのまま足した整数", () => {
    const r = CF.summarizeCashflow(currentLedger().overview);
    eq(fractions(r.months), []);
    // 1 月 = 給料日の欄（1/27）と翌月の固定費最終引き落とし日の欄（2/10）。収入 300,000＋100,000、支出 家賃 90,000＋30,000・電気 7,000＋2,333
    eq(r.months[0], { m: 1, inc: 400000, exp: 129333, diff: 270667 });
  });
});

await done();
