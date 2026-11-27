// 源泉徴収の規則: 月額表（甲欄）と賞与の算出率の表
import { floor } from "../shared/rounding.js";

// 月額表 W（{table, over}）で、社会保険料控除後の給与 taxable・扶養親族等の数 dep の税額
export function withholding(W, taxable, dep) {
  dep = Math.max(0, Math.min(7, dep || 0));
  const t = W.table;
  if (taxable < t[0][0]) return 0; // 表の最初の行より下は 0 円（令和8年分 105,000円、令和9年分 111,000円）
  for (let i = 0; i < t.length; i++) if (taxable >= t[i][0] && taxable < t[i][1]) return t[i][2][dep];
  let base = null;
  for (let j = 0; j < W.over.length; j++) if (taxable >= W.over[j][0]) base = W.over[j];
  if (!base) return 0;
  return floor(base[1][dep] + (taxable - base[0]) * base[2] / 100); // 1円未満切り捨て
}

// 支払月に使う月額表。令和9年分（2027年1月の支払分から）は改正後の表
export function whTable(ref, ym) {
  const w9 = ref.withholding2027;
  return w9 && ym >= w9.from ? w9 : ref.withholding;
}

/* 賞与の源泉徴収（国税庁「賞与に対する源泉徴収税額の算出率の表」甲欄）
 * bonusTaxable: 賞与から社会保険料を引いた額、prevTaxable: 前月の給与から社会保険料を引いた額（無ければ null）
 * 前月の給与が無いとき、または賞与が前月の給与の 10 倍を超えるときは、月額表で計算する（賞与の計算期間は 6 か月とみなす） */
export function bonusTax(ref, ym, bonusTaxable, prevTaxable, dep, fallbackRate) {
  dep = Math.max(0, Math.min(7, dep || 0));
  const B = ref.bonusRates, y = ym.slice(0, 4);
  let key = null;
  if (B) Object.keys(B).forEach(k => { if (/^\d{4}$/.test(k) && k <= y && (!key || k > key)) key = k; });
  if (!key) return { tax: floor(bonusTaxable * (fallbackRate || 0) / 100), rate: fallbackRate || 0 };
  if (bonusTaxable <= 0) return { tax: 0, rate: 0 };
  const W = whTable(ref, ym), prev = prevTaxable || 0;
  if (!prevTaxable || bonusTaxable > prev * 10) {
    const tax = (withholding(W, prev + bonusTaxable / 6, dep) - withholding(W, prev, dep)) * 6;
    return { tax: floor(tax), rate: null, special: true };
  }
  const R = B[key], lows = R.lows[dep];
  let i = 0;
  for (let j = 0; j < lows.length; j++) if (prev >= lows[j] * 1000) i = j;
  return { tax: floor(bonusTaxable * R.rates[i] / 100), rate: R.rates[i] };
}
