// 非機能: 性能の目安:  node tests/nfr/performance.test.mjs
//   大きめの架空データで、主な計算が目安の時間内に終わるか。上限は、作ったときの実測（Apple Silicon の Mac・Node 24）の
//   おおよそ 5〜10 倍（短いものは 100ms を下限）にして、遅いマシンや CI でも揺れないようにしている。実測はいつも表示する
import { join } from "node:path";
import { spec, PUBLIC, fixture } from "../lib/spec.mjs";

const { describe, it, ok, done } = spec("nfr/performance");
const P = f => import(join(PUBLIC, f));
const T = await P("domain/ledger/transaction.js");
const { summarizeCashflow } = await P("domain/ledger/cashflow.js");
const { budgetReport } = await P("domain/ledger/budget.js");
const { computeAll } = await P("domain/payroll/payrollYear.js");
const { mergeLedgers } = await P("domain/ledger/document.js");
const C = await P("infrastructure/bankCsv.js");

// かかった時間を測り、上限と並べて表示する
function within(name, limitMs, fn) {
  const t0 = performance.now(); const r = fn(); const ms = performance.now() - t0;
  console.log(`  計測: ${name} ${ms.toFixed(1)}ms（上限 ${limitMs}ms）`);
  ok(ms <= limitMs, `${name} に ${ms.toFixed(0)}ms かかった（上限 ${limitMs}ms）`);
  return r;
}

// 架空の明細。同じ店に何度も行く家計（内容は 200 とおり）。1 日 10 件で、2 万件はおよそ 5 年半
const SHOPS = ["セブンイレブン", "AMAZON CO JP", "ローソン", "東京電力", "JR東日本", "スターバックス", "ユニクロ", "マツモトキヨシ", "楽天市場", "東京ガス"];
const LABELS = ["食費", "日用品", "光熱費", "交通費", "服", "通販"];
const day = i => new Date(Date.UTC(2020, 0, 1) + Math.floor(i / 10) * 86400000).toISOString().slice(0, 10);
const transactions = (n, describe = i => `${SHOPS[i % 10]} 店${i % 20}`) => Array.from({ length: n }, (_, i) => ({
  id: "t" + i, date: day(i), amount: 100 + (i * 37) % 9000, deposit: 0, description: describe(i), balance: null, memo: "",
  label: Math.floor(i / 10) % 10 === 0 ? "" : LABELS[i % 10 % 6] })); // 10 日に 1 日の明細は未分類（店ごとにラベルは同じ）
const TX = transactions(20000);

// 収支の行 100（収入 50・支出 50）、1 年 24 欄すべてに金額
const slots = Array.from({ length: 24 }, (_, k) => `2026-${String((k >> 1) + 1).padStart(2, "0")}-${k % 2 ? "10" : "27"}`);
const row = (id, v) => ({ id, name: id, budget: 1000, values: Object.fromEntries(slots.map(s => [s, v])) });
const OVERVIEW = { year: 2026, incomes: Array.from({ length: 50 }, (_, i) => row("in" + i, 1000 * i)), expenses: Array.from({ length: 50 }, (_, i) => row("ex" + i, 500 * i)) };

// 給与 10 年分（毎月の給与 120 行と、年 2 回の賞与 20 行）
const D = fixture("fixture.json");
const salaryRows = [];
for (let y = 2017; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
  const ym = `${y}-${String(m).padStart(2, "0")}`;
  salaryRows.push({ id: `s${ym}`, ym, kind: "給与", gross: 300000 + (y - 2017) * 10000, commute: 10000 });
  if (m === 6 || m === 12) salaryRows.push({ id: `b${ym}`, ym, kind: "賞与", gross: 500000 });
}
const ledger = txs => ({ labels: LABELS, transactions: txs, overview: OVERVIEW, budget: { pattern: "normal", items: LABELS.map((l, i) => ({ id: "b" + i, name: l, normal: 30000 })) },
  fixed: { months: [], items: [], refunds: {}, halfAdjust: {} }, salary: { settings: D.salary.settings, rows: salaryRows }, tax: { years: {}, resident: D.tax.resident }, ref: D.ref });

describe("収支と予算の集計", () => {
  it("収支の行 100・1 年分の集計（summarizeCashflow）を 100 回しても 100ms 以内（実測 約 5ms）", () => {
    const r = within("summarizeCashflow ×100", 100, () => { let s; for (let i = 0; i < 100; i++) s = summarizeCashflow(OVERVIEW); return s; });
    ok(r.months.length === 12 && r.months[0].inc === 24500 * 50 * 2, "集計の結果");
  });
  it("明細 2 万件の、ラベル別の合計と予算との比べ（labelTotals・budgetReport）は 100ms 以内（実測 約 2ms）", () => {
    within("labelTotals＋budgetReport 2万件", 100, () => { T.labelTotals(TX); return budgetReport(ledger(TX).budget, TX, "2024-05", LABELS); });
  });
});

describe("明細の重複探し", () => {
  it("明細 2 万件の中から二重の組を探す（findDuplicates）のは 2 秒以内（日付ごとに比べる。実測 約 0.3 秒、直す前は 約 3.5 秒）", () => {
    const txs = [...TX, { ...TX[123], id: "dup" }];
    const pairs = within("findDuplicates 2万件", 2000, () => T.findDuplicates(txs));
    ok(pairs.some(p => p.drop.id === "dup"), "足した二重の明細を見つける");
  });
  it("取り込む 1000 件のそれぞれが、明細 2 万件にもうあるか（isDuplicate）を調べるのは 2 秒以内（実測 約 0.2 秒）", () => {
    const incoming = TX.slice(-1000).map(t => ({ ...t, id: undefined }));
    const n = within("isDuplicate 1000件×2万件", 2000, () => incoming.filter(p => T.isDuplicate(TX, p)).length);
    ok(n === 1000, "すべて重複と判定");
  });
});

describe("ラベルの推測と自動振り分け", () => {
  it("明細 2 万件から、ラベルの推測（guessLabel）を 1 件ずつ 100 回しても 1.5 秒以内（実測 約 0.1 秒）", () => {
    const g = within("guessLabel ×100（2万件）", 1500, () => Array.from({ length: 100 }, (_, i) => T.guessLabel(TX, TX[i * 10], LABELS)));
    ok(g.every(Boolean), "どれも推測できる");
  });
  it("取り込む 1000 件に、明細 2 万件からラベルの推測を付ける（labelGuesser で材料を 1 回だけ作る）のは 1 秒以内", () => {
    const incoming = TX.slice(0, 1000).map(t => ({ ...t, label: "" }));
    const g = within("labelGuesser 1000件（2万件）", 1000, () => { const guess = T.labelGuesser(TX, LABELS); return incoming.map(guess); });
    ok(g.every(Boolean), "どれも推測できる");
  });
  it("明細 2 万件のうち未分類 2000 件に、ラベルを自動で付ける（autoLabel）のは 20 秒以内（実測 約 2 秒）", () => {
    const txs = structuredClone(TX);
    const n = within("autoLabel 2万件（未分類 2000件）", 20000, () => T.autoLabel(txs, LABELS));
    ok(n === 2000, `付けた件数 ${n}`);
  });
  // 内容がほぼ毎回違う明細（カードの番号 V123456 や取引番号が付く）。直す前は、キーの覚えが 5000 件で消えて約 33 秒かかっていた
  it("内容が 2 万とおりある明細 2 万件でも、未分類 2000 件の自動振り分けは 5 秒以内（実測 約 0.2 秒）", () => {
    const txs = transactions(20000, i => `V${String(100000 + i)} ${SHOPS[i % 10]}`);
    const n = within("autoLabel 2万件（内容 2万とおり）", 5000, () => T.autoLabel(txs, LABELS));
    ok(n === 2000, `付けた件数 ${n}`);
  });
  // 遅いマシンでも揺れないよう、内容が 200 とおりのときとの比で確かめる（実測 約 4 倍。直す前は 約 20 倍）
  it("内容が 2 万とおりある明細 2 万件からの、ラベルの推測 100 回は、内容が 200 とおりのときの 8 倍以内", () => {
    const time = txs => { const t0 = performance.now(), g = Array.from({ length: 100 }, (_, i) => T.guessLabel(txs, txs[i * 10 + 1], LABELS)); return [performance.now() - t0, g]; };
    const [same] = time(TX), [many, g] = time(transactions(20000, i => `V${String(100000 + i)} ${SHOPS[i % 10]}`));
    console.log(`  計測: guessLabel ×100（2万件）内容 200とおり ${same.toFixed(0)}ms・内容 2万とおり ${many.toFixed(0)}ms（${(many / same).toFixed(1)} 倍）`);
    ok(many <= same * 8, `${(many / same).toFixed(1)} 倍かかった`);
    ok(g.every(Boolean), "どれも推測できる");
  });
});

describe("給与の計算", () => {
  it("給与 10 年分（給与 120 行・賞与 20 行）の、控除・手取り・年ごとの税金の計算（computeAll）は 100ms 以内（実測 約 5ms）", () => {
    const R = within("computeAll 10年分", 100, () => computeAll(ledger([])));
    ok(Object.keys(R.rows).length === 140 && Object.keys(R.tax).length === 10, "140 行・10 年分を計算");
  });
});

describe("CSV の読み取り", () => {
  it("明細 CSV 1 万行の文字コードの判定・分割・列の推測・明細への変換は 500ms 以内（実測 約 50ms）", () => {
    const text = "日付,摘要,支払い金額,預かり金額,差引残高\r\n" + TX.slice(0, 10000).map((t, i) => `${t.date.replaceAll("-", "/")},"${t.description}",${t.amount},,${1000000 - i}`).join("\r\n");
    const bytes = new TextEncoder().encode(text);
    const out = within("CSV 1万行", 500, () => { const rows = C.parseCSV(C.decode(bytes).text); return C.toTransactions(rows, C.guessMapping(rows)); });
    ok(out.length === 10000 && out[0].amount === TX[0].amount, "1 万件の明細になる");
  });
});

describe("同期のまとめ", () => {
  it("明細 2 万件の家計簿を 3 者でまとめる（mergeLedgers）のは 500ms 以内（実測 約 40ms）", () => {
    const base = ledger(TX), local = structuredClone(base), remote = structuredClone(base);
    local.transactions.push({ id: "L", date: "2026-01-01", amount: 1, deposit: 0, description: "こちらで足した" });
    remote.transactions[5].memo = "向こうで直した"; remote.transactions.splice(100, 1);
    const m = within("mergeLedgers 2万件", 500, () => mergeLedgers(base, local, remote, true));
    ok(m.transactions.length === 20000 && m.transactions[5].memo === "向こうで直した" && m.transactions.at(-1).id === "L", "両方の変更が残る");
  });
});

await done();
