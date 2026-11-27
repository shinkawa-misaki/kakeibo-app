// 明細タブ: 明細の追加・一覧・ラベル別の集計
import { app, viewState } from "../app.js";
import { $, yen, esc, today, mLabel } from "../format.js";
import { cell } from "../cells.js";
import { ymOf as ym } from "../../domain/shared/calendar.js";
import { transactionMonths, labelTotals } from "../../domain/ledger/transaction.js";
import { parseNum } from "../../application/editing.js";
import { openPaste, openCsv, openLabels } from "../dialogs/importDialogs.js";

export function renderTx(){
  const D = app.store.doc, S = app.services, V = viewState;
  const months = transactionMonths(D.transactions);
  if (!V.txMonth || (!months.includes(V.txMonth) && V.txMonth !== "all")) V.txMonth = months[0] || ym(today());
  const inMonth = D.transactions.filter(t => V.txMonth === "all" || ym(t.date) === V.txMonth);
  const shown = inMonth.filter(t => !V.txFilter || t.label === V.txFilter || (V.txFilter === "未分類" && !t.label))
    .sort((a, b) => b.date.localeCompare(a.date));
  const tot = labelTotals(inMonth);
  const counted = Object.entries(tot).filter(([l]) => l !== "計上済").sort((a, b) => b[1] - a[1]);
  const spend = counted.reduce((a, [, v]) => a + v, 0);
  const dep = inMonth.reduce((a, t) => a + (Number(t.deposit) || 0), 0);
  const max = Math.max(1, ...counted.map(([, v]) => v));
  const opts = l => `<option value="">（未分類）</option>` + D.labels.map(x => `<option ${x === l ? "selected" : ""}>${esc(x)}</option>`).join("");
  $("#view").innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="l">${V.txMonth === "all" ? "全期間" : mLabel(V.txMonth)}の変動費（計上済を除く）</div><div class="v">${yen(spend)}</div></div>
    <div class="kpi"><div class="l">出金の合計（計上済を含む）</div><div class="v">${yen(spend + (tot["計上済"] || 0))}</div></div>
    <div class="kpi"><div class="l">入金の合計</div><div class="v">${yen(dep)}</div></div>
    <div class="kpi"><div class="l">件数</div><div class="v">${inMonth.length}</div></div>
  </div>
  <div class="grid2">
  <div class="card">
    <h2>明細を追加</h2>
    <form id="txAdd" class="row">
      <input class="f" type="date" name="date" value="${V.txMonth !== "all" && ym(today()) !== V.txMonth ? V.txMonth + "-01" : today()}" required>
      <input class="f" name="amount" placeholder="出金" inputmode="decimal" style="width:100px">
      <input class="f" name="deposit" placeholder="入金" inputmode="decimal" style="width:90px">
      <input class="f" name="description" placeholder="内容（例: AMAZON CO JP）" style="flex:1;min-width:160px">
      <select class="f" name="label">${opts(S.guessLabel(""))}</select>
      <button class="b p">追加</button>
    </form>
    <div class="row" style="margin-top:10px">
      <button class="b" id="csvBtn">CSV ファイルを取り込む</button>
      <button class="b" id="pasteBtn">銀行の明細を貼り付けて取り込む</button>
      <button class="b" id="labelBtn">ラベルを編集</button>
    </div>
  </div>
  <div class="card">
    <h2>ラベル別（計上済を除く）</h2>
    ${counted.length ? counted.map(([l, v]) => `<div class="hbar"><span>${esc(l)}</span><div class="track"><div class="fill" style="width:${v/max*100}%"></div></div><span class="r">${yen(v)}</span></div>`).join("") : `<p class="hint">この月の明細はまだありません。</p>`}
    ${tot["計上済"] ? `<p class="hint">計上済（収支概要で計上済みの支払い）: ${yen(tot["計上済"])}</p>` : ""}
  </div>
  </div>
  <div class="card">
    <h2>明細一覧
      <select class="f" id="txMonth">${months.map(m => `<option value="${m}" ${m === V.txMonth ? "selected" : ""}>${m.replace("-", "年")}月</option>`).join("")}<option value="all" ${V.txMonth === "all" ? "selected" : ""}>全期間</option></select>
      <select class="f" id="txFilter"><option value="">すべてのラベル</option>${[...D.labels, "未分類"].map(l => `<option ${l === V.txFilter ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
      <span class="sp"></span><span class="hint">${shown.length} 件</span></h2>
    <div class="scroll" style="max-height:65vh"><table id="txt">
      <thead><tr><th class="t">日付</th><th>出金</th><th>入金</th><th class="t">内容</th><th class="t">ラベル</th><th class="t">メモ</th><th></th></tr></thead>
      <tbody>${shown.map(t => { const i = D.transactions.indexOf(t); return `<tr class="tag-${esc(t.label)}">
        <td class="t"><input class="c w" style="width:120px" type="date" data-path="transactions|${i}|date" value="${esc(t.date)}"></td>
        <td>${cell(`transactions|${i}|amount`, t.amount || null)}</td>
        <td>${cell(`transactions|${i}|deposit`, t.deposit || null)}</td>
        <td class="t">${cell(`transactions|${i}|description`, t.description, "w")}</td>
        <td class="t"><select class="f" data-label="${i}">${opts(t.label)}</select></td>
        <td class="t">${cell(`transactions|${i}|memo`, t.memo, "w")}</td>
        <td><button class="x" data-half="${i}" title="金額を半分にする（割り勘）">½</button><button class="x" data-del="${i}" title="削除">✕</button></td></tr>`; }).join("")}
      </tbody></table></div>
  </div>`;
  $("#txMonth").onchange = e => { V.txMonth = e.target.value; app.render(); };
  $("#txFilter").onchange = e => { V.txFilter = e.target.value; app.render(); };
  const form = $("#txAdd");
  form.description.oninput = () => { const g = S.guessLabel(form.description.value); if (g) form.label.value = g; };
  form.onsubmit = e => {
    e.preventDefault();
    const f = new FormData(form);
    const amount = parseNum(f.get("amount")) || 0, deposit = parseNum(f.get("deposit")) || 0;
    if (!amount && !deposit) { form.amount.focus(); return; }
    S.addTransaction({date: f.get("date"), amount, deposit, description: f.get("description").trim(), label: f.get("label")});
    V.txMonth = ym(f.get("date"));
    setTimeout(() => $("#txAdd [name=amount]")?.focus());
  };
  $("#txt").onchange = e => {
    const s = e.target.closest("[data-label]"); if (s) S.setTransactionLabel(s.dataset.label, s.value);
    if (e.target.type === "date") { S.edit(e.target.dataset.path, e.target.value, true); e.stopPropagation(); }
  };
  $("#txt").onclick = e => {
    const h = e.target.closest("[data-half]"), d = e.target.closest("[data-del]");
    if (h) S.halveTransaction(h.dataset.half);
    if (d) { const t = D.transactions[d.dataset.del]; if (confirm(`${t.date} ${t.description}（${yen(t.amount)}）を削除しますか？`)) S.removeTransaction(d.dataset.del); }
  };
  $("#pasteBtn").onclick = openPaste;
  $("#csvBtn").onclick = openCsv;
  $("#labelBtn").onclick = openLabels;
}
