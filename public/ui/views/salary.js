// 給与タブ: 給与明細（実績＋見込み）、社会保険・税金の自動計算、収支概要への手取りの反映
import { app, viewState } from "../app.js";
import { slotDate } from "../../domain/ledger/cashflow.js";
import { $, yen, esc, dLabel, ymLabel } from "../format.js";
import { rcell, fixedCell } from "../cells.js";
import { computeAll } from "../../domain/payroll/payrollYear.js";
import { ACTUAL, BONUS } from "../../domain/payroll/payslip.js";
import { ratesFor, dependentsFor, fetchedYears } from "../../domain/payroll/payrollTables.js";
import { insuranceRows } from "../parts/insurance.js";
import { openPayslip, sortSlips, stateOf } from "../dialogs/payslipDialog.js";
import { currentValue } from "../../domain/payroll/netPayReflection.js";

export function renderSalary(){
  const D = app.store.doc, Svc = app.services, V = viewState, SL = D.salary, R = computeAll(D);
  const years = [...new Set(SL.rows.map(r => Number(r.ym.slice(0, 4))))].sort();
  if (!years.length) years.push(new Date().getFullYear()); // まだ明細が無いときは今年
  if (!V.salYear || !years.includes(V.salYear)) V.salYear = years.includes(new Date().getFullYear()) ? new Date().getFullYear() : years.at(-1);
  const rows = sortSlips(SL.rows.filter(r => r.ym.startsWith(V.salYear + "-")));
  const cs = rows.map(r => R.rows[r.id]);
  const tot = k => cs.reduce((a, c) => a + (Number(c[k]) || 0), 0);
  const max = Math.max(1, ...cs.map(c => c.gross + c.commute + c.reimburse));
  const S = SL.settings;
  // 設定に見せる料率: 今年なら今月、ほかの年なら 12月の支給分
  const now = new Date(), rm = V.salYear === now.getFullYear() ? `${V.salYear}-${String(now.getMonth() + 1).padStart(2, "0")}` : `${V.salYear}-12`;
  const q = ratesFor(S, rm), dep = dependentsFor(S, D.tax.years[V.salYear], V.salYear, tot("gross"));
  // 使っている表と料率、取った日
  const tableInfo = () => {
    const I = app.rates.info.payroll || {}, ys = (k, u) => { const l = fetchedYears(k); return l.length ? l.map(y => y + u).join("・") : "組み込みの表"; };
    const head = I.fetchedAt ? `${I.fetchedAt.slice(0, 10).replaceAll("-", "/")} に取得した公式の資料を使っています` : "まだ取得していないので、アプリに組み込んだ表と料率で計算しています";
    return `📄 ${head}。標準報酬月額の表・健康保険料率（協会けんぽ）: ${ys("insurance", "年度")} ／ 源泉徴収税額表（国税庁）: ${ys("withholding", "年分")} ／ 賞与の算出率（国税庁）: ${ys("bonus", "年分")} ／ 雇用保険料率（厚生労働省）: ${ys("employment", "年度")}<br>
      年に 1 回、自動で取ります（保険の表と料率は 4月、税額表は翌年分を 12月）。 <button class="b" id="payNow">今すぐ取得</button>${(I.errors || []).length ? `<br><span class="neg">⚠️ 読めなかった資料は前の値か組み込みの値のまま: ${I.errors.map(esc).join("／")}</span>` : ""}`;
  };
  // 表は見るだけ。行を押すと、その明細の画面が開く。足し引きが合うように並べる（総支給 ＋ 手当・立替 − 社会保険 − 税金 ＋ 年末調整 ＝ 手取り）
  //   スマホでは列をまとめる（支給 − 社会保険 − 税金 ＝ 手取り。税金には年末調整を含める）。pc・mob はそれぞれの幅だけに出す列
  const thisYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, yi = years.indexOf(V.salYear);
  const need = `<span class="need">要入力</span>`, amt = v => yen(v || "");
  const cols = (c, unknown) => [["pc", amt(c.gross)], ["pc", amt(c.commute + c.reimburse)], ["mob", amt(c.gross + c.commute + c.reimburse)], ["", amt(c.social)],
    ["pc", amt(c.incomeTax)], ["pc", unknown ? need : amt(c.residentTax)], ["pc", amt(c.yearEnd)], ["mob", unknown ? need : amt(c.incomeTax + c.residentTax - c.yearEnd)], ["net", yen(c.net)]]
    .map(([cls, v]) => `<td class="amt ${cls}">${v}</td>`).join("");
  const slipRow = (r, k) => { const c = cs[k], st = stateOf(r, c), m = ymLabel(r.ym), tag = `<span class="st ${st === ACTUAL ? "done" : ""}">${esc(st)}</span>`;
    return `<tr class="edit ${r.ym === thisYm ? "now" : ""}" data-id="${esc(r.id)}"><td class="t nm"><button class="nmb" data-id="${esc(r.id)}" title="押すと、内訳を見たり直したりできます" aria-label="${esc(m)}の${esc(r.kind)}（${esc(st)}）の内訳を開く">${esc(m)}${r.kind === BONUS ? ` <b class="bo">賞与</b>` : ""}</button><span class="mob">${tag}</span></td>${cols(c, c.residentUnknown)}<td class="t pc">${tag}</td></tr>`; };
  const sums = Object.fromEntries(["gross", "commute", "reimburse", "social", "incomeTax", "residentTax", "yearEnd", "net"].map(k => [k, tot(k)]));
  const unknown = cs.filter(c => c.residentUnknown).length;
  $("#view").innerHTML = `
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
      <button class="b" id="toOverview">収支表に手取りを反映</button></h2>
    ${unknown ? `<p class="hint"><span class="need">要入力</span> の月（${unknown} 件）は、住民税が分からないので 0 円として手取りを出しています。行を押して、給与明細の額を入れてください。</p>` : ""}
    ${rows.length ? `<div class="scroll ovbox"><table id="salt" class="frames boxed">
      <thead><tr><th class="t nm">月</th><th class="pc">総支給</th><th class="pc">手当・立替</th><th class="mob">支給</th><th>社会保険</th><th class="pc">所得税</th><th class="pc">住民税</th><th class="pc">年末調整</th><th class="mob">税金</th><th>手取り</th><th class="t pc">状態</th></tr></thead>
      <tbody>${rows.map(slipRow).join("")}
      <tr class="sum"><td class="t nm">合計</td>${cols(sums)}<td class="pc"></td></tr>
      </tbody></table></div>
    <p class="hint">行を押すと、保険料と税金の内訳を見たり、直したりできます。<span class="mob">支給は通勤手当・立替費込み、税金は所得税＋住民税です（12月は年末調整も足し引きします）。</span></p>`
    : `<p>${V.salYear}年の給与明細はまだありません。<b>「＋ 給与を追加」</b>を押して、総支給を入れてください。保険料と税金は自動で計算します。</p>`}
  </div>
  <details class="fold" data-fold="salary-chart"><summary>📊 ${V.salYear}年の月別の内訳</summary><div class="body">
    <p class="hint">棒を押すと、その明細が開きます <span class="legend"><span><i style="background:var(--pos)"></i>手取り</span><span><i style="background:var(--out)"></i>社会保険</span><span><i style="background:var(--neg)"></i>税金</span></span></p>
    <div class="chart">${rows.map((r, i) => { const c = cs[i], h = v => `${Math.max(0, v) / max * 85}%`; return `<div class="col" data-id="${esc(r.id)}" title="${esc(r.ym)} ${esc(r.kind)}: 手取り ${yen(c.net)} / 社保 ${yen(c.social)} / 税 ${yen(c.incomeTax + c.residentTax)}">
      <div class="vl">${(c.net / 10000).toFixed(1)}万</div>
      <div class="stack" style="height:100%;justify-content:flex-start"><div style="height:${h(c.net)};background:var(--pos)"></div><div style="height:${h(c.social)};background:var(--out)"></div><div style="height:${h(c.incomeTax + c.residentTax)};background:var(--neg)"></div></div>
      <div class="lb">${ymLabel(r.ym)}${r.kind === BONUS ? "賞" : ""}</div></div>`; }).join("")}</div>
  </div></details>
  <details class="fold" data-fold="salary-help"><summary>💡 数字の見かた</summary><div class="body">
    <p class="note" style="margin:0">入力するのは月・種別・総支給・通勤手当・立替費だけです。立替費は、給与と一緒に振り込まれる経費の精算です。保険料と税金の計算には入れず、手取りにだけ足します。標準報酬・健康保険・厚生年金・雇用保険・子ども・子育て支援金・所得税・住民税・年末調整は自動で計算します。円未満は切り捨てます。
      実際の給与明細と違うときは、行を押して「✎ 控除の額を直す」で直せます。「↺ 自動計算に戻す」で実績の額を消し、「✓ この額で確定」で今の計算値を実績として固定します。「実績／見込み」は見分けるための印で、選び直しても額は変わりません（↺ で見込み、✓ で実績に変わります）。「⧉ 翌月へコピー」は、総支給・通勤手当・立替費を写した翌月の明細を作ります（控除は自動計算になります）。<br>
      標準報酬月額は 4〜6月の給与の平均で決めて 10月支給分から 1 年使います（昇給などで途中から変わる随時改定は計算できないので、「✎ 控除の額を直す」で標準報酬月額を直してください）。住民税は前年の所得から「税金」タブで計算した額で、6月が初月、7月〜翌5月が月額です。前の年の所得が分からないときは入力欄になるので、給与明細や決定通知書の額を入れてください（7月以降の 1 か月に入れると、同じ年度のほかの月にも入ります。6月だけは別に入れます）。12月の年末調整は税金タブの計算値（＋還付／−徴収）を使い、手取りに足します。</p>
  </div></details>
  <details class="fold" data-fold="salary-settings"><summary>⚙️ 計算の設定（料率・扶養）</summary><div class="body">
    <p class="hint">${rm.slice(0, 4)}年${Number(rm.slice(5))}月支給分に使う料率（本人負担）。入力欄になっていない数字は自動で入り、支給月に合わせて変わります</p>
    <div class="scroll"><table class="setting">
      ${insuranceRows(S, q)}
      <tr><td class="t">扶養親族等の数</td><td>${dep.locked ? fixedCell("salary|settings|dependents", String(dep.n), "税金タブの家族の入力から数えた人数") : rcell("salary|settings|dependents", S.dependents)}</td><td class="t hint">源泉徴収税額表（甲欄）の列。税金タブの ${rm.slice(0, 4)}年の配偶者・扶養・障害者などから数える${dep.locked ? "" : "（家族の入力が無いので、ここに入れた人数を使用中）"}</td></tr>
    </table></div>
    <p class="hint" id="payInfo">${tableInfo()}</p>
  </div></details>`;
  $("#payNow").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "取得中…";
    try { await app.rates.refresh(); app.setStatus((app.rates.info.payroll?.errors || []).length ? "読めなかった資料があります（前の値か組み込みの値で計算します）" : "給与の計算に使う表と料率を取得しました"); }
    catch (err) { app.setStatus("表と料率を取れませんでした: " + err.message); }
    app.whenIdle(() => {});
  };
  const goYear = y => { V.salYear = y; app.render(); };
  $("#salYear").onchange = e => goYear(Number(e.target.value));
  $("#salPrev").onclick = () => goYear(years[yi - 1]);
  $("#salNext").onclick = () => goYear(years[yi + 1]);
  // 足したら、そのまま総支給を入れられるように開く
  $("#addMonth").onclick = () => { V.salYear = Svc.addSalaryMonth(V.salYear); openPayslip(SL.rows.at(-1), { isNew: true }); };
  $("#addBonus").onclick = () => { Svc.addBonus(V.salYear); openPayslip(SL.rows.at(-1), { isNew: true }); };
  $("#toOverview").onclick = reflectToOverview;
  const open = e => { const t = e.target.closest("[data-id]"), r = t && SL.rows.find(r => r.id === t.dataset.id); if (r) openPayslip(r, { focus: e.target.closest(".need") ? "residentTax" : "" }); };
  $("#salt") && ($("#salt").onclick = open);
  $(".chart").onclick = open;
}
// 給与の手取りを収支概要の「給与」（給料日）・「ボーナス」（固定費最終引き落とし日）に書き込む
function reflectToOverview(){
  const O = app.store.doc.overview, Svc = app.services;
  const diffs = Svc.planNetPayReflection();
  if (!diffs.length) { alert(`収支表（${O.year}年）はすでに給与タブと同じです。`); return; }
  const lines = diffs.slice(0, 12).map(([n, d, v]) => `${n} ${dLabel(slotDate(O, d))}: ${yen(currentValue(O, n, d)) || "空"} → ${yen(v)}`).join("\n");
  if (!confirm(`収支表（${O.year}年）の ${diffs.length} か所を書き換えます。\n\n${lines}${diffs.length > 12 ? "\n…" : ""}`)) return;
  Svc.applyNetPayReflection(diffs);
}
