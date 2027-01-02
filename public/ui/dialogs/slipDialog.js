// 税金タブのダイアログ: 給与所得の源泉徴収票（PDF）を読み取り、確かめてから税金タブの入力に入れる
import { app, viewState } from "../app.js";
import { $, yen, esc } from "../format.js";
import { readPdf, PdfPasswordError } from "../../infrastructure/pdfText.js";
import { readSlip, slipToInputs, sameInput } from "../../domain/tax/withholdingSlip.js";
import { computeAll } from "../../domain/payroll/payrollYear.js";

const LABELS = { salary: "給与収入（支払金額）", social: "社会保険料", withheld: "源泉徴収された所得税", lifeGeneral: "生命保険料（一般・新）", lifeKaigo: "介護医療保険料", lifePension: "個人年金保険料（新）",
  quake: "地震保険料（控除額）", spouse: "配偶者", spouseIncome: "配偶者の合計所得", depGeneral: "扶養 16〜18・23〜69歳", depSpecific: "扶養 19〜22歳", depElderly: "扶養 70歳以上", depParent: "扶養 70歳以上の同居の親",
  single: "寡婦・ひとり親", student: "勤労学生", disability: "障害者控除（本人）", relative: "特定親族特別控除（所得税の額）", otherDed: "その他の所得控除" };
const COUNTS = ["depGeneral", "depSpecific", "depElderly", "depParent"];

export function openSlip(){
  const S = app.services, dlg = $("#dlg"), f = $("#dlgForm"), now = new Date().getFullYear();
  dlg.classList.add("wide");
  f.innerHTML = `<h3 style="margin-top:0">源泉徴収票（PDF）を取り込む</h3>
    <p class="hint">会社や給与ソフトから受け取った「給与所得の源泉徴収票」の PDF を選んでください。読み取った額を確かめてから、税金タブに入れます。PDF はこの端末の中だけで読み、保存も送信もしません。紙をスキャンしただけの PDF（文字の入っていないもの）は読めません。</p>
    <label class="drop" id="slipDrop"><input type="file" id="slipFile" accept=".pdf,application/pdf"><span id="slipName" class="hint">ここに PDF をドラッグ</span></label>
    <div id="slipPass" class="row" hidden><label>PDF のパスワード <input class="f" type="password" id="slipPw" autocomplete="off"></label><button class="b" type="button" id="slipOpen">開く</button></div>
    <div id="slipPrev"></div>
    <p id="slipWhy" class="neg" role="alert" style="margin:8px 0 0;text-align:right"></p>
    <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="b" value="cancel">キャンセル</button><button class="b p off" id="slipGo" value="ok">税金タブに入れる</button></div>`;
  let buf = null, slip = null, year = null, rows = [], turn = 0;
  // 入れられるものが無い間は、ボタンを薄くする。押したときは、入れられない理由を出す
  const ready = () => { $("#slipGo").classList.toggle("off", !rows.some(r => r.on)); $("#slipWhy").textContent = ""; };
  const why = () => {
    if (!$("#slipPass").hidden) return "PDF のパスワードを入れて「開く」を押してください";
    if (!buf) return "先に、源泉徴収票の PDF を選んでください";
    if (!slip) return "まだ読み取れていません。上の表示を確かめてください";
    if (!year) return "何年分かを選んでください";
    if (rows.some(r => !r.locked && !r.same)) return "入れる項目にチェックを付けてください";
    const diff = rows.filter(r => r.locked && !r.same && r.k !== "withheld").map(r => LABELS[r.k]);
    return diff.length ? `入れる項目がありません。${diff.join("・")}は、給与タブの${year}年の明細の合計を使っています。票の額に合わせるときは、給与タブの明細を直してください` : "入れる項目がありません。もう同じ値が入っているか、給与タブの明細から自動で入っています";
  };
  const bad = t => { slip = null; rows = []; ready(); $("#slipPrev").innerHTML = t ? `<p class="hint neg">${esc(t)}</p>` : ""; };
  const show = (k, v) => v === undefined || v === null || v === "" ? "—" : COUNTS.includes(k) ? `${v}人` : typeof v === "number" ? yen(v) : esc(String(v));

  // 読み取った値と今の入力を並べる。給与タブから自動で入る欄は、見比べるだけ
  const plan = () => {
    const D = app.store.doc, cur = D.tax.years[year] || {}, from = computeAll(D).inputs[year]?.from || {};
    rows = Object.entries(slipToInputs(slip, cur)).map(([k, v]) => {
      if (k === "social" && from.social?.add && typeof v === "number") v = Math.max(0, v - (from.social.auto ?? 0)); // 給与から引かれた分は、税金タブで自動で足す
      const locked = !!from[k]?.locked && from[k].auto !== null, before = locked ? from[k].auto : cur[k], same = sameInput(before, v);
      const erases = (v === "" || v === 0) && !same; // 入っている値を空にすることになるもの・足し合わせが要るものは、選ばれるまで変えない
      return { k, v, before, locked, same, on: !locked && !same && !erases };
    });
    // 前は特定親族特別控除を「その他の所得控除」に入れていた。同じ額が入っていれば、そこからは消す（両方に入ると二重に控除される）
    const rel = rows.find(r => r.k === "relative");
    if (rel && !rel.same && Number(cur.otherDed) > rel.v) rel.inOther = true; // ほかの控除と合わせて入れていたときは、自動では分けられない
    if (rel && !rel.same && Number(cur.otherDed) === rel.v) rows.push({ k: "otherDed", v: "", before: cur.otherDed, locked: false, same: false, on: rel.on, moved: true });
  };
  const note = r => {
    const t = r.locked ? (r.k === "withheld" ? "給与タブの合計（年末調整の前）を使用中" : r.same ? "給与タブと同じ" : "給与タブの合計を使用中。違うときは給与タブで直す") : r.same ? "" : r.k === "single" && slip.single === "ひとり親" ? "母か父かは票に無いので、入れたあとで確かめてください" : r.moved ? "前に入れた特定親族特別控除の額。特定親族特別控除の欄に入れるときは、ここから消します" : r.inOther ? "「その他の所得控除」に特定親族特別控除の額を含めていたら、入れたあとでその分を引いてください" : "";
    return t ? `<div class="hint">${t}</div>` : "";
  };
  const draw = () => {
    const chosen = Object.fromEntries(rows.filter(r => r.on).map(r => [r.k, r.v]));
    // 入れたあとの計算が、源泉徴収票の税額と合うかを確かめる（年末調整をしていない票には控除後の金額が無い）
    let check = "";
    if (year && slip.income && slip.withheld !== null) {
      const D = structuredClone(app.store.doc); D.tax.years[year] = {...D.tax.years[year], ...chosen};
      const t = computeAll(D).tax[year];
      if (t) check = t.incomeTax === slip.withheld ? `<p class="hint">✅ このアプリの計算した所得税（年税額）も ${yen(t.incomeTax)} 円で、源泉徴収票と一致します</p>`
        : `<p class="hint">このアプリの計算した所得税（年税額）は ${yen(t.incomeTax)} 円、源泉徴収票は ${yen(slip.withheld)} 円です。給与の額の違い・住宅ローン控除・旧制度の保険料・定額減税などがあると、合わないことがあります</p>`;
    }
    const years = Array.from({ length: 12 }, (_, i) => now + 1 - i);
    $("#slipPrev").innerHTML = `<p><label>何年分 <select class="f" id="slipYear">${slip.year ? "" : `<option value="">選ぶ</option>`}${[...new Set([...years, ...(year ? [year] : [])])].sort((a, b) => b - a).map(v => `<option value="${v}" ${v === year ? "selected" : ""}>${v}年（${v >= 2019 ? "R" + (v - 2018) : "H" + (v - 1988)}）</option>`).join("")}</select></label>
      ${slip.year ? "" : `<span class="hint neg">年を読めませんでした。選んでください</span>`}</p>
      ${slip.warnings.length ? `<p class="hint neg">⚠️ ${slip.warnings.map(esc).join("<br>⚠️ ")}</p>` : ""}
      ${year ? `<div class="scroll" style="max-height:44vh"><table id="slipT"><thead><tr><th></th><th class="t">項目</th><th>今の値</th><th>源泉徴収票</th></tr></thead><tbody>${rows.map((r, i) => `<tr>
        <td><input type="checkbox" data-i="${i}" aria-label="${esc(LABELS[r.k])}を入れる" ${r.on ? "checked" : ""} ${r.locked || r.same || r.moved ? "disabled" : ""}></td>
<td class="t">${LABELS[r.k]}${note(r)}</td><td>${show(r.k, r.before)}</td><td><b>${show(r.k, r.v)}</b></td></tr>`).join("")}</tbody></table></div>${rows.every(r => r.locked || r.same) ? `<p class="hint">入れ直す項目はありません（今の値と同じか、給与タブから自動で入っています）</p>` : ""}` : ""}${check}`;
    ready();
  };
  const read = async password => {
    const me = ++turn; bad(""); $("#slipPrev").innerHTML = `<p class="hint">読み取り中…</p>`;
    try {
      const got = readSlip(await readPdf(buf.slice(0), password));
      if (me !== turn) return;
      $("#slipPass").hidden = true; slip = got; year = slip.year; if (year) plan(); draw();
    } catch (e) {
      if (me !== turn) return;
      if (e instanceof PdfPasswordError) { $("#slipPass").hidden = false; $("#slipPw").focus(); }
      bad(e instanceof PdfPasswordError ? `${e.message}。パスワードを入れてください` : `読み取れませんでした: ${e.message}`);
    }
  };
  const load = async file => {
    if (!file) return;
    $("#slipName").textContent = file.name; $("#slipPass").hidden = true; $("#slipPw").value = "";
    if (file.size > 30e6) return bad("ファイルが大きすぎます（30MB まで）");
    try { buf = await file.arrayBuffer(); } catch (e) { return bad("ファイルを開けませんでした: " + e.message); }
    read();
  };
  const open = () => { if ($("#slipPw").value) read($("#slipPw").value); };
  f.onkeydown = e => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); if (e.target.id === "slipPw") open(); } };
  $("#slipOpen").onclick = open;
  $("#slipGo").onclick = e => { if (rows.some(r => r.on)) return; e.preventDefault(); $("#slipWhy").textContent = why(); if (slip && !year) $("#slipYear").focus(); };
  $("#slipFile").onchange = e => load(e.target.files[0]);
  const drop = $("#slipDrop");
  drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); load(e.dataTransfer.files[0]); };
  $("#slipPrev").onchange = e => {
    if (e.target.id === "slipYear") { year = Number(e.target.value) || null; rows = []; if (year) plan(); draw(); }
    else if (e.target.dataset.i) { const r = rows[e.target.dataset.i]; r.on = e.target.checked;
      // その他から消すのは、特定親族特別控除の欄に入れるときだけ（片方だけだと控除が消えるか二重になる）
      if (r.k === "relative") rows.filter(x => x.moved).forEach(x => { x.on = r.on; });
      const top = $("#slipPrev .scroll").scrollTop; draw(); $("#slipPrev .scroll").scrollTop = top; }
  };
  dlg.onclose = () => {
    turn++; dlg.classList.remove("wide"); f.onkeydown = null;
    const chosen = rows.filter(r => r.on);
    f.innerHTML = ""; // パスワードや読み取った額を画面に残さない
    if (dlg.returnValue !== "ok" || !chosen.length) return;
    viewState.taxYear = year;
    S.applySlip(year, Object.fromEntries(chosen.map(r => [r.k, r.v])));
    app.setStatus(`${year}年の源泉徴収票から ${chosen.length} 項目を入れました`);
  };
  dlg.returnValue = "";
  dlg.showModal();
}
