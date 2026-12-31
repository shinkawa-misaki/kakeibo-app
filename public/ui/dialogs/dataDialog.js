// 「データと同期」のダイアログ: ほかの端末との同期・ファイルへの書き出しと読み込み・自動バックアップ
import { app } from "../app.js";
import { $, esc } from "../format.js";
import { isLedger } from "../../domain/ledger/document.js";
import { parseCode, syncSupported } from "../../infrastructure/syncRoom.js";
import qrcode from "../../vendor/qrcode.js";
import { noSync } from "../device.js";

const time = t => new Date(t).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const form = () => $("#dlgForm");
const button = (id, label, cls = "") => `<button type="button" class="b ${cls}" id="${id}">${label}</button>`;
let stopCamera = () => {};

export async function openData() {
  const dlg = $("#dlg");
  dlg.onclose = () => { stopCamera(); form().innerHTML = ""; app.sync.now(); };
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
const page = (title, html) => { stopCamera(); form().innerHTML = `<h3 style="margin-top:0">${title}</h3><p class="neg" id="dataMsg" role="alert"></p>${html}`; };

async function home() {
  const R = app.device, Y = app.sync, info = await R.info(), { recent, yearly } = await R.backups();
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  page(noSync ? "データ" : "データと同期", `
    <h4>${noSync ? "ほかの端末へ移す" : "ほかの端末との同期"}</h4>
    ${noSync ? `<p class="hint">この置き場では、ほかの端末との同期は使えません。ほかの端末へは、下の「ファイルに書き出す」で書き出したファイルを、その端末の「ファイルから読み込む」で移してください。</p>` : !syncSupported() ? `<p class="hint">このブラウザは同期に対応していません。OS かブラウザを新しくしてください。</p>` : Y.active ? `
    <p>同期しています（${esc(Y.last.message || "確認中")}）</p>
    <div class="row">${button("syShow", "端末を足す（QR コード）", "p")}${button("syNow", "今すぐ同期")}${button("syStop", "同期をやめる")}</div>` : `
    <p class="hint">データは暗号化してから送ります。鍵は QR コードで端末どうしだけが持つので、サーバでは中身を読めません。</p>
    <div class="row">${button("syStart", "この端末の家計簿を共有する", "p")}${button("syJoin", "ほかの端末の家計簿につなぐ")}</div>`}
    <h4>ファイル</h4>
    <p class="hint">この端末をなくしたり、アプリを消したりすると、データは戻せません。ときどき書き出して、別の場所に置いてください。書き出したファイルは暗号化されません。<br>
      最後に書き出した日: ${info.exportedAt ? time(info.exportedAt) : "まだ書き出していません"}</p>
    <div class="row">${button("fxOut", "ファイルに書き出す", "p")}${button("fxIn", "ファイルから読み込む")}<input type="file" id="fxFile" accept=".json,application/json" hidden></div>
    <h4>自動バックアップ（この端末の中）</h4>
    ${recent.length + yearly.length ? `<div class="row"><select class="f" id="bkSel" aria-label="バックアップ">
      ${yearly.map(y => `<option value="yearly|${y}">${y}年の 1 年分</option>`).join("")}${recent.map(t => `<option value="recent|${t}">${time(t)} まで</option>`).join("")}</select>
      ${button("bkOut", "書き出す")}${button("bkBack", "この内容に戻す")}</div>` : `<p class="hint">まだありません</p>`}
    ${kept === false ? `<p class="hint">⚠️ 端末の空き容量が足りなくなると、ブラウザがデータを消すことがあります。書き出しをおすすめします。</p>` : ""}
    <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="b" value="cancel">閉じる</button></div>`);

  on("syStart", async () => { await Y.start(); showCode(); });
  on("syShow", showCode);
  on("syJoin", joinPage);
  on("syNow", async () => { await Y.now(); await home(); });
  on("syStop", stopPage);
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
  on("bkBack", async () => { const b = await chosen(); await swap(b.doc, b.kind === "yearly" ? `${b.key}年の 1 年分だけの内容に戻` : "このバックアップの内容に戻"); });
}

// 今の家計簿を、読み込んだ内容に入れ替える。同期中なら、ほかの端末にも同じ内容が届く
async function swap(doc, what) {
  if (!isLedger(doc)) throw new Error("家計簿のデータではありません");
  const n = doc.transactions.length;
  if (!confirm(`${what}します（明細 ${n} 件）。今の家計簿は入れ替わります${app.sync.active ? "（同期中のほかの端末も）" : ""}。よろしいですか？\n今の内容は自動バックアップに残ります。`)) return;
  await app.store.flush();
  await app.device.replace(doc);
  app.store.replace(structuredClone(doc));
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

function showCode() {
  const code = app.sync.code, q = qrcode(0, "M");
  q.addData(code); q.make();
  page("ほかの端末で読み取る", `
    <p>もう一方の端末で「家計簿」を開き、🔄 →「ほかの端末の家計簿につなぐ」で読み取ってください。</p>
    <div class="qr">${q.createSvgTag({ cellSize: 6, margin: 24, scalable: true })}</div>
    <p class="neg">この QR コードは家計簿の鍵です。写した人は家計簿を読み書きできます。画面を人に見せたり、画像を送ったりしないでください。</p>
    <div class="row">${button("cdCopy", "コードの文字をコピー")}<span class="hint">カメラが使えない端末用。コピーした文字も鍵です</span></div>
    <div class="row" style="justify-content:flex-end;margin-top:16px">${button("cdBack", "戻る")}<button class="b p" value="ok">完了</button></div>`);
  on("cdCopy", async () => { await navigator.clipboard.writeText(code); say("コピーしました", true); });
  on("cdBack", home);
}

async function joinPage() {
  page("ほかの端末の家計簿につなぐ", `
    <p>もう一方の端末で 🔄 →「この端末の家計簿を共有する」（同期中なら「端末を足す」）を押し、出てきた QR コードを写してください。</p>
    <p class="neg">この端末の家計簿は、つないだ先の内容に入れ替わります（今の内容は自動バックアップに残ります）。</p>
    <video id="cam" class="cam" playsinline muted hidden></video>
    <div class="row">${button("jnCam", "カメラで読み取る", "p")}</div>
    <p class="hint" style="margin-bottom:4px">カメラが使えないときは、コードの文字を貼り付け</p>
    <div class="row"><input class="f" id="jnText" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="kakeibo-sync:1:…" aria-label="同期のコード" style="flex:1;min-width:0">${button("jnGo", "つなぐ")}</div>
    <div class="row" style="justify-content:flex-end;margin-top:16px">${button("jnBack", "戻る")}</div>`);
  const join = async text => {
    const code = parseCode(text);
    if (!code) throw new Error("家計簿の同期のコードではありません");
    stopCamera(); say("つないでいます…", true);
    await app.sync.join(code);
    await home(); say("つなぎました。これからは自動で同期します", true);
  };
  on("jnCam", () => scan(text => { if (parseCode(text)) { join(text).catch(e => say(e.message)); return true; } say("家計簿の同期の QR コードではありません"); return false; }));
  on("jnGo", () => join($("#jnText").value));
  $("#jnText").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); $("#jnGo").click(); } };
  on("jnBack", home);
}

// カメラの映像から QR コードを探す。found が true を返すまで続ける
async function scan(found) {
  stopCamera(); // もう一度押されたら、前の映像を止めてから始める
  const video = $("#cam");
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); }
  catch { throw new Error("カメラを使えません。設定で許可するか、コードの文字を貼り付けてください"); }
  let live = true;
  stopCamera = () => { live = false; stream.getTracks().forEach(t => t.stop()); video.hidden = true; stopCamera = () => {}; };
  if (!video.isConnected) return stopCamera();
  if (!window.jsQR) await new Promise((res, rej) => { const s = document.createElement("script"); s.src = "vendor/jsQR.js"; s.onload = res; s.onerror = () => rej(new Error("QR の読み取りを準備できません")); document.head.append(s); });
  video.srcObject = stream; video.hidden = false; await video.play();
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d", { willReadFrequently: true });
  const look = () => {
    if (!live) return;
    if (video.videoWidth) {
      const k = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = video.videoWidth * k; canvas.height = video.videoHeight * k;
      g.drawImage(video, 0, 0, canvas.width, canvas.height);
      const hit = window.jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" });
      if (hit?.data && found(hit.data)) return;
    }
    setTimeout(look, 150);
  };
  look();
}

function stopPage() {
  page("同期をやめる", `
    <p>どちらでも、それぞれの端末の家計簿は残ります。</p>
    <div class="row">${button("spHere", "この端末だけやめる")}<span class="hint">ほかの端末は同期を続けます。最後の 1 台なら、下の「すべての端末でやめる」を選んでください（サーバに暗号文が残りません）</span></div>
    <div class="row" style="margin-top:8px">${button("spAll", "すべての端末でやめる")}<span class="hint">サーバの暗号文も消します。端末をなくしたとき・QR コードを人に見られたときは、こちら。そのあと共有し直すと新しい鍵になります</span></div>
    <div class="row" style="justify-content:flex-end;margin-top:16px">${button("spBack", "戻る")}</div>`);
  on("spHere", async () => { await app.sync.stop(false); await home(); });
  on("spAll", async () => { await app.sync.stop(true); await home(); });
  on("spBack", home);
}
