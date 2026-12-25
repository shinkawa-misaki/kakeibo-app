// 収支概要タブ: 支払日（27日・翌10日）ごとの収入・支出の表と、月の収支差
import { app, viewState as V } from "../app.js";
import { $, yen, sgn, dLabel } from "../format.js";
import { cell } from "../cells.js";
import { summarizeCashflow, currentPeriodMonth } from "../../domain/ledger/cashflow.js";

const idx = (list, r) => list.indexOf(r);

export function renderOverview(){
  const D = app.store.doc, S = app.services, O = D.overview, C = summarizeCashflow(O);
  // 当月の期間: 当月27日〜翌月10日。27日より前なら前月の期間
  const now = currentPeriodMonth(new Date(), O.year);
  // 選んでいる月（年は O.year）。未選択なら今の期間、今年でなければ 1月
  if (!V.ovMonth) { V.ovMonth = now || 1; V.ovScroll = true; }
  const cur = V.ovMonth;
  const yearInc = C.months.reduce((a, m) => a + m.inc, 0), yearExp = C.months.reduce((a, m) => a + m.exp, 0);
  const cm = C.months[cur - 1];
  const nextYm = m => m === 12 ? `1/10` : `${m + 1}/10`;
  const max = Math.max(1, ...C.months.map(m => Math.abs(m.diff)));
  const curDates = cur ? new Set([C.dates[(cur-1)*2], C.dates[(cur-1)*2+1]]) : new Set();
  const mb = i => i % 2 === 0 ? "mb" : ""; // 月の始まり（27日）の列。左に濃い縦線を引く
  const thD = C.dates.map((d, i) => `<th class="${curDates.has(d) ? "cur" : ""} ${mb(i)}">${dLabel(d)}</th>`).join("");
  const row = (r, kind, cls = "") => `<tr class="${cls}">
      <td class="t sticky">${kind === "in" ? cell(`overview|incomes|${idx(O.incomes, r)}|name`, r.name, "w") : cell(`overview|expenses|${idx(O.expenses, r)}|group`, r.group, "w")}</td>
      <td class="t sticky2">${kind === "in" ? cell(`overview|incomes|${idx(O.incomes, r)}|account`, r.account, "w") : cell(`overview|expenses|${idx(O.expenses, r)}|name`, r.name, "w")}</td>
      ${kind === "ex" ? `<td class="sticky3">${cell(`overview|expenses|${idx(O.expenses, r)}|budget`, r.budget)}</td>` : `<td class="sticky3"></td>`}
      ${C.dates.map((d, i) => `<td class="${mb(i)}">${cell(`overview|${kind === "in" ? "incomes" : "expenses"}|${idx(kind === "in" ? O.incomes : O.expenses, r)}|values|${d}`, r.values[d])}</td>`).join("")}
      <td><button class="x" data-del="${kind}" data-id="${r.id}" title="行を削除">✕</button></td></tr>`;
  const thisYear = new Date().getFullYear();
  $("#view").innerHTML = `
  <div class="period">
    <button class="b ic" id="pvPrev" title="前の月" aria-label="前の月">‹</button>
    <select class="f" id="pvYear" aria-label="年">${[...new Set([O.year - 2, O.year - 1, O.year, O.year + 1, O.year + 2, thisYear])].sort().map(y => `<option value="${y}" ${y === O.year ? "selected" : ""}>${y}年</option>`).join("")}</select>
    <select class="f" id="pvMonth" aria-label="月">${C.months.map(m => `<option value="${m.m}" ${m.m === cur ? "selected" : ""}>${m.m}月</option>`).join("")}</select>
    <button class="b ic" id="pvNext" title="次の月" aria-label="次の月">›</button>
    <span class="hint">${cur}/27・${nextYm(cur)} の入出金</span>
    ${now && cur === now ? "" : `<button class="b" id="pvNow">今月へ</button>`}
  </div>
  <div class="kpis">
    <div class="kpi"><div class="l">${cur}月の収入</div><div class="v">${yen(cm.inc)}</div></div>
    <div class="kpi"><div class="l">${cur}月の支出</div><div class="v">${yen(cm.exp)}</div></div>
    <div class="kpi"><div class="l">${cur}月の収支差</div><div class="v ${sgn(cm.diff)}">${cm.inc || cm.exp ? yen(cm.diff) : "—"}</div></div>
    <div class="kpi"><div class="l">${O.year}年の収支差</div><div class="v ${sgn(yearInc-yearExp)}">${yen(yearInc - yearExp)}</div><div class="hint">収入 ${yen(yearInc)} ／ 支出 ${yen(yearExp)}</div></div>
  </div>
  <div class="card">
    <h2>月別の収支差 <span class="hint">各月27日＋翌月10日の入出金。棒を押すとその月を選びます</span><span class="sp"></span>
      <span class="legend"><span><i style="background:var(--pos)"></i>プラス</span><span><i style="background:var(--neg)"></i>マイナス</span></span></h2>
    <div class="chart">${C.months.map(m => `<div class="col ${cur === m.m ? "sel" : ""}" data-m="${m.m}" title="${m.m}月: 収入 ${yen(m.inc)} / 支出 ${yen(m.exp)}">
      <div class="vl">${m.inc || m.exp ? yen(m.diff) : ""}</div>
      <div class="bv" style="height:${Math.abs(m.diff)/max*80}%;background:var(--${m.diff < 0 ? "neg" : "pos"});"></div>
      <div class="lb">${m.m}月</div></div>`).join("")}</div>
  </div>
  <div class="card">
    <h2>収支表 <span class="hint">${O.year}年</span><span class="sp"></span>
      <button class="b" id="addIn">＋ 収入を追加</button><button class="b" id="addEx">＋ 支出を追加</button></h2>
    <div class="ovlabel">収入</div>
    <div class="scroll" style="max-height:70vh"><table id="ovt" class="frames">
      <thead><tr><th class="t sticky">項目</th><th class="t sticky2">口座</th><th class="sticky3">予算</th>${thD}<th></th></tr></thead>
      <tbody>
      ${O.incomes.map(r => row(r, "in")).join("")}
      <tr class="sum top end"><td class="t sticky">収入合計</td><td class="sticky2"></td><td class="sticky3"></td>${C.perDate.map((p, i) => `<td class="${mb(i)}">${yen(p.inc || "")}</td>`).join("")}<td></td></tr>
      <tr class="gap label"><td colspan="${C.dates.length + 4}"><span class="ovlabel">支出</span></td></tr>
      <tr class="colhead start"><td class="t sticky">分類</td><td class="t sticky2">小分類</td><td class="sticky3">予算</td>${C.dates.map((d, i) => `<td class="${curDates.has(d) ? "cur" : ""} ${mb(i)}">${dLabel(d)}</td>`).join("")}<td></td></tr>
      ${O.expenses.map(r => row(r, "ex")).join("")}
      <tr class="sum top end"><td class="t sticky">支出合計</td><td class="sticky2"></td><td class="sticky3">${yen(C.budgetExp)}</td>${C.perDate.map((p, i) => `<td class="${mb(i)}">${yen(p.exp || "")}</td>`).join("")}<td></td></tr>
      </tbody></table></div>
    <p class="hint">セルをクリックして直接編集できます。上のグラフの月の収支差は「その月の27日」と「翌月10日」の合計です。</p>
  </div>`;
  const w = $("#ovt .sticky")?.offsetWidth, w2 = $("#ovt .sticky2")?.offsetWidth;
  if (w) $("#ovt").style.setProperty("--c1w", w + "px");
  if (w && w2) $("#ovt").style.setProperty("--c12w", w + w2 + "px");
  // 年月の切り替え（年は保存する設定、月は画面の状態）
  const go = (y, m) => { V.ovMonth = m; V.ovScroll = true; if (y !== O.year) S.setOverviewYear(y); else app.render(); };
  $("#pvYear").onchange = e => go(Number(e.target.value), cur);
  $("#pvMonth").onchange = e => go(O.year, Number(e.target.value));
  $("#pvPrev").onclick = () => cur === 1 ? go(O.year - 1, 12) : go(O.year, cur - 1);
  $("#pvNext").onclick = () => cur === 12 ? go(O.year + 1, 1) : go(O.year, cur + 1);
  // 今の期間: 27日以降はその月、26日までは前の月（1月の 26日までは前の年の 12月）
  $("#pvNow") && ($("#pvNow").onclick = () => {
    const n = new Date(), m = n.getDate() >= 27 ? n.getMonth() + 1 : n.getMonth();
    m ? go(n.getFullYear(), m) : go(n.getFullYear() - 1, 12);
  });
  $(".chart").onclick = e => { const c = e.target.closest("[data-m]"); if (c) go(O.year, Number(c.dataset.m)); };
  // 選んだ月の列が見えるように横へ送る（予算の列の右に来るように）
  //   描き直しのあとに元のスクロール位置へ戻す処理（main.js）より後に動かす
  if (V.ovScroll) {
    V.ovScroll = false;
    setTimeout(() => {
      const th = $("#ovt thead th.cur"), sc = $("#ovt")?.closest(".scroll"), left = $("#ovt thead th.sticky3");
      if (th && sc && left) sc.scrollLeft += th.getBoundingClientRect().left - left.getBoundingClientRect().right; // 固定列は offsetLeft がスクロールでずれるので画面上の位置で測る
    });
  }
  $("#addIn").onclick = () => S.addIncome();
  $("#addEx").onclick = () => S.addExpense();
  $("#ovt").onclick = e => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const list = b.dataset.del === "in" ? O.incomes : O.expenses, r = list.find(x => x.id === b.dataset.id);
    if (confirm(`「${r.name}」の行を削除しますか？`)) S.removeOverviewRow(b.dataset.del, r);
  };
}
