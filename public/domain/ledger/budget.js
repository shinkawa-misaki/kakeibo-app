// 予算（通常・節約・超節約の 3 パターン）と、明細ラベルに紐づけた実績の比較
import { labelTotals, ALREADY_COUNTED } from "./transaction.js";
import { ymOf } from "../shared/calendar.js";
import { rateOf } from "./nationalAverage.js";

export const PATTERNS = {normal: "通常", saving: "節約", super: "超節約"};

// 項目の実績として数える明細ラベル。決まっていなければ、項目名と同じラベル（ほかの項目が使っていないもの）
export function labelsOf(B, it, allLabels) {
  if (it.labels?.length) return it.labels;
  const name = (it.name || "").trim();
  const taken = B.items.some(x => x !== it && (x.labels?.includes(name) || (!x.labels?.length && (x.name || "").trim() === name && B.items.indexOf(x) < B.items.indexOf(it))));
  return allLabels.includes(name) && !taken ? [name] : [];
}

// 「通常」に率を掛けた節約・超節約の額（100円未満は四捨五入）
export const derivedPlan = (it, pattern) => {
  const n = Number(it.normal) || 0, r = rateOf(it, pattern);
  return r === 1 ? n : Math.round(n * r / 100) * 100;
};
// 項目の予算。節約・超節約は、手で入れた額があればそれ、無ければ通常から計算する
export const planOf = (it, pattern) => pattern === "normal" || it[pattern] != null ? Number(it[pattern]) || 0 : derivedPlan(it, pattern);
// 手で入れた節約・超節約の額を消して、通常からの計算に戻す
export function resetDerived(B) { for (const it of B.items) { delete it.saving; delete it.super; } }

export function budgetReport(B, transactions, month, allLabels = []) {
  const labels = new Map(B.items.map(it => [it, labelsOf(B, it, allLabels)]));
  const tot = labelTotals(transactions.filter(t => ymOf(t.date) === month));
  const mapped = new Set([...labels.values()].flat());
  const unmapped = Object.entries(tot).filter(([l]) => l !== ALREADY_COUNTED && !mapped.has(l));
  const rows = B.items.map(it => {
    const plan = planOf(it, B.pattern);
    const actual = labels.get(it).reduce((a, l) => a + (tot[l] || 0), 0);
    return {it, plan, actual, labels: labels.get(it), has: labels.get(it).length > 0};
  });
  const sumP = k => B.items.reduce((a, i) => a + planOf(i, k), 0);
  const tracked = rows.filter(r => r.has);
  const planT = tracked.reduce((a, r) => a + r.plan, 0), actT = tracked.reduce((a, r) => a + r.actual, 0);
  return {rows, unmapped, sumP, planT, actT};
}

export const newBudgetItem = id => ({id, name: "新しい項目", normal: 0, labels: []});
