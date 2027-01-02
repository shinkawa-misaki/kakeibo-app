// 明細タブ: 明細の追加・一覧・ラベル別の集計
import { app, viewState } from "../app.js";
import { $, yen, esc, today, yesterday, mLabel } from "../format.js";
import { bindAssetDelete } from "../parts/assetDelete.js";
import { cell, labelOptions, assetOptions } from "../cells.js";
import { assetBalance, canRoute, isTransfer, isOutgoing } from "../../domain/ledger/assets.js";
import { ymOf as ym } from "../../domain/shared/calendar.js";
import { transactionMonths, labelTotals, labelChoices, ALREADY_COUNTED } from "../../domain/ledger/transaction.js";
import { parseNum } from "../../application/editing.js";
import { formulaOf } from "../../application/arithmetic.js";
import { isPhone } from "../parts/phone.js";
import { txPhoneTable, bindTxPhone, assetPhoneTable, bindAssetPhone, openAsset } from "../parts/txPhone.js";
import { openPaste, openCsv, openLabels, openDuplicates } from "../dialogs/importDialogs.js";

const TRANSFER = "*transfer"; // 絞り込みの「振替」（同じ名前のラベルがあっても混ざらないように）

export function renderTx(){
  const D = app.store.doc, S = app.services, V = viewState;
  const months = transactionMonths(D.transactions);
  if (!V.txMonth || (!months.includes(V.txMonth) && V.txMonth !== "all")) { V.txMonth = months[0] || ym(today()); V.txPicked = false; }
  const inMonth = D.transactions.filter(t => V.txMonth === "all" || ym(t.date) === V.txMonth);
  // 資産が 2 件そろうまでは、「どこから」「どこへ」と資産での絞り込みを出さない
  const assets = D.assets || [], hasAssets = canRoute(assets);
  if (!hasAssets || !assets.some(a => a.id === V.txAsset)) V.txAsset = "";
  const filterLabels = [...labelChoices(D.labels), "未分類"]; // 絞り込みも、ラベルの一覧から選ぶ
  if (V.txFilter && ![...filterLabels, ...(hasAssets ? [TRANSFER] : [])].includes(V.txFilter)) V.txFilter = ""; // 使えない振替などで絞ったままにしない（選択欄は「すべて」と出るので）
  if (!assets.some(a => a.id === V.txAdd)) V.txAdd = assets[0]?.id || "";
  const shown = inMonth.filter(t => !V.txFilter || (V.txFilter === TRANSFER ? isTransfer(t) : !isTransfer(t) && (t.label === V.txFilter || (V.txFilter === "未分類" && !t.label))))
    .filter(t => !V.txAsset || t.asset === V.txAsset || t.transfer === V.txAsset)
    .sort((a, b) => b.date.localeCompare(a.date));
  const tot = labelTotals(inMonth);
  const byLabel = Object.entries(tot).filter(([, v]) => v).sort((a, b) => b[1] - a[1]); // 振替は labelTotals が除いている
  const paid = byLabel.reduce((a, [, v]) => a + v, 0), spend = paid - (tot[ALREADY_COUNTED] || 0);
  const dep = inMonth.reduce((a, t) => a + (isTransfer(t) ? 0 : Number(t.deposit) || 0), 0);
  const nameOf = id => !id ? "（資産なし）" : assets.find(a => a.id === id)?.name ?? "（消した資産）";
  const max = Math.max(1, ...byLabel.map(([, v]) => v));
  const opts = l => labelOptions(D.labels, l);
  // 明細の「どこから」「どこへ」。片方がその明細の資産、もう片方が振替の相手（選ばなければ、ふつうの支出・収入）
  const routeCells = (t, i) => {
    const out = isOutgoing(t), own = `<td class="t"><select class="f" data-asset="${i}" aria-label="${out ? "どこから" : "どこへ"}">${assetOptions(assets, t.asset, { except: t.transfer })}</select></td>`;
    const other = `<td class="t"><select class="f" data-transfer="${i}" aria-label="${out ? "どこへ" : "どこから"}">${assetOptions(assets, t.transfer, { none: out ? "支出" : "収入", except: t.asset })}</select></td>`;
    return out ? own + other : other + own;
  };
  const phone = isPhone(), mi = months.indexOf(V.txMonth); // スマホは、見る月を上に置き、表は見るだけにして行を押すと直す画面を開く（parts/txPhone.js）
  const monthSelect = `<select class="f" id="txMonth" aria-label="表示する月">${months.map(m => `<option value="${esc(m)}" ${m === V.txMonth ? "selected" : ""}>${esc(m.replace("-", "年"))}月</option>`).join("")}<option value="all" ${V.txMonth === "all" ? "selected" : ""}>全期間</option></select>`;
  const tools = `<div class="row" style="margin-top:10px">
      <button class="b" id="csvBtn">銀行・カードのCSVファイルを取り込む</button>
      <button class="b" id="pasteBtn">銀行の明細を貼り付けて取り込む</button>
      <button class="b" id="labelBtn">ラベルを編集</button>
      <button class="b" id="autoLabelBtn" title="内容が同じ・似ている過去の明細や、カードの番号が同じ明細からラベルを推測します">🏷️ 未分類にラベルを自動で付ける</button>
      <button class="b" id="dupBtn" title="カードの明細と銀行の明細の両方から取り込んだ買い物などを探します">二重の明細を探す</button>
    </div>`;
  const kpis = `
  <div class="kpis">
    <div class="kpi"><div class="l">${V.txMonth === "all" ? "全期間" : mLabel(V.txMonth)}の変動費（振替のラベルを除く）</div><div class="v">${yen(spend)}</div></div>
    <div class="kpi"><div class="l">出金の合計（⇄ 振替を除く）</div><div class="v">${yen(paid)}</div></div>
    <div class="kpi"><div class="l">入金の合計（⇄ 振替を除く）</div><div class="v">${yen(dep)}</div></div>
    <div class="kpi"><div class="l">件数</div><div class="v">${inMonth.length}</div></div>
  </div>`;
  const addCard = `
  <div class="card">
    <h2>明細を追加</h2>
    <form id="txAdd" class="row ${phone ? "pform" : ""}">
      <input class="f" type="date" name="date" aria-label="日付" value="${esc(V.txPicked && V.txMonth !== "all" && ym(today()) !== V.txMonth ? V.txMonth + "-01" : today())}" required>
      <input class="f" name="amount" placeholder="出金" title="式も使えます（例: 1200+800）" style="width:100px">
      <input class="f" name="deposit" placeholder="入金" title="式も使えます（例: 1200+800）" style="width:90px">
      <input class="f" name="description" aria-label="内容" placeholder="内容（例: AMAZON CO JP）" style="flex:1;min-width:160px">
      ${hasAssets ? `<select class="f" name="asset" aria-label="資産">${assetOptions(assets, V.txAdd)}</select>
      <select class="f" name="transfer" aria-label="振替の相手">${assetOptions(assets, "", { none: "振替しない" })}</select>` : ""}
      <select class="f" name="label" aria-label="ラベル">${opts(S.guessLabel(""))}</select>
      <button class="b p">追加</button>
    </form>
    ${hasAssets ? `<p class="hint" id="txRoute" style="margin:8px 0 0"></p>` : ""}
    ${phone ? `<details class="fold in" data-fold="tx-tools"><summary>📥 取り込み・ラベルの整理</summary><div class="body">${tools}</div></details>` : tools}
  </div>`;
  const labelCard = `
  <div class="card">
    <h2>ラベル別（⇄ 振替を除く）</h2>
    ${byLabel.length ? byLabel.map(([l, v]) => `<div class="hbar"><span>${esc(l)}</span><div class="track"><div class="fill" style="width:${v/max*100}%"></div></div><span class="r">${yen(v)}</span></div>`).join("") : `<p class="hint">この月の明細はまだありません。</p>`}
  </div>`;
  const listCard = `
  <div class="card">
    <h2>明細一覧
      ${phone ? "" : monthSelect}
      <select class="f" id="txFilter" aria-label="ラベルで絞る"><option value="">すべてのラベル</option>${filterLabels.map(l => `<option value="${esc(l)}" ${l === V.txFilter ? "selected" : ""}>${esc(l)}</option>`).join("")}${hasAssets ? `<option value="${TRANSFER}" ${V.txFilter === TRANSFER ? "selected" : ""}>⇄ 振替</option>` : ""}</select>
      ${hasAssets ? `<select class="f" id="txAssetFilter" aria-label="資産で絞る">${assetOptions(assets, V.txAsset, { none: "すべての資産" })}</select>` : ""}
      <span class="sp"></span><span class="hint">${shown.length} 件</span></h2>
    ${phone ? txPhoneTable(shown, V.txMonth === "all") : `<div class="scroll" style="max-height:65vh"><table id="txt" class="frames boxed">
      <thead><tr><th class="t">日付</th><th>出金</th><th>入金</th><th class="t">内容</th>${hasAssets ? `<th class="t">どこから</th><th class="t">どこへ</th>` : ""}<th class="t">ラベル</th><th class="t">メモ</th><th></th></tr></thead>
      <tbody>${shown.map(t => { const i = D.transactions.indexOf(t); return `<tr class="tag-${esc(t.label)}">
        <td class="t"><input class="c w" style="width:120px" type="date" data-path="transactions|${i}|date" value="${esc(t.date)}" aria-label="${esc(t.description)} の日付"></td>
        <td>${cell(`transactions|${i}|amount`, t.amount || null)}</td>
        <td>${cell(`transactions|${i}|deposit`, t.deposit || null)}</td>
        <td class="t">${cell(`transactions|${i}|description`, t.description, "w", `${t.date} の明細の内容`)}</td>
        ${hasAssets ? routeCells(t, i) : ""}
        <td class="t">${isTransfer(t) ? `<span class="fixed">⇄ 振替</span>` : `<select class="f" data-label="${i}" aria-label="${esc(t.date)} ${esc(t.description)} のラベル">${opts(t.label)}</select>`}</td>
        <td class="t">${cell(`transactions|${i}|memo`, t.memo, "w", `${t.date} ${t.description || ""} のメモ`)}</td>
        <td><button class="x" data-del="${i}" title="削除">✕</button></td></tr>`; }).join("")}
      </tbody></table></div>`}
  </div>`;
  $("#view").innerHTML = phone ? `<div class="period"><button class="b ic" id="txPrev" title="前の月" aria-label="前の月" ${mi >= 0 && mi < months.length - 1 ? "" : "disabled"}>‹</button>${monthSelect}<button class="b ic" id="txNext" title="次の月" aria-label="次の月" ${mi > 0 ? "" : "disabled"}>›</button></div>
    ${kpis}${addCard}${listCard}${labelCard}${assetCard(assets, D.transactions, true)}`
    : `${kpis}
  ${assetCard(assets, D.transactions)}
  <div class="grid2">${addCard}${labelCard}
  </div>${listCard}`;
  $("#txMonth").onchange = e => { V.txMonth = e.target.value; V.txPicked = true; app.render(); };
  $("#txAssetFilter") && ($("#txAssetFilter").onchange = e => { V.txAsset = e.target.value; app.render(); });
  $("#txPrev") && ($("#txPrev").onclick = () => { V.txMonth = months[mi + 1]; V.txPicked = true; app.render(); });
  $("#txNext") && ($("#txNext").onclick = () => { V.txMonth = months[mi - 1]; V.txPicked = true; app.render(); });
  $("#asAdd").onclick = () => { S.addAsset(yesterday()); if (phone) openAsset(D.assets.at(-1), true); }; // 今の残高を入れれば、今日からの明細で増減する
  bindAssetDelete();
  $("#txFilter").onchange = e => { V.txFilter = e.target.value; app.render(); };
  const form = $("#txAdd");
  // 追加する前の書きかけは、ほかのタブへ移っても（左右に払ってうっかり移ったときも）残す。初めの値から変えた欄だけを覚える
  const values = () => Object.fromEntries(["date", "amount", "deposit", "description", "asset", "transfer", "label"].filter(k => form[k]).map(k => [k, form[k].value]));
  const blank = values();
  for (const [k, v] of Object.entries(V.txDraft)) { const e = form[k]; if (e && (e.tagName !== "SELECT" || [...e.options].some(o => o.value === v))) e.value = v; }
  // 日付は、ほかの欄を書いていれば初めの値のままでも覚える（見る月を変えたときに、書きかけの日付がその月の 1 日に変わらないように）
  const keepDraft = () => {
    const now = values(), changed = Object.entries(now).filter(([k, v]) => v !== blank[k]);
    V.txDraft = changed.length ? { ...Object.fromEntries(changed), date: now.date } : {};
  };
  form.addEventListener("input", keepDraft); form.addEventListener("change", keepDraft);
  // 追加する前に、どこからどこへの明細になるかを見せる
  const showRoute = () => {
    const p = $("#txRoute"); if (!p) return;
    const own = form.asset.value && nameOf(form.asset.value), other = form.transfer.value && nameOf(form.transfer.value);
    const inward = !!form.deposit.value.trim() && !form.amount.value.trim(), [from, to] = inward ? [other || "収入", own] : [own, other || "支出"];
    p.textContent = !own ? (other ? "振替は、左の欄で資産も選んでください" : "") : `${from} → ${to}${other ? "（振替）" : ""}`;
  };
  form.addEventListener("input", showRoute); form.addEventListener("change", showRoute); showRoute();
  // 内容からラベルを推測して選ぶ。自分で選んだあとは、上書きしない
  if (!Object.keys(V.txDraft).length) V.txOwnLabel = false;
  form.label.addEventListener("change", () => { V.txOwnLabel = true; });
  form.description.oninput = () => { const g = !V.txOwnLabel && S.guessLabel(form.description.value); if (g) form.label.value = g; };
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
    V.txAdd = asset; V.txDraft = {};
    const fx = Object.fromEntries(["amount", "deposit"].map(k => [k, formulaOf(f.get(k))]).filter(([, v]) => v)); // 式で入れたら、式も残す
    S.addTransaction({date: f.get("date"), amount, deposit, formulas: Object.keys(fx).length ? fx : undefined, description: f.get("description").trim() || (transfer ? "振替" : ""), label: transfer ? "" : f.get("label"), asset, transfer});
    V.txMonth = ym(f.get("date")); V.txPicked = true; V.txOwnLabel = false;
    setTimeout(() => $("#txAdd [name=amount]")?.focus());
  };
  // 明細の資産・ラベルの変更を書く（日付は main.js）（表でも、1 件を直す画面でも）。say は知らせを出す先
  const change = (e, say = app.setStatus) => {
    const as = e.target.closest("[data-asset]"), tr = e.target.closest("[data-transfer]");
    if (as) S.setTransactionAsset(as.dataset.asset, as.value);
    if (tr) {
      const leg = tr.value && S.findOtherLeg(tr.dataset.transfer, tr.value);
      S.setTransfer(tr.dataset.transfer, tr.value, leg && confirm(`相手側の明細がもう入っています。\n${leg.date} ${leg.description}（${yen(leg.deposit || leg.amount)}）\n\nこれを消して、1 件の振替にまとめますか？（まとめないと、二重に数えます）`) ? leg : null);
    }
    const s = e.target.closest("[data-label]");
    if (s) { const n = S.setTransactionLabel(s.dataset.label, s.value); if (n) say(`同じ内容でラベルの無い明細 ${n} 件にも「${s.value}」を付けました`); }
  };
  if (phone) { bindTxPhone(change); bindAssetPhone(); }
  else $("#txt").onchange = e => change(e);
  if (!phone) $("#txt").onclick = e => {
    const d = e.target.closest("[data-del]");
    if (d) { const t = D.transactions[d.dataset.del]; if (confirm(`${t.date} ${t.description}（${yen(t.amount)}）を削除しますか？`)) S.removeTransaction(d.dataset.del); }
  };
  $("#pasteBtn").onclick = openPaste;
  $("#csvBtn").onclick = openCsv;
  $("#labelBtn").onclick = openLabels;
  $("#autoLabelBtn").onclick = () => { const n = S.autoLabelTransactions(); app.setStatus(n ? `未分類の明細 ${n} 件にラベルを付けました` : "推測できる未分類の明細はありませんでした"); };
  $("#dupBtn").onclick = openDuplicates;
}

// 資産の一覧と残高
function assetCard(assets, transactions, phone = false){
  const now = today(), left = assets.map(a => assetBalance(a, transactions, now));
  return `<div class="card" id="assets"><h2>🏦 資産 <span class="sp"></span><button class="b" id="asAdd">＋ 資産</button></h2>
    ${assets.length ? phone ? assetPhoneTable(assets, left) : `<div class="scroll"><table id="ast" class="frames boxed">
      <thead><tr><th class="t">名前</th><th>今の残高</th><th class="t">基準日</th><th>基準日の残高</th><th></th></tr></thead>
      <tbody>${assets.map((a, i) => `<tr><td class="t">${cell(`assets|${i}|name`, a.name, "w", "資産の名前")}</td><td><b class="${left[i] < 0 ? "neg" : ""}">${yen(left[i])}</b></td>
        <td class="t"><input class="c w" type="date" data-path="assets|${i}|asOf" value="${esc(a.asOf)}" aria-label="${esc(a.name)} の基準日"></td><td>${cell(`assets|${i}|balance`, a.balance)}</td>
        <td><button class="x" data-asdel="${i}" title="削除">✕</button></td></tr>`).join("")}
      <tr class="sum"><td class="t">合計</td><td>${yen(left.reduce((x, v) => x + v, 0))}</td><td></td><td></td><td></td></tr></tbody></table></div>` : `<p>現金・銀行口座・カードなどを登録すると、残高と振替を付けられます。<b>「＋ 資産」</b>を押して、名前と今の残高を入れてください。</p>`}
    ${canRoute(assets) ? "" : `<p class="hint" id="asNeed">資産を 2 件以上登録すると、明細に「どこから」「どこへ」の欄が出て、振替を付けられます（今は ${assets.length} 件）。</p>`}
    <p class="hint">今の残高 ＝ 基準日の残高（その日の終わりの額）＋ 基準日の翌日から今日までの明細。基準日を空にすると、入れた明細をすべて数えます。数えるのは、「どこから」「どこへ」で資産を選んだ明細だけです。<br>
      口座の間の移動・ATM の引き出し・カードの引き落としは、「どこから」「どこへ」の両方に資産を選ぶと振替になり、支出にも入金にも数えません。クレジットカードも資産に足すと、使った分がマイナスの残高になります。</p>
  </div>`;
}
