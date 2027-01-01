// 画面の起動: リポジトリ・ストア・ユースケースをつなぎ、タブの切り替えと入力セルの変更を受ける
import { app, viewState } from "./app.js";
import { $, yesterday } from "./format.js";
import { createStore } from "../application/store.js";
import { createServices } from "../application/services.js";
import { httpRepository } from "../infrastructure/httpRepository.js";
import { deductionRatesApi } from "../infrastructure/deductionRatesApi.js";
import { createDeductionRates } from "../application/deductionRates.js";
import { deductionRatesFile } from "../infrastructure/deductionRatesFile.js";
import { openRoom, newCode, syncSupported } from "../infrastructure/syncRoom.js";
import { createSync } from "../application/sync.js";
import { onDevice, noSync, installed, deviceRepository, installFiles, claimWindow, showAlreadyOpen, showInstallGuide } from "./device.js";
import { openData } from "./dialogs/dataDialog.js";
import { currentPeriod } from "../domain/ledger/cashflow.js";
import { renderOverview } from "./views/overview.js";
import { renderTx } from "./views/transactions.js";
import { renderBudget } from "./views/budget.js";
import { renderSalary } from "./views/salary.js";
import { renderTax } from "./views/tax.js";
import { renderSetup } from "./views/setup.js";
import { isDragging } from "./parts/dragRows.js";
import { startTour } from "./parts/tour.js";
import { needsSetup } from "../domain/ledger/document.js";

const VIEWS = {overview: renderOverview, tx: renderTx, budget: renderBudget, salary: renderSalary, tax: renderTax, setup: renderSetup};

// 画面右上の表示。操作の結果のお知らせ（setStatus）は、直後の「保存済み」で消えないよう 6 秒は前に残す
let notice = "", noticeAt = 0;
function showSaveStatus(t){ $("#status").textContent = Date.now() - noticeAt < 6000 ? `${notice}・${t}` : t; }
function setStatus(t){ notice = t; noticeAt = Date.now(); $("#status").textContent = t; }

/* ---------- タブ ---------- */
// 前に開いていたタブ。もう無いタブ（消した固定費タブなど）を覚えていたら、収支タブを開く
viewState.tab = (() => { try { const t = localStorage.getItem("kakeibo.tab"); return t !== "setup" && Object.hasOwn(VIEWS, t) ? t : "overview"; } catch { return "overview"; } })();
$("#tabs").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  viewState.setup = null; viewState.tab = b.dataset.t; try { localStorage.setItem("kakeibo.tab", viewState.tab); } catch {}
  render();
});
// ⚙️ の設定は、収支タブの中で開く（収支タブに色が付き、「閉じる」で収支タブへ戻る）
$("#setupBtn").onclick = () => { app.services.fixAssetKinds(); viewState.tab = "overview"; try { localStorage.setItem("kakeibo.tab", "overview"); } catch {} viewState.setup = 0; render(); scrollTo(0, 0); };
$("#helpBtn").onclick = () => startTour();
function render(){
  app.services.repairLedger(); // 中身の足りない家計簿（手で直した data.json・取り込んだデータ・届いた同期）でも描けるように
  const tab = viewState.setup === null ? viewState.tab : "setup";
  $("#tabs").hidden = tab === "setup" && !!store.doc.setup; // 最初の初期設定の間は、上のタブを出さない（⚙️ の設定では出す）
  $("#helpBtn").hidden = $("#tabs").hidden || $("#setupBtn").hidden; // 使い方の案内はタブを指して説明するので、タブが無い間は出さない
  // ⚙️ の設定を開いている間は、収支タブに色を付ける（押すと収支タブへ戻る）
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === viewState.tab));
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
// 描き直しても、カーソルのある欄を保つ（Tab で次のセルへ移った場合など）
function refresh(){
  const a = document.activeElement, p = a?.dataset?.path ? `[data-path="${CSS.escape(a.dataset.path)}"]`
    : a?.id ? "#" + CSS.escape(a.id) : a?.name && a.form?.id ? `#${CSS.escape(a.form.id)} [name="${CSS.escape(a.name)}"]` : "", sel = a?.select && a.selectionStart === 0 && a.selectionEnd === a.value.length;
  render();
  const n = p && document.querySelector(p); if (n && n !== document.activeElement) { n.focus(); if (sel) n.select?.(); }
}
// 描き直しは setTimeout で 1 回あとに回す。parts/dragRows.js は、そのあとに積んだ setTimeout で描き直した表のつまみを選ぶので、遅らせ方を変えるときはそちらも直す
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
window.addEventListener("beforeunload", () => store.flush({ closing: true }));
document.addEventListener("visibilitychange", () => { if (document.hidden) store.flush({ closing: true }); }); // スマホはアプリを切り替えると、そのまま閉じられることがある

Object.assign(app, { store, services: createServices(store), rates: createDeductionRates(onDevice ? deductionRatesFile : deductionRatesApi), render, whenIdle, setStatus });

/* 入力セル: data-path="a|b|c" で文書の中を書き換える */
document.addEventListener("change", e => {
  const t = e.target;
  if (t.matches("input.c[data-path]")) {
    const raw = t.value;
    if (!app.services.edit(t.dataset.path, raw, t.classList.contains("w"))) { render(); setStatus(`「${raw}」は計算できないので、元の値のままにしました`); }
  }
  else if (t.matches("select.c[data-path]")) app.services.edit(t.dataset.path, t.value, true);
});
// 式で入れた欄は、欄に入ると式を、直さずに出ると計算した値を見せる
// 書きかけの判定（editing）は defaultValue と比べるので、値と一緒にそろえる
const show = (t, v) => { t.defaultValue = v; t.value = v; };
// 長い式は、書いている間だけ欄を左へ伸ばして見せる（表の幅は動かさない）
function fit(t){
  t.style.width = t.style.marginLeft = "";
  const w = t.offsetWidth, room = t.getBoundingClientRect().left - (t.closest(".scroll") || document.body).getBoundingClientRect().left - 4;
  const more = Math.min(t.scrollWidth - t.clientWidth, room); if (more <= 0) return;
  t.style.setProperty("width", `${w + more + 2}px`, "important"); t.style.marginLeft = `${-more - 2}px`;
}
document.addEventListener("input", e => { if (e.target.matches("input.c[data-path]:not(.w)")) fit(e.target); });
document.addEventListener("focusin", e => {
  const t = e.target; if (!t.matches?.("input.c[data-formula]") || t.dataset.result !== undefined) return;
  const all = t.selectionStart === 0 && t.selectionEnd === t.value.length;
  const n = t.value.length;
  t.dataset.result = t.value; show(t, t.dataset.formula); fit(t); if (all) t.select();
  // 前に全部選んでいた欄に戻ると、ブラウザが値の長さ分だけを選び直すので、式の全部を選び直す
  setTimeout(() => { if (document.activeElement === t && t.value === t.dataset.formula && t.selectionStart === 0 && t.selectionEnd === n) t.select(); });
});
document.addEventListener("focusout", e => {
  if (document.activeElement === e.target) return; // 別の窓に切り替えただけ（欄は選ばれたまま）
  if (e.target.matches?.("input.c[data-path]:not(.w)")) e.target.style.width = e.target.style.marginLeft = "";
  const t = e.target; if (!t.matches?.("input.c[data-formula]") || t.dataset.result === undefined) return;
  if (t.value === t.dataset.formula) show(t, t.dataset.result);
  delete t.dataset.result;
});
document.addEventListener("keydown", e => {
  // 日本語入力の変換を確定する Enter（isComposing / keyCode 229）では欄を離れない
  if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && e.target.matches("input.c")) { e.target.blur(); }
});

/* ---------- インストールして使う版 ---------- */
// 同期で届いた変更を画面に入れてよいか（書きかけの欄がある間・選択肢やダイアログを開いている間・行をドラッグしている間は待つ）
const choosing = () => { try { return !!document.querySelector("select:open"); } catch { return false; } }; // :open を知らないブラウザでは待たない
const canApply = () => !$("#dlg").open && !editing() && !choosing() && !isDragging();
async function startDevice(){
  Object.assign(app, { device: repository, sync: createSync({ store, repository, openRoom, newCode, canApply,
    onStatus: (t, ok) => { if (t) showSaveStatus(ok === false ? "⚠️ " + t : t); } }) });
  $("#dataBtn").hidden = false; $("#dataBtn").onclick = openData;
  if (noSync) { $("#dataBtn").title = "データ"; $("#dataBtn").setAttribute("aria-label", "データ"); } // 同期を出さない版では、同期できると思わせない
  navigator.storage?.persist?.().catch(() => {}); // 空き容量が足りないときに、ブラウザがデータを消さないように頼む
  if (syncSupported() && !noSync) {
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
    store.doc.overview.year = currentPeriod(new Date(), store.doc.overview).y; // 開いたときは、前に見ていた年ではなく今の月を見せる
    app.services.initBudget();
    app.services.renameAlreadyCounted(); // 前の名前「計上済」のラベルを「振替」にそろえる
    const year = new Date().getFullYear();
    if (app.services.syncResidentRates(year)) setStatus(`${year}年度の住民税の税率に更新しました`);
    if (needsSetup(store.doc)) { app.services.initSetup(yesterday()); viewState.setup = 0; }
    $("#setupBtn").hidden = false;
    render();
    if (onDevice) await startDevice();
  } catch (e) { setStatus("読み込みに失敗しました: " + e.message); }
})();
