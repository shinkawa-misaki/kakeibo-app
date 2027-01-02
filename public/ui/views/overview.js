// 収支概要タブ: 選んだ月（給料日〜固定費最終引き落とし日）の収入・支出の表と、1 年分の月の収支差
import { app, viewState as V } from "../app.js";
import { $, yen, sgn, esc, dLabel } from "../format.js";
import { cell } from "../cells.js";
import { isPhone } from "../parts/phone.js";
import { overviewTableHtml, bindOverviewTable } from "../parts/overviewTable.js";
import { rowAssetSelect } from "../parts/rowAsset.js";
import { groupOptions } from "../parts/groupSelect.js";
import { gripButton, bindDragRows } from "../parts/dragRows.js";
import { firstStepsCard, bindFirstSteps } from "../parts/firstSteps.js";
import { startTour } from "../parts/tour.js";
import { summarizeCashflow, currentPeriod, currentPeriodMonth, periodOf, usualDay, dayFor, expenseGroups } from "../../domain/ledger/cashflow.js";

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
  const phone = isPhone(); // PC の表は parts/overviewTable.js（セルに直接入力する）
  // スマホの表は見るだけ（名前 | 予算 | 給料日 | 固定費最終引き落とし日 | 合計）。行を押すと、その行を直す画面が開く
  //   支出は分類ごとの見出し行（小計と「＋」）の下に小分類を並べる
  const total = r => slots.reduce((a, d) => a + (Number(r.values[d]) || 0), 0);
  const amt = v => yen(v || "");
  const heads = (tag, first, budget = "") => `<${tag} class="t nm">${first}</${tag}><${tag} class="bud">${budget}</${tag}>`
    + days.map(([d], k) => `<${tag} class="cur">${dLabel(d)}<small>${k ? `<span class="pc">固定費最終</span>引き落とし日` : "給料日"}</small></${tag}>`).join("") + `<${tag} class="tot">合計</${tag}>`;
  const cols = (vals, tot) => vals.map(v => `<td class="amt">${v}</td>`).join("") + `<td class="tot">${tot}</td>`;
  const nameBtn = (kind, r, label) => `<button class="nmb" data-edit="${kind}" data-id="${esc(r.id)}" title="押すと、金額や名前を直せます" aria-label="「${esc(label)}」を直す">${esc(r.name || "（名前なし）")}</button>`;
  const incomeRow = r => { const i = idx(O.incomes, r);
    return `<tr class="in edit" data-edit="in" data-id="${esc(r.id)}"><td class="t nm">${gripButton("in", i, r.name)}${nameBtn("in", r, r.name)}</td><td class="bud"></td>
      ${cols(slots.map(d => amt(r.values[d])), amt(total(r)))}</tr>`; };
  // 支出のつまみの番号（di）は画面の並びの番号（分類をまたいで動かすと、落とした先の分類に入る）
  let di = 0;
  const expenseRow = r => { const label = [r.group, r.name].filter(Boolean).join(" ");
    return `<tr class="ex edit" data-edit="ex" data-id="${esc(r.id)}"><td class="t nm">${gripButton("ex", di++, label)}${nameBtn("ex", r, label)}</td>
      <td class="bud">${amt(r.budget)}</td>${cols(slots.map(d => amt(r.values[d])), amt(total(r)))}</tr>`; };
  const sum = (rows, f) => rows.reduce((a, r) => a + f(r), 0);
  const groupRow = ({ group, rows }, gi) => `<tr class="grp"><td class="t nm">${gripButton("grp", gi, `分類 ${group || "分類なし"}`)}<button class="gname" data-group="${esc(group)}" title="押すと、この分類の小分類をまとめて別のラベルへ移せます" aria-label="分類「${esc(group || "分類なし")}」をまとめて移す">${esc(group || "分類なし")}</button>
        <button class="b add" data-add-group="${esc(group)}" title="「${esc(group || "分類なし")}」に小分類を足します" aria-label="「${esc(group || "分類なし")}」に小分類を足す">＋</button></td>
      <td class="bud">${amt(sum(rows, r => Number(r.budget) || 0))}</td>
      ${cols(slots.map(d => amt(sum(rows, r => Number(r.values[d]) || 0))), amt(sum(rows, total)))}</tr>
    ${rows.map(expenseRow).join("")}`;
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
    ${phone ? `<div class="scroll ovbox"><table id="ovt" class="frames">
      <colgroup><col class="c-nm"><col class="c-bud"><col class="c-amt"><col class="c-amt"><col class="c-tot"></colgroup>
      <thead><tr>${heads("th", "項目")}</tr></thead>
      <tbody>
      ${O.incomes.map(incomeRow).join("")}
      <tr class="sum top end"><td class="t nm">収入合計</td><td class="bud"></td>${cols(per.map(p => amt(p.inc)), amt(cm.inc))}</tr>
      <tr class="gap label"><td colspan="5"><span class="ovlabel">支出</span></td></tr>
      <tr class="colhead start">${heads("td", "分類・小分類", "予算")}</tr>
      ${expenseGroups(O.expenses).map(groupRow).join("")}
      <tr class="sum top end"><td class="t nm">支出合計</td><td class="bud">${yen(C.budgetExp)}</td>${cols(per.map(p => amt(p.exp)), amt(cm.exp))}</tr>
      </tbody></table></div>
    <p class="hint">行を押すと、金額・名前・予算・口座を直せます。金額には 1200+800 のような式も入れられます。左の ⠿ をつまむと並べ替えられます。</p>` : overviewTableHtml({ O, C, cm, per, days })}
  </div>
  <details class="fold" data-fold="ov-year"><summary>📊 ${O.year}年の月別の収支差</summary><div class="body">
    <p class="hint">${O.year}年の収支差 <b class="${sgn(yearInc - yearExp)}">${yen(yearInc - yearExp)}</b>（収入 ${yen(yearInc)} ／ 支出 ${yen(yearExp)}）。棒を押すとその月を選びます
      <span class="legend"><span><i style="background:var(--pos)"></i>プラス</span><span><i style="background:var(--neg)"></i>マイナス</span></span></p>
    <div class="chart">${C.months.map(m => `<div class="col ${cur === m.m ? "sel" : ""}" data-m="${m.m}" title="${m.m}月: 収入 ${yen(m.inc)} / 支出 ${yen(m.exp)}">
      <div class="vl">${m.inc || m.exp ? yen(m.diff) : ""}</div>
      <div class="bv" style="height:${Math.abs(m.diff)/max*80}%;background:var(--${m.diff < 0 ? "neg" : "pos"});"></div>
      <div class="lb">${m.m}月</div></div>`).join("")}</div>
  </div></details>`;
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
  bindFirstSteps(startTour);
  $("#copyPrev").onclick = () => {
    const n = S.prevMonthCopies(ym);
    if (!n) { alert(`${prevName}の金額のうち、${cur}月の空いている欄にコピーできるものがありません。\n${cur}月にもう入っている金額は、上書きしません。`); return; }
    if (confirm(`${prevName}の金額を${cur}月にコピーしますか？\n空いている ${n} 欄に入れます。${cur}月にもう入っている金額はそのままです。`)) S.copyPrevMonth(ym);
  };
  if (!phone) return bindOverviewTable();
  const rowOf = (kind, id) => (kind === "in" ? O.incomes : O.expenses).find(r => r.id === id);
  $("#addIn").onclick = () => openRow("in", S.addIncome(), days, slots);
  $("#addEx").onclick = () => openRow("ex", S.addExpense(""), days, slots);
  // つまみは 3 種類: 収入の行（in）・支出の小分類（ex。分類をまたげる）・分類の見出し（grp。小分類ごと動く）
  bindDragRows($("#ovt"), (kind, from, to) => kind === "grp" ? S.moveExpenseGroup(from, to) : kind === "ex" ? S.moveGroupedExpense(from, to) : S.moveOverviewRow(kind, from, to), app.setStatus);
  $("#ovt").onclick = e => {
    if (e.target.closest(".grip")) return;
    const a = e.target.closest("[data-add-group]"); if (a) return openRow("ex", S.addExpense(a.dataset.addGroup), days, slots);
    const g = e.target.closest(".gname");
    if (g) return openGroup(g.dataset.group);
    const t = e.target.closest("[data-edit]"), r = t && rowOf(t.dataset.edit, t.dataset.id);
    if (r) openRow(t.dataset.edit, r, days, slots);
  };
}

// 1 行を直す画面。欄を変えるとすぐ家計簿に書く（表の欄と同じく data-path で、式も使える）。分類は選び直すと、その分類の最後へ移す
function openRow(kind, r, days, slots, again = false) {
  const D = app.store.doc, S = app.services, O = D.overview, list = kind === "in" ? O.incomes : O.expenses, i = list.indexOf(r);
  if (i < 0) return;
  const at = `overview|${kind === "in" ? "incomes" : "expenses"}|${i}`, hasAssets = !!D.assets?.length;
  const field = (label, html, wide = false) => `<label class="${wide ? "wide" : ""}"><span>${label}</span>${html}</label>`;
  const f = $("#dlgForm"), dlg = $("#dlg");
  f.innerHTML = `<h3 style="margin-top:0">${kind === "in" ? "収入" : "支出"}の項目</h3>
    <div class="ovedit">
      ${kind === "in" ? field("項目名", cell(`${at}|name`, r.name, "w", "収入の項目名"), true)
        : field("分類（ラベルから選ぶ）", `<select class="c" data-set-group aria-label="分類">${groupOptions(r.group)}</select>`) + field("小分類", cell(`${at}|name`, r.name, "w", "小分類"))
}
      ${kind === "ex" ? field("予算（毎月）", cell(`${at}|budget`, r.budget, "", "予算")) : ""}
      ${field(kind === "in" ? "入る先" : "支払い元", hasAssets ? rowAssetSelect(kind, r, kind === "in" ? "入る先" : "支払い元")
        : kind === "in" ? cell(`${at}|account`, r.account, "w", "入る先") : `<span class="hint">資産を足すと選べます</span>`)}
      <h4 class="wide">${O.year}年${V.ovMonth}月の金額</h4>
      ${slots.map((d, k) => field(`${dLabel(days[k][0])} ${k ? "引き落とし日" : "給料日"}`, cell(`${at}|values|${d}`, r.values[d], "", `${dLabel(d)} の金額`))).join("")}
    </div>
    <div class="row" style="margin-top:16px"><button class="b" type="button" id="ovDel">🗑 この行を削除</button><span class="sp"></span><button class="b p" value="ok">閉じる</button></div>`;
  f.querySelectorAll("[data-row-asset]").forEach(s => s.onchange = () => { if (s.value !== "*") S.setRowAsset(r, s.value); });
  $("#ovDel").onclick = () => { if (confirm(`「${r.name}」の行を削除しますか？`)) { dlg.close(); S.removeOverviewRow(kind, r); } };
  // 分類を選び直すと行の位置が変わる（data-path の番号も変わる）ので、画面ごと描き直す
  f.querySelector("[data-set-group]")?.addEventListener("change", e => {
    S.setExpenseGroup(r, e.target.value);
    setTimeout(() => { if (dlg.open && list.includes(r)) { openRow(kind, r, days, slots, true); f.querySelector("[data-set-group]")?.focus(); } });
  });
  // 欄を変えたら、その欄だけを書いた値（式は計算した値と式の印）で描き直す。main.js が書き込んだあとに動くよう、後から積む
  //   画面ごと作り直すと、押している途中の「閉じる」「削除」が差し替わって、押したことにならない
  f.onchange = e => {
    const t = e.target; if (!t.matches?.("input.c[data-path]")) return;
    setTimeout(() => {
      if (!dlg.open || !list.includes(r) || !t.isConnected) return;
      const p = t.dataset.path, v = p.split("|").reduce((o, k) => o?.[k], app.store.doc), focused = document.activeElement === t;
      const box = document.createElement("div"); box.innerHTML = cell(p, v, t.classList.contains("w") ? "w" : "", t.getAttribute("aria-label") || "");
      t.replaceWith(box.firstElementChild);
      if (focused) f.querySelector(`[data-path="${CSS.escape(p)}"]`)?.focus();
    });
  };
  if (again) return;
  // 閉じたら、この画面の受け口を外し（同じ枠を使うほかの画面の中身を書き換えないように）、開いた行にフォーカスを戻す（表の描き直しのあとに）
  dlg.onclose = () => {
    dlg.onclose = null; f.onchange = null;
    setTimeout(() => document.querySelector(`#ovt .nmb[data-edit="${kind}"][data-id="${CSS.escape(r.id)}"]`)?.focus());
  };
  dlg.showModal();
  // 足したばかりの行は名前から、ほかは 1 つ目の金額から入れられるようにする
  f.querySelector(`[data-path="${CSS.escape(`${at}|${/^新しい/.test(r.name) ? "name" : `values|${slots[0]}`}`)}"]`)?.select();
}

// 分類の見出しを押したときの画面: この分類の小分類を、まとめて別のラベルへ移す
function openGroup(group) {
  const S = app.services, f = $("#dlgForm"), dlg = $("#dlg");
  f.innerHTML = `<h3 style="margin-top:0">分類「${esc(group || "分類なし")}」</h3>
    <div class="ovedit"><label class="wide"><span>この分類の小分類を、まとめて移すラベル</span><select class="c" id="ovGroupTo" aria-label="移すラベル">${groupOptions(group)}</select></label></div>
    <div class="row" style="margin-top:16px"><span class="sp"></span><button class="b" value="cancel">キャンセル</button><button class="b p" value="ok">移す</button></div>`;
  dlg.returnValue = "";
  dlg.onclose = () => { if (dlg.returnValue === "ok") S.renameExpenseGroup(group, $("#ovGroupTo").value); };
  f.onchange = null;
  dlg.showModal();
}
