// 予算（通常・節約・超節約の 3 パターン）と、明細ラベルに紐づけた実績の比較
import { labelTotals, ALREADY_COUNTED } from "./transaction.js";
import { ymOf } from "../shared/calendar.js";

export const PATTERNS = {normal: "通常", saving: "節約", super: "超節約"};

export function budgetReport(B, transactions, month) {
  const tot = labelTotals(transactions.filter(t => ymOf(t.date) === month));
  const mapped = new Set(B.items.flatMap(i => i.labels || []));
  const unmapped = Object.entries(tot).filter(([l]) => l !== ALREADY_COUNTED && !mapped.has(l));
  const rows = B.items.map(it => {
    const plan = Number(it[B.pattern]) || 0;
    const actual = (it.labels || []).reduce((a, l) => a + (tot[l] || 0), 0);
    return {it, plan, actual, has: (it.labels || []).length > 0};
  });
  const sumP = k => B.items.reduce((a, i) => a + (Number(i[k]) || 0), 0);
  const tracked = rows.filter(r => r.has);
  const planT = tracked.reduce((a, r) => a + r.plan, 0), actT = tracked.reduce((a, r) => a + r.actual, 0);
  return {rows, unmapped, sumP, planT, actT};
}

// 「食費、外食費」のような入力をラベルの配列にする
export const parseLabelList = text => text.split(/[、,，\s]+/).map(s => s.trim()).filter(Boolean);

export const newBudgetItem = id => ({id, name: "新しい項目", normal: 0, saving: 0, super: 0, labels: []});
