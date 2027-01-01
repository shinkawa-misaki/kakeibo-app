// 初期設定で、次の段へ進む前にそろえておく最低限のこと
// 段ごとに、足りないことを文で返す（そろっていれば ""）。月の区切りは、決めなくても進める
import { KINDS, missingKinds, rowAsset } from "./assets.js";
import { ALREADY_COUNTED } from "./transaction.js";
import { planOf } from "./budget.js";
import { residentSetting } from "../tax/residentTax.js";
import { ratesFor, healthKindOf, KYOKAI, NHI } from "../payroll/payrollTables.js";

// この端末の今月（"YYYY-MM"）
const thisMonth = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const named = r => !!String(r.name ?? "").trim();
// 収支の項目のうち、名前があるのに、登録した資産を入る先・支払い元に選んでいない行（名前の無い行は数えない）
const unrouted = (rows, assets) => rows.filter(named).filter(r => !assets.some(a => a.id === rowAsset(r, assets)));
// 「「給与」「副業」ほか 3 件」のように、多いときは 3 件まで名前を出す
const names = rows => rows.slice(0, 3).map(r => `「${String(r.name).trim()}」`).join("") + (rows.length > 3 ? `ほか ${rows.length - 3} 件` : "");

export const SETUP_NEEDS = {
  assets: D => { const m = missingKinds(D.assets);
    return m.length ? `${m.map(k => `「${KINDS[k]}」`).join("と")}がまだありません。＋ のボタンで足すか、名前と種類を確かめてください。` : ""; },
  days: () => "",
  overview: D => { const O = D.overview, as = D.assets || [];
    if (!O.incomes.some(named)) return "収入の項目を 1 つ以上入れてください。";
    if (!O.expenses.some(named)) return "支出の項目を 1 つ以上入れてください。";
    // 入る先・支払い元は、すべての行で選ぶ（使わない行は ✕ で消す）
    const ins = unrouted(O.incomes, as), exs = unrouted(O.expenses, as);
    if (ins.length) return `${names(ins)}の入る先を選んでください。使わない項目は ✕ で消せます。`;
    if (exs.length) return `${names(exs)}の支払い元を選んでください。使わない項目は ✕ で消せます。`;
    return ""; },
  labels: D => D.labels.some(l => l !== ALREADY_COUNTED && String(l).trim()) ? "" : "ラベルを 1 つ以上足してください。",
  budget: D => D.budget.items.some(it => planOf(it, D.budget.pattern) > 0) ? "" : "予算の額を 1 つ以上入れてください。",
  // 社会保険: 健康保険の種類を選び、料率がそろっていること（協会けんぽは支部、手入力の種類は料率）。ym は初期設定を開いた月
  insurance: (D, ym = thisMonth()) => { const S = D.salary.settings, kind = healthKindOf(S);
    if (!S.healthKind) return "健康保険の種類を選んでください。";
    if (kind === KYOKAI && !S.healthPref) return "協会けんぽの支部（都道府県）を選んでください。";
    if (kind !== NHI && !(ratesFor(S, ym).healthRate > 0)) return "健康保険料率を入れてください。";
    return ""; },
  // 住民税: その年の1月1日に住民票があった自治体（都道府県と市区町村）。y は初期設定を開いた年
  resident: (D, y = new Date().getFullYear()) => residentSetting(D.tax.resident, y)?.city ? "" : "住民税の自治体を、都道府県と市区町村まで選んでください。",
};
