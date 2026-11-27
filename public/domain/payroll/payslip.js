// 給与明細（給与・賞与 1 回分）
import { f1000, rhd, nz, pick } from "../shared/rounding.js";
import { addMonths } from "../shared/calendar.js";
import { stdMonthly, pensionCap } from "./socialInsurance.js";
import { withholding, whTable, bonusTax } from "./withholding.js";

export const SALARY = "給与";
export const BONUS = "賞与";

/* 給与 1 行の計算（空欄の項目だけ自動計算する）
 * stdAuto: 定時決定で決まった標準報酬月額（computeAll が渡す。無ければその月の報酬から）
 * prevTaxable: 賞与のとき、前月の給与の社会保険料控除後の額（算出率の表を引くのに使う） */
export function salaryRow(row, S, ref, stdAuto, prevTaxable) {
  const c = { auto: {} };
  const gross = pick(row.gross, 0), commute = pick(row.commute, 0), bonus = row.kind === BONUS;
  const set = (k, v) => { const n = nz(row[k]); c[k] = n === null ? v : n; if (n === null) c.auto[k] = true; };
  set("std", bonus ? f1000(gross) : (stdAuto || stdMonthly(ref.stdTable, gross + commute)));
  // 子ども・子育て支援金（本人負担）。健康保険と同じ標準報酬にかかる
  const childOn = nz(S.childRate) && row.ym >= (S.childFrom || "2026-05");
  set("child", childOn ? rhd(c.std * S.childRate / 100) : 0);
  // 健康保険は（健保＋支援金）の料率でまとめて端数処理し、支援金を引いた額（例: 標準報酬 300,000、健保 4.885%＋支援金 0.115% → 300,000×5%=15,000 − 345 = 14,655）
  set("health", childOn ? rhd(c.std * (S.healthRate + S.childRate) / 100) - c.child : rhd(c.std * S.healthRate / 100));
  set("pension", rhd(Math.min(c.std, bonus ? 1500000 : pensionCap(row.ym)) * S.pensionRate / 100));
  set("employ", rhd((gross + commute) * S.employRate / 100));
  c.social = c.health + c.pension + c.employ + c.child;
  c.taxable = gross - c.social; // 通勤手当は非課税
  if (bonus) {
    const bt = bonusTax(ref, row.ym, c.taxable, prevTaxable, S.dependents, S.bonusTaxRate);
    c.bonusRate = bt.rate; c.bonusSpecial = !!bt.special; c.bonusTaxCalc = bt.tax;
    set("incomeTax", bt.tax);
  } else set("incomeTax", withholding(whTable(ref, row.ym), c.taxable, S.dependents));
  c.gross = gross; c.commute = commute;
  return c;
}

// ✓（実績として確定）で計算値を書き込む項目。12月の年末調整は自動計算のときだけ
const FIXED_FIELDS = ["std", "health", "pension", "employ", "child", "incomeTax", "residentTax"];
export function confirmAsActual(row, calc) {
  for (const k of [...FIXED_FIELDS, ...(calc.auto.yearEnd ? ["yearEnd"] : [])]) row[k] = calc[k];
  row.note = "実績";
}

// 次の月の給与の見込み（最後の給与の翌月、総支給は同じ額）
export function nextSalary(rows, id, fallbackYear) {
  const last = rows.filter(r => r.kind === SALARY).sort((a, b) => a.ym.localeCompare(b.ym)).at(-1);
  const ym = last ? addMonths(last.ym, 1) : addMonths(`${fallbackYear}-00`, 1);
  return { id, ym, kind: SALARY, gross: last ? last.gross : 0, commute: 0, note: "見込み" };
}

export function newBonus(id, year) {
  return { id, ym: `${year}-12`, kind: BONUS, gross: 0, commute: 0, note: "見込み" };
}
