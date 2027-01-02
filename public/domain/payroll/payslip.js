// 給与明細（給与・賞与 1 回分）
import { f1000, floor, nz, pick } from "../shared/rounding.js";
import { addMonths } from "../shared/calendar.js";
import { stdMonthly, pensionCap } from "./socialInsurance.js";
import { stdTable } from "./payrollTables.js";
import { withholding, whTable, bonusTax } from "./withholding.js";

export const SALARY = "給与";
export const BONUS = "賞与";
// 実績か見込みか（row.note に入れる）
export const ACTUAL = "実績";
export const PLAN = "見込み";

/* 給与 1 行の計算（空欄の項目だけ自動計算する）
 * S: 支給月の料率（ratesFor）と扶養親族等の数（dependents）
 * stdAuto: 定時決定で決まった標準報酬月額（computeAll が渡す。無ければその月の報酬から）
 * prevTaxable: 賞与のとき、前月の給与の社会保険料控除後の額（算出率の表を引くのに使う）
 * healthLeft: 賞与のとき、健康保険（介護・支援金も）の標準賞与額の上限の残り
 * before: 同じ月に給与がもう 1 件あるとき、そちらの { taxable, tax }。保険料はそちらで引き、所得税は月の合計にかけた額との差だけ引く */
export const BONUS_HEALTH_CAP = 5730000; // 健康保険の標準賞与額の上限（4月〜翌3月の累計）
export function salaryRow(row, S, ref, stdAuto, prevTaxable, { healthLeft = BONUS_HEALTH_CAP, before } = {}) {
  if (before) S = {...S, healthRate: 0, childRate: 0, pensionRate: 0};
  const c = { auto: {} };
  const gross = pick(row.gross, 0), commute = pick(row.commute, 0), bonus = row.kind === BONUS;
  const set = (k, v) => { const n = nz(row[k]); c[k] = n === null ? v : n; if (n === null) c.auto[k] = true; };
  set("std", bonus ? f1000(gross) : (stdAuto || stdMonthly(stdTable(ref, row.ym), gross + commute)));
  // どの額も、円未満は切り捨てる
  const base = bonus ? Math.min(c.std, healthLeft) : c.std; // 健康保険と支援金のかかる額
  // 子ども・子育て支援金（本人負担）。健康保険と同じ標準報酬にかかる
  set("child", floor(base * (S.childRate || 0) / 100));
  // 健康保険組合などは（健保＋支援金）の料率の額から支援金を引く（例: 標準報酬 300,000、健保 4.885%＋支援金 0.115% → 300,000×5%=15,000 − 345 = 14,655）。
  // 協会けんぽは保険料額表のとおり、別々に計算する
  set("health", S.separate ? floor(base * S.healthRate / 100) : floor(base * (S.healthRate + (S.childRate || 0)) / 100) - c.child);
  // 厚生年金は標準報酬の幅が健康保険と違う（月額は 88,000 が下限）
  set("pension", floor((bonus ? Math.min(c.std, 1500000) : Math.min(Math.max(c.std, S.pensionMin || 0), pensionCap(row.ym))) * S.pensionRate / 100));
  set("employ", floor((gross + commute) * S.employRate / 100));
  c.social = c.health + c.pension + c.employ + c.child;
  c.taxable = gross - c.social; // 通勤手当は非課税
  if (bonus) {
    const bt = bonusTax(ref, row.ym, c.taxable, prevTaxable, S.dependents, S.bonusTaxRate);
    c.bonusRate = bt.rate; c.bonusSpecial = !!bt.special; c.bonusTaxCalc = bt.tax;
    set("incomeTax", bt.tax);
  } else if (before) set("incomeTax", Math.max(0, withholding(whTable(ref, row.ym), before.taxable + c.taxable, S.dependents) - before.tax));
  else set("incomeTax", withholding(whTable(ref, row.ym), c.taxable, S.dependents));
  c.gross = gross; c.commute = commute;
  c.reimburse = pick(row.reimburse, 0); // 立替費（立て替えた経費の精算）。給与ではないので、保険料も税金もかけず、手取りにだけ足す
  return c;
}

// ✓（実績として確定）で計算値を書き込む項目。12月の年末調整は自動計算のときだけ
const FIXED_FIELDS = ["std", "health", "pension", "employ", "child", "incomeTax", "residentTax"];
export function confirmAsActual(row, calc) {
  for (const k of [...FIXED_FIELDS, ...(calc.auto.yearEnd ? ["yearEnd"] : [])]) if (!(k === "residentTax" && calc.residentUnknown) && !(k === "yearEnd" && calc.yearEndUnknown)) row[k] = calc[k]; // 分からない住民税・年末調整は 0 で固めない
  // 同じ月のもう 1 件のほうで引いているもの（calc.others）を覚えておく（ここに入れた 0 が、引かない印だと分かるように）
  if (calc.others?.length) row.others = calc.others; else delete row.others;
  row.note = ACTUAL;
}

// 控除の額が 1 つでも入っていれば実績のある行。calc を渡すと、計算で出せずに入力した住民税だけの行は数えない
export const hasActual = (row, calc) => [...FIXED_FIELDS, "yearEnd"].some(k => nz(row[k]) !== null && !(k === "residentTax" && calc?.residentInput));
export function clearActual(row) {
  for (const k of [...FIXED_FIELDS, "yearEnd", "others"]) delete row[k];
  if (row.note === ACTUAL) row.note = PLAN;
}

// 次の月の給与の見込み（最後の給与の翌月、総支給は同じ額）
export function nextSalary(rows, id, fallbackYear) {
  const last = rows.filter(r => r.kind === SALARY).sort((a, b) => a.ym.localeCompare(b.ym)).at(-1);
  const ym = last ? addMonths(last.ym, 1) : addMonths(`${fallbackYear}-00`, 1);
  return { id, ym, kind: SALARY, gross: last ? last.gross : 0, commute: 0, note: PLAN };
}

// 行をコピーして、翌月の見込みの行を作る。写すのは入力した額（式も）で、控除の実績は写さず自動計算にする。
// 翌月に同じ種別の行がもうあれば作らない（二重に計算しないように null）
const INPUTS = ["gross", "commute", "reimburse"];
export function copyToNextMonth(rows, row, id) {
  const ym = addMonths(row.ym, 1);
  if (rows.some(r => r.ym === ym && r.kind === row.kind)) return null;
  const has = k => nz(row[k]) !== null, fx = Object.fromEntries(INPUTS.filter(k => has(k) && row.formulas?.[k]).map(k => [k, row.formulas[k]]));
  return { id, ym, kind: row.kind, gross: 0, commute: 0, ...Object.fromEntries(INPUTS.filter(has).map(k => [k, row[k]])),
    note: !row.note || row.note === ACTUAL ? PLAN : row.note, ...(Object.keys(fx).length ? { formulas: fx } : {}) };
}

export function newBonus(id, year) {
  return { id, ym: `${year}-12`, kind: BONUS, gross: 0, commute: 0, note: PLAN };
}
