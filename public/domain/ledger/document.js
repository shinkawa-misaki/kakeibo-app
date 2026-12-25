// 家計簿の文書（data.json と同じ形）の全体にかかわるルール
import { equal, merge } from "../shared/merge.js";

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

// 収支タブで見ている年は、端末ごとに違ってよいので同期しない
const shared = d => ({...d, overview: {...d.overview, year: 0}});
export const sameLedger = (a, b) => equal(shared(a), shared(b));
export function mergeLedgers(base, local, remote, localWins) {
  const m = merge(shared(base), shared(local), shared(remote), localWins);
  return {...m, overview: {...m.overview, year: local.overview.year}};
}
