// 家計簿の文書（data.json と同じ形）の全体にかかわるルール
import { equal, merge } from "../shared/merge.js";
import { SALARY } from "../payroll/payslip.js";
import { standardResidentSetting } from "../tax/municipalities.js";

const LISTS = [["labels"], ["transactions"], ["overview", "incomes"], ["overview", "expenses"], ["budget", "items"],
  ["fixed", "months"], ["fixed", "items"], ["salary", "rows"], ["tax", "resident"]];
const OBJECTS = [["salary", "settings"], ["tax", "years"], ["ref"], ["fixed", "refunds"], ["fixed", "halfAdjust"]];
const at = (o, path) => path.reduce((v, k) => v?.[k], o);

// 家計簿のデータとして開ける形か
export const isLedger = d => LISTS.every(p => Array.isArray(at(d, p)))
  && OBJECTS.every(p => { const v = at(d, p); return v && typeof v === "object" && !Array.isArray(v); });

// 開ける形でも、画面が前提にしている中身の足りない家計簿（手で直した data.json など）を補う。補ったら true
//   収支の行の金額の欄（values）が無ければ空にする。
//   住民税の自治体設定が 1 行も無ければ、標準の税率の行を足す。2023 年度までは均等割の内訳が違う（復興特別税）ので、その年度までの行と、
//   2024 年度から今の年度の標準の行の 2 つ。自治体を選んでいない行なので、年 1 回の自動更新の対象ではない（税金タブで自治体を選ぶと入れ替わる）
export function repairLedger(d, year) {
  let changed = false;
  for (const r of [...d.overview.incomes, ...d.overview.expenses]) if (!r.values || typeof r.values !== "object") { r.values = {}; changed = true; }
  if (!d.tax.resident.length) { d.tax.resident.push({ from: 2000, ...standardResidentSetting(2023) }, { from: 2024, ...standardResidentSetting(Math.max(year, 2024)) }); changed = true; }
  return changed;
}

// 雛形（blank.json）から、今日始める空の家計簿を作る
export function newLedger(blank, now) {
  const doc = structuredClone(blank), y = now.getFullYear();
  doc.overview.year = y;
  doc.fixed.months = [`${y}-${String(now.getMonth() + 1).padStart(2, "0")}`];
  doc.tax.years = {[y]: {}};
  return doc;
}

// 初期設定の画面を最初に出すか。setup は空の家計簿だけに付いていて、設定を終えると消える。もう使い始めていれば出さない
export const needsSetup = d => !!d.setup && !d.transactions.length && !d.salary.rows.length;

// 収支タブで見ている年は、端末ごとに違ってよいので同期しない
const shared = d => ({...d, overview: {...d.overview, year: 0}});
export const sameLedger = (a, b) => equal(shared(a), shared(b));

// 2 台で別々に足した同じ月の給与は、1 行にまとめる（ID が違うので、そのままだと二重に計算される）。賞与は月に 2 回ありうるので触らない
function joinSameMonth(base, local, remote, merged, localWins) {
  const ids = d => new Set(d.salary.rows.map(r => r.id)), B = ids(base), L = ids(local), R = ids(remote);
  let rows = merged.salary.rows;
  for (const mine of rows.filter(r => r.kind === SALARY && !B.has(r.id) && !R.has(r.id))) {
    const theirs = rows.find(r => r.kind === SALARY && r.ym === mine.ym && !B.has(r.id) && !L.has(r.id));
    if (theirs) rows = rows.filter(r => r !== mine).map(r => r === theirs ? {...merge({}, mine, theirs, localWins), id: theirs.id} : r);
  }
  return {...merged, salary: {...merged.salary, rows}};
}
export function mergeLedgers(base, local, remote, localWins) {
  const m = joinSameMonth(base, local, remote, merge(shared(base), shared(local), shared(remote), localWins), localWins);
  return {...m, overview: {...m.overview, year: local.overview.year}};
}
