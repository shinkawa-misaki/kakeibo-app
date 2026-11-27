// 可処分所得（その年に自由に使えるお金）
//   = 給与収入 − 社会保険料 − 所得税（年税額） − 住民税（その年に払った額）
// 住民税は前年の所得で決まり 6月〜翌5月に引かれるので、暦年に払う額は 2 つの年度にまたがる。
// 通勤手当は実費の精算なので含めない。ふるさと納税の寄附は支出として扱い、ここでは引かない。
import { nz } from "../shared/rounding.js";

// その年の 1〜12月に払う住民税。
//   paid: 給与明細から分かる月の額 {"2026-03": 12000, ...}
//   tax:  年ごとの税金計算（所得の年 → 翌年度の住民税）。明細の無い月はここから見込む
//   fill: false なら明細の無い月は数えない（給与収入も明細の月だけのとき、期間をそろえる）
// 返り値: { amount, estimated: 見込みで埋めた月数, missing: 分からない月数 }
export function residentPaidInYear(y, paid, tax, fill = true) {
  let amount = 0, estimated = 0, missing = 0;
  for (let m = 1; m <= 12; m++) {
    const ym = y + "-" + String(m).padStart(2, "0");
    if (ym in paid) { amount += paid[ym]; continue; }
    if (!fill) continue;
    const levy = tax[(m >= 6 ? y : y - 1) - 1]; // その月が属する年度の住民税は、年度の前年の所得から
    if (levy) { amount += m === 6 ? levy.residentFirst : levy.residentMonthly; estimated++; }
    else missing++;
  }
  return { amount, estimated, missing };
}

// t: その年の税金計算（taxYear の結果）、manual: 手入力の住民税（その年に払った額）
export function disposableIncome(t, manual, paidInYear) {
  const m = nz(manual);
  const resident = m !== null ? m : (paidInYear.missing ? null : paidInYear.amount);
  const r = { residentPaid: resident, residentPaidAuto: paidInYear.missing ? null : paidInYear.amount,
              residentPaidEstimated: m === null ? paidInYear.estimated : 0, disposable: null, disposableMonthly: null };
  if (resident === null) return r;
  r.disposable = t.salary - t.social - t.incomeTax - resident;
  r.disposableMonthly = Math.floor(r.disposable / 12);
  r.disposableRate = t.salary ? r.disposable / t.salary : null;
  return r;
}
