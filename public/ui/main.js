// 画面の起動: リポジトリ・ストア・ユースケースをつなぎ、タブの切り替えと入力セルの変更を受ける
import { app, viewState } from "./app.js";
import { $ } from "./format.js";
import { createStore } from "../application/store.js";
import { createServices } from "../application/services.js";
import { httpRepository } from "../infrastructure/httpRepository.js";
import { renderOverview } from "./views/overview.js";
import { renderTx } from "./views/transactions.js";
import { renderBudget } from "./views/budget.js";
import { renderFixed } from "./views/sharedCost.js";
import { renderSalary } from "./views/salary.js";
import { renderTax } from "./views/tax.js";

const VIEWS = {overview: renderOverview, tx: renderTx, budget: renderBudget, fixed: renderFixed, salary: renderSalary, tax: renderTax};

function setStatus(t){ $("#status").textContent = t; }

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
  render.last = tab;
  VIEWS[tab]();
  document.querySelectorAll(".scroll").forEach((s, i) => { if (keepScroll[i]) [s.scrollLeft, s.scrollTop] = keepScroll[i]; });
}

/* ---------- 保存と再描画 ---------- */
const store = createStore(httpRepository, { onStatus: setStatus });
store.subscribe(() => setTimeout(() => {
  // Tab で次のセルへ移った場合もフォーカスを保つ
  const a = document.activeElement, p = a?.dataset?.path, sel = a?.select && a.selectionStart === 0 && a.selectionEnd === a.value.length;
  render();
  if (p) { const n = document.querySelector(`[data-path="${CSS.escape(p)}"]`); if (n) { n.focus(); if (sel) n.select(); } }
}));
window.addEventListener("beforeunload", () => store.flush());

Object.assign(app, { store, services: createServices(store), render, setStatus });

/* 入力セル: data-path="a|b|c" で文書の中を書き換える */
document.addEventListener("change", e => {
  const t = e.target;
  if (t.matches("input.c[data-path]")) app.services.edit(t.dataset.path, t.value, t.classList.contains("w"));
});
document.addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.matches("input.c")) { e.target.blur(); }
});

/* ---------- 起動 ---------- */
(async () => {
  try {
    await store.load();
    render();
  } catch (e) { setStatus("読み込みに失敗しました: " + e.message); }
})();
