// 収支概要（支払日ごとの収入・支出の予定と実績）
// 1 か月は、給料日から固定費最終引き落とし日まで。月の収支差は、その 2 つの日の合計
import { payDates, addMonths, dayOf } from "../shared/calendar.js";

const isDay = v => Number.isInteger(v) && v >= 1 && v <= 31;
// 給料日と固定費最終引き落とし日（31 は月末）。決めていなければスプレッドシートと同じ 27日・10日
export const paydayOf = O => isDay(O.payday) ? O.payday : 27;
// 引き落とし日は月ごとに変えられる（lastDebits: { "2026-12": 8 }）。変えていない月は、ふだんの日（lastDebit）
export const usualLastDebit = O => isDay(O.lastDebit) ? O.lastDebit : 10;
export const lastDebitOf = (O, ym) => isDay(O.lastDebits?.[ym]) ? O.lastDebits[ym] : usualLastDebit(O);
// ym の月だけ変える。ふだんの日と同じなら、変えていない月に戻す
export function setLastDebit(O, ym, day) {
  O.lastDebits ??= {};
  if (day === usualLastDebit(O)) delete O.lastDebits[ym]; else O.lastDebits[ym] = day;
}
// ふだんの日を変え、月ごとの日を消して、すべての月をそろえる
export function setAllLastDebits(O, day) { O.lastDebit = day; O.lastDebits = {}; }

// ym の月の、給料日と固定費最終引き落とし日の日付。引き落とし日が給料日より後の日なら同じ月、そうでなければ翌月
export function periodOf(O, ym) {
  const pay = paydayOf(O), last = lastDebitOf(O, ym);
  return { start: dayOf(ym, pay), end: dayOf(last > pay ? ym : addMonths(ym, 1), last) };
}
// 金額の欄の名前（"2026-01-27"・"2026-02-10"）→ 実際の日付
export function slotDate(O, slot) {
  const ym = slot.slice(0, 7);
  return slot.endsWith("-27") ? periodOf(O, ym).start : periodOf(O, addMonths(ym, -1)).end;
}

export function summarizeCashflow(O) {
  const dates = payDates(O.year);
  const sum = (rows, d) => rows.reduce((a, r) => a + (Number(r.values[d]) || 0), 0);
  const perDate = dates.map(d => ({d, inc: sum(O.incomes, d), exp: sum(O.expenses, d)}));
  const months = [];
  for (let m = 0; m < 12; m++){
    const a = perDate[m*2], b = perDate[m*2+1];
    months.push({m: m + 1, inc: a.inc + b.inc, exp: a.exp + b.exp, diff: a.inc + b.inc - a.exp - b.exp});
  }
  const budgetExp = O.expenses.reduce((a, r) => a + (Number(r.budget) || 0), 0);
  return {dates, perDate, months, budgetExp};
}

// 今見せる月。固定費最終引き落とし日まではその月を見せ、過ぎたら次の月にする（27日・10日なら、2/10 までは 1月、2/11 からは 2月）
export function currentPeriod(now, O = {}) {
  const pad = n => String(n).padStart(2, "0"), ym = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`, today = `${ym}-${pad(now.getDate())}`;
  const k = [-1, 0, 1].map(n => addMonths(ym, n)).find(k => periodOf(O, k).end >= today);
  return { y: Number(k.slice(0, 4)), m: Number(k.slice(5)) };
}
// 今見せる月。表示中の年でなければ null
export function currentPeriodMonth(now, year, O) {
  const p = currentPeriod(now, O);
  return p.y === year ? p.m : null;
}

export const newIncome = (id, name = "新しい収入") => ({id, name, account: "", values: {}});
export const newExpense = id => ({id, group: "", name: "新しい支出", budget: null, values: {}});

// 名前で収入の行を探す。無ければ作る
export function incomeRowNamed(O, name, newId) {
  return O.incomes.find(r => r.name === name) || (O.incomes.push(newIncome(newId(), name)), O.incomes.at(-1));
}
