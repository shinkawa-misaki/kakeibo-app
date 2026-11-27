// 表の入力セル（data-path で文書の中の場所を指す。変更は main.js がまとめて受ける）
import { esc, yen } from "./format.js";

export function cell(path, value, cls = ""){
  return `<input class="c ${cls}" data-path="${esc(path)}" value="${esc(cls.includes("w") ? (value ?? "") : yen(value))}">`;
}
// 空欄なら自動計算の値を薄く出す入力セル
export function acell(path, value, autoVal, cls = ""){
  const has = value !== null && value !== undefined && value !== "";
  return `<input class="c ${cls}" data-path="${esc(path)}" value="${has ? esc(yen(value)) : ""}" placeholder="${esc(yen(autoVal))}" title="${has ? "手入力（消すと自動計算に戻る）" : "自動計算"}">`;
}
// 小数を丸めずに表示する入力セル（料率など）
export function rcell(path, value){ return `<input class="c r" data-path="${esc(path)}" value="${esc(value ?? "")}">`; }
