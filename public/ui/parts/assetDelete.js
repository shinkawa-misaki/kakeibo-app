// 資産を消す ✕（data-asdel="何番目か"）。明細タブと初期設定で使う
import { app } from "../app.js";
import { $ } from "../format.js";

export function bindAssetDelete(){
  const assets = app.store.doc.assets || [];
  $("#view").querySelectorAll("[data-asdel]").forEach(b => b.onclick = () => {
    const i = b.dataset.asdel, a = assets[i], why = app.services.assetLock(i);
    if (why) app.setStatus(`「${a.name}」は消せません。${why}`);
    else if (confirm(`資産「${a.name}」を削除しますか？`)) app.services.removeAsset(i);
  });
}
