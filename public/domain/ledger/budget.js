// 予算（通常・節約・超節約の 3 パターン）と、明細ラベルに紐づけた実績の比較
import { labelTotals, ALREADY_COUNTED } from "./transaction.js";
import { ymOf } from "../shared/calendar.js";
import { rateOf } from "./nationalAverage.js";

export const PATTERNS = {normal: "通常", saving: "節約", super: "超節約"};

// 「通常」に率を掛けた節約・超節約の額（100円未満は四捨五入）
export const derivedPlan = (it, pattern) => {
  const n = Number(it.normal) || 0, r = rateOf(it, pattern);
  return r === 1 ? n : Math.round(n * r / 100) * 100;
};
// 項目の予算。節約・超節約は、手で入れた額があればそれ、無ければ通常から計算する
export const planOf = (it, pattern) => pattern === "normal" || it[pattern] != null ? Number(it[pattern]) || 0 : derivedPlan(it, pattern);
// 手で入れた節約・超節約の額を消して、通常からの計算に戻す
export function resetDerived(B) { for (const it of B.items) { delete it.saving; delete it.super; } }

export function budgetReport(B, transactions, month) {
  const tot = labelTotals(transactions.filter(t => ymOf(t.date) === month));
  const mapped = new Set(B.items.flatMap(i => i.labels || []));
  const unmapped = Object.entries(tot).filter(([l]) => l !== ALREADY_COUNTED && !mapped.has(l));
  const rows = B.items.map(it => {
    const plan = planOf(it, B.pattern);
    const actual = (it.labels || []).reduce((a, l) => a + (tot[l] || 0), 0);
    return {it, plan, actual, has: (it.labels || []).length > 0};
  });
  const sumP = k => B.items.reduce((a, i) => a + planOf(i, k), 0);
  const tracked = rows.filter(r => r.has);
  const planT = tracked.reduce((a, r) => a + r.plan, 0), actT = tracked.reduce((a, r) => a + r.actual, 0);
  return {rows, unmapped, sumP, planT, actT};
}

// 「食費、外食費」のような入力をラベルの配列にする
export const parseLabelList = text => text.split(/[、,，\s]+/).map(s => s.trim()).filter(Boolean);

export const newBudgetItem = id => ({id, name: "新しい項目", normal: 0, labels: []});
