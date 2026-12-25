// 画面の起動: リポジトリ・ストア・ユースケースをつなぎ、タブの切り替えと入力セルの変更を受ける
import { app, viewState } from "./app.js";
import { $ } from "./format.js";
import { createStore } from "../application/store.js";
import { createServices } from "../application/services.js";
import { httpRepository } from "../infrastructure/httpRepository.js";
import { deductionRatesApi } from "../infrastructure/deductionRatesApi.js";
import { createDeductionRates } from "../application/deductionRates.js";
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
const store = createStore(httpRepository, { onStatus: showSaveStatus });
// 描き直しても、カーソルのある欄を保つ（Tab で次のセルへ移った場合など）
function refresh(){
  const a = document.activeElement, p = a?.dataset?.path ? `[data-path="${CSS.escape(a.dataset.path)}"]`
    : a?.id ? "#" + CSS.escape(a.id) : a?.name && a.form?.id ? `#${CSS.escape(a.form.id)} [name="${CSS.escape(a.name)}"]` : "", sel = a?.select && a.selectionStart === 0 && a.selectionEnd === a.value.length;
  render();
  const n = p && document.querySelector(p); if (n && n !== document.activeElement) { n.focus(); if (sel) n.select?.(); }
}
store.subscribe(() => setTimeout(refresh));
// 書きかけの欄があるか（書き換えたあと、まだ確定していない欄。カーソルがあるだけの欄は数えない）
const typed = new Set();
document.addEventListener("input", e => { if (e.target.matches("#view input:not([type=checkbox]),#view textarea")) typed.add(e.target); });
function editing(){
  for (const e of typed) if (!e.isConnected || e.value === e.defaultValue) typed.delete(e);
  return typed.size > 0;
}
function whenIdle(f){
  if (editing()) document.addEventListener("focusout", () => setTimeout(() => whenIdle(f)), { once: true });
  else { f(); refresh(); }
}
window.addEventListener("beforeunload", () => store.flush());

Object.assign(app, { store, services: createServices(store), rates: createDeductionRates(deductionRatesApi), render, whenIdle, setStatus });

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

/* ---------- 起動 ---------- */
(async () => {
  try {
    await Promise.all([store.load(), app.rates.load()]);
    store.doc.overview.year = currentPeriod(new Date()).y; // 開いたときは、前に見ていた年ではなく今の期間を見せる
    app.services.initBudget();
    const year = new Date().getFullYear();
    if (app.services.syncResidentRates(year)) setStatus(`${year}年度の住民税の税率に更新しました`);
    render();
  } catch (e) { setStatus("読み込みに失敗しました: " + e.message); }
})();
