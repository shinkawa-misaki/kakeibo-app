// 表の入力セル（data-path で文書の中の場所を指す。変更は main.js がまとめて受ける）
import { esc, yen } from "./format.js";

const CALC_HINT = "式も使えます（例: 1200+800、3000/2、3.5万）";

export function cell(path, value, cls = ""){
  const text = cls.includes("w");
  return `<input class="c ${cls}" data-path="${esc(path)}" value="${esc(text ? (value ?? "") : yen(value))}"${text ? "" : ` title="${CALC_HINT}"`}>`;
}
// 空欄なら自動計算の値を薄く出す入力セル
export function acell(path, value, autoVal, cls = ""){
  const has = value !== null && value !== undefined && value !== "";
  return `<input class="c ${cls}" data-path="${esc(path)}" value="${has ? esc(yen(value)) : ""}" placeholder="${esc(yen(autoVal))}" title="${has ? "手入力（消すと自動計算に戻る）" : "自動計算"}。${CALC_HINT}">`;
}
// 自動で入る額（直せない欄）
export function fixedCell(path, text, title, cls = ""){
  return `<input class="c ${cls}" data-path="${esc(path)}" value="${esc(text ?? "")}" title="${esc(title)}" disabled>`;
}
// 給与明細の、自動で計算する欄。ふだんは直せない欄にし、「実績を直す」を押した行だけ入力できる。actual は実績として入っている額
export function payCell(path, value, autoVal, editing){
  if (editing) return acell(path, value, autoVal);
  const has = value !== null && value !== undefined && value !== "";
  return fixedCell(path, has ? yen(value) : typeof autoVal === "number" ? yen(autoVal) : autoVal, has ? "実績の額（✎ で直せます）" : "自動計算", has ? "actual" : "");
}
// ラベルの選択肢。今のラベルがラベルの一覧に無くても（消した・取り込んだラベル）選んだ状態で出す
export function labelOptions(labels, current){
  const list = current && !labels.includes(current) ? [...labels, current] : labels;
  return `<option value="">（未分類）</option>` + list.map(x => `<option ${x === current ? "selected" : ""}>${esc(x)}</option>`).join("");
}
// 小数を丸めずに表示する入力セル（料率など）
export function rcell(path, value){ return `<input class="c r" data-path="${esc(path)}" value="${esc(value ?? "")}">`; }
