// 給与タブ: 給与明細（実績＋見込み）、社会保険・税金の自動計算、収支概要への手取りの反映
import { app, viewState } from "../app.js";
import { slotDate } from "../../domain/ledger/cashflow.js";
import { $, yen, esc, dLabel, ymLabel } from "../format.js";
import { cell, rcell, fixedCell, payCell } from "../cells.js";
import { computeAll } from "../../domain/payroll/payrollYear.js";
import { hasActual, ACTUAL, PLAN } from "../../domain/payroll/payslip.js";
import { ratesFor, dependentsFor, fetchedYears, KYOKAI, HEALTH_KINDS, CARE_KINDS, EMPLOY_KINDS } from "../../domain/payroll/payrollTables.js";
import { PREF_NAMES } from "../../domain/tax/municipalities.js";
import { addMonths } from "../../domain/shared/calendar.js";
import { currentValue } from "../../domain/payroll/netPayReflection.js";

// 実績か見込みかの選択。前にメモとして書いた文字があれば、消えないようにそれも選択肢に残す
function noteSelect(path, r){
  const now = r.note || (hasActual(r) ? ACTUAL : PLAN), opts = [ACTUAL, PLAN, ...([ACTUAL, PLAN].includes(now) ? [] : [now])];
  return `<select class="c" data-path="${path}" aria-label="${esc(r.ym)} ${esc(r.kind)} 実績か見込みか">${opts.map(o => `<option ${o === now ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
}
export function renderSalary(){
  const D = app.store.doc, Svc = app.services, V = viewState, SL = D.salary, R = computeAll(D);
  const years = [...new Set(SL.rows.map(r => Number(r.ym.slice(0, 4))))].sort();
  if (!years.length) years.push(new Date().getFullYear()); // まだ明細が無いときは今年
  if (!V.salYear || !years.includes(V.salYear)) V.salYear = years.includes(new Date().getFullYear()) ? new Date().getFullYear() : years.at(-1);
  const rows = SL.rows.filter(r => r.ym.startsWith(V.salYear + "-")).sort((a, b) => a.ym.localeCompare(b.ym) || (a.kind === "賞与") - (b.kind === "賞与"));
  const cs = rows.map(r => R.rows[r.id]);
  const tot = k => cs.reduce((a, c) => a + (Number(c[k]) || 0), 0);
  const max = Math.max(1, ...cs.map(c => c.gross + c.commute + c.reimburse));
  const S = SL.settings;
  // 設定に見せる料率: 今年なら今月、ほかの年なら 12月の支給分
  const now = new Date(), rm = V.salYear === now.getFullYear() ? `${V.salYear}-${String(now.getMonth() + 1).padStart(2, "0")}` : `${V.salYear}-12`;
  const q = ratesFor(S, rm), dep = dependentsFor(S, D.tax.years[V.salYear], V.salYear, tot("gross")), kyokai = S.healthKind === KYOKAI;
  const rate = k => q.auto[k] ? fixedCell(`salary|settings|${k}`, String(q[k]), "公式の資料から自動で入れた値") : rcell(`salary|settings|${k}`, S[k]);
  const pick = (k, opts, none) => `<select class="c" data-path="salary|settings|${k}">${opts.map(o => `<option value="${o}" ${(S[k] || "") === o ? "selected" : ""}>${o || none}</option>`).join("")}</select>`;
  // 使っている表と料率、取った日
  const tableInfo = () => {
    const I = app.rates.info.payroll || {}, ys = (k, u) => { const l = fetchedYears(k); return l.length ? l.map(y => y + u).join("・") : "組み込みの表"; };
    const head = I.fetchedAt ? `${I.fetchedAt.slice(0, 10).replaceAll("-", "/")} に取得した公式の資料を使っています` : "まだ取得していないので、アプリに組み込んだ表と料率で計算しています";
    return `📄 ${head}。標準報酬月額の表・健康保険料率（協会けんぽ）: ${ys("insurance", "年度")} ／ 源泉徴収税額表（国税庁）: ${ys("withholding", "年分")} ／ 賞与の算出率（国税庁）: ${ys("bonus", "年分")} ／ 雇用保険料率（厚生労働省）: ${ys("employment", "年度")}<br>
      年に 1 回、自動で取ります（保険の表と料率は 4月、税額表は翌年分を 12月）。 <button class="b" id="payNow">今すぐ取得</button>${(I.errors || []).length ? `<br><span class="neg">⚠️ 読めなかった資料は前の値か組み込みの値のまま: ${I.errors.map(esc).join("／")}</span>` : ""}`;
  };
  $("#view").innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="l">${V.salYear}年 総支給（賞与込み）</div><div class="v">${yen(tot("gross"))}</div></div>
    <div class="kpi"><div class="l">${V.salYear}年 手取り</div><div class="v pos">${yen(tot("net"))}</div></div>
    <div class="kpi"><div class="l">社会保険料</div><div class="v">${yen(tot("social"))}</div></div>
    <div class="kpi"><div class="l">所得税＋住民税</div><div class="v">${yen(tot("incomeTax") + tot("residentTax"))}</div></div>
  </div>
  <div class="card">
    <h2>月別の内訳 <span class="sp"></span><span class="legend"><span><i style="background:var(--pos)"></i>手取り</span><span><i style="background:var(--out)"></i>社会保険</span><span><i style="background:var(--neg)"></i>税金</span></span></h2>
    <div class="chart">${rows.map((r, i) => { const c = cs[i], h = v => `${Math.max(0, v) / max * 85}%`; return `<div class="col" title="${esc(r.ym)} ${esc(r.kind)}: 手取り ${yen(c.net)} / 社保 ${yen(c.social)} / 税 ${yen(c.incomeTax + c.residentTax)}">
      <div class="vl">${(c.net / 10000).toFixed(1)}万</div>
      <div class="stack" style="height:100%;justify-content:flex-start"><div style="height:${h(c.net)};background:var(--pos)"></div><div style="height:${h(c.social)};background:var(--out)"></div><div style="height:${h(c.incomeTax + c.residentTax)};background:var(--neg)"></div></div>
      <div class="lb">${ymLabel(r.ym)}${r.kind === "賞与" ? "賞" : ""}</div></div>`; }).join("")}</div>
  </div>
  <div class="card">
    <h2>給与明細
      <select class="f" id="salYear" aria-label="表示する年">${years.map(y => `<option ${y === V.salYear ? "selected" : ""}>${y}</option>`).join("")}</select>
      <span class="sp"></span>
      <button class="b" id="addMonth">＋ 月</button><button class="b" id="addBonus">＋ 賞与</button>
      <button class="b" id="toOverview">収支概要に手取りを反映</button></h2>
    <div class="scroll" style="max-height:65vh"><table id="salt" class="frames boxed">
      <thead><tr><th class="t sticky">月</th><th class="t">種別</th><th>総支給</th><th>通勤手当</th><th title="立て替えた経費の精算。保険料と税金はかからず、手取りにだけ足す">立替費</th><th>標準報酬</th><th>健康保険</th><th>厚生年金</th><th>雇用保険</th><th>子ども・子育て<br>支援金</th><th>社保計</th><th>所得税</th><th>住民税</th><th title="12月の給与で精算（＋還付／−徴収）">年末調整</th><th>手取り</th><th class="t">実績／見込み</th><th></th></tr></thead>
      <tbody>${rows.map((r, k) => { const i = SL.rows.indexOf(r), c = cs[k], p = f => `salary|rows|${i}|${f}`, ed = V.editSlip === r.id; return `<tr>
        <td class="t sticky"><input class="c w" style="width:110px" type="month" data-path="${p("ym")}" value="${esc(r.ym)}" aria-label="${esc(r.ym)} ${esc(r.kind)} の年月"></td>
        <td class="t"><select class="f" data-kind="${i}" aria-label="${esc(r.ym)} の種別"><option ${r.kind === "給与" ? "selected" : ""}>給与</option><option ${r.kind === "賞与" ? "selected" : ""}>賞与</option></select></td>
        <td>${cell(p("gross"), r.gross)}</td><td>${cell(p("commute"), r.commute || null)}</td><td>${cell(p("reimburse"), r.reimburse || null)}</td>
        <td>${payCell(p("std"), r.std, c.std, ed)}</td><td>${payCell(p("health"), r.health, c.health, ed)}</td>
        <td>${payCell(p("pension"), r.pension, c.pension, ed)}</td><td>${payCell(p("employ"), r.employ, c.employ, ed)}</td>
        <td>${payCell(p("child"), r.child, c.child, ed)}</td>
        <td>${yen(c.social)}</td>
        <td>${payCell(p("incomeTax"), r.incomeTax, c.incomeTax, ed)}${r.kind === "賞与" ? `<div class="hint" title="前月の給与（社会保険料控除後）で算出率の表を引いた値">${c.bonusSpecial ? "月額表で計算" : c.bonusRate + "%"}${r.incomeTax != null && c.bonusTaxCalc !== c.incomeTax ? `・計算 ${yen(c.bonusTaxCalc)}` : ""}</div>` : ""}</td>
        <td>${payCell(p("residentTax"), r.residentTax, c.residentUnknown ? "?" : c.residentTax, ed)}</td>
        <td>${r.kind === "給与" && r.ym.endsWith("-12") ? payCell(p("yearEnd"), r.yearEnd, c.yearEnd, ed) + (r.yearEnd != null && R.tax[V.salYear] && R.tax[V.salYear].yearEnd !== r.yearEnd ? `<div class="hint" title="税金タブの計算値">計算 ${yen(R.tax[V.salYear].yearEnd)}</div>` : "") : ""}</td>
        <td><b>${yen(c.net)}</b></td>
        <td class="t">${noteSelect(p("note"), r)}</td>
        <td><button class="x" data-edit="${i}" title="${ed ? "直すのを終える" : "給与明細を見て、控除の実績の額を直す"}" aria-pressed="${ed}">${ed ? "終了" : "✎"}</button>${hasActual(r) ? `<button class="x" data-auto="${i}" title="実績の額を消して、自動計算に戻す">↺</button>` : `<button class="x" data-fix="${i}" title="自動計算の値を確定（実績として固定）">✓</button>`}<button class="x" data-copy="${i}" title="この行をコピーして、翌月の行を作る">コピー</button><button class="x" data-del="${i}" title="削除">✕</button></td></tr>`; }).join("")}
      <tr class="sum"><td class="t sticky">合計</td><td></td><td>${yen(tot("gross"))}</td><td>${yen(tot("commute"))}</td><td>${yen(tot("reimburse"))}</td><td></td><td>${yen(tot("health"))}</td><td>${yen(tot("pension"))}</td><td>${yen(tot("employ"))}</td><td>${yen(tot("child"))}</td><td>${yen(tot("social"))}</td><td>${yen(tot("incomeTax"))}</td><td>${yen(tot("residentTax"))}</td><td>${yen(tot("yearEnd"))}</td><td>${yen(tot("net"))}</td><td></td><td></td></tr>
      </tbody></table></div>
  </div>
  <details class="fold" data-fold="salary-help"><summary>💡 数字の見かた</summary><div class="body">
    <p class="note" style="margin:0">入力するのは月・種別・総支給・通勤手当・立替費だけです。立替費は、給与と一緒に振り込まれる経費の精算です。保険料と税金の計算には入れず、手取りにだけ足します。標準報酬・健康保険・厚生年金・雇用保険・子ども・子育て支援金・所得税・住民税・年末調整は自動で計算します（↺ のある行には、実績として入っている額があります）。円未満は切り捨てます。
      実際の給与明細と違うときは、その行の ✎ を押すと額を直せます。↺ で自動計算に戻り、✓ で今の計算値を実績として固定します。「実績／見込み」は見分けるための印で、選び直しても額は変わりません（↺ で見込み、✓ で実績に変わります）。「コピー」は、総支給・通勤手当・立替費を写した翌月の行を作ります（控除は自動計算になります）。<br>
      標準報酬月額は 4〜6月の給与の平均で決めて 10月支給分から 1 年使います（昇給などで途中から変わる随時改定は計算できないので、✎ で標準報酬を直してください）。住民税は前年の所得から「税金」タブで計算した額で、6月が初月、7月〜翌5月が月額です。12月の年末調整は税金タブの計算値（＋還付／−徴収）を使い、手取りに足します。</p>
  </div></details>
  <details class="fold" data-fold="salary-settings"><summary>⚙️ 計算の設定（料率・扶養）</summary><div class="body">
    <p class="hint">${rm.slice(0, 4)}年${Number(rm.slice(5))}月支給分に使う料率（本人負担）。入力欄になっていない数字は自動で入り、支給月に合わせて変わります</p>
    <div class="scroll"><table class="setting">
      <tr><td class="t">健康保険</td><td class="t">${pick("healthKind", HEALTH_KINDS, "健康保険組合・共済など")}</td><td class="t hint">${kyokai ? `${pick("healthPref", ["", ...PREF_NAMES], "都道府県を選ぶ")} 勤め先の支部の都道府県（保険証・資格情報の「全国健康保険協会 ○○支部」）` : "協会けんぽなら、選ぶと料率が自動で入る"}</td></tr>
      ${kyokai ? `<tr><td class="t">介護保険</td><td class="t">${pick("care", CARE_KINDS, "対象外（40歳未満・65歳以上）")}</td><td class="t hint">40〜64歳は健康保険料に足される</td></tr>` : ""}
      <tr><td class="t">健康保険料率 %</td><td>${rate("healthRate")}</td><td class="t hint">${q.auto.healthRate ? "協会けんぽの保険料額表から" : `組合ごとに違い、まとめて公表されていないので手入力。子ども・子育て支援金は含めない（明細の「健保＋支援金」の料率から支援金率を引いた値）。介護保険（40歳〜）があれば足す`}</td></tr>
      <tr><td class="t">厚生年金保険料率 %</td><td>${rate("pensionRate")}</td><td class="t hint">18.3% の半分</td></tr>
      <tr><td class="t">雇用保険料率 %</td><td>${rate("employRate")}</td><td class="t hint">${pick("employKind", EMPLOY_KINDS, "一般の事業")} 総支給＋通勤手当にかける</td></tr>
      <tr><td class="t">子ども・子育て支援金率 %</td><td>${rate("childRate")}</td><td class="t hint">2026年5月支給分から</td></tr>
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
  $("#salYear").onchange = e => { V.salYear = Number(e.target.value); app.render(); };
  $("#addMonth").onclick = () => { V.salYear = Svc.addSalaryMonth(V.salYear); };
  $("#addBonus").onclick = () => Svc.addBonus(V.salYear);
  $("#toOverview").onclick = reflectToOverview;
  $("#salt").onchange = e => {
    const k = e.target.closest("[data-kind]"); if (k) Svc.setPayslipKind(k.dataset.kind, k.value);
    if (e.target.type === "month") { e.stopPropagation(); if (e.target.value) Svc.edit(e.target.dataset.path, e.target.value, true); else { app.render(); app.setStatus("年月は空にできません"); } } // 空の年月の行は、どの年にも出なくなる
  };
  $("#salt").onclick = e => {
    const f = e.target.closest("[data-fix]"), d = e.target.closest("[data-del]");
    const ed = e.target.closest("[data-edit]"), au = e.target.closest("[data-auto]");
    if (f) Svc.confirmPayslip(f.dataset.fix);
    const cp = e.target.closest("[data-copy]");
    if (cp) {
      const r = SL.rows[cp.dataset.copy], n = Svc.copyPayslip(cp.dataset.copy), name = ym => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5))}月`;
      if (n) { V.salYear = Number(n.ym.slice(0, 4)); app.setStatus(`${name(n.ym)}の${n.kind}を作りました`); }
      else app.setStatus(`${name(addMonths(r.ym, 1))}の${r.kind}はもうあるので、作りませんでした`);
    }
    if (ed) { const id = SL.rows[ed.dataset.edit].id; V.editSlip = V.editSlip === id ? null : id; app.render(); }
    if (au) { const r = SL.rows[au.dataset.auto]; if (confirm(`${r.ym} ${r.kind} の実績の額（標準報酬・保険料・税金）を消して、自動計算に戻しますか？\n総支給・通勤手当・立替費は残ります。`)) Svc.clearPayslip(au.dataset.auto); }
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
