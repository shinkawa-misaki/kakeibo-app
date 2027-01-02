// 給与明細 1 件の画面: 支給・控除・手取りを見て、直す・確定する・翌月へコピーする・前後の明細へ移る
//   欄を変えるとすぐ家計簿に書く（表の欄と同じく data-path で、式も使える）
import { app, viewState as V } from "../app.js";
import { $, yen, esc } from "../format.js";
import { cell, acell, payCell } from "../cells.js";
import { computeAll } from "../../domain/payroll/payrollYear.js";
import { hasActual, ACTUAL, PLAN, BONUS } from "../../domain/payroll/payslip.js";
import { addMonths } from "../../domain/shared/calendar.js";

export const ymName = ym => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5))}月`;
// 実績か見込みか。前にメモとして書いた文字があれば、それを出す
export const stateOf = (r, c) => r.note || (hasActual(r, c) ? ACTUAL : PLAN);
// 年月の順（同じ月は給与、賞与の順）
export const sortSlips = rows => rows.slice().sort((a, b) => a.ym.localeCompare(b.ym) || (a.kind === BONUS) - (b.kind === BONUS));

// 欄と数字の部分。数字だけが変わったときに入れ替えずに書き直せるよう、計算で変わる文字には data-out を付ける
export function payslipBody(r, ed) {
  const D = app.store.doc, R = computeAll(D), c = R.rows[r.id], at = `salary|rows|${D.salary.rows.indexOf(r)}`, p = k => `${at}|${k}`;
  const field = (label, html, wide = "") => `<label class="${wide}"><span>${label}</span>${html}</label>`;
  const now = stateOf(r, c), states = [ACTUAL, PLAN, ...([ACTUAL, PLAN].includes(now) ? [] : [now])];
  const line = (label, html, cls = "") => `<label class="ln ${cls}"><span>${label}</span><span class="val">${html}</span></label>`;
  const out = (key, v) => `<span data-out="${key}">${v}</span>`;
  const auto = (label, k, hint = "") => line(label, payCell(p(k), r[k], c[k], ed)) + (hint && `<p class="hint" data-out="${k}Hint">${hint}</p>`);
  const ye = R.tax[Number(r.ym.slice(0, 4))]?.yearEnd;
  return `<div class="slnet"><span>手取り</span><b data-out="net">${yen(c.net)}</b></div>
    <div class="ovedit">
      ${field("年月", `<input class="c w" type="month" data-path="${p("ym")}" value="${esc(r.ym)}" aria-label="年月">`)}
      ${field("種別", `<select class="c" data-slip-kind aria-label="種別"><option ${r.kind === BONUS ? "" : "selected"}>給与</option><option ${r.kind === BONUS ? "selected" : ""}>賞与</option></select>`)}
      ${field("総支給", cell(p("gross"), r.gross, "", "総支給"))}
      ${field("通勤手当", cell(p("commute"), r.commute || null, "", "通勤手当"))}
      ${field("立替費（経費の精算）", cell(p("reimburse"), r.reimburse || null, "", "立替費"))}
      ${field("実績／見込み", `<select class="c" data-path="${p("note")}" aria-label="実績か見込みか">${states.map(o => `<option ${o === now ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`)}
    </div>
    <div class="slip">
      <h4>社会保険</h4>
      ${auto("健康保険", "health")}${auto("厚生年金", "pension")}${auto("雇用保険", "employ")}${auto("子ども・子育て支援金", "child")}
      ${line("社会保険の合計", out("social", yen(c.social)), "sum")}
      ${auto(r.kind === BONUS ? "計算のもとにした額（標準賞与額）" : "計算のもとにした額（標準報酬月額）", "std").replace('class="ln ', 'class="ln sub ')}
      <h4>税金</h4>
      ${auto("所得税", "incomeTax", r.kind === BONUS ? `算出率 ${c.bonusSpecial ? "なし（月額表で計算）" : c.bonusRate + "%"}${r.incomeTax != null && c.bonusTaxCalc !== c.incomeTax ? `・計算では ${yen(c.bonusTaxCalc)}` : ""}` : "")}
      ${r.kind === BONUS ? "" : c.residentInput ? line("住民税", acell(p("residentTax"), r.residentTax, c.residentUnknown ? "入力" : c.residentTax))
        + `<p class="hint">前の年の所得から計算できないので、給与明細の額を入れてください。${r.ym.endsWith("-06") ? "6月の額は、この月だけに使います" : "同じ年度（6月〜翌5月）のほかの月にも入ります。6月だけは別に入れます"}</p>` : auto("住民税", "residentTax")}
      ${r.kind !== BONUS && r.ym.endsWith("-12") ? auto("年末調整（＋還付／−徴収）", "yearEnd", r.yearEnd != null && ye != null && ye !== r.yearEnd ? `税金タブの計算では ${yen(ye)}` : "") : ""}
    </div>`;
}

// r の明細を開く。isNew は足したばかりの行（総支給から入れられるようにする）、focus は初めに選ぶ欄の名前
export function openPayslip(r, { isNew = false, focus = "" } = {}) {
  const S = app.services, f = $("#dlgForm"), dlg = $("#dlg"), all = () => app.store.doc.salary.rows;
  if (!all().includes(r)) return;
  let ed = false;
  f.innerHTML = `<div class="slhead"><button class="b ic" type="button" id="slPrev" title="前の明細" aria-label="前の明細">‹</button>
      <h3 id="slTitle" tabindex="-1" autofocus></h3><button class="b ic" type="button" id="slNext" title="次の明細" aria-label="次の明細">›</button></div>
    <div id="slBody"></div>
    <p class="hint" id="slMsg" role="status"></p>
    <div class="row slact"><button class="b" type="button" id="slEdit">✎ 控除の額を直す</button><button class="b" type="button" id="slFix" title="今の計算値を、実績として固定します">✓ この額で確定</button><button class="b" type="button" id="slAuto" title="実績の額を消して、自動計算に戻します">↺ 自動計算に戻す</button>
      <button class="b" type="button" id="slCopy" title="総支給・通勤手当・立替費を写した、翌月の明細を作ります">⧉ 翌月へコピー</button><button class="b" type="button" id="slDel">🗑 削除</button></div>
    <div class="row slclose"><span class="sp"></span><button class="b p" value="ok">閉じる</button></div>`;
  const box = $("#slBody"), msg = t => { $("#slMsg").textContent = t; };
  const order = () => sortSlips(all()), near = d => order()[order().indexOf(r) + d];
  // 描き直す。欄の並びが同じなら、要素を入れ替えずに値だけを書き直す（押している途中のボタンや、選んだばかりの欄を無くさないように）
  const shape = el => [...el.querySelectorAll("[data-path],[data-slip-kind],[data-out]")];
  const same = (a, b) => a.length === b.length && a.every((e, i) => e.tagName === b[i].tagName && e.dataset.path === b[i].dataset.path && e.dataset.out === b[i].dataset.out);
  const draw = () => {
    const next = document.createElement("div"); next.innerHTML = payslipBody(r, ed);
    const a = shape(box), b = shape(next), on = document.activeElement;
    if (a.length && same(a, b)) a.forEach((e, i) => {
      const n = b[i];
      if (e.dataset.out || e.tagName === "SPAN") { e.innerHTML = n.innerHTML; e.title = n.title; return; }
      if (e === on && e.tagName === "INPUT") return; // 書いている欄は、そのまま
      if (e.tagName === "INPUT") { e.defaultValue = n.defaultValue; e.placeholder = n.placeholder; e.title = n.title; if (n.dataset.formula) e.dataset.formula = n.dataset.formula; else delete e.dataset.formula; }
      e.value = n.value;
    });
    else {
      const p = box.contains(on) ? on.dataset.path ? `[data-path="${CSS.escape(on.dataset.path)}"]` : "[data-slip-kind]" : "";
      box.replaceChildren(...next.childNodes); if (p) box.querySelector(p)?.focus();
    }
    const c = computeAll(app.store.doc).rows[r.id], actual = hasActual(r, c);
    $("#slTitle").textContent = `${ymName(r.ym)}の${r.kind}`;
    $("#slPrev").disabled = !near(-1); $("#slNext").disabled = !near(1);
    $("#slEdit").textContent = ed ? "控除を直し終える" : "✎ 控除の額を直す"; $("#slEdit").setAttribute("aria-pressed", ed);
    $("#slFix").hidden = actual; $("#slAuto").hidden = !actual;
  };
  const go = (to, text = "") => { r = to; ed = false; draw(); msg(text); dlg.scrollTop = 0; };
  const at = () => all().indexOf(r);

  $("#slPrev").onclick = () => { const n = near(-1); if (n) go(n); };
  $("#slNext").onclick = () => { const n = near(1); if (n) go(n); };
  $("#slEdit").onclick = () => { ed = !ed; draw(); msg(ed ? "給与明細を見て、違う額だけを書き直してください。消すと自動計算に戻ります" : ""); };
  $("#slFix").onclick = () => { S.confirmPayslip(at()); ed = false; draw(); $("#slAuto").focus(); msg("今の計算値を、実績として固定しました"); };
  $("#slAuto").onclick = () => {
    if (!confirm(`${ymName(r.ym)}の${r.kind}の、実績の額（標準報酬・保険料・税金）を消して、自動計算に戻しますか？\n総支給・通勤手当・立替費は残ります。`)) return;
    S.clearPayslip(at()); ed = false; draw(); $("#slFix").focus(); msg("自動計算に戻しました");
  };
  $("#slCopy").onclick = () => {
    const n = S.copyPayslip(at()), name = `${ymName(addMonths(r.ym, 1))}の${r.kind}`;
    if (n) go(n, `${name}を作りました`); else msg(`${name}はもうあるので、作りませんでした`);
  };
  $("#slDel").onclick = () => { if (confirm(`${ymName(r.ym)}の${r.kind}を削除しますか？`)) { const i = at(); dlg.close(); S.removePayslip(i); } };
  // 欄の変更。data-path の欄は main.js が家計簿に書くので、そのあとに動くよう後から積む
  f.onchange = e => {
    const t = e.target;
    if (t.type === "month") { // 空の年月の行は、どの年にも出なくなるので受け付けない
      e.stopPropagation();
      if (t.value) S.edit(t.dataset.path, t.value, true); else { t.value = r.ym; msg("年月は空にできません"); }
    }
    if (t.matches("[data-slip-kind]")) S.setPayslipKind(at(), t.value);
    const raw = t.value, text = !t.matches("input.c[data-path]:not(.w)");
    setTimeout(() => {
      if (!dlg.open) return;
      if (!all().includes(r)) { dlg.close(); return; }
      if (!text) { const v = t.dataset.path.split("|").reduce((o, k) => o?.[k], app.store.doc); msg(raw.trim() && v == null ? `「${raw}」は計算できません` : ""); }
      draw();
    });
  };
  // 閉じたら受け口を外し、最後に見ていた明細の年を表に出して、その行にフォーカスを戻す
  dlg.onclose = () => {
    dlg.onclose = null; f.onchange = null;
    const y = Number(r.ym.slice(0, 4)); if (all().includes(r) && V.salYear !== y) { V.salYear = y; app.render(); }
    setTimeout(() => document.querySelector(`#salt .nmb[data-id="${CSS.escape(r.id)}"]`)?.focus());
  };
  draw();
  dlg.showModal(); dlg.scrollTop = 0;
  const first = isNew ? "gross" : focus; if (first) box.querySelector(`input[data-path$="|${first}"]`)?.select();
}
