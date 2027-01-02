// 明細タブのダイアログ: 貼り付けの取り込み・CSV ファイルの取り込み・ラベルの編集
import { app, viewState } from "../app.js";
import { $, yen, esc } from "../format.js";
import { ymOf as ym } from "../../domain/shared/calendar.js";
import * as X from "../../infrastructure/bankCsv.js";
import { parsePastedText } from "../../infrastructure/pasteText.js";
import { applyLabel } from "../../domain/ledger/transaction.js";
import { canRoute, isOutgoing, isTransfer } from "../../domain/ledger/assets.js";
import { labelOptions, assetOptions } from "../cells.js";

// どの資産（口座・カード）の明細として取り込むか。資産が 2 件そろうまでは出さない
const assetPicker = () => canRoute(app.store.doc.assets) ? `<div class="row" style="margin:8px 0"><label>どの資産の明細か <select class="f" id="impAsset">${assetOptions(app.store.doc.assets, "")}</select></label></div>` : "";
const pickedAsset = () => $("#impAsset")?.value || "";
// 選んだ資産を明細に付ける。資産を外したら、振替も外す
const withAsset = list => { const asset = pickedAsset(); return list.map(({ asset: _, transfer, ...p }) => asset ? { ...p, asset, ...(transfer && transfer !== asset ? { transfer } : {}) } : p); };
const importList = list => {
  const { add, merged } = app.services.importTransactions(list);
  if (add.length) { viewState.txMonth = ym(add[0].date); viewState.txPicked = false; app.render(); }
  app.setStatus(`${add.length} 件を取り込みました${merged ? `。${merged} 件は、もう入っている相手側の明細を振替にしました` : ""}`);
};

export function openPaste(){
  const S = app.services;
  const f = $("#dlgForm");
  f.innerHTML = `<h3 style="margin-top:0">銀行の明細を貼り付け</h3>
    <p class="hint">銀行やカードの明細をスプレッドシートや Web 画面からコピーして貼り付けてください。1 行 1 件、タブ・カンマ区切り。<br>
    列は自動判定します: 日付（2026/11/23 など）・金額・内容。金額が 2 つあれば 1 つ目を出金、2 つ目を入金として扱います（残高らしき最後の数値は無視）。</p>
    <textarea class="f" id="pasteText" aria-label="貼り付ける明細（1 行 1 件）" rows="10" style="width:100%" placeholder="2026/11/23\t5599\t\tPAYPAY\t7552"></textarea>
    ${assetPicker()}
    <div id="pastePrev" class="hint" style="margin:8px 0"></div>
    <div class="row" style="justify-content:flex-end"><button class="b" value="cancel">キャンセル</button><button class="b p" id="pasteGo" value="ok">取り込む</button></div>`;
  const ta = $("#pasteText"), prev = $("#pastePrev");
  let parsed = [];
  ta.oninput = () => {
    const d = S.dropAdjacentDuplicates(S.withGuessedLabels(parsePastedText(ta.value)));
    parsed = withAsset(d.kept);
    const dup = S.importDuplicates(parsed).size;
    prev.innerHTML = parsed.length ? `${parsed.length + d.dropped.length} 件を認識（うち重複 ${dup + d.dropped.length} 件はスキップ）<br>` +
      parsed.slice(0, 5).map(p => `${p.date} 出金${yen(p.amount)} 入金${yen(p.deposit)} ${esc(p.description)} → ${esc(p.label || "未分類")}`).join("<br>") : "";
  };
  $("#impAsset") && ($("#impAsset").onchange = ta.oninput);
  $("#dlg").onclose = () => {
    if ($("#dlg").returnValue !== "ok") return;
    importList(parsed);
  };
  $("#dlg").returnValue = ""; // Esc で閉じると前の値が残るので、前に「取り込む」を押していても取り込まない
  $("#dlg").showModal();
}
export function openCsv(){
  const S = app.services, dlg = $("#dlg"), f = $("#dlgForm");
  dlg.classList.add("wide");
  f.innerHTML = `<h3 style="margin-top:0">銀行・カードのCSVファイルを取り込む</h3>
    <p class="hint">銀行・デビットカード・クレジットカードのサイトから書き出した CSV を選ぶか、下の枠にドラッグしてください。文字コード（UTF-8 / Shift_JIS / EUC-JP / UTF-16）・見出しの行・列は自動で判定します。カードの返品・取消はマイナスの金額や「取消」の区分から入金として取り込みます。違っていたら選び直してください。</p>
    <label class="drop" id="csvDrop"><input type="file" id="csvFile" accept=".csv,.txt,text/csv,text/plain"><span id="csvName" class="hint">ここに CSV をドラッグ</span></label>
    ${assetPicker()}
    <div id="csvOpts"></div>
    <div id="csvPrev"></div>
    <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="b" value="cancel">キャンセル</button><button class="b p" id="csvGo" value="ok" disabled>取り込む</button></div>`;
  let buf = null, enc = "auto", detected = "", rows = [], map = null, tx = [], adj = 0, turn = 0;
  const ROLES = [["date", "日付"], ["out", "出金"], ["in", "入金"], ["signed", "金額（−は出金・＋は入金）"], ["dir", "入金・出金の区分"], ["desc", "内容"], ["desc2", "内容（2つ目）"], ["balance", "残高"]];
  // 年・月・日が別の列の銀行（PayPay銀行など）だけ、それぞれの列を選べるようにする
  const SPLIT_ROLES = [["dateY", "日付（年）"], ["dateM", "日付（月）"], ["dateD", "日付（日）"]];
  const ENCODINGS = [["utf-8", "UTF-8"], ["shift_jis", "Shift_JIS"], ["euc-jp", "EUC-JP"], ["utf-16le", "UTF-16"]];
  const encName = e => (ENCODINGS.find(([v]) => v === e) || [e, e])[1];
  const read = () => {
    const d = X.decode(buf, enc); detected = d.encoding;
    rows = X.parseCSV(d.text); map = X.guessMapping(rows);
    draw();
  };
  const load = async file => {
    if (!file) return;
    const mine = ++turn;
    // 前のファイルの内容は消しておく（読めなかったときに、前のファイルを取り込んでしまわないように）
    const clear = () => { buf = null; rows = []; map = null; tx = []; adj = 0; $("#csvOpts").innerHTML = $("#csvPrev").innerHTML = ""; $("#csvGo").disabled = true; };
    clear(); $("#csvName").textContent = file.name;
    try { const b = await file.arrayBuffer(); if (mine !== turn) return; buf = b; read(); }
    catch (e) { if (mine !== turn) return; clear(); $("#csvPrev").innerHTML = `<p class="hint" style="color:var(--neg)">読み込めませんでした: ${esc(e.message)}</p>`; }
  };
  const colName = i => {
    const h = map.header ? rows[(map.skip || 1) - 1]?.[i] : "";
    const sample = rows[map.header ? (map.skip || 1) : 0]?.[i] ?? "";
    return `${i + 1}列目${h ? "「" + h + "」" : ""}${sample ? "（例: " + sample.slice(0, 16) + "）" : ""}`;
  };
  const draw = () => {
    const width = Math.max(0, ...rows.map(r => r.length));
    const sel = (role, label) => `<label>${label}<select class="f" data-role="${role}"><option value="-1">なし</option>${
      Array.from({length: width}, (_, i) => `<option value="${i}" ${map[role] === i ? "selected" : ""}>${esc(colName(i))}</option>`).join("")}</select></label>`;
    $("#csvOpts").innerHTML = `<div class="csvmap">
      <label>文字コード<select class="f" id="csvEnc">${[["auto", `自動（${encName(detected)}）`], ...ENCODINGS].map(([v, t]) => `<option value="${v}" ${v === enc ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>見出しまでの行数<input class="f" type="number" min="0" max="${rows.length}" id="csvSkip" value="${map.header ? (map.skip || 1) : 0}"></label>
      ${(map.dateY >= 0 ? [...SPLIT_ROLES, ...ROLES.slice(1)] : ROLES).map(([r, l]) => sel(r, l)).join("")}</div>`;
    preview();
  };
  // 列の割り当てから明細を作り直す（前後の重複を除き、過去の明細からラベルを自動で付ける）
  const preview = () => {
    const d = S.dropAdjacentDuplicates(S.withGuessedLabels(X.toTransactions(rows, map)));
    tx = withAsset(d.kept); adj = d.dropped.length;
    renderPreview();
  };
  const renderPreview = () => {
    const dups = S.importDuplicates(tx), dup = dups.size, dates = tx.map(t => t.date).sort();
    const plain = tx.filter(t => !isTransfer(t)), auto = plain.filter(t => t.label).length, own = pickedAsset(); // 資産を選んだときだけ「どこから」「どこへ」を出す
    const warn = map.date < 0 && !(map.dateY >= 0 && map.dateM >= 0 && map.dateD >= 0) ? "日付の列を選んでください" : (map.out < 0 && map.in < 0 && map.signed < 0) ? "出金・入金・金額のどれかの列を選んでください" : "";
    const notes = [
      adj ? `同じ日に前後で同じ明細 ${adj} 件を重複として除きました` : "",
      dup ? `${dup} 件はもう入っているので取り込みません` : "",
    ].filter(Boolean).join("。");
    $("#csvPrev").innerHTML = (warn ? `<p class="hint" style="color:var(--neg)">${warn}</p>` : "") +
      `<p class="hint">${tx.length + adj} 件を認識${dates.length ? `（${dates[0]} 〜 ${dates.at(-1)}）` : ""}${notes ? `。${notes}` : ""}</p>` +
      (tx.length ? `<p class="hint">🏷️ 過去の明細から <b>${auto} 件</b>にラベルを自動で付けました（未分類 ${plain.length - auto} 件）。ラベルを選び直すと、同じ内容で未分類の行にも付きます。${own ? "「支出」「収入」を相手の資産に選び直すと、振替になります。" : ""}</p>` +
      `<div class="scroll" style="max-height:40vh"><table><thead><tr><th class="t">日付</th><th>出金</th><th>入金</th><th class="t">内容</th>${own ? `<th class="t">どこから</th><th class="t">どこへ</th>` : ""}<th class="t">ラベル</th></tr></thead><tbody>${
        tx.map((t, i) => `<tr class="${dups.has(t) ? "dup" : ""}"><td class="t">${t.date}</td><td>${t.amount ? yen(t.amount) : ""}</td><td>${t.deposit ? yen(t.deposit) : ""}</td><td class="t">${esc(t.description)}</td>${own ? routeCells(t, i) : ""}<td class="t">${isTransfer(t) ? `<span class="fixed">⇄ 振替</span>` : `<select class="f" data-i="${i}" aria-label="${esc(t.description)} のラベル">${labelOpts(t.label)}</select>`}</td></tr>`).join("")
      }</tbody></table></div>` : "");
    $("#csvGo").disabled = tx.length === dup;
  };

  $("#impAsset") && ($("#impAsset").onchange = () => { tx = withAsset(tx); if (map) renderPreview(); }); // 選び直したラベルは残す
  const routeCells = (t, i) => {
    const assets = app.store.doc.assets, out = isOutgoing(t), own = `<td class="t">${esc(assets.find(a => a.id === t.asset)?.name)}</td>`;
    const other = `<td class="t"><select class="f" data-route="${i}" aria-label="${esc(t.description)} ${out ? "どこへ" : "どこから"}">${assetOptions(assets, t.transfer, { none: out ? "支出" : "収入", except: t.asset })}</select></td>`;
    return out ? own + other : other + own;
  };
  const labelOpts = l => labelOptions(app.store.doc.labels, l);
  // 取り込む前にラベルや振替の相手を選び直す（同じ内容で未分類の行にも反映）
  $("#csvPrev").onchange = e => {
    const { i, route } = e.target.dataset; if (i == null && route == null) return;
    if (route != null) { if (e.target.value) tx[route].transfer = e.target.value; else delete tx[route].transfer; }
    else applyLabel(tx, tx[i], e.target.value);
    const keep = $("#csvPrev .scroll")?.scrollTop || 0;
    renderPreview(); const sc = $("#csvPrev .scroll"); if (sc) sc.scrollTop = keep;
  };
  f.onkeydown = e => { if (e.key === "Enter" && e.target.tagName === "INPUT") e.preventDefault(); }; // Enter でダイアログが閉じないように
  $("#csvFile").onchange = e => load(e.target.files[0]);
  const drop = $("#csvDrop");
  drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); load(e.dataTransfer.files[0]); };
  $("#csvOpts").onchange = e => {
    if (e.target.id === "csvEnc") { enc = e.target.value; read(); return; }
    if (e.target.id === "csvSkip") { const n = Math.max(0, Math.min(rows.length, Number(e.target.value) || 0)); map.header = n > 0; map.skip = n; draw(); return; }
    const r = e.target.dataset.role; if (!r) return;
    map[r] = Number(e.target.value);
    if (r === "signed" && map.signed >= 0) { map.out = -1; map.in = -1; }
    if ((r === "out" || r === "in") && map[r] >= 0) map.signed = -1;
    // 年・月・日のどれかを「なし」にしたら、日付は 1 つの列で選ぶ形に戻す
    if (/^date[YMD]$/.test(r) && map[r] < 0) map.dateY = map.dateM = map.dateD = -1;
    draw();
  };
  dlg.onclose = () => {
    dlg.classList.remove("wide"); f.onkeydown = null;
    if (dlg.returnValue !== "ok") return;
    importList(tx);
  };
  dlg.returnValue = "";
  dlg.showModal();
}
export function openLabels(){
  const D = app.store.doc;
  const f = $("#dlgForm");
  f.innerHTML = `<h3 style="margin-top:0">ラベルを編集</h3>
    <p class="hint">1 行に 1 つ。「振替」は収支タブに入れてある支払いで、変動費の集計から外れます。</p>
    <textarea class="f" id="lblText" aria-label="ラベルの一覧（1 行に 1 つ）" rows="10" style="width:100%">${esc(D.labels.join("\n"))}</textarea>
    <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="b" value="cancel">キャンセル</button><button class="b p" value="ok">保存</button></div>`;
  $("#dlg").onclose = () => {
    if ($("#dlg").returnValue !== "ok") return;
    app.services.setLabels([...new Set($("#lblText").value.split("\n").map(s => s.trim()).filter(Boolean))]);
  };
  $("#dlg").returnValue = ""; // Esc で閉じると前の値が残るので、前に「保存」を押していても保存しない
  $("#dlg").showModal();
}

// 二重に入っている明細を一覧にして、選んだものを消す（前に入れたほうを残す）
export function openDuplicates(){
  const S = app.services, f = $("#dlgForm"), dlg = $("#dlg");
  const pairs = S.findDuplicateTransactions();
  dlg.classList.add("wide");
  const line = t => `${esc(t.description)}${t.label ? ` <span class="hint">[${esc(t.label)}]</span>` : ""}`;
  f.innerHTML = `<h3 style="margin-top:0">二重の明細</h3>` + (pairs.length
    ? `<p class="hint">日付・金額が同じで、カードの番号（V123456）か内容が同じ明細です。カードの明細と銀行の明細の両方から取り込むとこうなります。
        チェックした行の「消す明細」を削除し、「残す明細」にラベルが無ければ引き継ぎます。</p>
      <div class="scroll" style="max-height:50vh"><table><thead><tr><th><input type="checkbox" id="dupAll" checked aria-label="すべて選ぶ"></th><th class="t">日付</th><th>金額</th><th class="t">残す明細</th><th class="t">消す明細</th></tr></thead><tbody>${
        pairs.map((p, i) => `<tr><td><input type="checkbox" data-i="${i}" checked aria-label="${esc(p.keep.date)} ${esc(p.drop.description)} を消す"></td><td class="t">${esc(p.keep.date)}</td><td>${yen(p.keep.amount || p.keep.deposit)}${Number(p.drop.amount) !== Number(p.keep.amount) ? `<br><span class="hint">（${yen(p.drop.amount)}）</span>` : ""}</td><td class="t">${line(p.keep)}</td><td class="t">${line(p.drop)}</td></tr>`).join("")
      }</tbody></table></div>
      <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="b" value="cancel">キャンセル</button><button class="b p" value="ok" id="dupGo">チェックした ${pairs.length} 件を消す</button></div>`
    : `<p>二重に入っている明細は見つかりませんでした。</p><div class="row" style="justify-content:flex-end"><button class="b" value="cancel">閉じる</button></div>`);
  const checked = () => [...f.querySelectorAll("input[data-i]:checked")].map(c => pairs[c.dataset.i]);
  f.onchange = e => {
    if (e.target.id === "dupAll") f.querySelectorAll("input[data-i]").forEach(c => c.checked = e.target.checked);
    const go = $("#dupGo"); if (go) { const n = checked().length; go.textContent = `チェックした ${n} 件を消す`; go.disabled = !n; }
  };
  dlg.onclose = () => {
    dlg.classList.remove("wide"); f.onchange = null;
    if (dlg.returnValue !== "ok") return;
    const sel = checked(); if (!sel.length) return;
    S.removeDuplicateTransactions(sel);
    app.setStatus(`二重の明細 ${sel.length} 件を消しました`);
  };
  dlg.returnValue = "";
  dlg.showModal();
}
