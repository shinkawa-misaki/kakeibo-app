// 給与タブ: 給与明細（実績＋見込み）、社会保険・税金の自動計算、収支概要への手取りの反映
import { app, viewState } from "../app.js";
import { slotDate } from "../../domain/ledger/cashflow.js";
import { $, yen, esc, dLabel, ymLabel } from "../format.js";
import { cell, acell, rcell } from "../cells.js";
import { computeAll } from "../../domain/payroll/payrollYear.js";
import { currentValue } from "../../domain/payroll/netPayReflection.js";

export function renderSalary(){
  const D = app.store.doc, Svc = app.services, V = viewState, SL = D.salary, R = computeAll(D);
  const years = [...new Set(SL.rows.map(r => Number(r.ym.slice(0, 4))))].sort();
  if (!years.length) years.push(new Date().getFullYear()); // まだ明細が無いときは今年
  if (!V.salYear || !years.includes(V.salYear)) V.salYear = years.includes(new Date().getFullYear()) ? new Date().getFullYear() : years.at(-1);
  const rows = SL.rows.filter(r => r.ym.startsWith(V.salYear + "-")).sort((a, b) => a.ym.localeCompare(b.ym) || (a.kind === "賞与") - (b.kind === "賞与"));
  const cs = rows.map(r => R.rows[r.id]);
  const tot = k => cs.reduce((a, c) => a + (Number(c[k]) || 0), 0);
  const max = Math.max(1, ...cs.map(c => c.gross + c.commute));
  const S = SL.settings;
  $("#view").innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="l">${V.salYear}年 総支給（賞与込み）</div><div class="v">${yen(tot("gross"))}</div></div>
    <div class="kpi"><div class="l">${V.salYear}年 手取り</div><div class="v pos">${yen(tot("net"))}</div></div>
    <div class="kpi"><div class="l">社会保険料</div><div class="v">${yen(tot("social"))}</div></div>
    <div class="kpi"><div class="l">所得税＋住民税</div><div class="v">${yen(tot("incomeTax") + tot("residentTax"))}</div></div>
  </div>
  <div class="card">
    <h2>月別の内訳 <span class="sp"></span><span class="legend"><span><i style="background:var(--pos)"></i>手取り</span><span><i style="background:var(--out)"></i>社会保険</span><span><i style="background:var(--neg)"></i>税金</span></span></h2>
    <div class="chart">${rows.map((r, i) => { const c = cs[i], h = v => `${Math.max(0, v) / max * 85}%`; return `<div class="col" title="${r.ym} ${r.kind}: 手取り ${yen(c.net)} / 社保 ${yen(c.social)} / 税 ${yen(c.incomeTax + c.residentTax)}">
      <div class="vl">${(c.net / 10000).toFixed(1)}万</div>
      <div class="stack" style="height:100%;justify-content:flex-start"><div style="height:${h(c.net)};background:var(--pos)"></div><div style="height:${h(c.social)};background:var(--out)"></div><div style="height:${h(c.incomeTax + c.residentTax)};background:var(--neg)"></div></div>
      <div class="lb">${ymLabel(r.ym)}${r.kind === "賞与" ? "賞" : ""}</div></div>`; }).join("")}</div>
  </div>
  <div class="card">
    <h2>給与明細
      <select class="f" id="salYear">${years.map(y => `<option ${y === V.salYear ? "selected" : ""}>${y}</option>`).join("")}</select>
      <span class="sp"></span>
      <button class="b" id="addMonth">＋ 月</button><button class="b" id="addBonus">＋ 賞与</button>
      <button class="b" id="toOverview">収支概要に手取りを反映</button></h2>
    <div class="scroll" style="max-height:65vh"><table id="salt" class="frames boxed">
      <thead><tr><th class="t sticky">月</th><th class="t">種別</th><th>総支給</th><th>通勤手当</th><th>標準報酬</th><th>健康保険</th><th>厚生年金</th><th>雇用保険</th><th>子ども・子育て<br>支援金</th><th>社保計</th><th>所得税</th><th>住民税</th><th title="12月の給与で精算（＋還付／−徴収）">年末調整</th><th>手取り</th><th class="t">メモ</th><th></th></tr></thead>
      <tbody>${rows.map((r, k) => { const i = SL.rows.indexOf(r), c = cs[k], p = f => `salary|rows|${i}|${f}`; return `<tr>
        <td class="t sticky"><input class="c w" style="width:110px" type="month" data-path="${p("ym")}" value="${esc(r.ym)}"></td>
        <td class="t"><select class="f" data-kind="${i}"><option ${r.kind === "給与" ? "selected" : ""}>給与</option><option ${r.kind === "賞与" ? "selected" : ""}>賞与</option></select></td>
        <td>${cell(p("gross"), r.gross)}</td><td>${cell(p("commute"), r.commute || null)}</td>
        <td>${acell(p("std"), r.std, c.std)}</td><td>${acell(p("health"), r.health, c.health)}</td>
        <td>${acell(p("pension"), r.pension, c.pension)}</td><td>${acell(p("employ"), r.employ, c.employ)}</td>
        <td>${acell(p("child"), r.child, c.child)}</td>
        <td>${yen(c.social)}</td>
        <td>${acell(p("incomeTax"), r.incomeTax, c.incomeTax)}${r.kind === "賞与" ? `<div class="hint" title="前月の給与（社会保険料控除後）で算出率の表を引いた値">${c.bonusSpecial ? "月額表で計算" : c.bonusRate + "%"}${r.incomeTax != null && c.bonusTaxCalc !== c.incomeTax ? `・計算 ${yen(c.bonusTaxCalc)}` : ""}</div>` : ""}</td>
        <td>${acell(p("residentTax"), r.residentTax, c.residentUnknown ? "?" : c.residentTax)}</td>
        <td>${r.kind === "給与" && r.ym.endsWith("-12") ? acell(p("yearEnd"), r.yearEnd, c.yearEnd) + (r.yearEnd != null && R.tax[V.salYear] && R.tax[V.salYear].yearEnd !== r.yearEnd ? `<div class="hint" title="税金タブの計算値">計算 ${yen(R.tax[V.salYear].yearEnd)}</div>` : "") : ""}</td>
        <td><b>${yen(c.net)}</b></td>
        <td class="t">${cell(p("note"), r.note, "w")}</td>
        <td><button class="x" data-fix="${i}" title="自動計算の値を確定（実績として固定）">✓</button><button class="x" data-del="${i}" title="削除">✕</button></td></tr>`; }).join("")}
      <tr class="sum"><td class="t sticky">合計</td><td></td><td>${yen(tot("gross"))}</td><td>${yen(tot("commute"))}</td><td></td><td>${yen(tot("health"))}</td><td>${yen(tot("pension"))}</td><td>${yen(tot("employ"))}</td><td>${yen(tot("child"))}</td><td>${yen(tot("social"))}</td><td>${yen(tot("incomeTax"))}</td><td>${yen(tot("residentTax"))}</td><td>${yen(tot("yearEnd"))}</td><td>${yen(tot("net"))}</td><td></td><td></td></tr>
      </tbody></table></div>
  </div>
  <details class="fold" data-fold="salary-help"><summary>💡 数字の見かた</summary><div class="body">
    <p class="note" style="margin:0">薄い色の数字は自動計算です（標準報酬月額表・源泉徴収税額表・料率の設定から）。数字を入れるとその値で固定、消すと自動計算に戻ります。✓ で今の自動計算値を実績として固定します。
      住民税は前年の所得から「税金」タブで計算した額で、6月が初月、7月〜翌5月が月額です。12月の年末調整は空欄なら税金タブの計算値（＋還付／−徴収）を使い、手取りに足します。</p>
  </div></details>
  <details class="fold" data-fold="salary-settings"><summary>⚙️ 計算の設定（料率・扶養）</summary><div class="body">
    <div class="scroll"><table>
      <tr><td class="t">健康保険料率（本人負担 %）</td><td>${rcell("salary|settings|healthRate", S.healthRate)}</td><td class="t hint">子ども・子育て支援金は含めない（明細の「健保＋支援金」の料率から支援金率を引いた値）。介護保険（40歳〜）があれば足す</td></tr>
      <tr><td class="t">厚生年金保険料率（本人負担 %）</td><td>${rcell("salary|settings|pensionRate", S.pensionRate)}</td><td class="t hint">18.3% の半分</td></tr>
      <tr><td class="t">雇用保険料率（本人負担 %）</td><td>${rcell("salary|settings|employRate", S.employRate)}</td><td class="t hint">総支給＋通勤手当にかける</td></tr>
      <tr><td class="t">子ども・子育て支援金率（本人負担 %）</td><td>${rcell("salary|settings|childRate", S.childRate)}</td><td class="t hint"><input class="c w" style="width:110px" type="month" data-path="salary|settings|childFrom" value="${esc(S.childFrom || "2026-05")}"> 支給分から。2026年度は 0.115%</td></tr>
      <tr><td class="t">扶養親族等の数</td><td>${rcell("salary|settings|dependents", S.dependents)}</td><td class="t hint">源泉徴収税額表（甲欄）の列</td></tr>
    </table></div>
  </div></details>`;
  $("#salYear").onchange = e => { V.salYear = Number(e.target.value); app.render(); };
  $("#addMonth").onclick = () => { V.salYear = Svc.addSalaryMonth(V.salYear); };
  $("#addBonus").onclick = () => Svc.addBonus(V.salYear);
  $("#toOverview").onclick = reflectToOverview;
  $("#salt").onchange = e => {
    const k = e.target.closest("[data-kind]"); if (k) Svc.setPayslipKind(k.dataset.kind, k.value);
    if (e.target.type === "month") { Svc.edit(e.target.dataset.path, e.target.value, true); e.stopPropagation(); }
  };
  $("#salt").onclick = e => {
    const f = e.target.closest("[data-fix]"), d = e.target.closest("[data-del]");
    if (f) Svc.confirmPayslip(f.dataset.fix);
    if (d) { const r = SL.rows[d.dataset.del]; if (confirm(`${r.ym} ${r.kind} を削除しますか？`)) Svc.removePayslip(d.dataset.del); }
  };
}
// 給与の手取りを収支概要の「給与」（給料日）・「ボーナス」（固定費最終引き落とし日）に書き込む
function reflectToOverview(){
  const O = app.store.doc.overview, Svc = app.services;
  const diffs = Svc.planNetPayReflection();
  if (!diffs.length) { alert(`収支概要（${O.year}年）はすでに給与タブと同じです。`); return; }
  const lines = diffs.slice(0, 12).map(([n, d, v]) => `${n} ${dLabel(slotDate(O, d))}: ${yen(currentValue(O, n, d)) || "空"} → ${yen(v)}`).join("\n");
  if (!confirm(`収支概要（${O.year}年）の ${diffs.length} か所を書き換えます。\n\n${lines}${diffs.length > 12 ? "\n…" : ""}`)) return;
  Svc.applyNetPayReflection(diffs);
}
