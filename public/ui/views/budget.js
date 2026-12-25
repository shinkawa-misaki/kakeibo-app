// 予算タブ: 3 パターンの予算と、明細ラベルに紐づけた月の実績
import { app, viewState } from "../app.js";
import { $, yen, esc, today, mLabel } from "../format.js";
import { cell } from "../cells.js";
import { ymOf as ym } from "../../domain/shared/calendar.js";
import { transactionMonths } from "../../domain/ledger/transaction.js";
import { budgetReport, PATTERNS as PAT } from "../../domain/ledger/budget.js";

export function renderBudget(){
  const D = app.store.doc, S = app.services, V = viewState;
  const B = D.budget;
  const months = transactionMonths(D.transactions);
  if (!V.bMonth || !months.includes(V.bMonth)) V.bMonth = months[0] || ym(today());
  const {rows, unmapped, sumP, planT, actT} = budgetReport(B, D.transactions, V.bMonth);
  $("#view").innerHTML = `
  <div class="kpis">
    ${Object.entries(PAT).map(([k, n]) => `<div class="kpi" style="${k === B.pattern ? "border-color:var(--accent)" : ""}"><div class="l">${n}パターンの月予算</div><div class="v">${yen(sumP(k))}</div></div>`).join("")}
    <div class="kpi"><div class="l">${mLabel(V.bMonth)}の実績（明細と紐づく項目）</div><div class="v ${actT > planT ? "neg" : ""}">${yen(actT)} <span class="muted" style="font-size:13px">/ ${yen(planT)}</span></div></div>
  </div>
  <div class="grid2">
  <div class="card">
    <h2>予算と実績 <select class="f" id="bMonth">${months.map(m => `<option value="${m}" ${m === V.bMonth ? "selected" : ""}>${m.replace("-", "年")}月</option>`).join("")}</select>
      <select class="f" id="bPat">${Object.entries(PAT).map(([k, n]) => `<option value="${k}" ${k === B.pattern ? "selected" : ""}>${n}</option>`).join("")}</select></h2>
    ${rows.map(r => `<div class="hbar" title="${esc((r.it.labels || []).join("・") || "明細ラベル未設定")}"><span>${esc(r.it.name.replace(/ 合計$/, ""))}</span>
      <div class="track">${r.has ? `<div class="fill ${r.actual > r.plan ? "over" : ""}" style="width:${Math.min(100, r.plan ? r.actual / r.plan * 100 : (r.actual ? 100 : 0))}%"></div>` : ""}</div>
      <span class="r">${r.has ? `${yen(r.actual)}<span class="muted"> / ${yen(r.plan)}</span>` : `<span class="muted">${yen(r.plan)}</span>`}</span></div>`).join("")}
    ${unmapped.length ? `<p class="hint">予算項目に紐づいていないラベル: ${unmapped.map(([l, v]) => `${esc(l)} ${yen(v)}`).join("、")}</p>` : ""}
  </div>
  <div class="card">
    <h2>予算項目 <span class="sp"></span><button class="b" id="addB">＋ 項目</button></h2>
    <div class="scroll"><table id="bt" class="frames boxed">
      <thead><tr><th class="t">項目</th><th>通常</th><th>節約</th><th>超節約</th><th class="t">明細ラベル（、区切り）</th><th></th></tr></thead>
      <tbody>${B.items.map((it, i) => `<tr>
        <td class="t">${cell(`budget|items|${i}|name`, it.name, "w")}</td>
        <td>${cell(`budget|items|${i}|normal`, it.normal)}</td><td>${cell(`budget|items|${i}|saving`, it.saving)}</td><td>${cell(`budget|items|${i}|super`, it.super)}</td>
        <td class="t"><input class="c w" data-lbl="${i}" value="${esc((it.labels || []).join("、"))}"></td>
        <td><button class="x" data-del="${i}">✕</button></td></tr>`).join("")}
      <tr class="sum"><td class="t">合計</td><td>${yen(sumP("normal"))}</td><td>${yen(sumP("saving"))}</td><td>${yen(sumP("super"))}</td><td></td><td></td></tr>
      <tr><td class="t muted">通常との差</td><td></td><td class="muted">${yen(sumP("normal") - sumP("saving"))}</td><td class="muted">${yen(sumP("normal") - sumP("super"))}</td><td></td><td></td></tr>
      </tbody></table></div>
  </div></div>`;
  $("#bMonth").onchange = e => { V.bMonth = e.target.value; app.render(); };
  $("#bPat").onchange = e => S.setBudgetPattern(e.target.value);
  $("#addB").onclick = () => S.addBudgetItem();
  $("#bt").onchange = e => { const l = e.target.closest("[data-lbl]"); if (l) S.setBudgetLabels(l.dataset.lbl, l.value); };
  $("#bt").onclick = e => { const d = e.target.closest("[data-del]"); if (d && confirm(`「${B.items[d.dataset.del].name}」を削除しますか？`)) S.removeBudgetItem(d.dataset.del); };
}
