// 給与の手取りを収支概要（家計の入出金予定）へ反映する計画を立てるドメインサービス
// 給与 → その月の給料日の欄の「給与」、賞与 → その月の固定費最終引き落とし日の欄の「ボーナス」（欄の名前は calendar.js の payDates）
import { addMonths } from "../shared/calendar.js";
import { SALARY, BONUS } from "./payslip.js";

// 収支概要（overview）と今の値が違う所だけを [行名, 日付, 新しい値] で返す
export function planNetPayReflection(overview, salaryRows, computed) {
  const sums = new Map(); // 同じ欄に入る明細（同じ月の賞与 2 回など）は足し合わせる
  const add = (name, date, net) => { const k = name + "|" + date, e = sums.get(k); if (e) e[2] += net; else sums.set(k, [name, date, net]); };
  for (const r of salaryRows) {
    const [y, m] = r.ym.split("-").map(Number), net = computed.rows[r.id].net;
    if (r.kind === SALARY && y === overview.year) add("給与", `${r.ym}-27`, net);
    if (r.kind === BONUS) {
      const next = addMonths(r.ym, 1), ny = Number(next.slice(0, 4)), nm = Number(next.slice(5));
      if (ny === overview.year || (ny === overview.year + 1 && nm === 1)) add("ボーナス", `${next}-10`, net);
    }
  }
  return [...sums.values()].filter(([n, d, v]) => currentValue(overview, n, d) !== v);
}

export function currentValue(overview, name, date) {
  return overview.incomes.find(r => r.name === name)?.values[date] ?? null;
}
