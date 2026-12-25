// 画面の起動: リポジトリ・ストア・ユースケースをつなぎ、タブの切り替えと入力セルの変更を受ける
import { app, viewState } from "./app.js";
import { $ } from "./format.js";
import { createStore } from "../application/store.js";
import { createServices } from "../application/services.js";
import { httpRepository } from "../infrastructure/httpRepository.js";
import { deductionRatesApi } from "../infrastructure/deductionRatesApi.js";
import { createDeductionRates } from "../application/deductionRates.js";
import { deductionRatesFile } from "../infrastructure/deductionRatesFile.js";
import { openRoom, newCode, syncSupported } from "../infrastructure/syncRoom.js";
import { createSync } from "../application/sync.js";
import { onDevice, installed, deviceRepository, installFiles, claimWindow, showAlreadyOpen, showInstallGuide } from "./device.js";
import { openData } from "./dialogs/dataDialog.js";
import { currentPeriod } from "../domain/ledger/cashflow.js";
import { renderOverview } from "./views/overview.js";
import { renderTx } from "./views/transactions.js";
import { renderBudget } from "./views/budget.js";
import { renderFixed } from "./views/sharedCost.js";
import { renderSalary } from "./views/salary.js";
import { renderTax } from "./views/tax.js";

const VIEWS = {overview: renderOverview, tx: renderTx, budget: renderBudget, fixed: renderFixed, salary: renderSalary, tax: renderTax};

// 画面右上の表示。操作の結果のお知らせ（setStatus）は、直後の「保存済み」で消えないよう 6 秒は前に残す
let notice = "", noticeAt = 0;
function showSaveStatus(t){ $("#status").textContent = Date.now() - noticeAt < 6000 ? `${notice}・${t}` : t; }
function setStatus(t){ notice = t; noticeAt = Date.now(); $("#status").textContent = t; }

/* ---------- タブ ---------- */
viewState.tab = (() => { try { return localStorage.getItem("kakeibo.tab") || "overview"; } catch { return "overview"; } })();
$("#tabs").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  viewState.tab = b.dataset.t; try { localStorage.setItem("kakeibo.tab", viewState.tab); } catch {}
  render();
});
function render(){
  const tab = viewState.tab;
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === tab));
  const keepScroll = render.last === tab ? [...document.querySelectorAll(".scroll")].map(s => [s.scrollLeft, s.scrollTop]) : [];
  if (render.last !== tab && tab === "overview") viewState.ovScroll = true; // 収支タブを開くたびに、選んでいる月の列を見せる
  render.last = tab;
  VIEWS[tab]();
  document.querySelectorAll(".scroll").forEach((s, i) => { if (keepScroll[i]) [s.scrollLeft, s.scrollTop] = keepScroll[i]; });
  // 畳んだ欄（<details data-fold>）は、開いた状態を描き直しても保つ
  document.querySelectorAll("details[data-fold]").forEach(d => {
    d.open = openFolds.has(d.dataset.fold);
    d.addEventListener("toggle", () => { if (d.open) openFolds.add(d.dataset.fold); else openFolds.delete(d.dataset.fold); });
  });
}
const openFolds = new Set();

/* ---------- 保存と再描画 ---------- */
// インストールして使う版はデータを端末の中に置き、server.py で動かすときはサーバの data.json に置く
const repository = onDevice ? deviceRepository() : httpRepository;
const store = createStore(repository, { onStatus: showSaveStatus, onSaved: () => app.sync?.edited() });
store.subscribe(() => setTimeout(() => {
  // Tab で次のセルへ移った場合もフォーカスを保つ
  const a = document.activeElement, p = a?.dataset?.path, sel = a?.select && a.selectionStart === 0 && a.selectionEnd === a.value.length;
  render();
  if (p) { const n = document.querySelector(`[data-path="${CSS.escape(p)}"]`); if (n) { n.focus(); if (sel) n.select(); } }
}));
window.addEventListener("beforeunload", () => store.flush());
document.addEventListener("visibilitychange", () => { if (document.hidden) store.flush(); }); // スマホはアプリを切り替えると、そのまま閉じられることがある

Object.assign(app, { store, services: createServices(store), rates: createDeductionRates(onDevice ? deductionRatesFile : deductionRatesApi), render, setStatus });

/* 入力セル: data-path="a|b|c" で文書の中を書き換える */
document.addEventListener("change", e => {
  const t = e.target;
  if (t.matches("input.c[data-path]")) {
    const raw = t.value;
    if (!app.services.edit(t.dataset.path, raw, t.classList.contains("w"))) { render(); setStatus(`「${raw}」は計算できないので、元の値のままにしました`); }
  }
  else if (t.matches("select.c[data-path]")) app.services.edit(t.dataset.path, t.value, true);
});
document.addEventListener("keydown", e => {
  // 日本語入力の変換を確定する Enter（isComposing / keyCode 229）では欄を離れない
  if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && e.target.matches("input.c")) { e.target.blur(); }
});

/* ---------- インストールして使う版 ---------- */
// 同期で届いた変更を画面に入れてよいか（入力の途中・ダイアログを開いている間は待つ）
const canApply = () => !$("#dlg").open && !document.activeElement?.matches("input:not([type=checkbox]),textarea,select");
async function startDevice(){
  Object.assign(app, { device: repository, sync: createSync({ store, repository, openRoom, newCode, canApply,
    onStatus: (t, ok) => { if (t) showSaveStatus(ok === false ? "⚠️ " + t : t); } }) });
  $("#dataBtn").hidden = false; $("#dataBtn").onclick = openData;
  navigator.storage?.persist?.().catch(() => {}); // 空き容量が足りないときに、ブラウザがデータを消さないように頼む
  if (syncSupported()) {
    app.sync.resume().catch(e => setStatus("同期できません: " + e.message));
    setInterval(() => { if (!document.hidden) app.sync.now(); }, 30000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) app.sync.now(); });
    window.addEventListener("online", () => app.sync.now());
  }
}
const offerUpdate = go => { const b = $("#updateBtn"); b.hidden = false; b.onclick = async () => { await store.flush(); go(); }; };

/* ---------- 起動 ---------- */
(async () => {
  try {
    if (onDevice) {
      installFiles(offerUpdate).catch(() => {}); // 入れられなくても、通信できる間は動く
      if (!installed()) return showInstallGuide();
      if (!await claimWindow()) return showAlreadyOpen();
    }
    await Promise.all([store.load(), app.rates.load()]);
    store.doc.overview.year = currentPeriod(new Date()).y; // 開いたときは、前に見ていた年ではなく今の期間を見せる
    app.services.initBudget();
    const year = new Date().getFullYear();
    if (app.services.syncResidentRates(year)) setStatus(`${year}年度の住民税の税率に更新しました`);
    render();
    if (onDevice) await startDevice();
  } catch (e) { setStatus("読み込みに失敗しました: " + e.message); }
})();
