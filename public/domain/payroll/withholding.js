// 源泉徴収の規則: 月額表（甲欄）と賞与の算出率の表
import { floor } from "../shared/rounding.js";
import { withholdingTable, bonusTable } from "./payrollTables.js";

// 月額表 W（{table, over}）で、社会保険料控除後の給与 taxable・扶養親族等の数 dep の税額
//   表は 7 人まで。7 人を超える 1 人ごとに 1,610円を引く（国税庁「源泉徴収税額表」の使い方）
export function withholding(W, taxable, dep) {
  const n = Math.max(0, dep || 0);
  return n > 7 ? Math.max(0, monthlyTax(W, taxable, 7) - 1610 * (n - 7)) : monthlyTax(W, taxable, n);
}
function monthlyTax(W, taxable, dep) {
  const t = W.table;
  if (taxable < t[0][0]) return 0; // 表の最初の行より下は 0 円（令和8年分 105,000円、令和9年分 111,000円）
  for (let i = 0; i < t.length; i++) if (taxable >= t[i][0] && taxable < t[i][1]) return t[i][2][dep];
  let base = null;
  for (let j = 0; j < W.over.length; j++) if (taxable >= W.over[j][0]) base = W.over[j];
  if (!base) return 0;
  return floor(base[1][dep] + (taxable - base[0]) * base[2] / 100); // 1円未満切り捨て
}

// 支払月に使う月額表（支払った年の分）
export const whTable = withholdingTable;

/* 賞与の源泉徴収（国税庁「賞与に対する源泉徴収税額の算出率の表」甲欄）
 * bonusTaxable: 賞与から社会保険料を引いた額、prevTaxable: 前月の給与から社会保険料を引いた額（無ければ null）
 * 前月の給与が無いとき、または賞与が前月の給与の 10 倍を超えるときは、月額表で計算する（賞与の計算期間は 6 か月とみなす） */
export function bonusTax(ref, ym, bonusTaxable, prevTaxable, dep, fallbackRate) {
  const R = bonusTable(ref, ym);
  if (!R) return { tax: floor(bonusTaxable * (fallbackRate || 0) / 100), rate: fallbackRate || 0 };
  if (bonusTaxable <= 0) return { tax: 0, rate: 0 };
  const W = whTable(ref, ym), prev = prevTaxable || 0;
  if (!prevTaxable || bonusTaxable > prev * 10) {
    const tax = (withholding(W, prev + bonusTaxable / 6, dep) - withholding(W, prev, dep)) * 6;
    return { tax: floor(tax), rate: null, special: true };
  }
  const lows = R.lows[Math.max(0, Math.min(7, dep || 0))]; // 算出率の表は「7 人以上」まで
  let i = 0;
  for (let j = 0; j < lows.length; j++) if (prev >= lows[j] * 1000) i = j;
  return { tax: floor(bonusTaxable * R.rates[i] / 100), rate: R.rates[i] };
}
