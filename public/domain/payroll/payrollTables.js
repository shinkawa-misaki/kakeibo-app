// 給与の計算に使う表と料率を、支給月に合わせて選ぶ
//   優先順: 年に 1 回取った値（setFetchedPayroll）→ 組み込みの値・家計簿の参照表（ref）→ 家計簿の設定（手入力）
import { PREF_NAMES } from "../tax/municipalities.js";
import { kyuyoShotoku } from "../tax/incomeTax.js";
import { nz } from "../shared/rounding.js";
import { INSURANCE, EMPLOYMENT, HEALTH_UNIONS, SEAMEN_RATES } from "./insuranceRates.js";

export const KYOKAI = "協会けんぽ";
export const UNION = "健康保険組合";
export const SEAMEN = "船員保険";
export const OTHER = "共済組合・その他";
export const NHI = "国民健康保険・国民年金";
// 健康保険の種類。協会けんぽ・船員保険・組み込みの健保組合は料率が自動で入る。共済組合・その他と、組み込みに無い健保組合は手入力。
// 国民健康保険・国民年金は、給与から保険料を引かない（自分で納める）
export const HEALTH_KINDS = [KYOKAI, UNION, SEAMEN, OTHER, NHI];
// 前の版の ""（健康保険組合・共済など、手入力）や、まだ選んでいない家計簿は「共済組合・その他」と同じに扱う
export const healthKindOf = S => HEALTH_KINDS.includes(S?.healthKind) ? S.healthKind : OTHER;
export const unionNames = () => Object.keys(HEALTH_UNIONS);
export const CARE_KINDS = ["", "40〜64歳"];
export const EMPLOY_KINDS = ["", "農林水産・清酒製造・建設"];  // "" は一般の事業

const builtIn = Object.fromEntries(Object.entries(INSURANCE).map(([y, v]) => [y, {...v, health: Object.fromEntries(v.health.map((r, i) => [PREF_NAMES[i], r]))}]));
let F = { withholding: {}, bonus: {}, insurance: {}, employment: {} };

const num = v => typeof v === "number" && isFinite(v);
const CHECK = {
  withholding: v => Array.isArray(v?.table) && v.table.length > 100 && v.table.every(r => r.length === 3 && r[2].length === 8) && v.over?.length > 0,
  bonus: v => v?.rates?.length > 10 && v.lows?.length === 8 && v.lows.every(l => l.length === v.rates.length),
  insurance: v => v?.std?.length > 30 && v.std.every(r => num(r[0]) && num(r[1])) && [v.care, v.child, v.pension, v.pensionMin].every(num) && Object.keys(v.health || {}).length === 47,
  employment: v => num(v?.general) && num(v?.other),
};
// 取った値（deduction_rates.json の payroll）を入れる。形のおかしいものは使わない
export function setFetchedPayroll(p) {
  F = Object.fromEntries(Object.entries(CHECK).map(([k, ok]) => [k, Object.fromEntries(Object.entries(p?.[k] || {}).filter(([y, v]) => /^\d{4}$/.test(y) && ok(v)))]));
}
export const fetchedYears = k => Object.keys(F[k]).map(Number).sort();

// 年ごとの表から、year 年のもの。まだ無ければ、それより前でいちばん新しいもの
const latest = (byYear, year) => byYear[Object.keys(byYear).filter(y => Number(y) <= year).sort().at(-1)];
const split = ym => [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
// ym の支給に使う年度。料率が変わる月（start）より前なら前の年度
const fiscal = (ym, start) => { const [y, m] = split(ym); return m >= start ? y : y - 1; };

// 源泉徴収の月額表・賞与の算出率は、支払った年の分
export function withholdingTable(ref, ym) {
  const byYear = {...(ref.withholding2027 ? { [ref.withholding2027.from.slice(0, 4)]: ref.withholding2027 } : {}), ...F.withholding};
  return latest(byYear, split(ym)[0]) || ref.withholding;
}
export function bonusTable(ref, ym) {
  const own = Object.fromEntries(Object.entries(ref.bonusRates || {}).filter(([k]) => /^\d{4}$/.test(k)));
  return latest({...own, ...F.bonus}, split(ym)[0]);
}

// 保険料額表は 3月分（4月支給の給与で引く分）から、子ども・子育て支援金は 4月分（5月支給）から変わる
const insuranceFor = y => latest({...builtIn, ...F.insurance}, y);
export const stdTable = (ref, ym) => latest(F.insurance, fiscal(ym, 4))?.std || ref.stdTable;

const half = v => Math.round(v / 2 * 1e6) / 1e6; // 折半。小数の誤差（9.85 ÷ 2 など）を残さない

// 支給月 ym の料率（本人負担、%）。auto は自動で決まった項目
//   賞与（bonus）は支給した月の率なので、給与より 1 か月早く変わる（保険料は 3月、支援金は 4月に支給した賞与から）
export function ratesFor(S, ym, bonus = false) {
  const at = fiscal(ym, bonus ? 3 : 4), ins = insuranceFor(at), kid = insuranceFor(fiscal(ym, bonus ? 4 : 5)), emp = latest({...EMPLOYMENT, ...F.employment}, fiscal(ym, 4));
  const kind = healthKindOf(S), auto = {}, nhi = kind === NHI;
  const pick = (k, v) => { if (v !== undefined) auto[k] = true; return v ?? nz(S[k]) ?? 0; };
  // 健康保険料率（本人負担）。協会けんぽは都道府県の料率の半分。船員保険・組み込みの健保組合は、公表されている本人負担の率
  const pref = kind === KYOKAI ? ins?.health[S.healthPref] : undefined;
  const own = kind === SEAMEN ? latest(SEAMEN_RATES, at) : kind === UNION ? latest(HEALTH_UNIONS[S.healthUnion] || {}, at) : undefined;
  const health = nhi ? 0 : pref !== undefined ? half(pref + (S.care ? ins.care : 0)) : own ? Math.round((own.health + (S.care ? own.care : 0)) * 1e6) / 1e6 : undefined;
  return {
    healthRate: pick("healthRate", health),
    separate: pref !== undefined || nhi, // 協会けんぽは、健康保険料と支援金を別々に計算する
    pensionRate: pick("pensionRate", nhi ? 0 : ins && half(ins.pension)),
    pensionMin: nhi ? 0 : ins?.pensionMin || 0,
    childRate: pick("childRate", nhi ? 0 : kid && half(kid.child)),
    employRate: pick("employRate", emp && (S.employKind ? emp.other : emp.general)),
    bonusTaxRate: S.bonusTaxRate, auto,
  };
}

// 源泉徴収の「扶養親族等の数」。税金タブのその年の入力から数える
//   源泉控除対象配偶者（配偶者の所得 95万以下・本人の所得 900万以下）、16歳以上の扶養親族、源泉控除対象親族、本人の障害者・寡婦／ひとり親・勤労学生が 1 人ずつ
// 税金タブに家族の入力が無く、設定に人数を入れてあるときは、その人数を使う
const count = v => Math.max(0, Math.floor(Number(v) || 0));
export function dependentsFor(S, inp = {}, y, gross = 0) {
  const people = ["depGeneral", "depSpecific", "depElderly", "depParent"].reduce((a, k) => a + count(inp[k]), 0);
  const manual = count(S.dependents);
  // 源泉控除対象親族（2026年 1月から）: 特定親族のうち所得 100万以下の人。特定親族特別控除の所得税の額が 41万以上なら所得 100万以下（入力は額だけなので 1 人と数える）
  const relative = y >= 2026 && (Number(inp.relative) || 0) >= 410000 ? 1 : 0;
  if (!inp.spouse && !people && !relative && !inp.single && !inp.student && !inp.disability) return { n: manual, locked: manual === 0 };
  const spouse = inp.spouse && (Number(inp.spouseIncome) || 0) <= 950000 && kyuyoShotoku(gross, y, false) <= 9000000 ? 1 : 0;
  return { n: spouse + people + relative + (inp.single ? 1 : 0) + (inp.student ? 1 : 0) + (inp.disability ? 1 : 0), locked: true };
}
