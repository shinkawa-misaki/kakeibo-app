// 年末に残す 1 年分のバックアップ（data_repository.py の extract_year・has_year・backup_year と同じ規則）
import { payDates } from "../shared/calendar.js";
import { assetBalance } from "./assets.js";

const num = v => typeof v === "number" ? v : 0;
const pick = (o, ok) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => ok(k)));
// 金額の入れ物は、その年の金額に入れた式（formulas）も残す
const pickValues = (o, ok) => { const f = pick(o?.formulas, ok); return {...pick(o, ok), ...(Object.keys(f).length ? { formulas: f } : {})}; };
const rowsOf = d => [...(d.overview?.incomes || []), ...(d.overview?.expenses || [])];

// その年の記録（明細・収支・固定費・給与のどれか）があるか
export function hasYear(doc, year) {
  const inYear = k => String(k || "").startsWith(`${year}-`), dates = new Set(payDates(year)), F = doc.fixed || {};
  return (doc.transactions || []).some(t => inYear(t.date))
    || rowsOf(doc).some(r => Object.keys(r.values || {}).some(d => dates.has(d)))
    || (F.items || []).some(it => Object.keys(it.values || {}).some(inYear))
    || Object.keys(F.refunds || {}).some(inYear)
    || (doc.salary?.rows || []).some(r => inYear(r.ym));
}

// その年の最初の月の、立て替えの残高（1 年分だけにしても残高が変わらないようにする）
function balanceAtFirstMonth(F, year) {
  let bal = num(F.startBalance);
  for (const [i, m] of (F.months || []).entries()) {
    if (i) {
      for (const it of F.items || []) bal += num(it.values?.[m]) / (it.share === "full" ? 1 : 2);
      bal += num(F.halfAdjust?.[m]) - num(F.refunds?.[m]);
    }
    if (m.startsWith(`${year}-`)) break;
  }
  return bal;
}

// 1 年分だけを取り出す。給与・税金は計算に前の年の値が要るので、その年までの分をすべて残す
export function extractYear(doc, year) {
  const out = structuredClone(doc), inYear = k => k.startsWith(`${year}-`), dates = new Set(payDates(year));
  const before = `${year - 1}-12-31`; // 資産の残高は、前の年の終わりの残高から始める
  for (const a of out.assets || []) if (!a.asOf || a.asOf < before) { a.balance = assetBalance(a, out.transactions, before); a.asOf = before; }
  out.transactions = out.transactions.filter(t => inYear(t.date || ""));
  out.overview.year = year;
  for (const r of rowsOf(out)) r.values = pickValues(r.values, d => dates.has(d));
  const F = out.fixed;
  F.startBalance = balanceAtFirstMonth(F, year);
  F.months = F.months.filter(inYear);
  F.refunds = pickValues(F.refunds, inYear); F.halfAdjust = pickValues(F.halfAdjust, inYear);
  for (const it of F.items) it.values = pickValues(it.values, inYear);
  out.salary.rows = out.salary.rows.filter(r => (r.ym || "") <= `${year}-12`);
  out.tax.years = pick(out.tax.years, k => Number(k) <= year);
  return out;
}

// 今日バックアップする年と、すでにあっても書き直すか。12月31日はその年を書き直し、ほかの日は前の年が無ければ作る
export function yearToArchive(now) {
  const last = now.getMonth() === 11 && now.getDate() === 31;
  return {year: last ? now.getFullYear() : now.getFullYear() - 1, rewrite: last};
}
