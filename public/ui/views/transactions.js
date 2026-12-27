// 明細タブ: 明細の追加・一覧・ラベル別の集計
import { app, viewState } from "../app.js";
import { $, yen, esc, today, mLabel } from "../format.js";
import { cell, labelOptions, assetOptions } from "../cells.js";
import { assetBalance, isTransfer } from "../../domain/ledger/assets.js";
import { ymOf as ym } from "../../domain/shared/calendar.js";
import { transactionMonths, labelTotals } from "../../domain/ledger/transaction.js";
import { parseNum } from "../../application/editing.js";
import { formulaOf } from "../../application/arithmetic.js";
import { openPaste, openCsv, openLabels, openDuplicates } from "../dialogs/importDialogs.js";

const TRANSFER = "*transfer"; // 絞り込みの「振替」（同じ名前のラベルがあっても混ざらないように）

export function renderTx(){
  const D = app.store.doc, S = app.services, V = viewState;
  const months = transactionMonths(D.transactions);
  if (!V.txMonth || (!months.includes(V.txMonth) && V.txMonth !== "all")) V.txMonth = months[0] || ym(today());
  const inMonth = D.transactions.filter(t => V.txMonth === "all" || ym(t.date) === V.txMonth);
  // 資産が 1 つも無ければ、資産・振替の欄は出さない
  const assets = D.assets || [], hasAssets = assets.length > 0;
  if (!assets.some(a => a.id === V.txAsset)) V.txAsset = "";
  if (!assets.some(a => a.id === V.txAdd)) V.txAdd = assets[0]?.id || "";
  const shown = inMonth.filter(t => !V.txFilter || (V.txFilter === TRANSFER ? isTransfer(t) : !isTransfer(t) && (t.label === V.txFilter || (V.txFilter === "未分類" && !t.label))))
    .filter(t => !V.txAsset || t.asset === V.txAsset || t.transfer === V.txAsset)
    .sort((a, b) => b.date.localeCompare(a.date));
  const tot = labelTotals(inMonth);
  const counted = Object.entries(tot).filter(([l]) => l !== "計上済").sort((a, b) => b[1] - a[1]);
  const spend = counted.reduce((a, [, v]) => a + v, 0);
  const dep = inMonth.reduce((a, t) => a + (isTransfer(t) ? 0 : Number(t.deposit) || 0), 0);
  const moved = inMonth.reduce((a, t) => a + (isTransfer(t) ? Math.abs((Number(t.amount) || 0) - (Number(t.deposit) || 0)) : 0), 0);
  const max = Math.max(1, ...counted.map(([, v]) => v));
  const opts = l => labelOptions(D.labels, l);
  $("#view").innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="l">${V.txMonth === "all" ? "全期間" : mLabel(V.txMonth)}の変動費（計上済を除く）</div><div class="v">${yen(spend)}</div></div>
    <div class="kpi"><div class="l">出金の合計（計上済を含む）</div><div class="v">${yen(spend + (tot["計上済"] || 0))}</div></div>
    <div class="kpi"><div class="l">入金の合計</div><div class="v">${yen(dep)}</div></div>
    <div class="kpi"><div class="l">件数</div><div class="v">${inMonth.length}</div></div>
  </div>
  ${assetCard(assets, D.transactions)}
  <div class="grid2">
  <div class="card">
    <h2>明細を追加</h2>
    <form id="txAdd" class="row">
      <input class="f" type="date" name="date" value="${V.txMonth !== "all" && ym(today()) !== V.txMonth ? V.txMonth + "-01" : today()}" required>
      <input class="f" name="amount" placeholder="出金" title="式も使えます（例: 1200+800）" style="width:100px">
      <input class="f" name="deposit" placeholder="入金" title="式も使えます（例: 1200+800）" style="width:90px">
      <input class="f" name="description" placeholder="内容（例: AMAZON CO JP）" style="flex:1;min-width:160px">
      ${hasAssets ? `<select class="f" name="asset" aria-label="資産">${assetOptions(assets, V.txAdd)}</select>
      <select class="f" name="transfer" aria-label="振替の相手">${assetOptions(assets, "", { none: "振替しない", prefix: "⇄ " })}</select>` : ""}
      <select class="f" name="label" aria-label="ラベル">${opts(S.guessLabel(""))}</select>
      <button class="b p">追加</button>
    </form>
    <div class="row" style="margin-top:10px">
      <button class="b" id="csvBtn">銀行・カードのCSVファイルを取り込む</button>
      <button class="b" id="pasteBtn">銀行の明細を貼り付けて取り込む</button>
      <button class="b" id="labelBtn">ラベルを編集</button>
      <button class="b" id="autoLabelBtn" title="内容が同じ・似ている過去の明細や、カードの番号が同じ明細からラベルを推測します">🏷️ 未分類にラベルを自動で付ける</button>
      <button class="b" id="dupBtn" title="カードの明細と銀行の明細の両方から取り込んだ買い物などを探します">二重の明細を探す</button>
    </div>
  </div>
  <div class="card">
    <h2>ラベル別（計上済を除く）</h2>
    ${counted.length ? counted.map(([l, v]) => `<div class="hbar"><span>${esc(l)}</span><div class="track"><div class="fill" style="width:${v/max*100}%"></div></div><span class="r">${yen(v)}</span></div>`).join("") : `<p class="hint">この月の明細はまだありません。</p>`}
    ${tot["計上済"] ? `<p class="hint">計上済（収支概要で計上済みの支払い）: ${yen(tot["計上済"])}</p>` : ""}
    ${moved ? `<p class="hint">振替（資産の間の移動。支出にも入金にも数えない）: ${yen(moved)}</p>` : ""}
  </div>
  </div>
  <div class="card">
    <h2>明細一覧
      <select class="f" id="txMonth">${months.map(m => `<option value="${m}" ${m === V.txMonth ? "selected" : ""}>${m.replace("-", "年")}月</option>`).join("")}<option value="all" ${V.txMonth === "all" ? "selected" : ""}>全期間</option></select>
      <select class="f" id="txFilter"><option value="">すべてのラベル</option>${[...D.labels, "未分類"].map(l => `<option ${l === V.txFilter ? "selected" : ""}>${esc(l)}</option>`).join("")}${hasAssets ? `<option value="${TRANSFER}" ${V.txFilter === TRANSFER ? "selected" : ""}>⇄ 振替</option>` : ""}</select>
      ${hasAssets ? `<select class="f" id="txAssetFilter" aria-label="資産で絞る">${assetOptions(assets, V.txAsset, { none: "すべての資産" })}</select>` : ""}
      <span class="sp"></span><span class="hint">${shown.length} 件</span></h2>
    <div class="scroll" style="max-height:65vh"><table id="txt" class="frames boxed">
      <thead><tr><th class="t">日付</th><th>出金</th><th>入金</th><th class="t">内容</th>${hasAssets ? `<th class="t">資産</th><th class="t">振替の相手</th>` : ""}<th class="t">ラベル</th><th class="t">メモ</th><th></th></tr></thead>
      <tbody>${shown.map(t => { const i = D.transactions.indexOf(t); return `<tr class="tag-${esc(t.label)}">
        <td class="t"><input class="c w" style="width:120px" type="date" data-path="transactions|${i}|date" value="${esc(t.date)}"></td>
        <td>${cell(`transactions|${i}|amount`, t.amount || null)}</td>
        <td>${cell(`transactions|${i}|deposit`, t.deposit || null)}</td>
        <td class="t">${cell(`transactions|${i}|description`, t.description, "w")}</td>
        ${hasAssets ? `<td class="t"><select class="f" data-asset="${i}" aria-label="資産">${assetOptions(assets, t.asset, { except: t.transfer, none: isTransfer(t) ? null : undefined })}</select></td>
        <td class="t">${t.asset ? `<select class="f" data-transfer="${i}" aria-label="振替の相手">${assetOptions(assets, t.transfer, { none: "振替しない", except: t.asset, prefix: Number(t.deposit) > Number(t.amount || 0) ? "← " : "→ " })}</select>` : ""}</td>` : ""}
        <td class="t">${isTransfer(t) ? `<span class="fixed">⇄ 振替</span>` : `<select class="f" data-label="${i}">${opts(t.label)}</select>`}</td>
        <td class="t">${cell(`transactions|${i}|memo`, t.memo, "w")}</td>
        <td><button class="x" data-del="${i}" title="削除">✕</button></td></tr>`; }).join("")}
      </tbody></table></div>
  </div>`;
  $("#txMonth").onchange = e => { V.txMonth = e.target.value; app.render(); };
  $("#txAssetFilter") && ($("#txAssetFilter").onchange = e => { V.txAsset = e.target.value; app.render(); });
  $("#asAdd").onclick = () => S.addAsset(yesterday()); // 今の残高を入れれば、今日からの明細で増減する
  $("#view").querySelectorAll("[data-asdel]").forEach(b => b.onclick = () => {
    const a = assets[b.dataset.asdel]; if (!confirm(`資産「${a.name}」を削除しますか？`)) return;
    const n = S.removeAsset(b.dataset.asdel); if (n) app.setStatus(`「${a.name}」は明細 ${n} 件で使っているので、消しませんでした`);
  });
  $("#txFilter").onchange = e => { V.txFilter = e.target.value; app.render(); };
  const form = $("#txAdd");
  form.description.oninput = () => { const g = S.guessLabel(form.description.value); if (g) form.label.value = g; };
  form.onsubmit = e => {
    e.preventDefault();
    const f = new FormData(form);
    // 書いてあるのに計算できない欄があれば、追加せずにその欄へ戻す
    for (const k of ["amount", "deposit"]) {
      const raw = String(f.get(k) ?? "").trim();
      if (raw && parseNum(raw) == null) { app.setStatus(`「${raw}」は計算できません`); form[k].focus(); form[k].select(); return; }
    }
    const amount = parseNum(f.get("amount")) || 0, deposit = parseNum(f.get("deposit")) || 0;
    if (!amount && !deposit) { form.amount.focus(); return; }
    const asset = f.get("asset") || "", transfer = f.get("transfer") || "";
    if (transfer && (!asset || asset === transfer)) { app.setStatus("振替は、違う 2 つの資産を選んでください"); form.asset.focus(); return; }
    V.txAdd = asset;
    const fx = Object.fromEntries(["amount", "deposit"].map(k => [k, formulaOf(f.get(k))]).filter(([, v]) => v)); // 式で入れたら、式も残す
    S.addTransaction({date: f.get("date"), amount, deposit, formulas: Object.keys(fx).length ? fx : undefined, description: f.get("description").trim() || (transfer ? "振替" : ""), label: transfer ? "" : f.get("label"), asset, transfer});
    V.txMonth = ym(f.get("date"));
    setTimeout(() => $("#txAdd [name=amount]")?.focus());
  };
  $("#txt").onchange = e => {
    const as = e.target.closest("[data-asset]"), tr = e.target.closest("[data-transfer]");
    if (as) S.setTransactionAsset(as.dataset.asset, as.value);
    if (tr) {
      const leg = tr.value && S.findOtherLeg(tr.dataset.transfer, tr.value);
      S.setTransfer(tr.dataset.transfer, tr.value, leg && confirm(`相手側の明細がもう入っています。\n${leg.date} ${leg.description}（${yen(leg.deposit || leg.amount)}）\n\nこれを消して、1 件の振替にまとめますか？（まとめないと、二重に数えます）`) ? leg : null);
    }
    const s = e.target.closest("[data-label]");
    if (s) { const n = S.setTransactionLabel(s.dataset.label, s.value); if (n) app.setStatus(`同じ内容でラベルの無い明細 ${n} 件にも「${s.value}」を付けました`); }
    if (e.target.type === "date") { S.edit(e.target.dataset.path, e.target.value, true); e.stopPropagation(); }
  };
  $("#txt").onclick = e => {
    const d = e.target.closest("[data-del]");
    if (d) { const t = D.transactions[d.dataset.del]; if (confirm(`${t.date} ${t.description}（${yen(t.amount)}）を削除しますか？`)) S.removeTransaction(d.dataset.del); }
  };
  $("#pasteBtn").onclick = openPaste;
  $("#csvBtn").onclick = openCsv;
  $("#labelBtn").onclick = openLabels;
  $("#autoLabelBtn").onclick = () => { const n = S.autoLabelTransactions(); app.setStatus(n ? `未分類の明細 ${n} 件にラベルを付けました` : "推測できる未分類の明細はありませんでした"); };
  $("#dupBtn").onclick = openDuplicates;
}

const yesterday = () => { const d = new Date(today() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
// 資産の一覧と残高
function assetCard(assets, transactions){
  const now = today(), left = assets.map(a => assetBalance(a, transactions, now));
  return `<details class="fold" data-fold="tx-assets"><summary>🏦 資産${assets.length ? `<span class="hint">　合計 ${yen(left.reduce((x, v) => x + v, 0))}</span>` : ""}</summary><div class="body">
    ${assets.length ? `<div class="scroll"><table id="ast" class="frames boxed">
      <thead><tr><th class="t">名前</th><th>今の残高</th><th class="t">基準日</th><th>基準日の残高</th><th></th></tr></thead>
      <tbody>${assets.map((a, i) => `<tr><td class="t">${cell(`assets|${i}|name`, a.name, "w")}</td><td><b class="${left[i] < 0 ? "neg" : ""}">${yen(left[i])}</b></td>
        <td class="t"><input class="c w" type="date" data-path="assets|${i}|asOf" value="${esc(a.asOf)}" aria-label="${esc(a.name)} の基準日"></td><td>${cell(`assets|${i}|balance`, a.balance)}</td>
        <td><button class="x" data-asdel="${i}" title="削除">✕</button></td></tr>`).join("")}
      <tr class="sum"><td class="t">合計</td><td>${yen(left.reduce((x, v) => x + v, 0))}</td><td></td><td></td><td></td></tr></tbody></table></div>` : ""}
    <div class="row" style="margin-top:10px"><button class="b" id="asAdd">＋ 資産</button></div>
    <p class="hint">今の残高 ＝ 基準日の残高（その日の終わりの額）＋ 基準日の翌日から今日までの明細。基準日を空にすると、入れた明細をすべて数えます。数えるのは「資産」を選んだ明細だけです。<br>
      口座の間の移動・ATM の引き出し・カードの引き落としは「振替」にすると、支出にも入金にも数えません。クレジットカードも資産に足すと、使った分がマイナスの残高になります。</p>
  </div></details>`;
}
