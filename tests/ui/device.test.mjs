// インストールして使う版の E2E テスト: 端末に見立てた別々のブラウザ環境で、保存・ファイルでの移し替え・バックアップ・更新を確かめる
//
//   node tests/ui/device.test.mjs     （Node 22 以上と Chrome。CHROME=... で場所を変えられる）
//
// アプリのファイルは tests/support/app_server.py が配る
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHROME = process.env.CHROME || ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
if (!CHROME) { console.log("Chrome が見つかりません（CHROME=... で場所を指定してください）"); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
let ok = 0, ng = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) ok++; else { ng++; console.log(`NG ${name}:\n   got  ${a}\n   want ${b}`); } };

const dir = mkdtempSync(join(tmpdir(), "kakeibo-device-")), dist = join(dir, "dist");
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
  "--window-size=1280,900", "about:blank"], { stdio: "ignore" }));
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
    const count = async () => (await repo.readBackup("yearly", 2026))?.transactions.length ?? null;
    t = new Date(2027, 0, 3).getTime(); await repo.load(); out.year = await count();
    doc.transactions.push(tx("2026-12-20")); await repo.save(doc); out.fixed = await count();
    const bad = structuredClone(doc); bad.transactions = []; bad.fixed.items = [null]; bad.fixed.refunds = { "2028-01": 1 }; t = new Date(2028, 11, 31).getTime();
    out.refused = await repo.replace(bad).then(() => false, () => true); t = new Date(2027, 0, 4).getTime(); out.kept = (await repo.load()).transactions.length; return out;`);
  eq("自動の調整は「直した」に数えない・開くだけではバックアップが増えない", [r.auto, r.opens], [true, 0]);
  eq("年が明けて開くと前の年の 1 年分を残し、そのあとは変えない", [r.year, r.fixed], [1, 1]);
  eq("途中で失敗した入れ替えは、何も書かない", [r.refused, r.kept], [true, 2]); }

/* ---------- 3. データのダイアログ（ファイルで移す・バックアップ） ---------- */
await A.click("#dataBtn"); await A.until(`document.querySelector("#fxOut")`); await A.shot("data.png");
eq("同期は出さず、ファイルで移す案内を出す", await A.js(`return [!!document.querySelector("#syStart"), !!document.querySelector(".qr"), document.querySelector("#dlgForm").textContent.includes("ほかの端末へは、「ファイルに書き出す」")]`), [false, false, true]);
eq("見出しとボタンの名前は「データ」", await A.js(`return [document.querySelector("#dlgForm h3").textContent, document.querySelector("#dataBtn").title, document.querySelector("#dataBtn").getAttribute("aria-label")]`), ["データ", "データ", "データ"]);
{ const doc = await A.db("main", "doc"), f = join(dir, "in.json"); doc.budget.items[0].normal = 12345; writeFileSync(f, JSON.stringify(doc)); writeFileSync(join(dir, "bad.json"), `{"a":1}`);
  const pick = async file => { const { root } = await A.cdp("DOM.getDocument"), { nodeId } = await A.cdp("DOM.querySelector", { nodeId: root.nodeId, selector: "#fxFile" }); await A.cdp("DOM.setFileInputFiles", { nodeId, files: [file] }); };
  await pick(join(dir, "bad.json")); eq("家計簿でないファイルは断る", await A.until(`document.querySelector("#dataMsg").textContent.includes("家計簿のデータではありません")`), true);
  const n = (await A.db("backups")).length;
  await pick(f); await A.until(`document.querySelector("#dataMsg").textContent === "入れ替えました"`);
  eq("ファイルから読み込める・前の内容はバックアップに残る", [(await budget(A))[0], (await A.db("backups")).length], [12345, n + 1]);
  await A.js(`document.querySelector("#bkSel").value = [...document.querySelector("#bkSel").options].find(o => o.value.startsWith("recent")).value; document.querySelector("#bkBack").click()`); await sleep(500);
  eq("バックアップの内容に戻せる", (await budget(A))[0], 50000);
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir, browserContextId: ctxA });
  await A.click("#fxOut"); const d = new Date(), out = join(dir, `kakeibo-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`);
  for (let i = 0; i < 30 && !existsSync(out); i++) await sleep(100);
  await sleep(200);
  eq("ファイルに書き出せる", existsSync(out) && JSON.parse(readFileSync(out, "utf8")).budget.items[0].normal, 50000);
  // 書き出したファイルを、別の端末で読み込む
  const B = await open(ctxB, { mobile: true }); await B.load();
  await B.click("#dataBtn"); await B.until(`document.querySelector("#fxFile")`);
  { const { root } = await B.cdp("DOM.getDocument"), { nodeId } = await B.cdp("DOM.querySelector", { nodeId: root.nodeId, selector: "#fxFile" }); await B.cdp("DOM.setFileInputFiles", { nodeId, files: [out] }); }
  await B.until(`document.querySelector("#dataMsg").textContent === "入れ替えました"`);
  eq("書き出したファイルを、別の端末で読み込める", (await budget(B))[0], 50000);
  await B.js(`document.querySelector("#dlg").close()`);
  /* スマホの幅 */
  for (const i of [1, 3]) { await B.tab(i); eq(`スマホの幅で横にはみ出さない（タブ ${i}）`, await B.js(`return document.documentElement.scrollWidth <= innerWidth`), true); await B.shot(`phone${i}.png`); }
  await B.close(); }
await A.js(`document.querySelector("#dlg").close()`);

/* ---------- 4. 通信できないとき ---------- */
await A.tab(3); server.kill(); await sleep(300);
await A.type(normal(6), "33333"); await sleep(800);
await A.load(); await A.tab(3);
eq("通信できなくても開けて、入力も残っている", await A.js(`return document.querySelector('${normal(6)}')?.value`), "33,333");
await startServer();

/* ---------- 5. 新しい版 ---------- */
appendFileSync(join(dist, "sw.js"), "\n// 新しい版\n");
await A.js(`document.dispatchEvent(new Event("visibilitychange"))`);
eq("新しい版が届くと、更新のボタンが出る", await A.until(`!document.querySelector("#updateBtn").hidden`), true);
await A.js(`window.old = 1; document.querySelector("#updateBtn").click()`);
eq("押すと新しい版で開き直し、家計簿は残る", [await A.until(`window.old === undefined && !document.querySelector("#dataBtn").hidden`), (await budget(A))[6]], [true, 33333]);

/* ---------- 6. GitHub Pages に置く版 ---------- */
// ファイルを置くだけの場所の、/kakeibo-app/ の下に置いたときと同じ形で確かめる
{ const site = join(dir, "site"), pport = await freePort();
  execFileSync("python3", ["-c", "import sys; sys.path.insert(0, sys.argv[1]); import build_app; build_app.build(sys.argv[2], fetch=False)", ROOT, join(site, "kakeibo-app")]);
  const pages = spawn("python3", ["-m", "http.server", String(pport), "--bind", "127.0.0.1", "--directory", site], { stdio: "ignore" }); procs.push(pages);
  const url = `http://127.0.0.1:${pport}/kakeibo-app/`;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(url)).ok) break; } catch { await sleep(100); } }
  const P = await open(await newDevice(), { url }); await P.load();
  eq("下の階層に置いても起動する", await P.until(`!document.querySelector("#dataBtn").hidden`), true);
  await P.click("#dataBtn"); await P.until(`document.querySelector("#fxOut")`);
  eq("データのダイアログで、書き出しと読み込みができる（同期は無い）", await P.js(`return [!!document.querySelector("#fxIn"), !!document.querySelector("#syStart")]`), [true, false]);
  await P.js(`document.querySelector("#dlg").close()`); await P.tab(3); await P.type(normal(0), "40000"); await sleep(800);
  await P.load(); eq("端末の中に保存できる", (await budget(P))[0], 40000);
  eq("オフライン用のファイルが入る（下の階層）", await P.until(`navigator.serviceWorker.controller && (await caches.keys()).some(k => k.startsWith("kakeibo-app-"))`), true);
  await P.close(); }
eq("画面でエラーが起きていない", errors, []);

ws.close(); console.log("OK " + ok + " / NG " + ng); await cleanup(); process.exit(ng ? 1 : 0);
