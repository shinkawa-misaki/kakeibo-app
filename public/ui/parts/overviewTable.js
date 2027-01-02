// 収支タブの PC の表: セルに直接入力する。横に送っても、項目名・口座（小分類）・予算の列は動かない。スマホの表は views/overview.js
import { app, viewState as V } from "../app.js";
import { $, yen, esc, dLabel } from "../format.js";
import { cell } from "../cells.js";
import { rowAssetSelect, bindRowAssets } from "./rowAsset.js";
import { gripButton, bindDragRows } from "./dragRows.js";

// O は収支、C は集計、cm は選んでいる月の集計、per はその月の 2 つの日の集計、days は [日付, 名前] の 2 つ
export function overviewTableHtml({ O, C, cm, per, days }) {
  const slots = per.map(p => p.d), hasAssets = !!app.store.doc.assets?.length; // 資産があれば、口座は資産から選ぶ
  const heads = tag => days.map(([d, n]) => `<${tag} class="cur">${dLabel(d)}<br><small>${n}</small></${tag}>`).join("") + `<${tag}>合計</${tag}>`;
  const extra = (tag, text = "") => hasAssets ? `<${tag} class="t">${text}</${tag}>` : ""; // 支払い元の列
  const row = (kind, cls = "") => (r, i) => {
    const at = `overview|${kind === "in" ? "incomes" : "expenses"}|${i}`;
    return `<tr class="${cls}">
      <td class="t sticky">${gripButton(kind, i, kind === "in" ? r.name : [r.group, r.name].filter(Boolean).join(" "))}${kind === "in" ? cell(`${at}|name`, r.name, "w", "収入の項目名") : cell(`${at}|group`, r.group, "w", "支出の分類")}</td>
      <td class="t sticky2">${kind === "in" ? (hasAssets ? rowAssetSelect("in", r, "入る先") : cell(`${at}|account`, r.account, "w", `${r.name || ""} の入る先`)) : cell(`${at}|name`, r.name, "w", `${r.group || ""} の小分類`)}</td>
      <td class="sticky3">${kind === "ex" ? cell(`${at}|budget`, r.budget) : ""}</td>
      ${slots.map(d => `<td>${cell(`${at}|values|${d}`, r.values[d])}</td>`).join("")}
      <td>${yen(slots.reduce((a, d) => a + (Number(r.values[d]) || 0), 0) || "")}</td>${hasAssets ? `<td class="t">${kind === "ex" ? rowAssetSelect("ex", r, "支払い元") : ""}</td>` : ""}
      <td><button class="x" data-del="${kind}" data-id="${esc(r.id)}" title="行を削除">✕</button></td></tr>`;
  };
  return `<div class="scroll" style="max-height:70vh"><table id="ovp" class="frames">
      <thead><tr><th class="t sticky">項目</th><th class="t sticky2">口座</th><th class="sticky3"></th>${heads("th")}${extra("th")}<th></th></tr></thead>
      <tbody>
      ${O.incomes.map(row("in")).join("")}
      <tr class="sum top end"><td class="t sticky">収入合計</td><td class="sticky2"></td><td class="sticky3"></td>${per.map(p => `<td>${yen(p.inc || "")}</td>`).join("")}<td>${yen(cm.inc || "")}</td>${extra("td")}<td></td></tr>
      <tr class="gap label"><td colspan="${hasAssets ? 8 : 7}"><span class="ovlabel">支出</span></td></tr>
      <tr class="colhead start exrow"><td class="t sticky">分類</td><td class="t sticky2">小分類</td><td class="sticky3">予算</td>${heads("td")}${extra("td", "支払い元")}<td></td></tr>
      ${O.expenses.map(row("ex", "exrow")).join("")}
      <tr class="sum top end"><td class="t sticky">支出合計</td><td class="sticky2"></td><td class="sticky3">${yen(C.budgetExp)}</td>${per.map(p => `<td>${yen(p.exp || "")}</td>`).join("")}<td>${yen(cm.exp || "")}</td>${extra("td")}<td></td></tr>
      </tbody></table></div>
    <p class="hint">セルをクリックして直接編集できます。1200+800 のような式も入れられ、式はそのまま残ります（左上に三角の印が付き、クリックすると式が出ます）。</p>`;
}

export function bindOverviewTable() {
  const S = app.services, O = app.store.doc.overview, t = $("#ovp");
  // 固定する列の位置は、左の列の幅で決まる
  const pin = () => {
    const w = t.querySelector(".sticky")?.offsetWidth, w2 = t.querySelector(".sticky2")?.offsetWidth;
    if (w) t.style.setProperty("--c1w", w + "px");
    if (w && w2) t.style.setProperty("--c12w", w + w2 + "px");
  };
  pin();
  new ResizeObserver(pin).observe(t); // ウィンドウの幅を変えると列の幅も変わるので、測り直す
  // 月を選んだとき・タブを開いたときは、選んだ月の列が予算の列の右に見えるように横へ送る
  //   描き直しのあとに元のスクロール位置へ戻す処理（main.js）より後に動かす
  if (V.ovScroll) {
    V.ovScroll = false;
    setTimeout(() => {
      const th = $("#ovp thead th.cur"), sc = $("#ovp")?.closest(".scroll"), left = $(matchMedia("(max-width:600px)").matches ? "#ovp thead th.sticky" : "#ovp thead th.sticky3");
      if (th && sc && left) sc.scrollLeft += th.getBoundingClientRect().left - left.getBoundingClientRect().right; // 固定列は offsetLeft がスクロールでずれるので画面上の位置で測る
    });
  }
  bindRowAssets();
  $("#addIn").onclick = () => S.addIncome();
  $("#addEx").onclick = () => S.addExpense();
  bindDragRows(t, (kind, from, to) => S.moveOverviewRow(kind, from, to), app.setStatus);
  t.onclick = e => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const r = (b.dataset.del === "in" ? O.incomes : O.expenses).find(x => x.id === b.dataset.id);
    if (confirm(`「${r.name}」の行を削除しますか？`)) S.removeOverviewRow(b.dataset.del, r);
  };
}
