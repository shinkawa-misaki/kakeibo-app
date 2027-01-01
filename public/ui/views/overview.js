// 収支概要タブ: 選んだ月（給料日〜固定費最終引き落とし日）の収入・支出の表と、1 年分の月の収支差
import { app, viewState as V } from "../app.js";
import { $, yen, sgn, esc, dLabel } from "../format.js";
import { cell } from "../cells.js";
import { rowAssetSelect, bindRowAssets } from "../parts/rowAsset.js";
import { gripButton, bindDragRows } from "../parts/dragRows.js";
import { firstStepsCard, bindFirstSteps } from "../parts/firstSteps.js";
import { startTour } from "../parts/tour.js";
import { summarizeCashflow, currentPeriod, currentPeriodMonth, periodOf, usualDay, dayFor } from "../../domain/ledger/cashflow.js";

const idx = (list, r) => list.indexOf(r);
const dayOptions = v => Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}" ${d === v ? "selected" : ""}>${d === 31 ? "月末" : d + "日"}</option>`).join("");

export function renderOverview(){
  const D = app.store.doc, S = app.services, O = D.overview, C = summarizeCashflow(O);
  const now = currentPeriodMonth(new Date(), O.year, O); // 今の月（固定費最終引き落とし日までは、その月のまま）
  // 選んでいる月（年は O.year）。未選択なら今の月、今年でなければ 1月
  if (!V.ovMonth) { V.ovMonth = now || 1; V.ovScroll = true; }
  const cur = V.ovMonth, cm = C.months[cur - 1];
  const per = C.perDate.slice((cur - 1) * 2, cur * 2), slots = per.map(p => p.d); // この月の 2 つの欄
  const ym = `${O.year}-${String(cur).padStart(2, "0")}`, P = periodOf(O, ym);
  const days = [[P.start, "給料日"], [P.end, "固定費<wbr>最終引き落とし日"]], dayName = d => d === 31 ? "月末" : d + "日";
  // 選んでいる月の日を選ぶ欄。ふだんと違う日なら、すべての月をそろえるボタンも出す
  const dayPick = (key, id, name) => { const v = dayFor(O, key, ym), usual = usualDay(O, key);
    return `<label>${cur}月${key === "payday" ? "から" : ""}の${name} <select class="f" id="${id}">${dayOptions(v)}</select></label>${v === usual ? "" : `<button class="b" data-all="${key}" title="ふだんは${dayName(usual)}。押すと、すべての月の${name}を${dayName(v)}にします">${name}をすべての月で${dayName(v)}にする</button>`}`; };
  const yearInc = C.months.reduce((a, m) => a + m.inc, 0), yearExp = C.months.reduce((a, m) => a + m.exp, 0);
  const max = Math.max(1, ...C.months.map(m => Math.abs(m.diff)));
  const heads = tag => days.map(([d, n]) => `<${tag} class="cur">${dLabel(d)}<br><small>${n}</small></${tag}>`).join("") + `<${tag}>合計</${tag}>`;
  const hasAssets = !!D.assets?.length; // 資産があれば、口座は資産から選ぶ
  const row = (r, kind, cls = "") => {
    const list = kind === "in" ? "incomes" : "expenses", i = idx(O[list], r), at = `overview|${list}|${i}`;
    return `<tr class="${cls}">
      <td class="t sticky">${gripButton(kind, i, kind === "in" ? r.name : [r.group, r.name].filter(Boolean).join(" "))}${kind === "in" ? cell(`${at}|name`, r.name, "w", "収入の項目名") : cell(`${at}|group`, r.group, "w", "支出の分類")}</td>
      <td class="t sticky2">${kind === "in" ? (hasAssets ? rowAssetSelect("in", r, "入る先") : cell(`${at}|account`, r.account, "w", `${r.name || ""} の入る先`)) : cell(`${at}|name`, r.name, "w", `${r.group || ""} の小分類`)}</td>
      <td class="sticky3">${kind === "ex" ? cell(`${at}|budget`, r.budget) : ""}</td>
      ${slots.map(d => `<td>${cell(`${at}|values|${d}`, r.values[d])}</td>`).join("")}
      <td>${yen(slots.reduce((a, d) => a + (Number(r.values[d]) || 0), 0) || "")}</td>${hasAssets ? `<td class="t">${kind === "ex" ? rowAssetSelect("ex", r, "支払い元") : ""}</td>` : ""}
      <td><button class="x" data-del="${kind}" data-id="${esc(r.id)}" title="行を削除">✕</button></td></tr>`;
  };
  const extra = (tag, text = "") => hasAssets ? `<${tag} class="t">${text}</${tag}>` : ""; // 支払い元の列
  const thisYear = new Date().getFullYear(), prevName = cur === 1 ? `${O.year - 1}年12月` : `${cur - 1}月`;
  $("#view").innerHTML = `${firstStepsCard(D)}
  <div class="period">
    <button class="b ic" id="pvPrev" title="前の月" aria-label="前の月">‹</button>
    <select class="f" id="pvYear" aria-label="年">${[...new Set([O.year - 2, O.year - 1, O.year, O.year + 1, O.year + 2, thisYear])].sort().map(y => `<option value="${y}" ${y === O.year ? "selected" : ""}>${y}年</option>`).join("")}</select>
    <select class="f" id="pvMonth" aria-label="月">${C.months.map(m => `<option value="${m.m}" ${m.m === cur ? "selected" : ""}>${m.m}月</option>`).join("")}</select>
    <button class="b ic" id="pvNext" title="次の月" aria-label="次の月">›</button>
    ${now && cur === now ? "" : `<button class="b" id="pvNow">今月へ</button>`}
  </div>
  <div class="row paydays">
    ${dayPick("payday", "ovPayday", "給料日")}
    ${dayPick("lastDebit", "ovLastDebit", "固定費最終引き落とし日")}
    <span class="hint">${cur}月は ${dLabel(P.start)}〜${dLabel(P.end)}。固定費最終引き落とし日を過ぎると、次の月に切り替わります</span>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="l">${cur}月の収入</div><div class="v">${yen(cm.inc)}</div></div>
    <div class="kpi"><div class="l">${cur}月の支出</div><div class="v">${yen(cm.exp)}</div></div>
    <div class="kpi"><div class="l">${cur}月の収支差</div><div class="v ${sgn(cm.diff)}">${cm.inc || cm.exp ? yen(cm.diff) : "—"}</div></div>
  </div>
  <div class="card">
    <h2>収支表 <span class="hint">${O.year}年${cur}月</span><span class="sp"></span>
      <button class="b" id="copyPrev" title="${prevName}の金額を、${cur}月の空いている欄にコピーします">⤵ 前月をコピー</button><button class="b" id="addIn">＋ 収入を追加</button><button class="b" id="addEx">＋ 支出を追加</button></h2>
    <div class="ovlabel">収入</div>
    <div class="scroll" style="max-height:70vh"><table id="ovt" class="frames">
      <thead><tr><th class="t sticky">項目</th><th class="t sticky2">口座</th><th class="sticky3"></th>${heads("th")}${extra("th")}<th></th></tr></thead>
      <tbody>
      ${O.incomes.map(r => row(r, "in")).join("")}
      <tr class="sum top end"><td class="t sticky">収入合計</td><td class="sticky2"></td><td class="sticky3"></td>${per.map(p => `<td>${yen(p.inc || "")}</td>`).join("")}<td>${yen(cm.inc || "")}</td>${extra("td")}<td></td></tr>
      <tr class="gap label"><td colspan="${hasAssets ? 8 : 7}"><span class="ovlabel">支出</span></td></tr>
      <tr class="colhead start exrow"><td class="t sticky">分類</td><td class="t sticky2">小分類</td><td class="sticky3">予算</td>${heads("td")}${extra("td", "支払い元")}<td></td></tr>
      ${O.expenses.map(r => row(r, "ex", "exrow")).join("")}
      <tr class="sum top end"><td class="t sticky">支出合計</td><td class="sticky2"></td><td class="sticky3">${yen(C.budgetExp)}</td>${per.map(p => `<td>${yen(p.exp || "")}</td>`).join("")}<td>${yen(cm.exp || "")}</td>${extra("td")}<td></td></tr>
      </tbody></table></div>
    <p class="hint">セルをクリックして直接編集できます。1200+800 のような式も入れられ、式はそのまま残ります（左上に三角の印が付き、クリックすると式が出ます）。</p>
  </div>
  <details class="fold" data-fold="ov-year"><summary>📊 ${O.year}年の月別の収支差</summary><div class="body">
    <p class="hint">${O.year}年の収支差 <b class="${sgn(yearInc - yearExp)}">${yen(yearInc - yearExp)}</b>（収入 ${yen(yearInc)} ／ 支出 ${yen(yearExp)}）。棒を押すとその月を選びます
      <span class="legend"><span><i style="background:var(--pos)"></i>プラス</span><span><i style="background:var(--neg)"></i>マイナス</span></span></p>
    <div class="chart">${C.months.map(m => `<div class="col ${cur === m.m ? "sel" : ""}" data-m="${m.m}" title="${m.m}月: 収入 ${yen(m.inc)} / 支出 ${yen(m.exp)}">
      <div class="vl">${m.inc || m.exp ? yen(m.diff) : ""}</div>
      <div class="bv" style="height:${Math.abs(m.diff)/max*80}%;background:var(--${m.diff < 0 ? "neg" : "pos"});"></div>
      <div class="lb">${m.m}月</div></div>`).join("")}</div>
  </div></details>`;
  const w = $("#ovt .sticky")?.offsetWidth, w2 = $("#ovt .sticky2")?.offsetWidth;
  if (w) $("#ovt").style.setProperty("--c1w", w + "px");
  if (w && w2) $("#ovt").style.setProperty("--c12w", w + w2 + "px");
  // 年月の切り替え（年は保存する設定、月は画面の状態）
  const go = (y, m) => { V.ovMonth = m; V.ovScroll = true; if (y !== O.year) S.setOverviewYear(y); else app.render(); };
  $("#pvYear").onchange = e => go(Number(e.target.value), cur);
  $("#pvMonth").onchange = e => go(O.year, Number(e.target.value));
  $("#ovPayday").onchange = e => S.setDay("payday", ym, Number(e.target.value));
  $("#ovLastDebit").onchange = e => S.setDay("lastDebit", ym, Number(e.target.value));
  $(".paydays").onclick = e => {
    const b = e.target.closest("[data-all]"); if (!b) return;
    const key = b.dataset.all, v = dayFor(O, key, ym), name = key === "payday" ? "給料日" : "固定費最終引き落とし日";
    if (confirm(`すべての月の${name}を${dayName(v)}にしますか？\n前の月も、ほかの月で決めた日も${dayName(v)}になります。金額は変わりません。`)) S.setAllDays(key, v);
  };
  $("#pvPrev").onclick = () => cur === 1 ? go(O.year - 1, 12) : go(O.year, cur - 1);
  $("#pvNext").onclick = () => cur === 12 ? go(O.year + 1, 1) : go(O.year, cur + 1);
  $("#pvNow") && ($("#pvNow").onclick = () => {
    const p = currentPeriod(new Date(), O); go(p.y, p.m);
  });
  $(".chart").onclick = e => { const c = e.target.closest("[data-m]"); if (c) go(O.year, Number(c.dataset.m)); };
  // 選んだ月の列が見えるように横へ送る（予算の列の右に来るように。スマホで固定するのは項目名の列だけ）
  //   描き直しのあとに元のスクロール位置へ戻す処理（main.js）より後に動かす
  if (V.ovScroll) {
    V.ovScroll = false;
    setTimeout(() => {
      const th = $("#ovt thead th.cur"), sc = $("#ovt")?.closest(".scroll"), left = $(matchMedia("(max-width:600px)").matches ? "#ovt thead th.sticky" : "#ovt thead th.sticky3");
      if (th && sc && left) sc.scrollLeft += th.getBoundingClientRect().left - left.getBoundingClientRect().right; // 固定列は offsetLeft がスクロールでずれるので画面上の位置で測る
    });
  }
  bindRowAssets();
  bindFirstSteps(startTour);
  $("#copyPrev").onclick = () => {
    const n = S.prevMonthCopies(ym);
    if (!n) { alert(`${prevName}の金額のうち、${cur}月の空いている欄にコピーできるものがありません。\n${cur}月にもう入っている金額は、上書きしません。`); return; }
    if (confirm(`${prevName}の金額を${cur}月にコピーしますか？\n空いている ${n} 欄に入れます。${cur}月にもう入っている金額はそのままです。`)) S.copyPrevMonth(ym);
  };
  $("#addIn").onclick = () => S.addIncome();
  $("#addEx").onclick = () => S.addExpense();
  bindDragRows($("#ovt"), (kind, from, to) => S.moveOverviewRow(kind, from, to), app.setStatus);
  $("#ovt").onclick = e => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const list = b.dataset.del === "in" ? O.incomes : O.expenses, r = list.find(x => x.id === b.dataset.id);
    if (confirm(`「${r.name}」の行を削除しますか？`)) S.removeOverviewRow(b.dataset.del, r);
  };
}
