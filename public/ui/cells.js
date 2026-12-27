// 表の入力セル（data-path で文書の中の場所を指す。変更は main.js がまとめて受ける）
import { esc, yen } from "./format.js";
import { app } from "./app.js";
import { formulaAt } from "../application/editing.js";

const CALC_HINT = "式も使えます（例: 1200+800、3000/2、3.5万）";
// 式で入れた欄に付ける属性。ふだんは計算した値を出し、欄に入ると式を出す（main.js）
const fx = path => { const f = app.store?.doc ? formulaAt(app.store.doc, path) : ""; return { f, attr: f ? ` data-formula="${esc(f)}"` : "", tip: f ? `式: ${f}。` : "" }; };

export function cell(path, value, cls = ""){
  const text = cls.includes("w"), x = text ? null : fx(path);
  return `<input class="c ${cls}" data-path="${esc(path)}" value="${esc(text ? (value ?? "") : yen(value))}"${text ? "" : `${x.attr} title="${esc(x.tip)}${CALC_HINT}"`}>`;
}
// 空欄なら自動計算の値を薄く出す入力セル。計算できないときは、autoVal に数字でない文（「入力」など）を渡す
export function acell(path, value, autoVal, cls = ""){
  const has = value !== null && value !== undefined && value !== "", x = fx(path), ask = !!autoVal && isNaN(autoVal);
  return `<input class="c ${cls}" data-path="${esc(path)}"${x.attr} value="${has ? esc(yen(value)) : ""}" placeholder="${esc(ask ? autoVal : yen(autoVal))}" title="${esc(x.tip)}${ask || (has && !autoVal) ? "計算で出せないので、額を入れてください" : has ? "手入力（消すと自動計算に戻る）" : "自動計算"}。${CALC_HINT}">`;
}
// 自動で入る額。直せないので、入力欄にせず文字で出す
export function fixedCell(path, text, title){
  return `<span class="fixed" data-path="${esc(path)}" title="${esc(title)}">${esc(text ?? "")}</span>`;
}
// 給与明細の、自動で計算する欄。ふだんは文字で出し、✎ を押した行だけ入力欄にする
export function payCell(path, value, autoVal, editing){
  if (editing) return acell(path, value, autoVal);
  const has = value !== null && value !== undefined && value !== "";
  return fixedCell(path, has ? yen(value) : typeof autoVal === "number" ? yen(autoVal) : autoVal, has ? `${fx(path).tip}実績の額（✎ で直せます）` : "自動計算");
}
// ラベルの選択肢。今のラベルがラベルの一覧に無くても（消した・取り込んだラベル）選んだ状態で出す
export function labelOptions(labels, current){
  const list = current && !labels.includes(current) ? [...labels, current] : labels;
  return `<option value="">（未分類）</option>` + list.map(x => `<option ${x === current ? "selected" : ""}>${esc(x)}</option>`).join("");
}
// 資産の選択肢。消した資産を指していても、選んだ状態で出す
export function assetOptions(assets, current, { none = "（資産なし）", except } = {}){
  const list = current && !assets.some(a => a.id === current) ? [...assets, { id: current, name: "（消した資産）" }] : assets;
  return (none === null ? "" : `<option value="">${none}</option>`) + list.filter(a => a.id !== except).map(a => `<option value="${esc(a.id)}" ${a.id === current ? "selected" : ""}>${esc(a.name)}</option>`).join("");
}
// 小数を丸めずに表示する入力セル（料率など）
export function rcell(path, value){ const x = fx(path); return `<input class="c r" data-path="${esc(path)}"${x.attr} value="${esc(value ?? "")}" title="${esc(x.tip)}${CALC_HINT}">`; }
