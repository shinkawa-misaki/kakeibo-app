// 住民税の自治体を選ぶ欄（税金タブと初期設定で使う）
import { app } from "../app.js";
import { $, esc } from "../format.js";
import { PREF_NAMES, citiesOf } from "../../domain/tax/municipalities.js";

// 取得の結果を知らせる文
export function fetchedMessage(){
  const I = app.rates.info, n = (I.errors || []).length;
  if (!I.fetchedAt) return "国税庁・総務省の税率は取れていません（組み込みの値で計算します）";
  return n ? `税率・控除のうち ${n} 件が読めませんでした（前の値か組み込みの値で計算します）` : `${I.fetchedAt.slice(0, 4)}年の税率・控除の金額はすべて取得済みです`;
}

export const placeSelects = rs => `<label>都道府県 <select class="f" id="rsPref" aria-label="都道府県"><option value="">選ぶ</option>${PREF_NAMES.map(n => `<option ${rs.pref === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label>市区町村 <select class="f" id="rsCity" aria-label="市区町村" ${rs.pref ? "" : "disabled"}><option value="">選ぶ</option>${
        [...new Set([...citiesOf(rs.pref), ...(rs.city ? [rs.city] : [])])].map(n => `<option ${rs.city === n ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`;

// ri: 住民税の設定の何番目か。fy: 年度
export function bindPlace(ri, fy){
  const S = app.services;
  // 都道府県・市区町村を選ぶと、その自治体の値を入れる（市区町村が一覧に無ければ一般の市町村）
  const place = async () => {
    const city = $("#rsCity").value, rs = app.store.doc.tax.resident[ri];
    // 前の年度からの設定を別の自治体に変えるときは、引っ越しか、選び間違いかを聞く（最初の初期設定の間は、選び直しとして書き換える）
    const move = !!app.store.doc.setup && !!rs.city && rs.from < fy
      && confirm(`${fy}年度から自治体を変えますか？（引っ越したとき）\n\n「キャンセル」を押すと、${rs.from}年度からの設定をまとめて書き換えます（選び間違いを直すとき）。`);
    if (!S.applyMunicipality(ri, $("#rsPref").value, city, fy, move)) return;
    app.setStatus(`${city}の税率を入れました。今年の税率を確かめています…`);
    try { await app.rates.ensureThisYear(); app.setStatus(`${city}の税率を入れました。${fetchedMessage()}`); }
    catch (err) { app.setStatus(`${city}の税率を入れました（今年の税率は取れなかったので、組み込みの値で計算します: ${err.message}）`); }
    app.whenIdle(() => S.syncResidentRates(fy)); // 取っている間に、ほかの欄へ書き始めていることがある
  };
  $("#rsPref").onchange = () => { $("#rsCity").value = ""; place(); }; // 都道府県を変えたら市区町村は選び直す
  $("#rsCity").onchange = place;
}
