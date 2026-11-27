// 収支概要タブ: 支払日（27日・翌10日）ごとの収入・支出の表と、月の収支差
import { app } from "../app.js";
import { $, yen, sgn, dLabel } from "../format.js";
import { cell } from "../cells.js";
import { summarizeCashflow, currentPeriodMonth } from "../../domain/ledger/cashflow.js";

const idx = (list, r) => list.indexOf(r);

export function renderOverview(){
  const D = app.store.doc, S = app.services, O = D.overview, C = summarizeCashflow(O);
  // 当月の期間: 当月27日〜翌月10日。27日より前なら前月の期間
  const cur = currentPeriodMonth(new Date(), O.year);
  const yearInc = C.months.reduce((a, m) => a + m.inc, 0), yearExp = C.months.reduce((a, m) => a + m.exp, 0);
  const cm = cur ? C.months[cur - 1] : null;
  const max = Math.max(1, ...C.months.map(m => Math.abs(m.diff)));
  const curDates = cur ? new Set([C.dates[(cur-1)*2], C.dates[(cur-1)*2+1]]) : new Set();
  const thD = C.dates.map(d => `<th class="${curDates.has(d) ? "cur" : ""}">${dLabel(d)}</th>`).join("");
  const row = (r, kind) => `<tr>
      <td class="t sticky">${kind === "in" ? cell(`overview|incomes|${idx(O.incomes, r)}|name`, r.name, "w") : cell(`overview|expenses|${idx(O.expenses, r)}|group`, r.group, "w")}</td>
      <td class="t sticky2">${kind === "in" ? cell(`overview|incomes|${idx(O.incomes, r)}|account`, r.account, "w") : cell(`overview|expenses|${idx(O.expenses, r)}|name`, r.name, "w")}</td>
      ${kind === "ex" ? `<td>${cell(`overview|expenses|${idx(O.expenses, r)}|budget`, r.budget)}</td>` : `<td></td>`}
      ${C.dates.map(d => `<td>${cell(`overview|${kind === "in" ? "incomes" : "expenses"}|${idx(kind === "in" ? O.incomes : O.expenses, r)}|values|${d}`, r.values[d])}</td>`).join("")}
      <td><button class="x" data-del="${kind}" data-id="${r.id}" title="行を削除">✕</button></td></tr>`;
  $("#view").innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="l">${O.year}年 収入合計</div><div class="v">${yen(yearInc)}</div></div>
    <div class="kpi"><div class="l">${O.year}年 支出合計</div><div class="v">${yen(yearExp)}</div></div>
    <div class="kpi"><div class="l">${O.year}年 収支差</div><div class="v ${sgn(yearInc-yearExp)}">${yen(yearInc - yearExp)}</div></div>
    <div class="kpi"><div class="l">${cm ? `${cm.m}月期（${cm.m}/27〜翌10日）の収支差` : "今期の収支差"}</div><div class="v ${cm ? sgn(cm.diff) : ""}">${cm ? yen(cm.diff) : "—"}</div></div>
  </div>
  <div class="card">
    <h2>月別の収支差 <span class="hint">各月27日＋翌月10日の入出金</span><span class="sp"></span>
      <span class="legend"><span><i style="background:var(--pos)"></i>プラス</span><span><i style="background:var(--neg)"></i>マイナス</span></span></h2>
    <div class="chart">${C.months.map(m => `<div class="col" title="${m.m}月: 収入 ${yen(m.inc)} / 支出 ${yen(m.exp)}">
      <div class="vl">${m.inc || m.exp ? yen(m.diff) : ""}</div>
      <div class="bv" style="height:${Math.abs(m.diff)/max*80}%;background:var(--${m.diff < 0 ? "neg" : "pos"});${cur === m.m ? "outline:2px solid var(--accent);outline-offset:2px" : ""}"></div>
      <div class="lb">${m.m}月</div></div>`).join("")}</div>
  </div>
  <div class="card">
    <h2>収支表 <span class="row"><label class="hint">年度 <input class="f" type="number" id="ovYear" value="${O.year}" style="width:80px"></label></span><span class="sp"></span>
      <button class="b" id="addIn">＋ 収入の行</button><button class="b" id="addEx">＋ 支出の行</button></h2>
    <div class="scroll" style="max-height:70vh"><table id="ovt">
      <thead><tr><th class="t sticky">分類</th><th class="t sticky2">小分類 / 口座</th><th>予算</th>${thD}<th></th></tr></thead>
      <tbody>
      <tr class="sec"><td class="sticky" colspan="2">収入</td><td colspan="${C.dates.length + 2}"></td></tr>
      ${O.incomes.map(r => row(r, "in")).join("")}
      <tr class="sum"><td class="t sticky">収入合計</td><td class="sticky2"></td><td></td>${C.perDate.map(p => `<td>${yen(p.inc || "")}</td>`).join("")}<td></td></tr>
      <tr class="sec"><td class="sticky" colspan="2">支出</td><td colspan="${C.dates.length + 2}"></td></tr>
      ${O.expenses.map(r => row(r, "ex")).join("")}
      <tr class="sum"><td class="t sticky">支出合計</td><td class="sticky2"></td><td>${yen(C.budgetExp)}</td>${C.perDate.map(p => `<td>${yen(p.exp || "")}</td>`).join("")}<td></td></tr>
      <tr class="sum"><td class="t sticky">日程別 差引</td><td class="sticky2"></td><td></td>${C.perDate.map(p => `<td class="${sgn(p.inc-p.exp)}">${p.inc || p.exp ? yen(p.inc - p.exp) : ""}</td>`).join("")}<td></td></tr>
      <tr class="sum"><td class="t sticky">月の収支差</td><td class="sticky2"></td><td></td>${C.months.map(m => `<td colspan="2" style="text-align:center" class="${sgn(m.diff)}">${m.inc || m.exp ? yen(m.diff) : ""}</td>`).join("")}<td></td></tr>
      </tbody></table></div>
    <p class="hint">セルをクリックして直接編集できます。月の収支差は「その月の27日」と「翌月10日」の合計です（スプレッドシートと同じ区切り）。</p>
  </div>`;
  const w = $("#ovt .sticky")?.offsetWidth; if (w) $("#ovt").style.setProperty("--c1w", w + "px");
  $("#ovYear").onchange = e => S.setOverviewYear(Number(e.target.value) || O.year);
  $("#addIn").onclick = () => S.addIncome();
  $("#addEx").onclick = () => S.addExpense();
  $("#ovt").onclick = e => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const list = b.dataset.del === "in" ? O.incomes : O.expenses, r = list.find(x => x.id === b.dataset.id);
    if (confirm(`「${r.name}」の行を削除しますか？`)) S.removeOverviewRow(b.dataset.del, r);
  };
}
