// 画面の起動: リポジトリ・ストア・ユースケースをつなぎ、タブの切り替えと入力セルの変更を受ける
import { app, viewState } from "./app.js";
import { $, yesterday } from "./format.js";
import { createStore } from "../application/store.js";
import { createServices } from "../application/services.js";
import { httpRepository } from "../infrastructure/httpRepository.js";
import { deductionRatesApi } from "../infrastructure/deductionRatesApi.js";
import { createDeductionRates } from "../application/deductionRates.js";
import { deductionRatesFile } from "../infrastructure/deductionRatesFile.js";
import { onDevice, installed, deviceRepository, installFiles, claimWindow, showAlreadyOpen, showInstallGuide } from "./device.js";
import { openData } from "./dialogs/dataDialog.js";
import { currentPeriod } from "../domain/ledger/cashflow.js";
import { renderOverview } from "./views/overview.js";
import { renderTx } from "./views/transactions.js";
import { renderBudget } from "./views/budget.js";
import { renderSalary } from "./views/salary.js";
import { renderTax } from "./views/tax.js";
import { renderSetup } from "./views/setup.js";
import { startTour } from "./parts/tour.js";
import { swipeTabs } from "./parts/swipeTabs.js";
import { onPhoneChange } from "./parts/phone.js";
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
onPhoneChange(() => whenIdle(() => {})); // スマホの画面と PC の画面が切り替わったら、描き直す
swipeTabs(); // スマホでは、画面を左右に払ってもとなりのタブへ移る
// ⚙️ の設定は、収支タブの中で開く（収支タブに色が付き、「閉じる」で収支タブへ戻る）
$("#setupBtn").onclick = () => { app.services.fixAssetKinds(); viewState.tab = "overview"; try { localStorage.setItem("kakeibo.tab", "overview"); } catch {} viewState.setup = 0; render(); scrollTo(0, 0); };
$("#helpBtn").onclick = () => startTour();
function render(){
  document.querySelectorAll("details[data-fold]").forEach(d => { if (d.open) openFolds.add(d.dataset.fold); else openFolds.delete(d.dataset.fold); }); // 開いた知らせ（toggle）より先に描き直すことがある
  if (!store.doc) return; // 読み込む前・入れ方の案内を出しているときは、タブを押しても向きを変えても何も描かない
  app.services.repairLedger(); // 中身の足りない家計簿（手で直した data.json・取り込んだデータ）でも描けるように
  const tab = viewState.setup === null ? viewState.tab : "setup";
  $("#tabs").hidden = tab === "setup" && !!store.doc.setup; // 最初の初期設定の間は、上のタブを出さない（⚙️ の設定では出す）
  $("#helpBtn").hidden = $("#tabs").hidden || $("#setupBtn").hidden; // 使い方の案内はタブを指して説明するので、タブが無い間は出さない
  // ⚙️ の設定を開いている間は、収支タブに色を付ける（押すと収支タブへ戻る）
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === viewState.tab));
  const y = render.last === tab ? scrollY : null, keepScroll = y !== null ? [...document.querySelectorAll(".scroll")].map(s => [s.scrollLeft, s.scrollTop]) : [];
  if (render.last !== tab && tab === "overview") viewState.ovScroll = true; // 収支タブを開くたびに、選んでいる月の列を見せる
  render.last = tab;
  VIEWS[tab]();
  // 畳んだ欄（<details data-fold>）は、開いた状態を描き直しても保つ
  document.querySelectorAll("details[data-fold]").forEach(d => {
    d.open = openFolds.has(d.dataset.fold);
    d.addEventListener("toggle", () => { if (d.open) openFolds.add(d.dataset.fold); else openFolds.delete(d.dataset.fold); });
  });
  // 送った位置は、畳んだ欄を開いてから戻す（閉じたままだと画面が短くなり、上へ飛んでしまう）
  document.querySelectorAll(".scroll").forEach((s, i) => { if (keepScroll[i]) [s.scrollLeft, s.scrollTop] = keepScroll[i]; });
  if (y !== null && scrollY !== y) scrollTo(0, y);
}
const openFolds = new Set();

/* ---------- 保存と再描画 ---------- */
// インストールして使う版はデータを端末の中に置き、server.py で動かすときはサーバの data.json に置く
const repository = onDevice ? deviceRepository() : httpRepository;
const store = createStore(repository, { onStatus: showSaveStatus });
// 描き直しても、カーソルのある欄を保つ（Tab で次のセルへ移った場合など）
function refresh(){
  const a = document.activeElement, p = a?.dataset?.path ? `[data-path="${CSS.escape(a.dataset.path)}"]`
    : a?.id ? "#" + CSS.escape(a.id) : a?.name && a.form?.id ? `#${CSS.escape(a.form.id)} [name="${CSS.escape(a.name)}"]` : "", sel = a?.select && a.selectionStart === 0 && a.selectionEnd === a.value.length;
  render();
  const n = p && document.querySelector(p); if (n && n !== document.activeElement) { n.focus(); if (sel) n.select?.(); }
}
// 描き直しは setTimeout で 1 回あとに回す。parts/dragRows.js は、そのあとに積んだ setTimeout で描き直した表のつまみを選ぶので、遅らせ方を変えるときはそちらも直す
store.subscribe(() => setTimeout(redraw));
// 欄を書いてすぐボタンを押すと、欄が確定して描き直しになる。押している間に描き直すとボタンごと入れ替わって押したことにならないので、指を離すまで待つ
let pressing = false, choosing = null, waiting = false; // choosing は、選ぶ一覧を開いた選択欄（選ぶか離れるまで待つ。一覧が出ている間は、指を離した知らせが来ないブラウザがある）
function redraw(){ if (pressing || choosing?.isConnected) waiting = true; else refresh(); }
const released = () => { pressing = false; if (waiting) { waiting = false; refresh(); } };
document.addEventListener("pointerdown", e => {
  const t = e.target, select = t.closest?.("select:not([disabled])");
  choosing = select || null;
  pressing = !select && !t.matches?.("input:not([type=checkbox]),textarea") && !!e.target.closest?.("button:not(.grip),a,summary,label,[data-m]");
}, true); // つまみのドラッグは、描き直したら止める（parts/dragRows.js）
for (const k of ["pointerup", "pointercancel"]) document.addEventListener(k, () => {
  if (k === "pointercancel" && document.activeElement !== choosing) choosing = null; // 選択欄の上から画面を送っただけ（一覧は開いていない）
  if (!choosing) setTimeout(released);
}, true); // click のあとに
document.addEventListener("change", e => { if (e.target === choosing) { choosing = null; setTimeout(released); } }, true);
document.addEventListener("focusout", e => { if (e.target === choosing && document.activeElement !== choosing) { choosing = null; setTimeout(released); } }, true);
window.addEventListener("blur", () => { if (!choosing) released(); });
// 書きかけの欄があるか（書き換えたあと、まだ確定していない欄。カーソルがあるだけの欄は数えない）
const typed = new Set();
document.addEventListener("input", e => { if (e.target.matches("#view input:not([type=checkbox]),#view textarea")) typed.add(e.target); });
function editing(){
  for (const e of typed) if (!e.isConnected || e.value === e.defaultValue) typed.delete(e);
  return typed.size > 0;
}
function whenIdle(f){
  if (editing()) document.addEventListener("focusout", () => setTimeout(() => whenIdle(f)), { once: true });
  else { f(); redraw(); }
}
window.addEventListener("beforeunload", () => store.flush({ closing: true }));
document.addEventListener("visibilitychange", () => { if (document.hidden) store.flush({ closing: true }); }); // スマホはアプリを切り替えると、そのまま閉じられることがある

Object.assign(app, { store, services: createServices(store), rates: createDeductionRates(onDevice ? deductionRatesFile : deductionRatesApi), render, whenIdle, setStatus });

/* 日付・年月の欄（入力セルに書く前の確かめ）
   キーボードで打つと 1 文字ごとに change が起きるので、打っている間は書かず、欄を離れたとき（Enter でも）に書く */
const DATE = "input.c[type=date][data-path],input.c[type=month][data-path]";
const typing = new WeakSet();
document.addEventListener("keydown", e => { if (e.target.matches?.(DATE) && !["Tab", "Enter", "Escape", "Shift"].includes(e.key)) typing.add(e.target); }, true);
document.addEventListener("focusout", e => {
  const t = e.target; if (document.activeElement === t || !typing.delete(t)) return;
  if (t.value !== t.defaultValue) t.dispatchEvent(new Event("change", { bubbles: true }));
}, true);
document.addEventListener("change", e => {
  const t = e.target; if (!t.matches?.(DATE)) return;
  if (typing.has(t)) return e.stopImmediatePropagation();
  const month = t.getAttribute("type") === "month", asOf = t.dataset.path.endsWith("|asOf"); // 資産の基準日だけは、空にできる
  // 年月の欄が無いブラウザ（Mac の Safari など）ではただの文字の欄になるので、2026/5 のような書き方もそろえる
  const [, y, m, d] = t.value.trim().match(month ? /^(\d{4})\D(\d{1,2})\D?$/ : /^(\d{4})-(\d\d)-(\d\d)$/) || [];
  if (y >= 1900 && y < 2200 && m >= 1 && m <= 12) { t.value = [y, m.padStart(2, "0"), ...(month ? [] : [d])].join("-"); return; }
  if (!t.value && asOf) return;
  const name = month ? "年月" : "日付", why = t.value ? `「${t.value}」は${name}として読めないので、元の値のままにしました` : `${name}は空にできません`; // 空や変な日付の行は、どの月にも出なくなる
  e.stopImmediatePropagation();
  t.value = t.dataset.path.split("|").reduce((o, k) => o?.[k], store.doc) ?? "";
  setStatus(why); if ($("#dlg").open && $("#slMsg")) $("#slMsg").textContent = why;
}, true);

/* 入力セル: data-path="a|b|c" で文書の中を書き換える */
document.addEventListener("change", e => {
  const t = e.target;
  if (t.matches("input.c[data-path]")) {
    const raw = t.value;
    if (!app.services.edit(t.dataset.path, raw, t.classList.contains("w"))) { redraw(); setStatus(`「${raw}」は計算できないので、元の値のままにしました`); }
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
function startDevice(){
  app.device = repository;
  $("#dataBtn").hidden = false; $("#dataBtn").onclick = openData;
  navigator.storage?.persist?.().catch(() => {}); // 空き容量が足りないときに、ブラウザがデータを消さないように頼む
}
const offerUpdate = go => { const b = $("#updateBtn"); b.hidden = false; b.onclick = async () => { await store.flush();
  if (store.dirty) { setStatus("保存できていない変更があるので、更新を見送りました。空き容量などを確かめてください"); return; } // 読み込み直すと消えてしまう
  go(); }; };

// 家計簿を読み込んだとき・別のファイルに入れ替えたときの支度
// keepYear は、1 年分のバックアップに戻すとき（その年を見せる）
app.prepare = (keepYear = false) => {
  viewState.ovMonth = null;
  if (!keepYear) store.doc.overview.year = currentPeriod(new Date(), store.doc.overview).y; // 開いたときは、前に見ていた年ではなく今の月を見せる
  app.services.initBudget();
  app.services.renameAlreadyCounted(); // 前の名前「計上済」のラベルを「振替」にそろえる
  const year = new Date().getFullYear();
  if (app.services.syncResidentRates(year)) setStatus(`${year}年度の住民税の税率に更新しました`);
  if (needsSetup(store.doc)) { app.services.initSetup(yesterday()); viewState.setup = 0; }
};

/* ---------- 起動 ---------- */
(async () => {
  try {
    if (onDevice) {
      installFiles(offerUpdate).catch(() => {}); // 入れられなくても、通信できる間は動く
      if (!installed()) return showInstallGuide();
      if (!await claimWindow()) return showAlreadyOpen();
    }
    // 税率の取得は待ちすぎない（電波が弱くて止まっても、端末にある家計簿は見られるように）。遅れて届いたら描き直す
    let late = false; const year = new Date().getFullYear(), rates = app.rates.load().then(() => { if (late) whenIdle(() => app.services.syncResidentRates(year)); });
    await Promise.all([store.load(), Promise.race([rates, new Promise(r => setTimeout(r, 3000))])]); late = true;
    app.prepare();
    $("#setupBtn").hidden = false;
    render();
    if (onDevice) startDevice();
    if (repository.warning) setStatus(`端末に保存できませんでした（${repository.warning}）。🔄 から家計簿をファイルに書き出しておいてください`);
  } catch (e) { setStatus("読み込みに失敗しました: " + e.message); }
})();
