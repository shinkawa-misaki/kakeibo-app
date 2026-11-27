// 明細（銀行・カードの入出金 1 件）
import { ymOf } from "../shared/calendar.js";

export const UNLABELED = "未分類";
export const ALREADY_COUNTED = "計上済"; // 収支概要で計上済みの支払い（変動費の集計から外す）

// 内容の表記ゆれをそろえる（先頭の「V123456」、空白の連続、大文字小文字）
export const normalizeDescription = s => String(s || "").replace(/^V\d{6}\s*/, "").replace(/\s+/g, " ").trim().toUpperCase();

// 同じ内容の過去の明細から一番多いラベルを推測する
export function guessLabel(transactions, desc) {
  const key = normalizeDescription(desc); if (!key) return "";
  const c = {};
  for (const t of transactions) if (t.label && normalizeDescription(t.description) === key) c[t.label] = (c[t.label] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

// 日付・出金・入金・内容が同じ明細がもうあるか
export function isDuplicate(transactions, p) {
  return transactions.some(t => t.date === p.date && Number(t.amount) === Number(p.amount) && Number(t.deposit || 0) === Number(p.deposit || 0) && normalizeDescription(t.description) === normalizeDescription(p.description));
}

// ラベルごとの出金の合計
export function labelTotals(list) {
  const m = {};
  for (const t of list) { const l = t.label || UNLABELED; m[l] = (m[l] || 0) + (Number(t.amount) || 0); }
  return m;
}

// 明細のある月（新しい順）
export const transactionMonths = transactions => [...new Set(transactions.map(t => ymOf(t.date)))].sort().reverse();

export function newTransaction(id, { date, amount = 0, deposit = 0, description = "", balance = null, label = "", memo = "" }) {
  return { id, date, amount, deposit, description, balance, memo, label };
}

// 割り勘: 出金を半分にしてメモに「折半」と残す
export function halve(t) {
  t.amount = (Number(t.amount) || 0) / 2;
  t.memo = (t.memo ? t.memo + " " : "") + "折半";
}
