// 家計簿の文書（data.json と同じ形）の全体にかかわるルール
import { equal, merge } from "../shared/merge.js";
import { SALARY } from "../payroll/payslip.js";

const LISTS = [["labels"], ["transactions"], ["overview", "incomes"], ["overview", "expenses"], ["budget", "items"],
  ["fixed", "months"], ["fixed", "items"], ["salary", "rows"], ["tax", "resident"]];
const OBJECTS = [["salary", "settings"], ["tax", "years"], ["ref"], ["fixed", "refunds"], ["fixed", "halfAdjust"]];
const at = (o, path) => path.reduce((v, k) => v?.[k], o);

// 家計簿のデータとして開ける形か
export const isLedger = d => LISTS.every(p => Array.isArray(at(d, p)))
  && OBJECTS.every(p => { const v = at(d, p); return v && typeof v === "object" && !Array.isArray(v); });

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
