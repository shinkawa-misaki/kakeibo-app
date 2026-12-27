// 収支の項目の、入る先・支払い元の資産を選ぶ欄（収支タブと初期設定で使う）
import { app } from "../app.js";
import { $, esc } from "../format.js";
import { assetOptions } from "../cells.js";
import { rowAsset } from "../../domain/ledger/assets.js";

// 前に文字で入れた口座は、同じ名前の資産が無くても、選び直すまでそのまま見せる
export function rowAssetSelect(kind, r, label){
  const assets = app.store.doc.assets || [], id = rowAsset(r, assets), old = !id && r.account;
  return `<select class="c" data-row-asset="${kind}" data-id="${esc(r.id)}" aria-label="${esc(r.name)} の${label}">${old ? `<option value="*" selected>${esc(old)}（資産に無い口座）</option>` : ""}${assetOptions(assets, id, { none: "未設定" })}</select>`;
}
export function bindRowAssets(){
  const O = app.store.doc.overview;
  $("#view").querySelectorAll("[data-row-asset]").forEach(s => s.onchange = () => {
    const r = (s.dataset.rowAsset === "in" ? O.incomes : O.expenses).find(x => x.id === s.dataset.id); if (r && s.value !== "*") app.services.setRowAsset(r, s.value);
  });
}
