// 画面の入力セルからの値の書き込み（data-path="a|b|c" で文書の中の場所を指す）

import { evalArithmetic, formulaOf } from "./arithmetic.js";

// 数値の入力。式（1200+800、3000/2、3.5万 など）も計算する。読めなければ null
export const parseNum = s => evalArithmetic(s);

// 入力された式は、値と同じ入れ物の formulas に項目の名前で残す（values の中の金額なら values.formulas["2026-01-27"]）
const FORMULAS = "formulas";
function keepFormula(o, key, formula){
  if (formula) (o[FORMULAS] ??= {})[key] = formula;
  else if (o[FORMULAS]) { delete o[FORMULAS][key]; if (!Object.keys(o[FORMULAS]).length) delete o[FORMULAS]; }
}
// その場所に入れた式（無ければ ""）。式を入れたあとで、取り込みや反映が値だけを変えていたら、もう合わない式なので出さない
export function formulaAt(doc, path){
  const keys = path.split("|"), last = keys.pop(), o = keys.reduce((v, k) => v?.[k], doc), f = o?.[FORMULAS]?.[last];
  return typeof f === "string" && o[last] != null && evalArithmetic(f) === o[last] ? f : "";
}

// 数値の項目は空欄なら消す（自動計算に戻す）。文字の項目はそのまま入れる
// 数値として読めない入力（書きかけの式など）は書き込まず false を返す（元の値を消さない）
export function setPath(doc, path, raw, isText){
  const keys = path.split("|"); let o = doc;
  for (let i = 0; i < keys.length - 1; i++){ const k = keys[i]; o[k] ??= {}; o = o[k]; }
  const last = keys.at(-1);
  if (isText) o[last] = raw;
  else if (String(raw ?? "").trim() === "") { delete o[last]; keepFormula(o, last, null); }
  else { const v = parseNum(raw); if (v == null) return false; o[last] = v; keepFormula(o, last, formulaOf(raw)); }
  return true;
}
