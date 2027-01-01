// 収支概要（支払日ごとの収入・支出の予定と実績）
// 1 か月は、給料日から固定費最終引き落とし日まで。月の収支差は、その 2 つの日の合計
import { payDates, addMonths, dayOf } from "../shared/calendar.js";

const isDay = v => Number.isInteger(v) && v >= 1 && v <= 31;
// 給料日（payday）と固定費最終引き落とし日（lastDebit）。31 は月末。決めていなければスプレッドシートと同じ 27日・10日
// 給料日は、変えた月から先すべてに効く（paydays: { "2026-12": 25 } なら 12月から 25日）。
// 引き落とし日は、その月だけに効く（lastDebits: { "2026-12": 8 }）。どちらにも当たらない月は、ふだんの日
const DAYS = { payday: { each: "paydays", first: 27, onward: true }, lastDebit: { each: "lastDebits", first: 10 } };
export const usualDay = (O, key) => isDay(O[key]) ? O[key] : DAYS[key].first;
export function dayFor(O, key, ym) {
  const { each, onward } = DAYS[key], days = O[each] || {};
  const at = onward ? Object.keys(days).filter(k => k <= ym && isDay(days[k])).sort().at(-1) : ym;
  return isDay(days[at]) ? days[at] : usualDay(O, key);
}
// ym の月の日を決める。給料日なら、先の月で決めていた日も消して、ym から先をそろえる
export function setDay(O, key, ym, day) {
  const { each, onward } = DAYS[key], days = O[each] ??= {};
  for (const k of Object.keys(days)) if (k === ym || (onward && k > ym)) delete days[k];
  if (dayFor(O, key, ym) !== day) days[ym] = day; // 決めなくてもその日になるなら、残さない
}
// ふだんの日を変え、月ごとの日を消して、すべての月をそろえる
export function setAllDays(O, key, day) { O[key] = day; O[DAYS[key].each] = {}; }

// ym の月の、給料日と固定費最終引き落とし日の日付。引き落とし日が給料日より後の日なら同じ月、そうでなければ翌月
export function periodOf(O, ym) {
  const pay = dayFor(O, "payday", ym), last = dayFor(O, "lastDebit", ym);
  return { start: dayOf(ym, pay), end: dayOf(last > pay ? ym : addMonths(ym, 1), last) };
}
// 金額の欄の名前（"2026-01-27"・"2026-02-10"）→ 実際の日付
export function slotDate(O, slot) {
  const ym = slot.slice(0, 7);
  return slot.endsWith("-27") ? periodOf(O, ym).start : periodOf(O, addMonths(ym, -1)).end;
}

export function summarizeCashflow(O) {
  const dates = payDates(O.year);
  const sum = (rows, d) => rows.reduce((a, r) => a + (Number(r.values?.[d]) || 0), 0);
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

// ym の月の金額の欄の名前（給料日の欄と、翌月の固定費最終引き落とし日の欄）
export const slotsOf = ym => [`${ym}-27`, `${addMonths(ym, 1)}-10`];
const filled = v => v != null && v !== "";
// 前の月の金額を ym の月へ写す計画（[行, 写す元の欄, 写す先の欄] の配列）。ym の月にもう入っている欄は写さない
export function prevMonthCopies(O, ym) {
  const from = slotsOf(addMonths(ym, -1)), to = slotsOf(ym), out = [];
  for (const r of [...O.incomes, ...O.expenses]) from.forEach((f, i) => { if (filled(r.values?.[f]) && !filled(r.values?.[to[i]])) out.push([r, f, to[i]]); });
  return out;
}
// 前の月の金額を ym の月へ写す。入れた式も写す。写した欄の数を返す
export function copyPrevMonth(O, ym) {
  const plan = prevMonthCopies(O, ym);
  for (const [r, f, t] of plan) { r.values[t] = r.values[f]; const fm = r.values.formulas?.[f]; if (fm) r.values.formulas[t] = fm; }
  return plan.length;
}

export const newIncome = (id, name = "新しい収入") => ({id, name, account: "", values: {}});
export const newExpense = id => ({id, group: "", name: "新しい支出", budget: null, values: {}});

/* ---------- 支出の分類ごとのまとまり（収支タブは、支出を分類ごとにまとめて見せる） ---------- */
const groupOf = r => (r.group || "").trim();
// 支出を分類ごとにまとめる。分類は最初に出てきた順、同じ分類の中は家計簿の並びの順。分類の無い行は "" にまとめる
export function expenseGroups(expenses) {
  const m = new Map();
  for (const r of expenses) { const g = groupOf(r); if (!m.has(g)) m.set(g, []); m.get(g).push(r); }
  return [...m].map(([group, rows]) => ({ group, rows }));
}
// 分類ごとにまとめた並び（画面の並び）で、from 番目の行を to 番目へ動かす。動かした行は、落とした先にあった行の分類に入る
// 家計簿の並びも、分類ごとにまとまった並びにそろえる。動かしたら true
export function moveGroupedExpense(expenses, from, to) {
  const order = expenseGroups(expenses).flatMap(g => g.rows), n = order.length;
  if (![from, to].every(i => Number.isInteger(i) && i >= 0 && i < n) || from === to) return false;
  const row = order[from], group = groupOf(order[to]);
  order.splice(to, 0, order.splice(from, 1)[0]);
  row.group = group;
  expenses.splice(0, expenses.length, ...order);
  return true;
}
// 分類を、分類の並び（画面の見出しの順）で from 番目から to 番目へ動かす。小分類はその分類といっしょに動く。動かしたら true
export function moveExpenseGroup(expenses, from, to) {
  const groups = expenseGroups(expenses), n = groups.length;
  if (![from, to].every(i => Number.isInteger(i) && i >= 0 && i < n) || from === to) return false;
  groups.splice(to, 0, groups.splice(from, 1)[0]);
  expenses.splice(0, expenses.length, ...groups.flatMap(g => g.rows));
  return true;
}
// 分類の名前を変える（その分類の行をすべて変える）。変えた行の数を返す
export function renameExpenseGroup(expenses, from, to) {
  if (from === to.trim()) return 0;
  const rows = expenses.filter(r => groupOf(r) === from);
  rows.forEach(r => { r.group = to.trim(); });
  return rows.length;
}
// 行の分類を変え、新しい分類の最後へ移す（家計簿の並びの位置のままだと、分類の並びが飛ぶ）。変えたら true
export function setExpenseGroup(expenses, row, group) {
  if (!expenses.includes(row) || groupOf(row) === group.trim()) return false;
  const order = expenseGroups(expenses).flatMap(g => g.rows).filter(r => r !== row); // 分類ごとにまとまった並び（画面の並び）にそろえてから移す
  addGroupedExpense(order, row, group);
  expenses.splice(0, expenses.length, ...order);
  return true;
}
// 前の雛形の分類（ラベルと名前が合っていなかった）を、ラベルの名前に置き換える表。キーは「分類|小分類」
//   雛形のまま（分類も小分類も変えていない）行だけを置き換える
export const OLD_DEFAULT_GROUPS = {
  "住居|家賃・住宅ローン": "住居費", "水道光熱|電気": "光熱費", "水道光熱|ガス": "光熱費", "水道光熱|水道": "光熱費",
  "通信|スマホ": "通信費", "通信|インターネット": "通信費", "保険|保険料": "その他",
  "生活|食費": "食費", "生活|日用品": "日用品", "生活|交通費": "交通費", "生活|医療費": "医療費",
  "娯楽|サブスク": "課金", "娯楽|趣味・交際": "娯楽費", "貯蓄|貯金・投資": "その他", "その他|クレジットカード": "その他", "その他|その他": "その他",
};
// 雛形のままの行の分類をラベルの名前にする。置き換え先のラベルが無ければ、ラベルの一覧（「振替」の前）に足す。変えたら true
export function alignDefaultGroups(doc, lastLabel = "振替") {
  let changed = false;
  for (const r of doc.overview.expenses) {
    const to = OLD_DEFAULT_GROUPS[`${groupOf(r)}|${r.name}`]; if (!to || to === groupOf(r)) continue;
    r.group = to; changed = true;
    if (!doc.labels.includes(to)) { const k = doc.labels.indexOf(lastLabel); doc.labels.splice(k < 0 ? doc.labels.length : k, 0, to); }
  }
  return changed;
}
// 行をその分類の最後に足す（分類がまだ無ければ一覧の最後）
export function addGroupedExpense(expenses, row, group) {
  row.group = group.trim();
  const last = expenses.findLastIndex(r => groupOf(r) === row.group);
  expenses.splice(last < 0 ? expenses.length : last + 1, 0, row);
}

// 名前で収入の行を探す。無ければ作る
export function incomeRowNamed(O, name, newId) {
  return O.incomes.find(r => r.name === name) || (O.incomes.push(newIncome(newId(), name)), O.incomes.at(-1));
}
