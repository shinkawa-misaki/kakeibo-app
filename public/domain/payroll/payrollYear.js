// 給与明細の全体から、各月の控除・手取りと、年ごとの税金を計算するドメインサービス
//   - 標準報酬月額は定時決定（4〜6月の平均 → 10月支給分から 1 年）
//   - 賞与の源泉徴収は前月の給与で算出率を引く
//   - 住民税は前年の所得から（同じ年度に実額があればそれを優先）
//   - 12月の給与で年末調整を精算する
//   - 年ごとの可処分所得（住民税は暦年に払った額）
import { nz, pick } from "../shared/rounding.js";
import { addMonths } from "../shared/calendar.js";
import { stdMonthly } from "./socialInsurance.js";
import { salaryRow, BONUS } from "./payslip.js";
import { stdTable, ratesFor, dependentsFor } from "./payrollTables.js";
import { annualInput, resolveInputs } from "./annualInputs.js";
import { taxYear } from "../tax/annualTax.js";
import { residentSetting } from "../tax/residentTax.js";
import { standardResidentSetting } from "../tax/municipalities.js";
import { residentPaidInYear, disposableIncome } from "../tax/disposableIncome.js";

export function computeAll(D) {
  const S = D.salary.settings, ref = D.ref, rows = D.salary.rows;
  const calc = {}, auto = {}, seen = new Set();
  // 定時決定: その年の 4〜6月の報酬の平均で標準報酬月額を決め、10月支給分（9月分の保険料）から翌年9月支給分まで使う。
  // 4〜6月の給与が無い年は、その月の報酬で決める（随時改定は扱わない）
  const pay = {};
  rows.forEach(r => { if (r.kind !== BONUS) pay[r.ym] = pick(r.gross, 0) + pick(r.commute, 0); });
  const teiji = {};
  const stdOf = y => {
    if (!(y in teiji)) {
      const ms = [y + "-04", y + "-05", y + "-06"].filter(k => k in pay);
      teiji[y] = ms.length ? stdMonthly(stdTable(ref, y + "-10"), ms.reduce((a, k) => a + pay[k], 0) / ms.length) : null;
    }
    return teiji[y];
  };
  // 源泉徴収の扶養親族等の数は、税金タブのその年の入力から
  const gross = {}, deps = {};
  rows.forEach(r => { const y = r.ym.slice(0, 4); gross[y] = (gross[y] || 0) + pick(r.gross, 0); });
  const depOf = y => deps[y] ??= dependentsFor(S, D.tax.years[y], y, gross[y]);
  // 給与を先に計算し、賞与はその前月の給与（社会保険料控除後）で算出率を引く
  const prevTaxable = {};
  const ordered = rows.filter(r => r.kind !== BONUS).concat(rows.filter(r => r.kind === BONUS));
  ordered.forEach(r => {
    const y = Number(r.ym.slice(0, 4)), m = Number(r.ym.slice(5)), bonus = r.kind === BONUS;
    const c = salaryRow(r, {...ratesFor(S, r.ym), dependents: depOf(y).n}, ref, bonus ? null : stdOf(m >= 10 ? y : y - 1), bonus ? prevTaxable[addMonths(r.ym, -1)] : null); calc[r.id] = c;
    if (!bonus) prevTaxable[r.ym] = c.taxable;
    auto[y] = auto[y] || { salary: 0, social: 0, withheld: 0, months: 0 };
    auto[y].salary += c.gross; auto[y].social += c.social; auto[y].withheld += c.incomeTax; if (!bonus) seen.add(r.ym);
  });
  // 給与の明細がある月の数（賞与は数えない）
  Object.keys(auto).forEach(y => { auto[y].months = [...seen].filter(k => k.startsWith(y + "-")).length; });
  const ys = {};
  Object.keys(D.tax.years).forEach(y => { ys[y] = 1; });
  Object.keys(auto).forEach(y => { ys[y] = 1; });
  const years = Object.keys(ys).map(Number).sort();
  const tax = {}, inputs = {};
  years.forEach(y => {
    inputs[y] = resolveInputs(D.tax.years[y] || {}, auto[y]);
    tax[y] = taxYear(y, inputs[y].inp, auto[y], residentSetting(D.tax.resident, y + 1) ?? standardResidentSetting(y + 1)); // 自治体の設定が無ければ標準の税率
  });
  // 住民税（給与天引き）: 6月〜翌5月が 1 年度。前年の所得で決まる。
  // 同じ年度の 7月以降に実額（手入力）があれば、その年度の残りの月もその額にする（決定通知の額が正）
  const known = {}, source = {}; // source: その実額を入れた明細
  // 給与の明細が 12 か月分そろわず、年額も入れていない年。そこから計算した翌年度の住民税は目安なので、直せるようにする
  const partial = new Set(years.filter(y => auto[y] && auto[y].months < 12 && inputs[y].from.salary.locked));
  rows.slice().sort((a, b) => a.ym < b.ym ? -1 : 1).forEach(r => {
    const y = Number(r.ym.slice(0, 4)), m = Number(r.ym.slice(5)), n = nz(r.residentTax);
    if (r.kind !== BONUS && m !== 6 && n !== null && n > 0) { const f = m >= 6 ? y : y - 1; known[f] = n; (source[f] ??= []).push(r.id); }
  });
  rows.forEach(r => {
    const c = calc[r.id], y = Number(r.ym.slice(0, 4)), m = Number(r.ym.slice(5));
    let v = 0;
    if (r.kind !== BONUS) {
      const fiscal = m >= 6 ? y : y - 1, t = tax[fiscal - 1];
      if (fiscal in known && m !== 6) v = known[fiscal];
      else if (t) v = m === 6 ? t.residentFirst : t.residentMonthly;
      else if (nz(r.residentTax) === null) c.residentUnknown = true;
      // ほかの明細の実額からも、前の年の所得からも決まらない月は、画面で入力できるようにする
      c.residentInput = !(m !== 6 && (source[fiscal] || []).some(id => id !== r.id)) && (!t || partial.has(fiscal - 1));
    }
    const n = nz(r.residentTax);
    c.residentTax = n === null ? v : n;
    if (n === null) c.auto.residentTax = true;
    // 年末調整は 12月の給与で精算する（＋還付／−徴収）
    c.yearEnd = 0;
    if (r.kind !== BONUS && m === 12) {
      const ye = nz(r.yearEnd), ty = tax[y];
      c.yearEnd = ye !== null ? ye : (ty ? ty.yearEnd : 0);
      if (ye === null) c.auto.yearEnd = true;
    }
    c.net = c.gross + c.commute + c.reimburse - c.social - c.incomeTax - c.residentTax + c.yearEnd;
  });
  // 可処分所得: 住民税は明細の額を暦年で足す。給与収入を手入力した年は、明細の無い月を年度の見込みで埋める
  // （給与収入が明細の集計なら、住民税も明細の月だけにして期間をそろえる）
  const paid = {}, rough = new Set(); // paid: 分からない月は null、rough: 目安の月
  rows.forEach(r => {
    if (r.kind === BONUS) return;
    const c = calc[r.id];
    paid[r.ym] = c.residentUnknown ? null : c.residentTax;
    if (c.residentInput && c.auto.residentTax && !c.residentUnknown) rough.add(r.ym);
  });
  years.forEach(y => {
    if (!tax[y]) return;
    const { inp, from } = inputs[y], fill = !auto[y] || nz(inp.salary) !== null;
    const sum = residentPaidInYear(y, paid, tax, fill, { known, partial, rough });
    from.residentPaid = annualInput(inp.residentPaid, sum.missing ? null : sum.amount, auto[y]?.months === 12);
    if (sum.rough) from.residentPaid.locked = false;
    if (from.residentPaid.locked) delete inp.residentPaid;
    Object.assign(tax[y], disposableIncome(tax[y], inp.residentPaid, sum), { residentNeeds: sum.needs, residentRough: !!sum.rough });
  });
  return { rows: calc, tax, years, auto, inputs };
}
