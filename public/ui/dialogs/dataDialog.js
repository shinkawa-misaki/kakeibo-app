// 「データ」のダイアログ: ファイルへの書き出しと読み込み（ほかの端末へ移す）・自動バックアップ
import { app } from "../app.js";
import { $ } from "../format.js";
import { isLedger } from "../../domain/ledger/document.js";

const time = t => new Date(t).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const form = () => $("#dlgForm");
const button = (id, label, cls = "") => `<button type="button" class="b ${cls}" id="${id}">${label}</button>`;

export async function openData() {
  const dlg = $("#dlg");
  dlg.onclose = () => { form().innerHTML = ""; };
  await home();
  if (!dlg.open) dlg.showModal();
}
// 失敗を、ダイアログの中で知らせる
const act = fn => async e => {
  const b = e?.currentTarget; if (b) b.disabled = true;
  try { await fn(e); } catch (err) { say(err.message); } finally { if (b) b.disabled = false; }
};
const say = (t, good) => { const m = $("#dataMsg"); if (m) { m.textContent = t; m.className = good ? "pos" : "neg"; } };
const on = (id, fn) => { const b = $("#" + id); if (b) b.onclick = act(fn); };
const page = (title, html) => { form().innerHTML = `<h3 style="margin-top:0">${title}</h3><p class="neg" id="dataMsg" role="alert"></p>${html}`; };

async function home() {
  const R = app.device, info = await R.info(), { recent, yearly } = await R.backups();
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  page("データ", `
    <h4>ファイル</h4>
    <p class="hint">ほかの端末へは、「ファイルに書き出す」で書き出したファイルを、その端末の「ファイルから読み込む」で移してください。<br>
      この端末をなくしたり、アプリを消したりすると、データは戻せません。ときどき書き出して、別の場所に置いてください。書き出したファイルは暗号化されません。<br>
      最後に書き出した日: ${info.exportedAt ? time(info.exportedAt) : "まだ書き出していません"}</p>
    <div class="row">${button("fxOut", "ファイルに書き出す", "p")}${button("fxIn", "ファイルから読み込む")}<input type="file" id="fxFile" accept=".json,application/json" hidden></div>
    <h4>自動バックアップ（この端末の中）</h4>
    ${recent.length + yearly.length ? `<div class="row"><select class="f" id="bkSel" aria-label="バックアップ">
      ${yearly.map(y => `<option value="yearly|${y}">${y}年の 1 年分</option>`).join("")}${recent.map(t => `<option value="recent|${t}">${time(t)} まで</option>`).join("")}</select>
      ${button("bkOut", "書き出す")}${button("bkBack", "この内容に戻す")}</div>` : `<p class="hint">まだありません</p>`}
    ${kept === false ? `<p class="hint">⚠️ 端末の空き容量が足りなくなると、ブラウザがデータを消すことがあります。書き出しをおすすめします。</p>` : ""}
    <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="b" value="cancel">閉じる</button></div>`);

  on("fxOut", async () => { await app.store.flush(); if (await saveFile(app.store.doc, "")) { await R.markExported(); await home(); } });
  on("fxIn", () => $("#fxFile").click());
  $("#fxFile").onchange = act(async () => {
    const f = $("#fxFile").files[0]; if (!f) return;
    let doc; try { doc = JSON.parse(await f.text()); } catch { throw new Error("家計簿のファイルではありません"); }
    $("#fxFile").value = "";
    await swap(doc, `「${f.name}」を読み込み`);
  });
  const chosen = async () => { const [kind, key] = $("#bkSel").value.split("|"); return { kind, key, doc: await R.readBackup(kind, key) }; };
  on("bkOut", async () => { const b = await chosen(); await saveFile(b.doc, b.kind === "yearly" ? `-year${b.key}` : "-backup"); });
  on("bkBack", async () => { const b = await chosen(); await swap(b.doc, b.kind === "yearly" ? `${b.key}年の 1 年分だけの内容に戻` : "このバックアップの内容に戻", b.kind === "yearly"); });
}

// 今の家計簿を、読み込んだ内容に入れ替える
async function swap(doc, what, keepYear = false) {
  if (!isLedger(doc)) throw new Error("家計簿のデータではありません");
  const n = doc.transactions.length;
  if (!confirm(`${what}します（明細 ${n} 件）。今の家計簿は入れ替わります。よろしいですか？\n今の内容は自動バックアップに残ります。`)) return;
  await app.store.flush();
  await app.device.replace(doc);
  app.store.replace(structuredClone(doc)); app.prepare(keepYear);
  await home(); say("入れ替えました", true);
}

// 端末に保存する。スマホは共有の画面（ファイルに保存・AirDrop など）を使う
async function saveFile(doc, suffix) {
  const d = new Date(), name = `kakeibo${suffix}-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
  const file = new File([JSON.stringify(doc, null, 1)], name, { type: "application/json" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === "AbortError") return false; }
  }
  const a = document.createElement("a"), url = URL.createObjectURL(file);
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
