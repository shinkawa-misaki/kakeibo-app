// 固定・光熱費（同居人と折半する費用）と、立て替えの残高
//   請求額 ＝ 折半項目の合計 ÷ 2 ＋ 全額項目 ＋ 調整額
//   残高 ＝ 前月の残高 ＋ 請求額 − 返金（最初の月の残高が期首残高）
import { addMonths } from "../shared/calendar.js";

export function balanceSchedule(F) {
  let bal = Number(F.startBalance) || 0;
  return F.months.map((m, i) => {
    const v = it => Number(it.values[m]) || 0;
    const total = F.items.reduce((a, it) => a + v(it), 0);
    const shared = F.items.filter(it => it.share !== "full").reduce((a, it) => a + v(it), 0);
    const full = total - shared;
    const half = shared / 2 + full + (Number(F.halfAdjust[m]) || 0);
    const refund = Number(F.refunds[m]) || 0;
    // 最初の月は期首（残高 = 期首残高）
    if (i > 0) bal = bal + half - refund;
    return {m, total, shared, half, refund, bal};
  });
}

// 次の月を足す。前の 2 か月が同じ定額の項目と調整額は、その額を写しておく
export function appendNextMonth(F, fallbackYm) {
  const l = F.months.at(-1) || fallbackYm;
  const nm = addMonths(l, 1); F.months.push(nm);
  for (const it of F.items) if (it.values[l] != null && F.months.length > 2 && it.values[l] === it.values[F.months.at(-3)]) it.values[nm] = it.values[l];
  if (F.halfAdjust[l] != null) F.halfAdjust[nm] = F.halfAdjust[l];
}

export const newSharedItem = id => ({id, name: "新しい項目", share: "half", values: {}});
