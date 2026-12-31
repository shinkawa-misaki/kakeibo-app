// 初期設定で、次の段へ進む前にそろえておく最低限のこと
// 段ごとに、足りないことを文で返す（そろっていれば ""）。月の区切りと支出の支払い元は、決めなくても進める
import { KINDS, missingKinds, rowAsset } from "./assets.js";
import { ALREADY_COUNTED } from "./transaction.js";
import { planOf } from "./budget.js";
import { residentSetting } from "../tax/residentTax.js";

const named = r => !!String(r.name ?? "").trim();
// 収支の項目のうち、名前があって、登録した資産を入る先・支払い元に選んである行
const routed = (rows, assets) => rows.filter(named).filter(r => assets.some(a => a.id === rowAsset(r, assets)));

export const SETUP_NEEDS = {
  assets: D => { const m = missingKinds(D.assets);
    return m.length ? `${m.map(k => `「${KINDS[k]}」`).join("と")}がまだありません。＋ のボタンで足すか、名前と種類を確かめてください。` : ""; },
  days: () => "",
  overview: D => { const O = D.overview, as = D.assets || [];
    if (!O.incomes.some(named)) return "収入の項目を 1 つ以上入れてください。";
    if (!routed(O.incomes, as).length) return "収入の入る先を 1 つ以上選んでください。";
    if (!O.expenses.some(named)) return "支出の項目を 1 つ以上入れてください。";
    return ""; },
  labels: D => D.labels.some(l => l !== ALREADY_COUNTED && String(l).trim()) ? "" : "ラベルを 1 つ以上足してください。",
  budget: D => D.budget.items.some(it => planOf(it, D.budget.pattern) > 0) ? "" : "予算の額を 1 つ以上入れてください。",
  // 住民税: その年の1月1日に住民票があった自治体（都道府県と市区町村）。y は初期設定を開いた年
  resident: (D, y = new Date().getFullYear()) => residentSetting(D.tax.resident, y)?.city ? "" : "住民税の自治体を、都道府県と市区町村まで選んでください。",
};
