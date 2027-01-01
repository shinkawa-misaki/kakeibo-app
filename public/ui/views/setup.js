// 初期設定: 家計簿を使い始めるときに決めることを、1 段ずつ並べた画面。⚙️ からいつでも開ける
import { app, viewState as V } from "../app.js";
import { $, yen, esc, yesterday, today } from "../format.js";
import { cell } from "../cells.js";
import { rowAssetSelect, bindRowAssets } from "../parts/rowAsset.js";
import { startTour } from "../parts/tour.js";
import { KINDS, kindOf, fixedKind } from "../../domain/ledger/assets.js";
import { SETUP_NEEDS } from "../../domain/ledger/setupCheck.js";
import { gripButton, bindDragRows } from "../parts/dragRows.js";
import { groupSelect } from "../parts/groupSelect.js";
import { bindAssetDelete } from "../parts/assetDelete.js";
import { placeSelects, bindPlace } from "../parts/municipality.js";
import { usualDay } from "../../domain/ledger/cashflow.js";
import { ALREADY_COUNTED } from "../../domain/ledger/transaction.js";
import { PATTERNS, planOf } from "../../domain/ledger/budget.js";
import { HOUSEHOLDS } from "../../domain/ledger/nationalAverage.js";
import { residentSettingIndex } from "../../domain/tax/residentTax.js";
import { ratesFor } from "../../domain/payroll/payrollTables.js";
import { insuranceRows } from "../parts/insurance.js";

const DAY_KEYS = [["payday", "paydays", "給料日"], ["lastDebit", "lastDebits", "固定費最終引き落とし日"]];
const dayOptions = v => Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}" ${d === v ? "selected" : ""}>${d === 31 ? "月末" : d + "日"}</option>`).join("");

// 各段: 名前・進む前にそろえること（SETUP_NEEDS の鍵）・中身（HTML）・操作のつなぎ込み
const STEPS = [
  { icon: "🏦", name: "資産", need: "assets",
    html: D => { const as = D.assets || []; return `<p>お金の置き場所と、その残高を入れます。<b>現金と銀行口座は、1 件ずつ必ず登録してください。</b></p>
      <div class="row" style="margin-bottom:14px">${Object.entries(KINDS).map(([k, n]) => `<button class="b" data-asset-kind="${k}">＋ ${n}</button>`).join("")}</div>
      ${as.length ? `<div class="scroll"><table class="frames boxed" id="suAs"><thead><tr><th class="t">名前と種類</th><th>残高</th><th></th></tr></thead><tbody>${
        as.map((a, i) => `<tr><td class="t">${cell(`assets|${i}|name`, a.name, "w", "資産の名前")} ${fixedKind(as, a) ? `<span class="kind" data-kind-fixed="${kindOf(a)}">${KINDS[kindOf(a)]}</span>` : `<select class="c" data-kind="${i}" aria-label="${esc(a.name)} の種類">${Object.entries(KINDS).map(([k, n]) => `<option value="${k}" ${k === kindOf(a) ? "selected" : ""}>${n}</option>`).join("")}</select>`}</td><td>${cell(`assets|${i}|balance`, a.balance)}<br><span class="hint">${a.asOf ? `${Number(a.asOf.slice(5, 7))}/${Number(a.asOf.slice(8))} の終わり` : "明細を入れる前"}</span></td>
          <td><button class="x" data-asdel="${i}" title="削除" aria-label="${esc(a.name)} を削除">✕</button></td></tr>`).join("")}</tbody></table></div>` : ""}
      <p class="hint">この日より後の明細で、残高が増減します。クレジットカードは、まだ引き落とされていない額をマイナスで入れてください（例: -30000）。2 件以上あると、明細で振替を使えます。残高の日付は、明細タブで変えられます。</p>`; },
    bind: () => { const S = app.services; bindAssetDelete();
      $("#view").querySelectorAll("[data-asset-kind]").forEach(b => b.onclick = () => S.addAsset(yesterday(), KINDS[b.dataset.assetKind], b.dataset.assetKind));
      $("#view").querySelectorAll("[data-kind]").forEach(s => s.onchange = () => { if (!S.setAssetKind(s.dataset.kind, s.value)) { app.render(); app.setStatus("現金と銀行口座は、1 件ずつ必ず要ります"); } }); } },

  { icon: "📅", name: "月の区切り", need: "days",
    html: D => `<p>家計簿の 1 か月は、給料日から始まり、固定費最終引き落とし日で終わります。</p>
      <div class="row">${DAY_KEYS.map(([k, , n]) => `<label>${n} <select class="f" data-day="${k}">${dayOptions(usualDay(D.overview, k))}</select></label>`).join("")}</div>
      <p class="hint">すべての月に効きます。月ごとに違う日は、収支タブで変えられます。</p>`,
    bind: D => $("#view").querySelectorAll("[data-day]").forEach(s => s.onchange = () => {
      const [k, each, n] = DAY_KEYS.find(([k]) => k === s.dataset.day);
      if (Object.keys(D.overview[each] || {}).length && !confirm(`月ごとに決めた${n}も消して、すべての月をそろえますか？\n金額は変わりません。`)) return app.render();
      app.services.setAllDays(k, Number(s.value));
    }) },

  { icon: "🏠", name: "収入と支出", need: "overview",
    html: D => { const O = D.overview, del = (k, r) => `<td><button class="x" data-del="${k}" data-id="${esc(r.id)}" title="削除" aria-label="${esc(r.name)} を削除">✕</button></td>`;
      return `<p>収支タブに並べる項目です。収入の入る先と支出の支払い元は、登録した資産から選びます。毎月の予算が決まっている支出は、予算も入れておけます。</p><div class="grid2">
      <div><h2>収入 <span class="sp"></span><button class="b" id="suIn">＋ 収入</button></h2><div class="scroll"><table class="frames boxed" id="suInT"><thead><tr><th class="t">項目</th><th class="t">入る先</th><th></th></tr></thead><tbody>${
        O.incomes.map((r, i) => `<tr><td class="t">${gripButton("in", i, r.name)}${cell(`overview|incomes|${i}|name`, r.name, "w", "収入の項目名")}</td><td class="t">${rowAssetSelect("in", r, "入る先")}</td>${del("in", r)}</tr>`).join("")}</tbody></table></div>
        <p class="hint">「給与」「ボーナス」には、給与タブの手取りを入れられます。名前を変えると、手取りを反映するときに同じ名前の行が新しくできます。</p></div>
      <div><h2>支出 <span class="sp"></span><button class="b" id="suEx">＋ 支出</button></h2><div class="scroll"><table class="frames boxed" id="suExT"><thead><tr><th class="t">分類</th><th class="t">小分類</th><th class="t">支払い元</th><th>予算</th><th></th></tr></thead><tbody>${
        O.expenses.map((r, i) => `<tr><td class="t" data-l="分類">${gripButton("ex", i, [r.group, r.name].filter(Boolean).join(" "))}${groupSelect(`overview|expenses|${i}|group`, r.group, "支出の分類")}</td><td class="t" data-l="小分類">${cell(`overview|expenses|${i}|name`, r.name, "w", `${r.group || ""} の小分類`)}</td><td class="t" data-l="支払い元">${rowAssetSelect("ex", r, "支払い元")}</td><td data-l="予算">${cell(`overview|expenses|${i}|budget`, r.budget)}</td>${del("ex", r)}</tr>`).join("")}</tbody></table></div></div></div>`; },
    bind: D => { const S = app.services, O = D.overview; bindRowAssets();
      $("#suIn").onclick = () => S.addIncome(); $("#suEx").onclick = () => S.addExpense();
      $("#view").querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
        const r = (b.dataset.del === "in" ? O.incomes : O.expenses).find(x => x.id === b.dataset.id), n = Object.values(r.values).filter(v => Number(v)).length;
        if (!n || confirm(`「${r.name}」には金額が ${n} か所入っています。金額ごと削除しますか？`)) S.removeOverviewRow(b.dataset.del, r);
      });
      bindDragRows($("#suInT"), (k, from, to) => S.moveOverviewRow(k, from, to), app.setStatus);
      bindDragRows($("#suExT"), (k, from, to) => S.moveOverviewRow(k, from, to), app.setStatus); } },

  { icon: "🏷️", name: "ラベル", need: "labels",
    html: D => `<p>明細を分けるラベルです。予算の実績も、ラベルごとに数えます。</p>
      <div class="chips" id="suLabels">${D.labels.map((l, i) => `<span class="chip">${esc(l)}${l === ALREADY_COUNTED ? `<span class="hint">　収支タブに入れてある支払い</span>　` : `<button class="x" data-label-del="${i}" title="削除" aria-label="${esc(l)} を削除">✕</button>`}</span>`).join("")}</div>
      <form class="row" id="suLabel"><input class="f" name="label" placeholder="新しいラベル" aria-label="新しいラベル" autocomplete="off"><button class="b p">追加</button></form>`,
    bind: D => { const S = app.services;
      $("#suLabel").onsubmit = e => { e.preventDefault(); const l = e.target.label.value.trim(); if (!l) return;
        if (!S.addLabel(l)) return app.setStatus(`「${l}」はもうあります`);
        setTimeout(() => { const i = $("#suLabel [name=label]"); if (i) { i.value = ""; i.focus(); } }); };
      $("#suLabels").onclick = e => { const b = e.target.closest("[data-label-del]"); if (!b) return;
        const l = D.labels[b.dataset.labelDel], n = S.removeLabel(l); if (n) app.setStatus(`「${l}」は明細 ${n} 件で使っているので、消しませんでした`); }; } },

  { icon: "🐷", name: "予算", need: "budget",
    html: D => { const B = D.budget; return `<p>世帯を選ぶと、直していない予算が全国平均の額になります。次に、使う予算を選んでください。</p>
      <div class="row" style="margin-bottom:14px"><label>世帯 <select class="f" id="suHouse">${Object.entries(HOUSEHOLDS).map(([k, n]) => `<option value="${k}" ${k === (B.household || "all") ? "selected" : ""}>${n}</option>`).join("")}</select></label></div>
      <div class="row" style="margin-bottom:14px">${Object.entries(PATTERNS).map(([k, n]) => `<button class="choice ${k === B.pattern ? "on" : ""}" data-pattern="${k}" aria-pressed="${k === B.pattern}">${n}<br><b>月 ${yen(B.items.reduce((a, it) => a + planOf(it, k), 0))}</b></button>`).join("")}</div>
      ${B.items.length ? `<div class="scroll"><table class="frames boxed" id="suBt"><thead><tr><th class="t">項目</th><th>通常の予算</th></tr></thead><tbody>${B.items.map((it, i) => `<tr><td class="t">${gripButton("b", i, it.name)}${esc(it.name)}</td><td>${cell(`budget|items|${i}|normal`, it.normal)}</td></tr>`).join("")}</tbody></table></div>
      <p class="hint">節約・超節約は、通常の予算から自動で計算します。項目の追加や細かい調整は、予算タブでできます。</p>` : `<button class="b" id="suAvg">全国平均の項目を入れる</button>`}`; },
    bind: () => { const S = app.services;
      $("#suHouse").onchange = e => S.setBudgetHousehold(e.target.value);
      $("#suAvg") && ($("#suAvg").onclick = () => S.fillAverageBudget());
      $("#view").querySelectorAll("[data-pattern]").forEach(b => b.onclick = () => S.setBudgetPattern(b.dataset.pattern));
      bindDragRows($("#suBt"), (_, from, to) => S.moveBudgetItem(from, to), app.setStatus); } },

  { icon: "🩺", name: "社会保険", need: "insurance",
    html: D => { const S = D.salary.settings, ym = today().slice(0, 7);
      return `<p>給与から引かれる健康保険・厚生年金・雇用保険の料率を決めます。給与タブの保険料の計算に使います。</p>
      <div class="scroll"><table class="setting" id="suIns">${insuranceRows(S, ratesFor(S, ym), true)}</table></div>
      <p class="hint">入力欄になっていない数字は、公表されている料率から自動で入ります。あとから給与タブの「⚙️ 計算の設定」でも変えられます。</p>`; },
    bind: () => {} },

  { icon: "🏛️", name: "住民税", need: "resident",
    html: D => { const y = new Date().getFullYear(), rs = D.tax.resident[residentSettingIndex(D.tax.resident, y)];
      return `<p>${y}年1月1日に住民票があった自治体を選ぶと、住民税の税率と均等割が入ります。</p><div class="row">${placeSelects(rs)}</div>
      ${rs.city ? `<p class="hint">市民税 ${esc(rs.cityRate)}%・県民税 ${esc(rs.prefRate)}%、均等割 ${yen(rs.flatCity)} ＋ ${yen(rs.flatPref)}</p>` : ""}`; },
    bind: D => { const y = new Date().getFullYear(); bindPlace(residentSettingIndex(D.tax.resident, y), y); } },
];

export function renderSetup(){
  const D = app.store.doc, first = !!D.setup;
  // 最初に開いたとき（初期設定）: 今の段だけを見せ、「戻る」「次へ」で 1 段ずつ動く。最低限のことがそろっていない最初の段より先へは進めない
  //   「あとで設定する」も出さない
  // ⚙️ から開いたとき（設定）: 段の名前を並べ、どの段へも飛べる。足りないことは知らせるだけで、止めない。「閉じる」で戻る
  const gaps = STEPS.map(s => SETUP_NEEDS[s.need](D)), stop = gaps.findIndex(Boolean), reach = stop < 0 ? STEPS.length - 1 : stop;
  if (first && V.setup > reach) V.setup = reach; // 前の段を直して足りなくなったら、その段へ戻す
  const at = V.setup, step = STEPS[at], last = at === STEPS.length - 1, need = gaps[at], stuck = first && !!need;
  const go = n => { V.setup = n; app.render(); scrollTo(0, 0); };
  // 最初の初期設定を終えたら、続けて使い方の案内を出す
  const close = () => { V.setup = null; app.services.finishSetup(); app.render(); scrollTo(0, 0); if (first) startTour(); };
  $("#view").innerHTML = `
  <div class="card"><h2>${first ? `⚙️ 初期設定 <span class="hint">${at + 1} / ${STEPS.length}</span>` : "⚙️ 設定"}<span class="sp"></span>${first ? "" : `<button class="b" id="suSkip">閉じる</button>`}</h2>
    ${first && app.device ? `<p class="hint">ほかの端末で使っている家計簿があるなら、右上の 🔄 からつなぐと、設定も一緒に届きます。</p>` : ""}
    ${first ? `<h3 class="step-now" id="suStep">${step.icon} ${step.name}</h3>`
      : `<div class="steps">${STEPS.map((s, i) => `<button class="b ${i === at ? "on" : ""}" data-step="${i}" ${i === at ? `aria-current="step"` : ""}>${s.icon} ${s.name}</button>`).join("")}</div>`}
    ${step.html(D)}
    ${need ? `<p class="neg" id="suNeed">${esc(need)}</p>` : ""}
    <div class="row" style="justify-content:space-between;margin-top:18px">${at ? `<button class="b" id="suBack">戻る</button>` : "<span></span>"}<button class="b p" id="suNext" ${stuck ? "disabled" : ""}>${last ? (first ? "はじめる" : "終わる") : "次へ"}</button></div>
  </div>`;
  step.bind(D);
  $("#view").querySelectorAll("[data-step]").forEach(b => b.onclick = () => go(Number(b.dataset.step)));
  $("#suBack") && ($("#suBack").onclick = () => go(at - 1));
  $("#suNext").onclick = () => last ? close() : go(at + 1);
  $("#suSkip") && ($("#suSkip").onclick = () => close());
}
