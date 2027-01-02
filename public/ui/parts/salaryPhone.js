// 給与タブのスマホの画面: 見るだけの表（横にはみ出さない）。行を押すと、その明細の画面が開く。PC の画面は views/salary.js
import { app, viewState as V } from "../app.js";
import { $, yen, esc, ymLabel } from "../format.js";
import { ACTUAL, BONUS } from "../../domain/payroll/payslip.js";
import { openPayslip, stateOf } from "../dialogs/payslipDialog.js";

// スマホか（指で触る、小さい画面）。PC は、ウィンドウを細くしても PC の画面のまま
const media = () => matchMedia("(pointer:coarse) and (max-width:600px), (pointer:coarse) and (max-height:500px)");
export const isPhone = () => media().matches;
// 端末の向きなどでスマホの画面かどうかが変わったら、描き直す
let watching = false;
export function watchPhone() {
  if (watching) return;
  watching = true;
  media().addEventListener("change", () => { if (V.tab === "salary") app.whenIdle(() => app.render()); });
}

// 年の切り替え・合計・表・棒グラフ。rows は見ている年の明細、cs はその計算結果、tot は項目の合計、max は棒の長さの基準
export function salaryPhoneHtml({ years, rows, cs, tot, max }) {
  const now = new Date(), thisYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, yi = years.indexOf(V.salYear);
  // 列は、支給（手当・立替費込み） − 社会保険 − 税金（年末調整を含む） ＝ 手取り
  const amt = v => yen(v || "");
  const cols = (c, unknown) => `<td class="amt">${amt(c.gross + c.commute + c.reimburse)}</td><td class="amt">${amt(c.social)}</td><td class="amt">${unknown ? `<span class="need">要入力</span>` : amt(c.incomeTax + c.residentTax - c.yearEnd)}</td><td class="amt net">${yen(c.net)}</td>`;
  const slipRow = (r, k) => { const c = cs[k], st = stateOf(r, c), m = ymLabel(r.ym), tag = `<span class="st ${st === ACTUAL ? "done" : ""}">${esc(st)}</span>`;
    return `<tr class="edit ${r.ym === thisYm ? "now" : ""}" data-id="${esc(r.id)}"><td class="t nm"><button class="nmb" data-id="${esc(r.id)}" title="押すと、内訳を見たり直したりできます" aria-label="${esc(m)}の${esc(r.kind)}（${esc(st)}）の内訳を開く">${esc(m)}${r.kind === BONUS ? ` <b class="bo">賞与</b>` : ""}</button>${tag}</td>${cols(c, c.residentUnknown)}</tr>`; };
  const sums = Object.fromEntries(["gross", "commute", "reimburse", "social", "incomeTax", "residentTax", "yearEnd", "net"].map(k => [k, tot(k)]));
  const unknown = cs.filter(c => c.residentUnknown).length;
  return `
  <div class="period">
    <button class="b ic" id="salPrev" title="前の年" aria-label="前の年" ${yi > 0 ? "" : "disabled"}>‹</button>
    <select class="f" id="salYear" aria-label="表示する年">${years.map(y => `<option value="${y}" ${y === V.salYear ? "selected" : ""}>${y}年</option>`).join("")}</select>
    <button class="b ic" id="salNext" title="次の年" aria-label="次の年" ${yi < years.length - 1 ? "" : "disabled"}>›</button>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="l">${V.salYear}年 総支給（賞与込み）</div><div class="v">${yen(sums.gross)}</div></div>
    <div class="kpi"><div class="l">${V.salYear}年 手取り</div><div class="v pos">${yen(sums.net)}</div></div>
    <div class="kpi"><div class="l">社会保険料</div><div class="v">${yen(sums.social)}</div></div>
    <div class="kpi"><div class="l">所得税＋住民税</div><div class="v">${yen(sums.incomeTax + sums.residentTax)}</div></div>
  </div>
  <div class="card">
    <h2>給与明細 <span class="hint">${V.salYear}年</span><span class="sp"></span>
      <button class="b" id="addMonth">＋ 給与を追加</button><button class="b" id="addBonus">＋ 賞与を追加</button>
      <button class="b" id="toOverview">収支概要に手取りを反映</button></h2>
    ${unknown ? `<p class="hint"><span class="need">要入力</span> の月（${unknown} 件）は、住民税が分からないので 0 円として手取りを出しています。行を押して、給与明細の額を入れてください。</p>` : ""}
    ${rows.length ? `<div class="scroll ovbox"><table id="salp" class="frames boxed">
      <thead><tr><th class="t nm">月</th><th>支給</th><th>社会保険</th><th>税金</th><th>手取り</th></tr></thead>
      <tbody>${rows.map(slipRow).join("")}
      <tr class="sum"><td class="t nm">合計</td>${cols(sums)}</tr>
      </tbody></table></div>
    <p class="hint">行を押すと、保険料と税金の内訳を見たり、直したりできます。支給は通勤手当・立替費込み、税金は所得税＋住民税です（12月は年末調整も足し引きします）。</p>`
    : `<p>${V.salYear}年の給与明細はまだありません。<b>「＋ 給与を追加」</b>を押して、総支給を入れてください。保険料と税金は自動で計算します。</p>`}
  </div>
  <details class="fold" data-fold="salary-chart"><summary>📊 ${V.salYear}年の月別の内訳</summary><div class="body">
    <p class="hint">棒を押すと、その明細が開きます <span class="legend"><span><i style="background:var(--pos)"></i>手取り</span><span><i style="background:var(--out)"></i>社会保険</span><span><i style="background:var(--neg)"></i>税金</span></span></p>
    <div class="chart">${rows.map((r, i) => { const c = cs[i], h = v => `${Math.max(0, v) / max * 85}%`; return `<div class="col" data-id="${esc(r.id)}" title="${esc(r.ym)} ${esc(r.kind)}: 手取り ${yen(c.net)} / 社保 ${yen(c.social)} / 税 ${yen(c.incomeTax + c.residentTax)}">
      <div class="vl">${(c.net / 10000).toFixed(1)}万</div>
      <div class="stack" style="height:100%;justify-content:flex-start"><div style="height:${h(c.net)};background:var(--pos)"></div><div style="height:${h(c.social)};background:var(--out)"></div><div style="height:${h(c.incomeTax + c.residentTax)};background:var(--neg)"></div></div>
      <div class="lb">${ymLabel(r.ym)}${r.kind === BONUS ? "賞" : ""}</div></div>`; }).join("")}</div>
  </div></details>`;
}

export function bindSalaryPhone(years) {
  const S = app.services, rows = app.store.doc.salary.rows, yi = years.indexOf(V.salYear);
  const goYear = y => { V.salYear = y; app.render(); };
  $("#salPrev").onclick = () => goYear(years[yi - 1]);
  $("#salNext").onclick = () => goYear(years[yi + 1]);
  // 足したら、そのまま総支給を入れられるように開く
  $("#addMonth").onclick = () => { V.salYear = S.addSalaryMonth(V.salYear); openPayslip(rows.at(-1), { isNew: true }); };
  $("#addBonus").onclick = () => { S.addBonus(V.salYear); openPayslip(rows.at(-1), { isNew: true }); };
  const open = e => { const t = e.target.closest("[data-id]"), r = t && rows.find(r => r.id === t.dataset.id); if (r) openPayslip(r, { focus: e.target.closest(".need") ? "residentTax" : "" }); };
  const table = $("#salp"); if (table) table.onclick = open;
  $(".chart").onclick = open;
}
