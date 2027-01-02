// 予算タブのスマホの表: 項目と 3 つのパターンを、見るだけの表で見せる。行を押すと、その項目を直す画面が開く。PC の表は views/budget.js
import { app } from "../app.js";
import { $, yen, esc } from "../format.js";
import { cell, acell } from "../cells.js";
import { gripButton } from "./dragRows.js";
import { openRowDialog, field } from "../dialogs/rowDialog.js";
import { derivedPlan, PATTERNS as PAT } from "../../domain/ledger/budget.js";
import { averageOf } from "../../domain/ledger/nationalAverage.js";

// 自動で計算した額は薄く出す
const plan = (it, k) => k === "normal" || it[k] != null ? yen(it[k]) : `<span class="muted">${yen(derivedPlan(it, k))}</span>`;
export const budgetPhoneTable = (B, sumP) => `<div class="scroll ovbox"><table id="bp" class="frames boxed vt">
      <thead><tr><th class="t">項目</th>${Object.values(PAT).map(n => `<th>${n}</th>`).join("")}</tr></thead>
      <tbody>${B.items.map((it, i) => `<tr class="edit" data-i="${i}"><td class="t nm">${gripButton("b", i, it.name)}<button class="nmb" title="押すと、この項目を直せます" aria-label="「${esc(it.name || "名前なし")}」を直す">${esc(it.name || "（名前なし）")}</button></td>${Object.keys(PAT).map(k => `<td class="amt">${plan(it, k)}</td>`).join("")}</tr>`).join("")}
      <tr class="sum"><td class="t">合計</td>${Object.keys(PAT).map(k => `<td class="amt">${yen(sumP(k))}</td>`).join("")}</tr>
      <tr><td class="t muted">通常との差</td>${Object.keys(PAT).map(k => `<td class="amt muted">${k === "normal" ? "" : yen(sumP("normal") - sumP(k))}</td>`).join("")}</tr>
      </tbody></table></div>`;

export function openBudgetItem(it, isNew = false) {
  const S = app.services, B = app.store.doc.budget, at = () => B.items.indexOf(it);
  openRowDialog({
    title: "予算の項目", alive: () => at() >= 0, focus: isNew ? '[data-path$="|name"]' : "", back: () => document.querySelector(`#bp tr[data-i="${at()}"] .nmb`),
    body: () => { const p = k => `budget|items|${at()}|${k}`, avg = averageOf(B, it);
      return field("項目", cell(p("name"), it.name, "w", "予算の項目名")) + field(PAT.normal, cell(p("normal"), it.normal, "", PAT.normal))
        + field(PAT.saving, acell(p("saving"), it.saving, derivedPlan(it, "saving"))) + field(PAT.super, acell(p("super"), it.super, derivedPlan(it, "super")))
        + `<p class="hint wide" data-out="note">節約・超節約は、空のままなら「通常」から計算します（薄い数字）。${avg === null ? "" : `全国平均は ${yen(avg)} です。`}</p>`; },
    remove: () => confirm(`「${it.name}」を削除しますか？`) && (S.removeBudgetItem(at()), true),
  });
}
export const bindBudgetPhone = () => {
  $("#bp").onclick = e => { if (e.target.closest(".grip")) return; const tr = e.target.closest("tr[data-i]"); if (tr) openBudgetItem(app.store.doc.budget.items[tr.dataset.i]); };
};
