// 収支概要（支払日ごとの収入・支出の予定と実績）
// 月の収支差は「その月の 27日」と「翌月 10日」の合計（スプレッドシートと同じ区切り）
import { payDates } from "../shared/calendar.js";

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

// 今日が属する期（当月 27日〜翌月 10日）の月。27日より前なら前月の期。表示中の年でなければ null
export function currentPeriodMonth(now, year) {
  const curM = now.getFullYear() === year ? now.getMonth() + 1 : null;
  let cur = curM ? (now.getDate() >= 27 ? curM : curM - 1) : null; if (cur === 0) cur = null;
  return cur;
}

export const newIncome = (id, name = "新しい収入") => ({id, name, account: "", values: {}});
export const newExpense = id => ({id, group: "", name: "新しい支出", budget: null, values: {}});

// 名前で収入の行を探す。無ければ作る
export function incomeRowNamed(O, name, newId) {
  return O.incomes.find(r => r.name === name) || (O.incomes.push(newIncome(newId(), name)), O.incomes.at(-1));
}
