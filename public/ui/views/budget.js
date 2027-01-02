// 予算タブ: 3 パターンの予算と、明細ラベルに紐づけた月の実績
import { app, viewState } from "../app.js";
import { $, yen, esc, today, mLabel } from "../format.js";
import { cell, acell } from "../cells.js";
import { isPhone } from "../parts/phone.js";
import { budgetPhoneTable, bindBudgetPhone, openBudgetItem } from "../parts/budgetPhone.js";
import { gripButton, bindDragRows } from "../parts/dragRows.js";
import { ymOf as ym, addMonths } from "../../domain/shared/calendar.js";
import { transactionMonths } from "../../domain/ledger/transaction.js";
import { averageOf, RATES, HOUSEHOLDS, AVERAGE_YEAR, AVERAGE_URL } from "../../domain/ledger/nationalAverage.js";
import { budgetReport, derivedPlan, PATTERNS as PAT } from "../../domain/ledger/budget.js";

export function renderBudget(){
  const D = app.store.doc, S = app.services, V = viewState;
  const B = D.budget;
  const months = transactionMonths(D.transactions);
  // 選んでいなければ明細のある一番新しい月（明細が無ければ今月）。明細の無い月も選べる
  if (!V.bMonth) V.bMonth = months[0] || ym(today());
  const [y, m] = V.bMonth.split("-").map(Number), thisYear = Number(today().slice(0, 4));
  const years = [...new Set([...months.map(k => Number(k.slice(0, 4))), y - 1, y, y + 1, thisYear])].sort((a, b) => a - b);
  const {rows, unmapped, sumP, planT, actT} = budgetReport(B, D.transactions, V.bMonth, D.labels);
  const manual = B.items.some(it => it.saving != null || it.super != null), pct = r => Math.round(r * 100) + "%";
  const avgs = B.items.map(it => averageOf(B, it)).filter(v => v !== null);
  const phone = isPhone(); // スマホの項目の表は、見るだけ（parts/budgetPhone.js）
  $("#view").innerHTML = `
  <div class="kpis">
    ${Object.entries(PAT).map(([k, n]) => `<div class="kpi" style="${k === B.pattern ? "border-color:var(--accent)" : ""}"><div class="l">${n}パターンの月予算</div><div class="v">${yen(sumP(k))}</div></div>`).join("")}
    <div class="kpi"><div class="l">${mLabel(V.bMonth)}の実績（明細と紐づく項目）</div><div class="v ${actT > planT ? "neg" : ""}">${yen(actT)} <span class="muted" style="font-size:13px">/ ${yen(planT)}</span></div></div>
  </div>
  <div class="grid2">
  <div class="card">
    <h2>予算と実績 </h2>
    <div class="period">
      <button class="b ic" id="bPrev" title="前の月" aria-label="前の月">‹</button>
      <select class="f" id="bYear" aria-label="年">${years.map(v => `<option value="${v}" ${v === y ? "selected" : ""}>${v}年</option>`).join("")}</select>
      <select class="f" id="bMonth" aria-label="月">${Array.from({length: 12}, (_, i) => i + 1).map(v => `<option value="${v}" ${v === m ? "selected" : ""}>${v}月</option>`).join("")}</select>
      <button class="b ic" id="bNext" title="次の月" aria-label="次の月">›</button>
      <select class="f" id="bPat" aria-label="予算のパターン">${Object.entries(PAT).map(([k, n]) => `<option value="${k}" ${k === B.pattern ? "selected" : ""}>${n}</option>`).join("")}</select>
    </div>
    ${rows.length ? "" : `<p class="hint">予算項目がまだありません。「＋ 項目」から足すと、ここに予算と実績が並びます。<br><button class="b" id="bAvg">全国平均の項目を入れる</button></p>`}
    ${avgs.length ? `<div class="row" style="margin-bottom:10px"><label class="hint">全国平均と比べる世帯 <select class="f" id="bHouse" aria-label="全国平均と比べる世帯">${Object.entries(HOUSEHOLDS).map(([k, n]) => `<option value="${k}" ${k === (B.household || "all") ? "selected" : ""}>${n}</option>`).join("")}</select></label></div>` : ""}
    ${rows.map(r => `<div class="hbar" title="${esc(r.has ? "明細のラベル: " + r.labels.join("・") : "この項目に数える明細のラベルはありません")}"><span>${esc(r.it.name.replace(/ 合計$/, ""))}</span>
      <div class="track">${r.has ? `<div class="fill ${r.actual > r.plan ? "over" : ""}" style="width:${Math.min(100, r.plan ? r.actual / r.plan * 100 : (r.actual ? 100 : 0))}%"></div>` : ""}</div>
      <span class="r">${r.has ? `${yen(r.actual)}<span class="muted"> / ${yen(r.plan)}</span>` : `<span class="muted">${yen(r.plan)}</span>`}${averageOf(B, r.it) === null ? "" : `<br><span class="hint">平均 ${yen(averageOf(B, r.it))}</span>`}</span></div>`).join("")}
    ${avgs.length ? `<p class="hint">「実績 / 予算」と全国平均（合計 ${yen(avgs.reduce((a, v) => a + v, 0))}）。平均は総務省「<a href="${AVERAGE_URL}" target="_blank" rel="noopener">家計調査</a>」${AVERAGE_YEAR}年の 1 世帯・1 か月当たりの額です。住居は家賃のかからない持ち家、教育は子どものいない世帯も含めた平均なので、実際に払う世帯の額より低く出ます。</p>` : ""}
    ${unmapped.length ? `<p class="hint">どの予算項目にも入っていない明細のラベル（同じ名前の項目を足すと実績に入ります）: ${unmapped.map(([l, v]) => `${esc(l)} ${yen(v)}`).join("、")}</p>` : ""}
  </div>
  <div class="card">
    <h2>予算項目 <span class="sp"></span>${manual ? `<button class="b" id="bDerive" title="手で入れた節約・超節約の額を消して、通常から計算します">節約・超節約を通常から計算</button>` : ""}<button class="b" id="addB">＋ 項目</button></h2>
    ${phone ? budgetPhoneTable(B, sumP) : `<div class="scroll"><table id="bt" class="frames boxed">
      <thead><tr><th class="t">項目</th><th>通常</th><th>節約</th><th>超節約</th><th></th></tr></thead>
      <tbody>${B.items.map((it, i) => `<tr>
        <td class="t">${gripButton("b", i, it.name)}${cell(`budget|items|${i}|name`, it.name, "w", "予算の項目名")}</td>
        <td>${cell(`budget|items|${i}|normal`, it.normal)}</td><td>${acell(`budget|items|${i}|saving`, it.saving, derivedPlan(it, "saving"))}</td><td>${acell(`budget|items|${i}|super`, it.super, derivedPlan(it, "super"))}</td>
        <td><button class="x" data-del="${i}" title="削除" aria-label="${esc(it.name)} を削除">✕</button></td></tr>`).join("")}
      <tr class="sum"><td class="t">合計</td><td>${yen(sumP("normal"))}</td><td>${yen(sumP("saving"))}</td><td>${yen(sumP("super"))}</td><td></td></tr>
      <tr><td class="t muted">通常との差</td><td></td><td class="muted">${yen(sumP("normal") - sumP("saving"))}</td><td class="muted">${yen(sumP("normal") - sumP("super"))}</td><td></td></tr>
      </tbody></table></div>`}
    <p class="hint">${phone ? "行を押すと、名前と額を直せます。" : ""}節約・超節約の薄い数字は「通常」から自動で計算した額です。書き込むとその額になり、消すと自動に戻ります。超節約は、生きるのに要る最低限の目安です。</p>
    <details class="fold" data-fold="budget-rates"><summary>📐 計算に使う率</summary><div class="body"><div class="scroll"><table class="frames boxed rates">
      <thead><tr><th class="t">費目</th><th>節約</th><th>超節約</th></tr></thead>
      <tbody>${RATES.map(r => `<tr><td class="t">${esc(r.name)}</td><td>${pct(r.saving)}</td><td>${pct(r.super)}</td></tr>`).join("")}</tbody></table></div>
      <p class="hint">率はこのアプリで決めた目安です。超節約は、単身世帯の平均に掛けたとき、住居・医療・教育を除いた額が生活保護の生活扶助（都市部の 50代単身で月 77,240円、令和7年10月〜）とほぼ同じになるように決めています。住居・医療・教育と、どの費目か分からない項目は減らしません。必要な額は、住む所・体調・家族で変わります。</p></div></details>
  </div></div>`;
  const go = k => { V.bMonth = k; app.render(); };
  const pick = () => go(`${$("#bYear").value}-${$("#bMonth").value.padStart(2, "0")}`);
  $("#bYear").onchange = pick;
  $("#bMonth").onchange = pick;
  $("#bPrev").onclick = () => go(addMonths(V.bMonth, -1));
  $("#bNext").onclick = () => go(addMonths(V.bMonth, 1));
  $("#bPat").onchange = e => S.setBudgetPattern(e.target.value);
  $("#bAvg") && ($("#bAvg").onclick = () => S.fillAverageBudget());
  $("#bHouse") && ($("#bHouse").onchange = e => S.setBudgetHousehold(e.target.value));
  $("#bDerive") && ($("#bDerive").onclick = () => { if (confirm("手で入れた節約・超節約の額を消して、通常から計算しますか？")) S.resetBudgetDerived(); });
  $("#addB").onclick = () => { S.addBudgetItem(); if (phone) openBudgetItem(B.items.at(-1), true); };
  bindDragRows($(phone ? "#bp" : "#bt"), (_, from, to) => S.moveBudgetItem(from, to), app.setStatus);
  if (phone) return bindBudgetPhone();
  $("#bt").onclick = e => { const d = e.target.closest("[data-del]"); if (d && confirm(`「${B.items[d.dataset.del].name}」を削除しますか？`)) S.removeBudgetItem(d.dataset.del); };
}
