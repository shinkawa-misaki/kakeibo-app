// インストールして使う版の E2E テスト: 2 台の端末に見立てた別々のブラウザ環境で、保存・同期・バックアップを確かめる
//
//   node tests/ui/device.test.mjs     （Node 22 以上と Chrome。CHROME=... で場所を変えられる）
//
// 同期の置き場はメモリの中（tests/support/app_server.py）。カメラには、画面の QR コードを写した映像を流す
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import qrcode from "../../public/vendor/qrcode.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHROME = process.env.CHROME || ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
if (!CHROME) { console.log("Chrome が見つかりません（CHROME=... で場所を指定してください）"); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
let ok = 0, ng = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) ok++; else { ng++; console.log(`NG ${name}:\n   got  ${a}\n   want ${b}`); } };

const dir = mkdtempSync(join(tmpdir(), "kakeibo-device-")), dist = join(dir, "dist"), camera = join(dir, "camera.y4m");
const procs = [];
async function cleanup() {
  await Promise.all(procs.map(p => p.exitCode !== null || p.signalCode ? null : new Promise(r => { p.once("exit", r); p.kill(); setTimeout(r, 3000); })));
  for (let i = 0; i < 5; i++) { try { rmSync(dir, { recursive: true, force: true }); break; } catch { await sleep(200); } }
}
process.on("uncaughtException", async e => { console.log("NG 途中で止まりました:", e.stack); await cleanup(); process.exit(1); });
process.on("SIGTERM", async () => { console.log("NG 打ち切られました（片付けてから終わります）"); await cleanup(); process.exit(1); }); // tests/run.mjs の時間切れ

execFileSync("python3", ["-c", "import sys; sys.path.insert(0, sys.argv[1]); import build_app; build_app.build(sys.argv[2], fetch=False)", ROOT, dist]);
const port = await freePort(), cdpPort = await freePort(), BASE = `http://127.0.0.1:${port}/`;
let server;
const startServer = async () => { server = spawn("python3", [join(ROOT, "tests/support/app_server.py"), String(port), dist], { stdio: "ignore" }); procs.push(server); for (let i = 0; i < 50; i++) { try { await fetch(BASE); return; } catch { await sleep(100); } } };
await startServer();
procs.push(spawn(CHROME, ["--headless=new", "--disable-backgrounding-occluded-windows", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${join(dir, "chrome")}`, "--no-first-run", "--no-default-browser-check",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${camera}`, "--window-size=1280,900", "about:blank"], { stdio: "ignore" }));
let info;
for (let i = 0; i < 100 && !info; i++) { try { info = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json(); } catch { await sleep(100); } }

const ws = new WebSocket(info.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener("open", r, { once: true }));
let seq = 0; const pending = new Map(), errors = [];
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
ws.addEventListener("message", ev => {
  const m = JSON.parse(ev.data), p = pending.get(m.id);
  if (p) { pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map(a => a.value ?? a.description).join(" "));
  if (m.method === "Log.entryAdded" && m.params.entry.source === "security") errors.push(m.params.entry.text);
  if (m.method === "Page.javascriptDialogOpening") send("Page.handleJavaScriptDialog", { accept: true }, m.sessionId);
});
const newDevice = async () => (await send("Target.createBrowserContext")).browserContextId;
async function open(browserContextId, { installed = true, mobile = false, url = BASE } = {}) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const cdp = (m, p) => send(m, p, sessionId);
  for (const d of ["Runtime", "Page", "Log"]) await cdp(d + ".enable");
  if (installed) await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `Object.defineProperty(navigator, "standalone", { value: true })` }); // ホーム画面から開いた状態
  if (mobile) await cdp("Emulation.setDeviceMetricsOverride", { width: 375, height: 740, deviceScaleFactor: 2, mobile: true });
  const js = async expr => {
    const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expr, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await js(`return ${expr}`).catch(() => null); if (v || Date.now() > end) return v; await sleep(100); } };
  const page = { cdp, js, until,
    close: () => send("Target.closeTarget", { targetId }),
    load: async () => { await cdp("Page.navigate", { url }); await until(`document.querySelector("#view").children.length && document.querySelector("#status").textContent !== "読み込み中…"`); },
    click: async sel => { if (!await until(`!!document.querySelector(${JSON.stringify(sel)})`)) throw new Error("見つかりません: " + sel); await js(`document.querySelector(${JSON.stringify(sel)}).click()`); },
    type: async (sel, text) => { await js(`const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select();`); await cdp("Input.insertText", { text }); for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await sleep(100); },
    tab: async i => { await js(`document.querySelector("nav button:nth-child(${i})").click()`); await sleep(100); },
    // 端末の中（IndexedDB）を直接読む
    db: (store, key) => js(`const db = await new Promise(r => { const q = indexedDB.open("kakeibo"); q.onsuccess = () => r(q.result); }); const o = db.transaction("${store}").objectStore("${store}");
      const v = await new Promise(r => { const q = ${key === undefined ? "o.getAllKeys()" : `o.get(${JSON.stringify(key)})`}; q.onsuccess = () => r(q.result); }); db.close(); return v;`),
    shot: async f => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, f), Buffer.from((await cdp("Page.captureScreenshot", {})).data, "base64")); },
    // 画面が見えていないと、visibilitychange を投げても同期しない（main.js）。2 つの窓が重なると下の窓が見えない扱いになるので、確かめてから投げる
    settle: async () => { await sleep(700); if (await js(`return document.visibilityState`) !== "visible") throw new Error("端末の画面が見えない扱いになっていて、同期が走りません"); await js(`document.dispatchEvent(new Event("visibilitychange"))`); await until(`/同期済み/.test(document.querySelector("#status").textContent)`); await sleep(300); },
  };
  return page;
}
const normal = i => `[data-path="budget|items|${i}|normal"]`, budget = async p => (await p.db("main", "doc")).budget.items.map(x => x.normal);

/* ---------- 1. 入れる前は案内だけ ---------- */
const ctxA = await newDevice(), ctxB = await newDevice();
{ const g = await open(ctxA, { installed: false, mobile: true }); await g.load();
  eq("ブラウザのままでは入れ方の案内だけが出る", await g.js(`return [document.querySelector("#view h2").textContent, document.querySelector("#tabs").hidden, (await indexedDB.databases()).length]`), ["家計簿をこの端末に入れる", true, 0]);
  eq("オフライン用のファイルが入る", await g.until(`navigator.serviceWorker.controller && (await caches.keys()).some(k => k.startsWith("kakeibo-app-"))`), true);
  await g.shot("guide.png"); await g.close(); }

/* ---------- 2. 端末の中に保存する ---------- */
let A = await open(ctxA); await A.load();
if (!await A.until(`!document.querySelector("#dataBtn").hidden`)) throw new Error("起動しない: " + await A.js(`return matchMedia("(display-mode: standalone)").matches + document.body.innerText`) + errors);
{ await sleep(800); const d = await A.db("main", "doc"), now = new Date();
  eq("空の家計簿で始まる", [d.overview.year >= now.getFullYear() - 1, d.overview.expenses.length, d.budget.items.length, d.fixed.months, Object.keys(d.tax.years)], [true, 16, 10, [`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`], [String(now.getFullYear())]]); }
await A.tab(3); await A.type(normal(0), "50000"); await sleep(800);
await A.load(); eq("開き直しても残っている", (await budget(A))[0], 50000);
{ const A2 = await open(ctxA); await A2.load(); await A2.until(`document.querySelector("#reopen")`);
  eq("同じ端末の 2 つ目の画面では使わせない", await A2.js(`return document.querySelector("#view h2").textContent`), "家計簿は、別の画面で開いています"); await A2.close(); }

{ // 端末の中の保存の決まりを、日付を変えられる別の置き場で確かめる
  const r = await A.js(`const { createDeviceRepository } = await import("./infrastructure/deviceRepository.js"), { newLedger } = await import("./domain/ledger/document.js");
    let t = new Date(2026, 10, 1).getTime(); const DAY = 864e5, blank = await (await fetch("blank.json")).json();
    const repo = createDeviceRepository({ name: "test", loadBlank: async () => blank, now: () => new Date(t) }), out = {};
    const doc = await repo.load(), tx = d => ({ id: d, date: d, amount: 1, deposit: 0, description: "", label: "" });
    doc.transactions.push(tx("2026-11-01")); await repo.save(doc); const e = (await repo.info()).editedAt;
    t += DAY; await repo.save(doc, { edited: false }); out.auto = (await repo.info()).editedAt === e;
    const n = (await repo.backups()).recent.length; for (let i = 0; i < 5; i++) { t += DAY; await repo.load(); } out.opens = (await repo.backups()).recent.length - n;
    const sync = { code: "c", rev: 1, base: doc }; await repo.saveSynced(doc, sync, 5e12); out.at = (await repo.info()).editedAt;
    await repo.save(doc); out.after = (await repo.info()).editedAt > 5e12;
    const count = async () => (await repo.readBackup("yearly", 2026))?.transactions.length ?? null;
    t = new Date(2027, 0, 3).getTime(); await repo.load(); out.draft = await count();
    doc.transactions.push(tx("2026-12-20")); await repo.saveSynced(doc, sync); out.confirmed = await count();
    doc.transactions.push(tx("2026-12-21")); await repo.saveSynced(doc, sync); out.fixed = await count();
    const bad = structuredClone(doc); bad.transactions = []; bad.fixed.items = [null]; bad.fixed.refunds = { "2028-01": 1 }; t = new Date(2028, 11, 31).getTime();
    out.refused = await repo.replace(bad).then(() => false, () => true); t = new Date(2027, 0, 4).getTime(); out.kept = (await repo.load()).transactions.length; return out;`);
  eq("自動の調整は「直した」に数えない・開くだけではバックアップが増えない", [r.auto, r.opens], [true, 0]);
  eq("届いた変更の時刻を引き継ぎ、次の入力はそれより後になる", [r.at, r.after], [5e12, true]);
  eq("年末の 1 年分は、同期できたときに仕上げ、そのあとは変えない", [r.draft, r.confirmed, r.fixed], [1, 2, 2]);
  eq("途中で失敗した入れ替えは、何も書かない", [r.refused, r.kept], [true, 3]); }

/* ---------- 3. QR コードでつなぐ ---------- */
await A.click("#dataBtn"); await A.until(`document.querySelector("#syStart")`); await A.shot("data.png");
await A.click("#syStart"); await A.until(`document.querySelector(".qr svg path")`); await A.shot("qr.png");
const code = (await A.db("main", "sync")).code;
{ // 画面に出た QR と同じものを写した映像を作る（640x480 の y4m）
  const q = qrcode(0, "M"); q.addData(code); q.make();
  const n = q.getModuleCount(), W = 640, H = 480, s = 8, ox = (W - n * s) >> 1, oy = (H - n * s) >> 1, luma = Buffer.alloc(W * H, 235);
  for (let y = 0; y < n * s; y++) for (let x = 0; x < n * s; x++) if (q.isDark(Math.floor(y / s), Math.floor(x / s))) luma[(oy + y) * W + ox + x] = 16;
  const frame = Buffer.concat([Buffer.from("FRAME\n"), luma, Buffer.alloc(W * H / 2, 128)]);
  writeFileSync(camera, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array(10).fill(frame)])); }
await A.js(`document.querySelector("#dlg").close()`);
const B = await open(ctxB, { mobile: true }); await B.load();
await B.click("#dataBtn"); await B.click("#syJoin"); await B.until(`document.querySelector("#jnCam")`); await B.shot("join.png");
await B.js(`const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.cams = []; window.jsQRreal = null;
  navigator.mediaDevices.getUserMedia = async o => { const s = await g(o); cams.push(s); return s; };`);
await B.js(`Object.defineProperty(window, "jsQR", { configurable: true, value: () => null })`); // 1 回目は読み取れなかったことにする
await B.click("#jnCam"); await B.until(`cams.length === 1 && !document.querySelector("#jnCam").disabled`);
await B.js(`delete window.jsQR`); await B.click("#jnCam");
eq("カメラで QR コードを読み取ってつながる", await B.until(`/つなぎました/.test(document.querySelector("#dataMsg").textContent)`, 15000), true);
await B.shot("joined.png");
eq("2 回押しても、カメラは全部止まる", await B.js(`return [cams.length, cams.flatMap(s => s.getTracks()).every(t => t.readyState === "ended")]`), [2, true]);
eq("つないだ先の家計簿に入れ替わり、前の内容はバックアップに残る", [(await budget(B))[0], (await B.db("backups")).length >= 1], [50000, true]);
await B.js(`document.querySelector("#dlg").close()`);
await B.tab(3); eq("画面にも出る", await B.js(`return document.querySelector('${normal(0)}').value`), "50,000");

/* ---------- 4. 両方で直す ---------- */
await A.tab(3); await A.type(normal(1), "61000"); await A.settle(); await B.settle();
eq("片方で直すと、もう片方に届く", [(await budget(B))[1], await B.js(`return document.querySelector('${normal(1)}').value`)], [61000, "61,000"]);
await Promise.all([A.type(normal(2), "11111"), B.type(normal(3), "22222")]);
await A.settle(); await B.settle(); await A.settle();
eq("同時に違う所を直すと両方残る", [(await budget(A)).slice(2, 4), (await budget(B)).slice(2, 4)], [[11111, 22222], [11111, 22222]]);

/* 入力の途中には割り込まない */
await B.js(`const e = document.querySelector('${normal(4)}'); e.focus(); e.select();`); await B.cdp("Input.insertText", { text: "999" });
await A.type(normal(5), "7000"); await A.settle(); await B.js(`document.dispatchEvent(new Event("visibilitychange"))`); await sleep(1000);
eq("入力の途中は、届いた変更を待たせる", [await B.js(`return document.querySelector('${normal(4)}').value`), await B.js(`return document.querySelector('${normal(5)}').value === "7,000"`)], ["999", false]);
await B.type(normal(4), "999"); await B.settle(); await A.settle();
eq("入力が終わると両方そろう", [(await budget(A)).slice(4, 6), (await budget(B)).slice(4, 6)], [[999, 7000], [999, 7000]]);

/* カーソルがあるだけの欄は、同期を止めない */
await B.js(`document.querySelector('${normal(7)}').focus()`); await A.type(normal(8), "8000"); await A.settle(); await B.settle();
eq("カーソルを置いたままでも届き、カーソルは残る", [(await budget(B))[8], await B.js(`return document.activeElement.dataset.path`)], [8000, "budget|items|7|normal"]);
await B.js(`const e = document.querySelector('${normal(7)}'); e.select();`); await B.cdp("Input.insertText", { text: "4321" });
await B.js(`const { app } = await import("./ui/app.js"); window.idle = 0; app.whenIdle(() => idle++);`);
eq("税率の取得が終わっても、書きかけの欄は描き直さない", await B.js(`return [idle, document.querySelector('${normal(7)}').value]`), [0, "4321"]);
await B.type(normal(7), "4321");
eq("書き終わると反映する", [await B.until(`idle === 1`), await B.js(`return document.querySelector('${normal(7)}').value`)], [true, "4,321"]);
await B.settle(); await A.settle();

/* ---------- 5. 通信できないとき ---------- */
await A.tab(1); await A.tab(3); server.kill(); await sleep(300);
await A.type(normal(6), "33333"); await sleep(800); await A.js(`document.dispatchEvent(new Event("visibilitychange"))`);
eq("通信できないことを知らせる", await A.until(`/⚠️ 同期できません/.test(document.querySelector("#status").textContent)`), true);
await A.load(); await A.tab(3);
eq("通信できなくても開けて、入力も残っている", await A.js(`return document.querySelector('${normal(6)}')?.value`), "33,333");
await startServer(); // 置き場は空で立ち上がる（消えたのと同じ）
await A.js(`document.dispatchEvent(new Event("visibilitychange"))`); await sleep(1000);
eq("置き場が無くなっても、家計簿は消えない", [(await budget(A))[6], !!(await A.db("main", "sync"))], [33333, true]);

/* ---------- 6. やめる・つなぎ直す ---------- */
await A.click("#dataBtn"); await A.click("#syStop"); await A.click("#spAll"); await A.until(`document.querySelector("#syStart")`);
eq("やめても家計簿は残る", [(await budget(A))[6], await A.db("main", "sync") ?? null], [33333, null]);
await A.click("#syStart"); await A.until(`document.querySelector(".qr svg")`);
const code2 = (await A.db("main", "sync")).code; eq("共有し直すと新しい鍵になる", code2 !== code, true);
await A.js(`document.querySelector("#dlg").close()`);
await B.click("#dataBtn"); await B.click("#syStop"); await B.click("#spHere"); await B.click("#syJoin"); await B.until(`document.querySelector("#jnText")`);
await B.js(`document.querySelector("#jnText").value = "https://example.com/"; document.querySelector("#jnGo").click()`);
eq("違う文字は断る", await B.until(`document.querySelector("#dataMsg").textContent`), "家計簿の同期のコードではありません");
await B.js(`document.querySelector("#jnText").value = ${JSON.stringify(code2)}; document.querySelector("#jnGo").click()`);
eq("コードの文字でもつながる", [await B.until(`/つなぎました/.test(document.querySelector("#dataMsg").textContent)`), (await budget(B))[6]], [true, 33333]);

/* ---------- 7. バックアップと読み込み ---------- */
{ const doc = await B.db("main", "doc"), f = join(dir, "in.json"); doc.budget.items[0].normal = 12345; writeFileSync(f, JSON.stringify(doc)); writeFileSync(join(dir, "bad.json"), `{"a":1}`);
  const pick = async file => { const { root } = await B.cdp("DOM.getDocument"), { nodeId } = await B.cdp("DOM.querySelector", { nodeId: root.nodeId, selector: "#fxFile" }); await B.cdp("DOM.setFileInputFiles", { nodeId, files: [file] }); };
  await pick(join(dir, "bad.json")); eq("家計簿でないファイルは断る", await B.until(`document.querySelector("#dataMsg").textContent.includes("家計簿のデータではありません")`), true);
  const n = (await B.db("backups")).length;
  await pick(f); await B.until(`document.querySelector("#dataMsg").textContent === "入れ替えました"`);
  eq("ファイルから読み込める・前の内容はバックアップに残る", [(await budget(B))[0], (await B.db("backups")).length], [12345, n + 1]);
  await B.js(`document.querySelector("#bkSel").value = [...document.querySelector("#bkSel").options].find(o => o.value.startsWith("recent")).value; document.querySelector("#bkBack").click()`); await sleep(500);
  eq("バックアップの内容に戻せる", (await budget(B))[0], 50000);
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir, browserContextId: ctxB });
  await B.click("#fxOut"); const d = new Date(), out = join(dir, `kakeibo-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`);
  for (let i = 0; i < 30 && !existsSync(out); i++) await sleep(100);
  await sleep(200);
  eq("ファイルに書き出せる", existsSync(out) && JSON.parse(readFileSync(out, "utf8")).budget.items[0].normal, 50000); }
await B.js(`document.querySelector("#dlg").close()`);

/* ---------- 8. 新しい版 ---------- */
appendFileSync(join(dist, "sw.js"), "\n// 新しい版\n");
await A.js(`document.dispatchEvent(new Event("visibilitychange"))`);
eq("新しい版が届くと、更新のボタンが出る", await A.until(`!document.querySelector("#updateBtn").hidden`), true);
await A.js(`window.old = 1; document.querySelector("#updateBtn").click()`);
eq("押すと新しい版で開き直し、家計簿は残る", [await A.until(`window.old === undefined && !document.querySelector("#dataBtn").hidden`), (await budget(A))[6]], [true, 33333]);

/* ---------- 9. スマホの幅 ---------- */
for (const i of [1, 3]) { await B.tab(i); eq(`スマホの幅で横にはみ出さない（タブ ${i}）`, await B.js(`return document.documentElement.scrollWidth <= innerWidth`), true); await B.shot(`phone${i}.png`); }
/* ---------- 10. GitHub Pages に置く版 ---------- */
// 同期のサーバが無い、ファイルを置くだけの場所の、/kakeibo-app/ の下に置いたときと同じ形で確かめる
{ const site = join(dir, "site"), pport = await freePort();
  execFileSync("python3", ["-c", "import sys; sys.path.insert(0, sys.argv[1]); import build_app; build_app.build(sys.argv[2], fetch=False, sync=False)", ROOT, join(site, "kakeibo-app")]);
  const pages = spawn("python3", ["-m", "http.server", String(pport), "--bind", "127.0.0.1", "--directory", site], { stdio: "ignore" }); procs.push(pages);
  const url = `http://127.0.0.1:${pport}/kakeibo-app/`;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(url)).ok) break; } catch { await sleep(100); } }
  const P = await open(await newDevice(), { url }); await P.load();
  eq("下の階層に置いても起動する", await P.until(`!document.querySelector("#dataBtn").hidden`), true);
  await P.click("#dataBtn"); await P.until(`document.querySelector("#fxOut")`);
  eq("同期は出さず、ファイルで移す案内を出す", await P.js(`return [!!document.querySelector("#syStart"), document.querySelector("#dlgForm").textContent.includes("この置き場では、ほかの端末との同期は使えません")]`), [false, true]);
  eq("見出しとボタンの名前に「同期」を出さない", await P.js(`return [document.querySelector("#dlgForm h3").textContent, document.querySelector("#dlgForm h4").textContent, document.querySelector("#dataBtn").title, document.querySelector("#dataBtn").getAttribute("aria-label")]`), ["データ", "ほかの端末へ移す", "データ", "データ"]);
  await P.js(`document.querySelector("#dlg").close()`); await P.tab(3); await P.type(normal(0), "40000"); await sleep(800);
  await P.load(); eq("端末の中に保存できる", (await budget(P))[0], 40000);
  eq("オフライン用のファイルが入る（下の階層）", await P.until(`navigator.serviceWorker.controller && (await caches.keys()).some(k => k.startsWith("kakeibo-app-"))`), true);
  await P.close(); }
eq("画面でエラーが起きていない", errors, []);

ws.close(); console.log("OK " + ok + " / NG " + ng); await cleanup(); process.exit(ng ? 1 : 0);
