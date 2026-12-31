// 固定・光熱費タブ: 月別の固定費、折半／全額、返金、立て替えの残高
import { app } from "../app.js";
import { $, yen, sgn, esc, today, mLabel } from "../format.js";
import { cell } from "../cells.js";
import { ymOf as ym } from "../../domain/shared/calendar.js";
import { balanceSchedule } from "../../domain/ledger/sharedCost.js";

export function renderFixed(){
  const D = app.store.doc, S = app.services, F = D.fixed, C = balanceSchedule(F);
  const last = C.at(-1), curIdx = F.months.indexOf(ym(today()));
  const cur = C[curIdx >= 0 ? curIdx : C.length - 1];
  const recent = C.slice(-12), max = Math.max(1, ...recent.map(c => c.total));
  const thM = F.months.map((m, i) => `<th class="${i === curIdx ? "cur" : ""}">${esc(m.slice(2).replace("-", "/"))}</th>`).join("");
  $("#view").innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="l">${cur ? mLabel(cur.m) : ""}の固定・光熱費</div><div class="v">${yen(cur?.total)}</div></div>
    <div class="kpi"><div class="l">${cur ? mLabel(cur.m) : ""}の請求額（折半）</div><div class="v">${yen(cur?.half)}</div></div>
    <div class="kpi"><div class="l">${cur ? mLabel(cur.m) : ""}時点の残高</div><div class="v ${cur ? sgn(cur.bal) : ""}">${yen(cur?.bal)}</div></div>
    <div class="kpi"><div class="l">最終月（${last ? mLabel(last.m) : ""}）の残高</div><div class="v ${last ? sgn(last.bal) : ""}">${yen(last?.bal)}</div></div>
  </div>
  <div class="card">
    <h2>直近12か月の固定・光熱費 <span class="sp"></span><span class="legend"><span><i style="background:var(--out)"></i>合計</span><span><i style="background:var(--in)"></i>返金</span></span></h2>
    <div class="chart">${recent.map(c => `<div class="col" title="${esc(c.m)}: 合計 ${yen(c.total)} / 返金 ${yen(c.refund)}">
      <div class="vl">${yen(c.total)}</div>
      <div style="display:flex;gap:2px;align-items:flex-end;height:80%;width:100%;justify-content:center">
        <div class="bv" style="width:40%;height:${c.total/max*100}%;background:var(--out)"></div>
        <div class="bv" style="width:40%;height:${Math.min(100, c.refund/max*100)}%;background:var(--in)"></div></div>
      <div class="lb">${mLabel(c.m)}</div></div>`).join("")}</div>
  </div>
  <div class="card">
    <h2>月別の明細 <span class="row hint">期首残高 ${cell("fixed|startBalance", F.startBalance)}</span><span class="sp"></span>
      <button class="b" id="addFx">＋ 項目</button><button class="b" id="addMonth">＋ 次の月</button></h2>
    <div class="scroll"><table id="fxt" class="frames boxed">
      <thead><tr><th class="t sticky">項目</th><th class="t">負担</th>${thM}<th></th></tr></thead>
      <tbody>
      ${F.items.map((it, i) => `<tr><td class="t sticky">${cell(`fixed|items|${i}|name`, it.name, "w", "固定費の項目名")}</td>
        <td class="t"><select class="f" data-share="${i}" aria-label="${esc(it.name)} の負担"><option value="half">折半</option><option value="full" ${it.share === "full" ? "selected" : ""}>全額</option></select></td>
        ${F.months.map(m => `<td>${cell(`fixed|items|${i}|values|${m}`, it.values[m])}</td>`).join("")}
        <td><button class="x" data-del="${i}" title="削除" aria-label="${esc(it.name)} を削除">✕</button></td></tr>`).join("")}
      <tr class="sum"><td class="t sticky">合計</td><td></td>${C.map(c => `<td>${yen(c.total)}</td>`).join("")}<td></td></tr>
      <tr><td class="t sticky muted">うち折半する分</td><td></td>${C.map(c => `<td class="muted">${yen(c.shared)}</td>`).join("")}<td></td></tr>
      <tr><td class="t sticky">調整額</td><td></td>${F.months.map(m => `<td>${cell(`fixed|halfAdjust|${m}`, F.halfAdjust[m])}</td>`).join("")}<td></td></tr>
      <tr class="sum"><td class="t sticky">請求額（折半）</td><td></td>${C.map((c, i) => `<td>${i ? yen(c.half) : ""}</td>`).join("")}<td></td></tr>
      <tr><td class="t sticky">返金</td><td></td>${F.months.map(m => `<td>${cell(`fixed|refunds|${m}`, F.refunds[m])}</td>`).join("")}<td></td></tr>
      <tr class="sum"><td class="t sticky">残高</td><td></td>${C.map(c => `<td class="${sgn(c.bal)}">${yen(c.bal)}</td>`).join("")}<td></td></tr>
      </tbody></table></div>
    <p class="hint">請求額 ＝ 折半項目の合計 ÷ 2 ＋ 全額項目 ＋ 調整額。残高 ＝ 前月の残高 ＋ 請求額 − 返金（最初の月の残高が期首残高）。</p>
  </div>`;
  const sc = $("#fxt").closest(".scroll"); if (curIdx >= 0 && !sc.dataset.init) { sc.scrollLeft = sc.scrollWidth; sc.dataset.init = 1; }
  $("#addFx").onclick = () => S.addSharedItem();
  $("#fxt").onchange = e => { const s = e.target.closest("[data-share]"); if (s) S.setShare(s.dataset.share, s.value); };
  $("#addMonth").onclick = () => S.appendSharedMonth(ym(today()));
  $("#fxt").onclick = e => { const d = e.target.closest("[data-del]"); if (d && confirm(`「${F.items[d.dataset.del].name}」を削除しますか？`)) S.removeSharedItem(d.dataset.del); };
}
