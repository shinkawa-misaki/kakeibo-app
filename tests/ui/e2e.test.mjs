// 画面の E2E テスト: 使い捨てのデータでサーバを立て、ヘッドレスの Chrome で実際に操作して確かめる
//
//   node tests/ui/e2e.test.mjs            （Node 22 以上。追加のパッケージは要らない）
//   CHROME=/path/to/chrome node tests/ui/e2e.test.mjs   （Chrome の場所を変えるとき）
//   時計は tests/ui/clock.mjs で今年の 6月15日に固定する（今日の日付で結果が変わらないように）
//
// いつもの data.json には触れない（server.py --data で一時フォルダを使う）。明細などは架空のデータ。
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { request } from "node:http";
import { payDates } from "../../public/domain/shared/calendar.js";

import { fixClock, fixPageClock } from "./clock.mjs";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const clock = fixClock();
const CHROME = process.env.CHROME || [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome", "/usr/bin/chromium",
].find(existsSync);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

let ok = 0, ng = 0;
function eq(name, got, want) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) ok++; else { ng++; console.log(`NG ${name}:\n   got  ${a}\n   want ${b}`); }
}

/* ---------- 準備: サーバ・Chrome ---------- */
const dataDir = mkdtempSync(join(tmpdir(), "kakeibo-e2e-"));
const port = await freePort(), cdpPort = await freePort();
const BASE = `http://127.0.0.1:${port}`, JH = { "Content-Type": "application/json" };
const procs = [];
// 片付け: サーバと Chrome が終わるのを待ってから一時フォルダを消す（先に消すと Chrome が書き戻して残る）
async function cleanup() {
  await Promise.all(procs.map(p => p.exitCode !== null ? null : new Promise(r => { p.once("exit", r); try { p.kill(); } catch { r(); } setTimeout(r, 3000); })));
  for (let i = 0; i < 5; i++) { try { rmSync(dataDir, { recursive: true, force: true }); break; } catch { await sleep(200); } }
}
process.on("uncaughtException", async e => { console.log("NG 途中で止まりました:", e.message); await cleanup(); process.exit(1); });
process.on("SIGTERM", async () => { console.log("NG 打ち切られました（片付けてから終わります）"); await cleanup(); process.exit(1); }); // tests/run.mjs の時間切れ

procs.push(spawn("python3", [join(ROOT, "server.py"), String(port), "--data", dataDir, "--no-fetch"], { stdio: "ignore" }));
for (let i = 0; i < 50; i++) { try { await fetch(BASE + "/"); break; } catch { await sleep(100); } }

if (!CHROME) { console.log("Chrome が見つかりません（CHROME=... で場所を指定してください）"); process.exit(1); }
procs.push(spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${join(dataDir, "chrome")}`,
  "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", "about:blank"], { stdio: "ignore" }));
let target;
for (let i = 0; i < 100 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()).find(t => t.type === "page"); } catch {}
  if (!target) await sleep(100);
}

/* ---------- Chrome DevTools Protocol の小さなクライアント ---------- */
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener("open", r, { once: true }));
let seq = 0; const pending = new Map(), pageErrors = [];
ws.addEventListener("message", ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") pageErrors.push(m.params.args.map(a => a.value ?? a.description).join(" "));
});
const cdp = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
// ページの中で式を評価して値を返す（await も使える）
async function js(expr) {
  const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
await cdp("Runtime.enable"); await cdp("Page.enable"); await fixPageClock(cdp, clock);
await cdp("Emulation.setFocusEmulationEnabled", { enabled: true }); // 開き直したあとも、欄に入った・出たの知らせが届くように
// 本物のキー入力: 欄にフォーカスして文字を打ち、Enter を押す
async function typeInto(selector, text, enter = true) {
  const ov = /data-path="(overview\|[^"]+)"/.exec(selector); if (ov) await ovOpen(ov[1]); // 収支表の欄は、行を押して開く画面にある
  await js(`const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select(); return true;`);
  await cdp("Input.insertText", { text });
  if (enter) for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
}
const serverDoc = async () => (await fetch(BASE + "/api/data")).json();
// 収支表は見るだけで、欄は行を押して開く画面にある。path（overview|expenses|1|values|…）の欄がある画面を開く（開いていれば何もしない）
async function ovOpen(path) {
  const [, list, i] = path.split("|"), id = (await serverDoc()).overview[list][Number(i)].id;
  // PC は表の中に欄がある
  await js(`const d = document.querySelector("#dlg"); if (document.querySelector("#ovp") || d.open && d.querySelector('[data-path="${path}"]')) return 1;
    if (d.open) d.close(); document.querySelector('#ovt tr[data-id="${id}"] .nmb').click(); return 1;`);
  await sleep(100);
}
// スマホ（指で触る、小さい画面）にする・PC に戻す。画面は切り替わったときに描き直される
const phone = async on => {
  if (on) await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 812, deviceScaleFactor: 1, mobile: true }); else await cdp("Emulation.clearDeviceMetricsOverride");
  await cdp("Emulation.setTouchEmulationEnabled", on ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); await sleep(250);
};
const ovClose = () => js(`const d = document.querySelector("#dlg"); if (d.open) d.close(); return 1;`);
const waitSaved = () => sleep(900); // 画面は変更から 500ms 後に保存する
const tab = async i => { await js(`document.querySelector("nav button:nth-child(${i})").click(); return true;`); await sleep(150); };
async function load() {
  await cdp("Page.navigate", { url: BASE + "/" });
  for (let i = 0; i < 50; i++) { if (await js(`return document.querySelector("#status")?.textContent || ""`).catch(() => "") !== "読み込み中…" && await js(`return !!document.querySelector("#view").children.length`).catch(() => false)) break; await sleep(100); }
}

/* ---------- 架空のデータを入れる ---------- */
const now = new Date(), Y = now.getFullYear();
const bv = () => js(`return [+document.querySelector("#bYear").value, +document.querySelector("#bMonth").value, [...document.querySelectorAll(".kpi .l")].at(-1).textContent]`);
const bset = (id, v) => js(`const s = document.querySelector("${id}"); s.value = "${v}"; s.dispatchEvent(new Event("change")); return 1;`);
/* ---------- 初期設定 ---------- */
await load();
{ const q = v => js(`return ${v}`), press = async sel => { await js(`document.querySelector(${JSON.stringify(sel)}).click(); return 1;`); await sleep(150); }, choose = async (sel, v) => { await js(`const s = document.querySelector(${JSON.stringify(sel)}); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(200); };
  await js(`window.confirm = () => true; return 1;`);
  const step = () => q(`document.querySelector("#suStep, .steps .on")?.textContent.replace(/^\\S+ /, "") || ""`);
  eq("空の家計簿を開くと、初期設定が出る（「あとで設定する」も上のタブも出さない）", [await step(), await q(`document.querySelectorAll("#suAs [data-asdel]").length`), await q(`document.querySelector("#tabs").hidden`), await q(`!!document.querySelector("#suSkip")`)], ["資産", 2, true, false]);
  eq("初期設定: 見せるのは今の段だけ（ほかの段の名前やボタンは出さない）", await q(`[document.querySelectorAll("[data-step]").length, ["月の区切り", "収入と支出", "ラベル", "住民税"].some(n => document.querySelector(".card").textContent.includes(n))]`), [0, false]);
  await typeInto('[data-path="assets|1|balance"]', "300000"); await press('[data-asset-kind="emoney"]');
  eq("初期設定: 資産の残高を入れ、選んだ名前で足せる", await q(`[...document.querySelectorAll("#suAs tbody tr")].map(r => [...r.querySelectorAll("input")].map(i => i.value))`), [["現金", ""], ["銀行口座", "300,000"], ["電子マネー", ""]]);
  await press('[data-asdel="2"]'); eq("初期設定: 資産を消せる", await q(`document.querySelectorAll("#suAs [data-asdel]").length`), 2);
  const say = () => q(`document.querySelector("#status").textContent`), kinds = () => q(`[...document.querySelectorAll("#suAs tbody tr")].map(r => r.querySelector("[data-kind]")?.value || r.querySelector("[data-kind-fixed]")?.dataset.kindFixed)`);
  await press('[data-asdel="0"]'); const why = await say();
  eq("初期設定: 最後の現金・銀行口座は消せず、一番上の現金・銀行口座の種類は選択欄にせず固定", [why.includes("1 件ずつ必ず"), await kinds(), await q(`[document.querySelectorAll("#suAs select[data-kind]").length, [...document.querySelectorAll("#suAs .kind")].map(e => e.textContent)]`)], [true, ["cash", "bank"], [0, ["現金", "銀行口座"]]]);
  await press('[data-asset-kind="cash"]'); eq("初期設定: 2 件目の現金は、種類を選べる", await q(`[...document.querySelectorAll("#suAs tbody tr")].map(r => !!r.querySelector("select[data-kind]"))`), [false, false, true]); await press('[data-asdel="2"]');
  await typeInto('[data-path="assets|0|name"]', ""); await sleep(150); const gate = () => q(`[document.querySelector("#suNext").disabled, !!document.querySelector("#suNeed")]`), g1 = await gate();
  await typeInto('[data-path="assets|0|name"]', "財布"); await sleep(150); await typeInto('[data-path="assets|1|name"]', "みずほ"); await sleep(150); eq("初期設定: 現金と銀行口座がそろうまで、次へ進めない", [g1, await gate(), await kinds()], [[true, true], [false, false], ["cash", "bank"]]);
  await press("#suNext"); await choose('[data-day="payday"]', "25"); await press("#suNext"); const n = await q(`document.querySelectorAll("#suExT tbody tr").length`);
  await press("#suEx"); const added = await q(`document.querySelectorAll("#suExT tbody tr").length`); await js(`[...document.querySelectorAll('#suExT [data-del]')].at(-1).click(); return 1;`); await sleep(150);
  eq("初期設定: 支出の項目を足して消せる", [await step(), added - n, await q(`document.querySelectorAll("#suExT tbody tr").length`) - n], ["収入と支出", 1, 0]);
  eq("初期設定: 収入の入る先と支出の支払い元は、登録した資産から選ぶ", await q(`["#suInT", "#suExT"].map(t => [...document.querySelector(t + " [data-row-asset]").options].map(o => o.textContent))`), Array(2).fill(["未設定", "財布", "みずほ"]));
  const need = () => q(`[document.querySelector("#suNext").disabled, document.querySelector("#suNeed")?.textContent || ""]`), n1 = await need();
  // 1 行目はみずほ、ほかの行は財布を選ぶ（選ぶたびに描き直すので、毎回探し直す）
  const route = async t => { const n = await q(`document.querySelectorAll("${t} [data-row-asset]").length`); for (let i = 0; i < n; i++) await choose(`${t} tbody tr:nth-child(${i + 1}) [data-row-asset]`, i ? "as1" : "as2"); };
  await choose("#suInT [data-row-asset]", "as2"); const n2 = await need(); await route("#suInT"); const n3 = await need(); await route("#suExT");
  eq("初期設定: 入る先と支払い元を、すべての項目で選ぶまで次へ進めない", [n1, n2[1].includes("入る先"), n3, await need()],
    [[true, "「給与」「ボーナス」「副業」ほか 1 件の入る先を選んでください。使わない項目は ✕ で消せます。"], true, [true, "「家賃・住宅ローン」「電気」「ガス」ほか 13 件の支払い元を選んでください。使わない項目は ✕ で消せます。"], [false, ""]]);
  // 初期設定でも、収入・支出の行をつまみのドラッグと ↑↓ キーで並べ替えられる（確かめたら元に戻す）
  { const names = async k => (await serverDoc()).overview[k].map(r => r.name), key = async (sel, k) => { await js(`document.querySelector('${sel}').focus(); return 1;`); await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: k === "ArrowUp" ? 38 : 40 }); await waitSaved(); };
    const ex0 = await names("expenses"); await key('#suExT .grip[data-i="0"]', "ArrowDown"); const ex1 = await names("expenses");
    await key('#suExT .grip[data-i="1"]', "ArrowUp");
    // 0 行目を 1 回だけ画面の真ん中へ送り、そのあとは送らずに 0 行目と 1 行目の位置を測る
    const in0 = await names("incomes"), [x, y0, ty] = await js(`const g = i => document.querySelector('#suInT .grip[data-i="' + i + '"]'); g(0).scrollIntoView({ block: "center" });
      const a = g(0).getBoundingClientRect(), b = g(1).getBoundingClientRect(); return [a.left + a.width / 2, a.top + a.height / 2, b.top + b.height / 2];`);
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y: y0, button: "left", buttons: 1, clickCount: 1 });
    for (let k = 1; k <= 4; k++) { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: y0 + (ty - y0 + 8) * k / 4, button: "left", buttons: 1 }); await sleep(20); }
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y: ty + 8, button: "left", buttons: 0, clickCount: 1 }); await waitSaved(); const in1 = await names("incomes");
    await key('#suInT .grip[data-i="1"]', "ArrowUp");
    eq("初期設定: 支出は ↑↓ キー、収入はつまみのドラッグで並べ替えられ、戻せる", [ex1, in1, await names("expenses"), await names("incomes")],
      [[ex0[1], ex0[0], ...ex0.slice(2)], [in0[1], in0[0], ...in0.slice(2)], ex0, in0]); }
  await press("#suNext"); await js(`document.querySelector("#suLabel [name=label]").value = "ペット"; document.querySelector("#suLabel button").click(); return 1;`); await sleep(150);
  const labels = () => q(`[...document.querySelectorAll("#suLabels .chip")].map(e => e.firstChild.textContent)`), l1 = await labels(); await js(`[...document.querySelectorAll("#suLabels .chip")].find(e => e.textContent.startsWith("ペット")).querySelector("button").click(); return 1;`); await sleep(150);
  eq("初期設定: ラベルは「振替」の前に足され、消せる", [l1.slice(-2), (await labels()).includes("ペット")], [["ペット", "振替"], false]);
  const keep = await labels(); for (let i = 1; i < keep.length; i++) await press("#suLabels [data-label-del]");
  const nl = await need(); await js(`document.querySelector("#suLabel [name=label]").value = ${JSON.stringify(keep[0])}; document.querySelector("#suLabel button").click(); return 1;`); await sleep(150);
  eq("初期設定: ラベルが 1 つも無いと、次へ進めない", [nl[0], nl[1], (await need())[0]], [true, "ラベルを 1 つ以上足してください。", false]);
  for (const l of keep.slice(1, -1)) { await js(`document.querySelector("#suLabel [name=label]").value = ${JSON.stringify(l)}; document.querySelector("#suLabel button").click(); return 1;`); await sleep(150); }
  await press("#suNext"); await press('[data-pattern="saving"]'); eq("初期設定: 予算を選べる", [await step(), await q(`document.querySelector(".choice.on").textContent.slice(0, 2)`)], ["予算", "節約"]); await press('[data-pattern="normal"]');
  { if (!await q(`!!document.querySelector("#suBt")`)) await press("#suAvg"); // 予算の項目が無ければ全国平均の項目を入れる
    const bn = async () => (await serverDoc()).budget.items.map(it => it.name), b0 = await bn();
    await js(`document.querySelector('#suBt .grip[data-i="0"]').focus(); return 1;`); await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 }); await waitSaved();
    const b1 = await bn(), f = await q(`[document.activeElement?.closest("table")?.id, document.activeElement?.dataset.i]`);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 }); await waitSaved();
    eq("初期設定: 予算の項目も ↑↓ キーで並べ替えられ、フォーカスは動かした行に残る", [b0.length > 1, b1, f, await bn()], [true, [b0[1], b0[0], ...b0.slice(2)], ["suBt", "1"], b0]); }
  // 社会保険: 種類を選ぶまで進めない。協会けんぽは支部を選ぶと料率が自動で入る。共済組合・その他は手入力の料率
  const kindSel = '#suIns [data-path="salary|settings|healthKind"]', ins = () => q(`[...document.querySelectorAll("#suIns tr")].map(r => r.cells[0].textContent)`);
  await press("#suNext"); const i0 = [await step(), await need(), await q(`[...document.querySelector('${kindSel}').options].map(o => o.textContent)`), await ins()];
  await choose(kindSel, "協会けんぽ"); const i1 = [await need(), await ins()];
  await choose('#suIns [data-path="salary|settings|healthPref"]', "東京都"); const i2 = [await need(), await q(`document.querySelector('#suIns [data-path="salary|settings|healthRate"]').tagName`)];
  await choose(kindSel, "国民健康保険・国民年金"); const i3 = [await need(), await ins(), await q(`document.querySelector('#suIns [data-path="salary|settings|pensionRate"]').textContent`)];
  await choose(kindSel, "健康保険組合"); const u0 = [await need(), await q(`[...document.querySelector('#suIns [data-path="salary|settings|healthUnion"]').options].map(o => o.textContent).slice(0, 2)`)];
  await choose('#suIns [data-path="salary|settings|healthUnion"]', "関東ITソフトウェア健康保険組合"); const u1 = [await need(), await q(`document.querySelector('#suIns [data-path="salary|settings|healthRate"]').textContent`), await ins()];
  eq("初期設定: 健康保険組合は一覧から選ぶと料率が入る（一覧に無ければ手入力の料率のまま）", [u0, u1], [[[false, ""], ["一覧に無い組合（料率を手入力）", "関東ITソフトウェア健康保険組合"]], [[false, ""], "4.635", ["健康保険", "組合", "介護保険", "健康保険料率 %", "厚生年金保険料率 %", "雇用保険料率 %", "子ども・子育て支援金率 %"]]]);
  await choose('#suIns [data-path="salary|settings|healthUnion"]', "");
  await choose(kindSel, "共済組合・その他"); const i4 = [await need(), await q(`document.querySelector('#suIns [data-path="salary|settings|healthRate"]').value`)];
  eq("初期設定: 社会保険は種類を選ぶまで進めず、協会けんぽは支部、国保は給与から引かず、共済は手入力の料率", [i0, i1, i2, i3, i4], [
    ["社会保険", [true, "健康保険の種類を選んでください。"], ["選んでください", "協会けんぽ", "健康保険組合", "船員保険", "共済組合・その他", "国民健康保険・国民年金"], ["健康保険", "雇用保険料率 %"]],
    [[true, "協会けんぽの支部（都道府県）を選んでください。"], ["健康保険", "支部", "介護保険", "健康保険料率 %", "厚生年金保険料率 %", "雇用保険料率 %", "子ども・子育て支援金率 %"]],
    [[false, ""], "SPAN"],
    [[false, ""], ["健康保険", "厚生年金保険料率 %", "雇用保険料率 %", "子ども・子育て支援金率 %"], "0"],
    [[false, ""], "5"]]);
  await press("#suNext"); await choose("#rsPref", "東京都"); eq("初期設定: 都道府県を選ぶと、市区町村を選べる", [await step(), await q(`document.querySelector("#rsCity").options.length > 20`)], ["住民税", true]);
  const r1 = await need(); await choose("#rsCity", "新宿区"); await waitSaved();
  eq("初期設定: 住民税の自治体を市区町村まで選ぶまで、はじめられない", [r1, await need()], [[true, "住民税の自治体を、都道府県と市区町村まで選んでください。"], [false, ""]]);
  await press("#suNext"); await waitSaved(); const d = await serverDoc();
  eq("初期設定: 「はじめる」で閉じ、設定が残る", [await step(), "setup" in d, d.overview.payday, d.assets[1].balance, !!d.assets[0].asOf, d.overview.incomes[0].asset, d.overview.expenses[0].asset], ["", false, 25, 300000, true, "as2", "as2"]);
  // 初期設定を終えると、続けて使い方の案内が出る。タブ・設定・❓ などを 1 つずつ囲み、戻る・次へで動く
  const tour = () => q(`(() => { const t = document.querySelector("#tour"); if (!t) return null; const h = t.querySelector(".tour-hole").getBoundingClientRect(); return [t.querySelector("#tourCount").textContent, t.querySelector("#tourTitle").textContent, Math.round(h.width) > 0, document.activeElement?.id]; })()`);
  const t1 = await tour(); await press("#tourNext"); const t2 = await tour(); await press("#tourBack"); const t3 = await tour();
  eq("初期設定のあと: 使い方の案内が出て、1 段目は真ん中・2 段目は収支タブを囲む。戻るで戻れる", [t1?.[1].startsWith("ようこそ"), t1?.[2], t1?.[3], t2?.[1], t2?.[2], t3?.[1] === t1?.[1]], [true, false, "tourNext", "🏠 収支", true, true]);
  const total = Number(t1[0].split(" / ")[1]); for (let i = 1; i < total; i++) await press("#tourNext");
  const tl = await tour(); await press("#tourNext");
  eq("使い方の案内: 最後は ❓ を囲み「はじめる」で閉じる", [tl?.[1], await q(`document.querySelector("#tourNext")?.textContent ?? "閉じた"`), await tour(), await q(`document.activeElement?.id`)], ["❓ 使い方", "閉じた", null, "helpBtn"]);
  await press("#helpBtn"); const h1 = await tour();
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(100);
  eq("使い方の案内: ❓ でいつでも開け、Esc で閉じる", [h1?.[0].startsWith("1 / "), await tour()], [true, null]);
  await load(); const again = await step(); await tab(2); await press("#setupBtn"); const open = await step(), navOpen = await q(`[document.querySelector("#tabs").hidden, document.querySelector(".card h2").textContent.startsWith("⚙️ 設定"), document.querySelectorAll(".steps [data-step]").length, document.querySelector("#tabs button.on")?.dataset.t]`);
  await press('[data-step="6"]'); const jump = await step(); await press('[data-step="1"]'); await choose('[data-day="payday"]', "27"); await press("#suSkip");
  const assetIn = async p => { await ovOpen(p); return q(`document.querySelector('[data-path="${p}"]').closest("tr").querySelector("[data-row-asset]")?.value`); };
  eq("収支タブ: 選んだ資産が出る", [await assetIn("overview|incomes|0|name"), await assetIn("overview|expenses|0|name")], ["as2", "as2"]); await ovClose();
  eq("初期設定: 次からは出ず、⚙️ で開くと設定の画面（明細タブからでも収支タブに移って色を付け、段を並べてどこへでも飛べる）。「閉じる」で収支タブへ戻る", [again, open, navOpen, jump, await step(), await q(`!!document.querySelector("#ovp")`)], ["", "資産", [false, true, 7, "overview"], "住民税", "", true]);
  await waitSaved(); }

// はじめにやること: 収支タブの上に出し、済んだものには ✅。「やってみる」でそのタブへ。「もう出さない」で消える
{ const q = v => js(`return ${v}`);
  const card = () => q(`(() => { const c = document.querySelector("#firstSteps"); return c && [c.querySelector("h2 .hint").textContent, [...c.querySelectorAll("li")].map(l => l.classList.contains("ok"))]; })()`);
  await tab(1); const c1 = await card();
  await js(`document.querySelector('[data-first-go="tx"]').click(); return 1;`); await sleep(150); const went = await q(`document.querySelector("#tabs button.on").dataset.t`);
  await tab(1); await js(`document.querySelector("#firstHide").click(); return 1;`); await sleep(150); const c2 = await card();
  await load(); const c3 = await card(); await js(`localStorage.removeItem("kakeibo.firstSteps"); return 1;`);
  eq("はじめにやること: 収支タブに出て、やってみるで明細タブへ。もう出さないで消え、開き直しても出ない", [c1?.[0], c1?.[1].length, went, c2, c3], ["0 / 4 済み", 4, "tx", null, null]); }

await tab(3);
eq("予算: 明細が無くても今月が選ばれ、12 か月から選べる", [(await bv()).slice(0, 2), await js(`return document.querySelector("#bMonth").options.length`)], [[Y, now.getMonth() + 1], 12]);
await bset("#bMonth", 1); await js(`document.querySelector("#bPrev").click(); return 1;`);
{ const v = await bv(); eq("予算: 1月で ‹ を押すと前の年の 12 月", [v[0], v[1], v[2].includes("12月")], [Y - 1, 12, true]); }
await waitSaved();
{ const get = async () => (await serverDoc()).budget, b0 = await get();
  eq("予算: 空の家計簿に全国平均の 10 費目が入る", [b0.items.length, b0.items[0].normal, "useAverage" in b0, await js(`return document.querySelector(".hbar .r").textContent.includes("平均 77,394")`)], [10, 77394, false, true]);
  await typeInto('[data-path="budget|items|1|normal"]', "60000"); await bset("#bHouse", "single"); await waitSaved();
  const b1 = await get();
  eq("予算: 世帯を変えると平均のままの予算だけ変わり、直した予算は残る", [b1.items[0].normal, b1.items[1].normal, b1.items[1].saving ?? null], [49321, 60000, null]);
  const sv = '[data-path="budget|items|0|saving"]', auto = () => js(`return [document.querySelector('${sv}').value, document.querySelector('${sv}').placeholder, !!document.querySelector("#bDerive")]`);
  eq("予算: 節約は通常から自動で計算される", await auto(), ["", "41,900", false]);
  await typeInto(sv, "40000"); await sleep(150); eq("予算: 手で入れた節約はその額になる", await auto(), ["40,000", "41,900", true]);
  await typeInto(sv, ""); await sleep(150); eq("予算: 消すと自動に戻る", await auto(), ["", "41,900", false]); }
await bset("#bYear", Y); await bset("#bMonth", 5);
eq("予算: 年と月を選べる", (await bv()).slice(0, 2), [Y, 5]);
await tab(1);
const D0 = await serverDoc();
eq("空の家計簿に収支の項目が最初から入っている", [D0.overview.incomes.map(r => r.name).slice(0, 2), D0.overview.expenses.some(r => r.name === "食費"), D0.overview.expenses.every(r => r.group && !Object.keys(r.values).length)], [["給与", "ボーナス"], true, true]);
await load();
eq("既定の項目が収支表に出る", await js(`return [...document.querySelectorAll('#ovp [data-path$="|name"]')].filter(e => ["給与", "家賃・住宅ローン", "食費"].includes(e.value)).length`), 3);
const dates = payDates(Y);
D0.overview.year = Y;
const newAssets = D0.assets; delete D0.assets; // 資産を作る前からある家計簿と同じ形で始める
eq("空の家計簿には、現金と銀行口座が入っている", newAssets.map(x => x.kind), ["cash", "bank"]);
D0.overview.incomes = [{ id: "in1", name: "給与", account: "A銀行", values: Object.fromEntries(dates.filter((d, i) => i % 2 === 0).map(d => [d, 300000])) }];
D0.overview.expenses = [{ id: "ex1", group: "住居", name: "家賃", budget: 80000, values: Object.fromEntries(dates.filter((d, i) => i % 2 === 0).map(d => [d, 80000])) },
                        { id: "ex2", group: "通信", name: "スマホ", budget: null, values: {} }];
const T = (id, date, amount, description, label = "", deposit = 0) => ({ id, date, amount, deposit, description, balance: null, memo: "", label });
D0.transactions = [
  T("t1", `${Y}-11-20`, 1200, "V100001 SUPER MARKET", "食費"),
  T("t2", `${Y}-11-21`, 980, "V100002 SUPER MARKET"),
  T("t3", `${Y}-11-22`, 5000, "V100003 MOBILE SUICA", "交通費"),
  T("t4", `${Y}-11-22`, 5000, "V100003　モバイルＳｕｉｃａ"), // カードの明細と銀行の明細の二重
  T("t5", `${Y}-11-23`, 640, "V100004 CAFE BLUE"),
];
D0.salary.rows = [{ id: "s1", ym: `${Y}-01`, kind: "給与", gross: 300000, commute: 0, note: "見込み" }];
await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D0) });

/* ---------- 1. どのタブも表示でき、undefined・NaN が出ない ---------- */
await load();
const tabs = await js(`
  const out = [];
  for (let i = 1; i <= 5; i++) { document.querySelector("nav button:nth-child(" + i + ")").click(); await new Promise(r => setTimeout(r, 120));
    const t = document.querySelector("#view").innerText; out.push(t.length > 50 && !/undefined|NaN/.test(t)); }
  return out;`);
eq("5 つのタブが表示でき、undefined・NaN が出ない", tabs, [true, true, true, true, true]);
eq("固定費のタブは無い", await js(`return [...document.querySelectorAll("#tabs button")].map(b => b.dataset.t)`), ["overview", "tx", "budget", "salary", "tax"]);
{ await js(`localStorage.setItem("kakeibo.tab", "fixed"); return 1;`); await load();
  eq("前に固定費のタブを開いていても、収支のタブが開く", await js(`return [document.querySelector("#tabs button.on")?.dataset.t, !!document.querySelector("#ovp")]`), ["overview", true]);
  await js(`localStorage.setItem("kakeibo.tab", "setup"); return 1;`); await load();
  eq("覚えていたタブが setup でも、収支のタブが開く", await js(`return [document.querySelector("#tabs button.on")?.dataset.t, !!document.querySelector("#ovp")]`), ["overview", true]); }

/* ---------- 2. 収支: 年月の選択 ---------- */
await tab(1);
const nowM = now.getDate() > 10 ? now.getMonth() + 1 : now.getMonth(); // 最終引き落とし日（10日）まではその月。0 は前の年の 12 月
const pv = () => js(`return { y: +document.querySelector("#pvYear").value, m: +document.querySelector("#pvMonth").value,
  th: document.querySelector("#ovp thead th.cur")?.firstChild.textContent, n: document.querySelectorAll("#ovp thead th.cur").length, kpi: document.querySelector(".kpi .l").textContent,
  // 選んだ月の列が、予算の列のすぐ右（横に送れる限り）に見えているか
  shown: (() => { const th = document.querySelector("#ovp thead th.cur").getBoundingClientRect(), left = document.querySelector("#ovp thead th.sticky3").getBoundingClientRect(),
    sc = document.querySelector("#ovp").closest(".scroll"), view = sc.getBoundingClientRect();
    const atMax = sc.scrollLeft >= sc.scrollWidth - sc.clientWidth - 1;
    return th.left >= left.right - 1 && th.right <= view.right + 1 && (Math.abs(th.left - left.right) < 1 || atMax); })() }`);
let p = await pv();
if (nowM) eq("開いたときは今の期間の月", [p.y, p.m, p.th, p.kpi], [Y, nowM, `${nowM}/27`, `${nowM}月の収入`]);
await js(`const s = document.querySelector("#pvMonth"); s.value = "5"; s.dispatchEvent(new Event("change")); return 1;`); await sleep(200);
p = await pv(); eq("月を選ぶと KPI・表の列が変わり、その列が予算の右に来る", [p.m, p.th, p.kpi, p.shown], [5, "5/27", "5月の収入", true]);
await js(`document.querySelector("#pvNext").click(); return 1;`); await sleep(200);
p = await pv(); eq("› で次の月", [p.m, p.shown], [6, true]);
await tab(2); await tab(1);
p = await pv(); eq("別のタブから戻っても、選んだ月の列が見える", [p.m, p.shown], [6, true]);
await js(`const s = document.querySelector("#pvMonth"); s.value = "1"; s.dispatchEvent(new Event("change")); return 1;`); await sleep(150);
await js(`document.querySelector("#pvPrev").click(); return 1;`); await sleep(500);
p = await pv(); eq("1月で ‹ を押すと前の年の 12 月", [p.y, p.m, p.th, p.shown], [Y - 1, 12, "12/27", true]);
eq("年の切り替えは保存される", (await (await sleep(600), serverDoc())).overview.year, Y - 1);
await js(`document.querySelector("#pvNow").click(); return 1;`); await sleep(500);
p = await pv(); if (nowM) eq("今月へで今の期間に戻る", [p.y, p.m], [Y, nowM]);
await js(`document.querySelector('.chart [data-m="3"]').click(); return 1;`); await sleep(200);
p = await pv(); eq("グラフの棒を押すとその月", [p.m, p.th], [3, "3/27"]);
const kpi3 = await js(`return [...document.querySelectorAll(".kpi .v")].slice(0, 3).map(e => e.textContent)`);
eq("選んだ月の収入・支出・収支差", kpi3, ["300,000", "80,000", "220,000"]);

eq("表に出るのは選んだ月の 2 つの日だけ", p.n, 2);
await bset("#ovPayday", 25); await bset("#ovLastDebit", 31); await waitSaved();
{ const O = (await serverDoc()).overview, th = () => js(`return [...document.querySelectorAll("#ovp thead th.cur")].map(e => e.firstChild.textContent)`);
  eq("給料日と固定費最終引き落とし日を変えられ、入れた金額は残る", [O.paydays, O.lastDebits, await th(), await js(`return document.querySelector(".kpi .v").textContent`)], [{ [`${Y}-03`]: 25 }, { [`${Y}-03`]: 31 }, ["3/25", "3/31"], "300,000"]);
  await js(`document.querySelector("#pvNext").click(); return 1;`); await sleep(150); eq("給料日は次の月にも効き、引き落とし日は効かない", await th(), ["4/25", "5/10"]);
  await js(`document.querySelector("#pvPrev").click(); return 1;`); await sleep(150);
  await js(`window.confirm = () => true; document.querySelector("[data-all=lastDebit]").click(); return 1;`); await sleep(150); await js(`document.querySelector("#pvNext").click(); return 1;`); await sleep(150);
  eq("すべての月をそろえられる", [await th(), await js(`return !!document.querySelector("[data-all=lastDebit]")`)], [["4/25", "4/30"], false]);
  await bset("#ovLastDebit", 10); await js(`document.querySelector("[data-all=lastDebit]").click(); return 1;`); await sleep(150); await js(`document.querySelector("#pvPrev").click(); return 1;`); await sleep(150);
  await bset("#ovPayday", 27); await sleep(150); eq("戻すと翌月 10日まで", await th(), ["3/27", "4/10"]); }

/* ---------- 前月をコピー（空いている欄だけ・式も写す） ---------- */
{ const at = (m, d) => `overview|expenses|1|values|${Y}-${m}-${d}`;
  await bset("#pvMonth", 8); await sleep(150);
  await js(`window.__msgs = []; window.alert = m => window.__msgs.push(["alert", m]); window.confirm = m => (window.__msgs.push(["confirm", m]), true); document.querySelector("#copyPrev").click(); return 1;`); await sleep(150);
  const none = await js(`return window.__msgs`), before = (await serverDoc()).overview.expenses[0].values[`${Y}-08-27`];
  eq("前月をコピー: 写せるものが無ければ知らせるだけ（入っている家賃は上書きしない）", [none.map(m => m[0]), /空いている欄にコピーできるものがありません/.test(none[0]?.[1]), before], [["alert"], true, 80000]);
  await bset("#pvMonth", 7); await sleep(150); await typeInto(`[data-path="${at("07", "27")}"]`, "1000+500"); await waitSaved();
  await bset("#pvMonth", 8); await sleep(150);
  await js(`window.__msgs = []; document.querySelector("#copyPrev").click(); return 1;`); await waitSaved();
  const msgs = await js(`return window.__msgs`), E = (await serverDoc()).overview.expenses;
  eq("前月をコピー: 確かめてから空いている欄に写し、式も写る", [msgs.map(m => m[0]), /7月の金額を8月にコピー/.test(msgs[0]?.[1]) && /空いている 1 欄/.test(msgs[0]?.[1]), E[1].values[`${Y}-08-27`], E[1].values.formulas?.[`${Y}-08-27`], E[0].values[`${Y}-08-27`]],
    [["confirm"], true, 1500, "=1000+500", 80000]);
  eq("前月をコピー: 表にも出る", await js(`return document.querySelector('[data-path="${at("08", "27")}"]').value`), "1,500");
  for (const m of ["08", "07"]) { await bset("#pvMonth", Number(m)); await sleep(150); await ovOpen(at(m, "27"));
    await js(`const e = document.querySelector('[data-path="${at(m, "27")}"]'); e.focus(); e.select(); return 1;`);
    for (const k of [["Backspace", 8], ["Enter", 13]]) for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: k[0], code: k[0], windowsVirtualKeyCode: k[1] }); await waitSaved(); }
  const back = (await serverDoc()).overview.expenses[1].values;
  eq("前月をコピー: 試した金額は消して戻す", [back[`${Y}-07-27`], back[`${Y}-08-27`]], [undefined, undefined]);
  await ovClose(); await bset("#pvMonth", 3); await sleep(150); }

/* ---------- 3. 金額の欄で計算できる・読めない式は元の値のまま・変換の Enter では離れない ---------- */
const smaPath = `overview|expenses|1|values|${Y}-03-27`;
await typeInto(`[data-path="${smaPath}"]`, "1000+234");
await waitSaved();
eq("式を入れて Enter → 計算した値が保存される", (await serverDoc()).overview.expenses[1].values[`${Y}-03-27`], 1234);
const fxCell = async () => (await ovOpen(smaPath), js(`const e = document.querySelector('[data-path="${smaPath}"]'); e.blur(); const a = e.value; e.focus(); const b = e.value; e.blur(); return [a, b, e.value];`));
eq("式: ふだんは計算した値、欄に入ると式、出ると値に戻る", await fxCell(), ["1,234", "=1000+234", "1,234"]);
await load(); await bset("#pvMonth", 3); await sleep(150); eq("式: 開き直しても残る", await fxCell(), ["1,234", "=1000+234", "1,234"]);
await ovOpen(smaPath); await js(`document.querySelector('[data-path="${smaPath}"]').focus(); return 1;`);
await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "End", code: "End", windowsVirtualKeyCode: 35 }); await cdp("Input.insertText", { text: "+66" });
await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await waitSaved();
eq("式: 続きを書き足すと計算し直す", [(await serverDoc()).overview.expenses[1].values[`${Y}-03-27`], await fxCell()], [1300, ["1,300", "=1000+234+66", "1,300"]]);
await typeInto(`[data-path="${smaPath}"]`, "1,234"); await waitSaved();
eq("式: 数字に書き直すと式は消える", await fxCell(), ["1,234", "1,234", "1,234"]);
await typeInto(`[data-path="${smaPath}"]`, "1234+");
await waitSaved();
await ovOpen(smaPath); eq("読めない式は元の値のまま", [(await serverDoc()).overview.expenses[1].values[`${Y}-03-27`], await js(`return document.querySelector('[data-path="${smaPath}"]').value`)], [1234, "1,234"]);
eq("読めない式はお知らせを出す", await js(`return document.querySelector("#status").textContent.includes("計算できない")`), true);
await ovOpen(smaPath); const ime = await js(`const e = document.querySelector('[data-path="${smaPath}"]'); e.focus();
  e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
  const kept = document.activeElement === e;
  e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  return [kept, document.activeElement === e];`);
eq("日本語変換の Enter では欄を離れず、ふつうの Enter で離れる", ime, [true, false]);
await typeInto(`[data-path="${smaPath}"]`, "３．５万");
await waitSaved();
eq("全角・万も読める", (await serverDoc()).overview.expenses[1].values[`${Y}-03-27`], 35000);
await ovClose();

/* ---------- 4. 収支表（PC）: セルに直接入力する・収入と支出は別の枠・予算までの列は横に送っても動かない ---------- */
{ const frame = await js(`const sc = document.querySelector("#ovp").closest(".scroll"); sc.scrollLeft = 500; await new Promise(r => setTimeout(r, 50));
  const b = document.querySelector("#ovp thead th.sticky3").getBoundingClientRect().left, s2 = document.querySelector("#ovp thead th.sticky2").getBoundingClientRect().right;
  return { fixed: Math.abs(b - s2) < 1, gaps: document.querySelectorAll("#ovp tr.gap").length, labels: [...document.querySelectorAll(".ovlabel")].map(e => e.textContent),
           colhead: document.querySelector("#ovp tr.colhead")?.textContent.slice(0, 7), phone: !!document.querySelector("#ovt") };`);
  eq("収支表（PC）: 予算の列は横に送っても動かない・収入と支出は別の枠・見出し", frame, { fixed: true, gaps: 1, labels: ["収入", "支出"], colhead: "分類小分類予算", phone: false });
  const gap = async width => { await cdp("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(200);
    return js(`const sc = document.querySelector("#ovp").closest(".scroll"); sc.scrollLeft = 500; await new Promise(r => setTimeout(r, 50)); return Math.abs(document.querySelector("#ovp thead th.sticky3").getBoundingClientRect().left - document.querySelector("#ovp thead th.sticky2").getBoundingClientRect().right) < 1;`); };
  eq("収支表（PC）: ウィンドウの幅を変えても、予算の列は左の列のすぐ右に止まる", [await gap(1700), await gap(900)], [true, true]); await cdp("Emulation.clearDeviceMetricsOverride"); await sleep(100);
  const D = await serverDoc(), P = "overview|expenses|1|";
  await typeInto(`[data-path="${P}group"]`, "手で書いた分類"); await typeInto(`[data-path="${P}budget"]`, "4000"); await waitSaved();
  const E = (await serverDoc()).overview.expenses;
  eq("収支表（PC）: 分類・予算をその場で直せる", [E[1].group, E[1].budget], ["手で書いた分類", 4000]);
  await js(`window.confirm = () => true; document.querySelector("#addEx").click(); return 1;`); await waitSaved();
  const added = (await serverDoc()).overview.expenses, last = added.at(-1).id;
  eq("収支表（PC）: 支出を足すと、画面は開かずに表の最後に出る", [added.length - E.length, await js(`return document.querySelector("#dlg").open`), await js(`return [...document.querySelectorAll('#ovp [data-del="ex"]')].at(-1).dataset.id`)], [1, false, last]);
  await js(`[...document.querySelectorAll('#ovp [data-del="ex"]')].at(-1).click(); return 1;`); await waitSaved();
  eq("収支表（PC）: ✕ で行を消せる", (await serverDoc()).overview.expenses.map(r => r.id), E.map(r => r.id));
  await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D) }); await load(); await bset("#pvMonth", 3); await sleep(150); }
await phone(true);
/* ---------- 4b. 収支表（スマホ）の形: 横にはみ出さない・収入と支出は別の枠・支出は分類ごとにまとまる ---------- */
{ const frame = await js(`const sc = document.querySelector("#ovt").closest(".scroll");
  return { fits: sc.scrollWidth <= sc.clientWidth + 1, inputs: document.querySelectorAll("#ovt input, #ovt select").length, gaps: document.querySelectorAll("#ovt tr.gap").length,
           labels: [...document.querySelectorAll(".ovlabel")].map(e => e.textContent), colhead: document.querySelector("#ovt tr.colhead .nm")?.textContent,
           groups: [...document.querySelectorAll("#ovt tr.grp .gname")].map(e => e.textContent).length > 0, noTotals: !/日程別|月の収支差/.test(document.querySelector("#ovt").textContent) };`);
  const D = await serverDoc(), groups = [...new Set(D.overview.expenses.map(r => r.group || "分類なし"))];
  eq("収支表: 横にはみ出さず、入力欄は置かない・収入と支出は別の枠・見出し", frame, { fits: true, inputs: 0, gaps: 1, labels: ["収入", "支出"], colhead: "分類・小分類", groups: true, noTotals: true });
  eq("収支表: 支出は分類ごとに 1 つの見出しにまとまる", await js(`return [...document.querySelectorAll("#ovt tr.grp .gname")].map(e => e.textContent)`), groups);
  // 分類の見出しの小計 ＝ その分類の小分類の合計
  const g = D.overview.expenses[1].group, sum = (D.overview.expenses.filter(r => r.group === g).reduce((a, r) => a + (Number(r.values[`${Y}-03-27`]) || 0), 0));
  eq("収支表: 分類の見出しに小計が出る", await js(`const b = [...document.querySelectorAll("#ovt tr.grp")].find(t => t.querySelector(".gname").textContent === ${JSON.stringify(g)}); return b.querySelector("td.amt").textContent`), sum.toLocaleString("ja-JP"));
  // 分類の見出しのつまみで、分類ごと並べ替える（↓ キー）
  eq("収支表: 分類が 2 つ以上ある（並べ替えのテストの前提）", groups.length >= 2, true);
  const heads = () => js(`return [...document.querySelectorAll("#ovt tr.grp .gname")].map(e => e.textContent)`), h0 = await heads();
  await js(`document.querySelector('.grip[data-grip="grp"][data-i="0"]').focus(); return 1;`);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 }); await waitSaved();
  const h1 = await heads(), E1 = (await serverDoc()).overview.expenses;
  eq("収支表: 分類の見出しのつまみで、小分類ごと分類を並べ替えられる", [h1.slice(0, 2), E1.filter(r => (r.group || "分類なし") === h0[0]).length === D.overview.expenses.filter(r => (r.group || "分類なし") === h0[0]).length ], [[h0[1], h0[0]], true]);
  // 行を押すと直す画面が開き、分類・小分類・予算・支払い元・2 つの日の金額の欄がそろった大きさで並ぶ
  await js(`document.querySelector('#ovt tr[data-id="${D.overview.expenses[1].id}"] td.amt').click(); return 1;`); await sleep(100);
  const dlg = await js(`const d = document.querySelector("#dlg"), f = [...d.querySelectorAll(".ovedit input, .ovedit select")].map(e => e.getBoundingClientRect());
    return { open: d.open, labels: [...d.querySelectorAll(".ovedit label > span:first-child")].map(e => e.textContent), sameSize: f.every(r => Math.abs(r.width - f[0].width) < 1 && Math.abs(r.height - f[0].height) < 1),
             cols: new Set(f.map(r => Math.round(r.left))).size };`);
  eq("収支表: 行を押すと直す画面が開き、欄は同じ大きさで 2 列にそろう", [dlg.open, dlg.labels.slice(0, 4), dlg.labels.length, dlg.sameSize, dlg.cols], [true, ["分類（ラベルから選ぶ）", "小分類", "予算（毎月）", "支払い元"], 6, true, 2]);
  // 分類はラベルから選ぶ。別のラベルにすると、その行はそのラベルの見出しの下へ移る。＋ で分類に小分類を足せる
  const to = await js(`const s = document.querySelector("#dlg .ovedit select[aria-label='分類']"); const opts = [...s.options].map(o => o.value);
    return { isSelect: s.tagName, labels: [...s.options].filter(o => o.value && !o.text.includes("（ラベルに無い）")).map(o => o.value), pick: opts.filter(v => v && v !== s.value && !${JSON.stringify(groups)}.includes(v)).at(-1) };`);
  eq("収支表: 分類は、設定したラベル（振替を除く）から選ぶ", [to.isSelect, to.labels.every(l => D.labels.includes(l)), to.labels.includes("振替")], ["SELECT", true, false]);
  await js(`const s = document.querySelector("#dlg .ovedit select[aria-label='分類']"); s.value = ${JSON.stringify(to.pick)}; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await waitSaved(); await ovClose();
  eq("収支表: 分類を変えると、その分類の見出しの下へ移る", await js(`const rows = [...document.querySelectorAll("#ovt tbody tr")], k = rows.findIndex(t => t.querySelector(".gname")?.textContent === ${JSON.stringify(to.pick)});
    return [k >= 0, rows[k + 1]?.dataset.id];`), [true, D.overview.expenses[1].id]);
  await js(`document.querySelector('#ovt [data-add-group="${to.pick}"]').click(); return 1;`); await waitSaved();
  const added = (await serverDoc()).overview.expenses;
  eq("収支表: ＋ で分類の最後に小分類が足され、名前を入れる画面が開く", [added.filter(r => r.group === to.pick).length, await js(`return [document.querySelector("#dlg").open, document.activeElement?.dataset.path?.endsWith("|name")]`)], [2, [true, true]]);
  await ovClose();
  // 今ある分類へ移すと、その分類の最後に入る（家計簿の並びの位置のままだと、分類の並びが飛ぶ）
  { const E0 = (await serverDoc()).overview.expenses, first = E0[0], dest = [...new Set(E0.map(r => r.group))].filter(g => g && g !== first.group).at(-1);
    await js(`document.querySelector('#ovt tr[data-id="${first.id}"] .nmb').click(); return 1;`); await sleep(100);
    const heads0 = await js(`return [...document.querySelectorAll("#ovt tr.grp .gname")].map(e => e.textContent)`);
    await js(`const s = document.querySelector("#dlg .ovedit select[aria-label='分類']"); s.value = ${JSON.stringify(dest)}; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await waitSaved();
    const still = await js(`return [document.querySelector("#dlg").open, document.querySelector("#dlg [data-path$='|name']")?.value]`); await ovClose();
    const got = await js(`const rows = [...document.querySelectorAll("#ovt tbody tr")], k = rows.findIndex(t => t.querySelector(".gname")?.textContent === ${JSON.stringify(dest)});
      let j = k + 1; while (rows[j + 1]?.classList.contains("ex")) j++; return [rows[j]?.dataset.id, [...document.querySelectorAll("#ovt tr.grp .gname")].map(e => e.textContent)];`);
    const expectHeads = E0.filter(r => r.group === first.group).length > 1 ? heads0 : heads0.filter(h => h !== first.group);
    eq("収支表: 今ある分類へ移すと、その分類の最後に入り、分類の並びは変わらない。画面は開いたまま同じ行を直せる", [got[0], got[1], still], [first.id, expectHeads, [true, first.name]]); }
  // 行の画面を閉じたあと、同じ画面の枠を使うほかの画面（ラベルの編集など）の中身を書き換えない
  await js(`document.querySelector("#ovt tr.ex .nmb").click(); return 1;`); await sleep(100); await ovClose(); await sleep(50);
  eq("収支表: 行の画面を閉じたあと、ほかの画面の入力で中身が書き換わらない", await js(`const d = document.querySelector("#dlg"), f = document.querySelector("#dlgForm");
    f.innerHTML = '<h3>ほかの画面</h3><input id="zz">'; d.showModal(); const z = document.querySelector("#zz"); z.value = "x"; z.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise(r => setTimeout(r, 150)); const h = f.querySelector("h3")?.textContent; d.close(); return h;`), "ほかの画面");
  // 金額を入れて欄を離れても、画面のボタンは作り直さない（押している途中に差し替わると、押したことにならない）。閉じると開いた行にフォーカスが戻る
  { const r1 = (await serverDoc()).overview.expenses[2];
    await js(`const b = document.querySelector('#ovt tr[data-id="${r1.id}"] .nmb'); b.focus(); b.click(); return 1;`); await sleep(100);
    await js(`window.__close = [...document.querySelectorAll("#dlgForm button")].find(b => b.textContent === "閉じる"); return 1;`);
    const p = await js(`return document.querySelector("#dlg .ovedit input[data-path*='|values|']").dataset.path`);
    await typeInto(`[data-path="${p}"]`, "1200+34", false); await js(`document.querySelector("#dlg .ovedit input[data-path$='|budget']").focus(); return 1;`); await waitSaved(); await sleep(100);
    const kept = await js(`return [window.__close.isConnected, document.querySelector('#dlg [data-path="${p}"]').value]`);
    await js(`window.__close.click(); return 1;`); await sleep(200);
    eq("収支表: 金額を入れて欄を離れても、閉じるボタンはそのまま。入れた欄は計算した値を出し、閉じると開いた行にフォーカスが戻る",
      [kept, await js(`const a = document.activeElement; return [a?.classList.contains("nmb"), a?.dataset.id]`)], [[true, "1,234"], [true, r1.id]]); }
  await ovClose(); await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D) }); await load(); await bset("#pvMonth", 3); await sleep(150); }
await phone(false);
eq("スマホの画面から PC の画面へ切り替わると、PC の表に描き直す", await js(`return [!!document.querySelector("#ovp"), !!document.querySelector("#ovt")]`), [true, false]);

/* ---------- 5. 明細: ラベルの反映・自動ラベル・二重の明細 ---------- */
await tab(2);
await js(`const s = document.querySelector("#txMonth"); s.value = "all"; s.dispatchEvent(new Event("change")); return 1;`); await sleep(200);
const idxOf = id => js(`return [...document.querySelectorAll("#txt select[data-label]")].find(s => s.closest("tr").querySelector('[data-path$="|description"]').value.includes(${JSON.stringify(id)}))?.dataset.label`);
const cafe = await idxOf("CAFE BLUE");
await js(`const s = document.querySelector('#txt select[data-label="${cafe}"]'); s.value = "外食費"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
await waitSaved();
let doc = await serverDoc();
eq("ラベルを選ぶとその明細に付く", doc.transactions.find(t => t.id === "t5").label, "外食費");
await js(`document.querySelector("#autoLabelBtn").click(); return 1;`); await waitSaved();
doc = await serverDoc();
eq("未分類にラベルを自動で付ける（似た内容・カードの番号）", [doc.transactions.find(t => t.id === "t2").label, doc.transactions.find(t => t.id === "t4").label], ["食費", "交通費"]);
await js(`document.querySelector("#dupBtn").click(); return 1;`); await sleep(200);
const dupRows = await js(`return document.querySelectorAll("#dlgForm input[data-i]").length`);
eq("二重の明細（カードと銀行）が見つかる", dupRows, 1);
await js(`document.querySelector("#dupGo").click(); return 1;`); await waitSaved();
doc = await serverDoc();
eq("二重の明細を消すと、前に入れたほうが残る", doc.transactions.map(t => t.id), ["t1", "t2", "t3", "t5"]);

await tab(3);
await bset("#bYear", Y); await bset("#bMonth", 11);
{ const actual = () => js(`return document.querySelector(".hbar .r").textContent.split(" / ")[0]`), nov = await actual(); await bset("#bMonth", 10);
  eq("予算: 選んだ月の明細だけが実績になる", [nov, await actual()], ["2,820", "0"]); }
eq("予算: 項目の表に明細ラベルの列は無い", await js(`const t = document.querySelector("#bt"); return [[...t.querySelectorAll("thead th")].map(e => e.textContent), new Set([...t.rows].map(r => r.cells.length)).size]`), [["項目", "通常", "節約", "超節約", ""], 1]);
eq("予算: 項目の表が横に送らずに収まる", await js(`const s = document.querySelector("#bt").closest(".scroll"); return s.scrollWidth <= s.clientWidth + 1`), true);
await tab(2);

/* ---------- 6. CSV の取り込み: 前後の重複を除く・ラベルの自動振り分け・選び直し ---------- */
const csv = [
  "年月日,お引出し,お預入れ,お取り扱い内容,残高",
  `${Y}/12/01,700,,"V200001　ＳＵＰＥＲ　ＭＡＲＫＥＴ",10000`,
  `${Y}/12/01,300,,"V200002　ＣＡＦＥ　ＢＬＵＥ／ｉＤ",9700`,
  `${Y}/12/01,700,,"V200001　ＳＵＰＥＲ　ＭＡＲＫＥＴ",9000`,   // 1 件はさんだ前後が同じ → 除く
  `${Y}/12/02,400,,"NEW SHOP",8600`,
  `${Y}/12/02,400,,"NEW SHOP",8200`,                             // 続けて同じ → 除く
  `${Y}/12/03,150,,"NEW SHOP",8050`,
  `${Y}/11/20,1200,,"V100001 SUPER MARKET",7000`,               // もう入っている → 取り込まない
].join("\n");
await js(`document.querySelector("#csvBtn").click(); await new Promise(r => setTimeout(r, 100));
  const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(csv)}], "bank.csv", { type: "text/csv" }));
  const inp = document.querySelector("#csvFile"); inp.files = dt.files; inp.dispatchEvent(new Event("change")); return 1;`);
await sleep(400);
const prev = await js(`return { text: document.querySelector("#csvPrev").innerText, labels: [...document.querySelectorAll("#csvPrev select")].map(s => s.value), dup: document.querySelectorAll("#csvPrev tr.dup").length }`);
eq("前後が同じ 2 件を除き、5 件を表示", prev.labels.length, 5);
eq("過去の明細からラベルを自動で振り分ける（全角・／ｉＤ も同じ店）", prev.labels, ["食費", "外食費", "", "", "食費"]);
eq("重複のお知らせ", [prev.text.includes("前後で同じ明細 2 件"), prev.text.includes("1 件はもう入っている"), prev.dup], [true, true, 1]);
await js(`const s = document.querySelectorAll("#csvPrev select")[2]; s.value = "日用品"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(150);
eq("ラベルを選び直すと同じ内容の未分類の行にも付く", await js(`return [...document.querySelectorAll("#csvPrev select")].map(s => s.value)`), ["食費", "外食費", "日用品", "日用品", "食費"]);
await js(`document.querySelector("#csvGo").click(); return 1;`); await waitSaved();
doc = await serverDoc();
const added = doc.transactions.filter(t => t.date.startsWith(`${Y}-12`));
eq("取り込むとラベル付きで 4 件増える（もう入っているものは除く）", [doc.transactions.length, added.map(t => t.label)], [8, ["食費", "外食費", "日用品", "日用品"]]);

/* ---------- 明細: 資産と振替 ---------- */
{ await tab(2); const D1 = await serverDoc(), q = v => js(`return ${v}`), kpi = () => js(`return [...document.querySelectorAll(".kpi .v")].slice(1, 3).map(e => +e.textContent.replaceAll(",", ""))`);
  eq("資産が無ければ、資産・振替の欄は出ない", await q(`[!!document.querySelector("#txt [data-asset]"), !!document.querySelector("#txAdd [name=transfer]"), !!document.querySelector("#asAdd")]`), [false, false, true]);
  const shownCols = () => q(`[!!document.querySelector("#txt [data-asset]"), !!document.querySelector("#txt [data-transfer]"), !!document.querySelector("#txAdd [name=transfer]"), !!document.querySelector("#txAssetFilter"), !!document.querySelector("#asNeed")]`);
  for (const i of [0, 1]) { if (i) eq("資産が 1 件では、どこから・どこへは使えない", await shownCols(), [false, false, false, false, true]);
    await js(`document.querySelector("#asAdd").click(); return 1;`); await sleep(150); await typeInto(`[data-path="assets|${i}|name"]`, ["銀行", "現金"][i]); await sleep(100); await typeInto(`[data-path="assets|${i}|balance"]`, ["100000", "5000"][i]); await sleep(100); }
  eq("資産が 2 件そろうと、どこから・どこへが使える", await shownCols(), [true, true, true, true, false]);
  { await typeInto('[data-path="assets|0|name"]', "三井住友"); await waitSaved(); const k = (await serverDoc()).assets.map(a => a.kind);
    await typeInto('[data-path="assets|0|name"]', "銀行"); await waitSaved(); eq("資産の名前を変えても、名前で決まっていた種類は変わらない", k, ["bank", undefined]); }
  { const n = await q(`document.querySelectorAll("#txt tbody tr").length`); eq("資産を選んでいない明細でも、どこから・どこへの両方を選べる", await q(`[...document.querySelectorAll("#txt [data-asset], #txt [data-transfer]")].filter(e => !e.disabled).length`), n * 2);
    const pick = (sel, v) => js(`const s = document.querySelector('#txt tbody tr ${sel}'); s.value = s.options[${v}].value; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`), t0 = async () => { const id = await q(`document.querySelector("#txt [data-asset]").dataset.asset`); await waitSaved(); const t = (await serverDoc()).transactions[id]; return [!!t.asset, !!t.transfer]; };
    await pick("[data-transfer]", 2); const a = await t0(); await pick("[data-asset]", 1); const b = await t0(); await pick("[data-transfer]", 0); await pick("[data-asset]", 0); eq("どこへを先に選んでから、どこからを選べる。両方とも戻せる", [a, b, await t0()], [[false, true], [true, true], [false, false]]); }
  const add = async (amount, desc, to) => { await js(`const f = document.querySelector("#txAdd"); f.date.value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); f.amount.value = "${amount}"; f.description.value = "${desc}"; f.transfer.value = ${to ? "f.transfer.options[" + to + "].value" : '""'}; f.querySelector("button").click(); return 1;`); await sleep(250); };
  await add(700, "おやつ"); const k0 = await kpi(); await add(20000, "ATM", 2);
  const left = () => js(`return [...document.querySelectorAll("#ast tbody tr")].map(r => r.cells[1].textContent)`);
  eq("資産: 支出と振替で残高が動き、合計は振替で変わらない", await left(), ["79,300", "25,000", "104,300"]);
  eq("振替: 出金・入金の合計は変わらない", await kpi(), k0);
  { const names = desc => js(`const r = [...document.querySelectorAll("#txt tbody tr")].find(r => r.querySelector('[data-path$="|description"]').value === "${desc}"); return [4, 5].map(i => { const s = r.cells[i].querySelector("select"); return s ? s.selectedOptions[0].textContent : r.cells[i].textContent; });`);
    eq("明細: どこからどこへ動いたかが並ぶ", [await names("ATM"), await names("おやつ"), await q(`[...document.querySelectorAll("#txt thead th")].slice(4, 6).map(e => e.textContent)`)], [["銀行", "現金"], ["銀行", "支出"], ["どこから", "どこへ"]]);
    eq("ラベル別の枠には、振替を出さない", await q(`document.querySelector(".grid2").textContent.includes("→ どこへ") || document.querySelector(".grid2").textContent.includes("20,000")`), false); }
  eq("ラベル別は ⇄ 振替だけを除き、振替のラベルも出す", await js(`const D = await (await fetch("/api/data")).json(); return [...document.querySelectorAll(".grid2 .hbar .r")].reduce((a, e) => a + +e.textContent.replaceAll(",", ""), 0) === +document.querySelectorAll(".kpi .v")[1].textContent.replaceAll(",", "") && document.querySelector(".grid2").textContent.includes("ラベル別（⇄ 振替を除く）")`), true);
  await add(500, "同じ資産", 1); await waitSaved();
  let d = await serverDoc(); eq("振替: 同じ資産どうしは追加しない", d.transactions.length, D1.transactions.length + 2);
  // 相手側の明細が先に入っているとき、1 件にまとめる
  const at = desc => js(`return [...document.querySelectorAll("#txt tbody tr")].findIndex(r => r.querySelector('[data-path$="|description"]').value === "${desc}")`), row = async (desc, sel, v) => { const n = await at(desc); await js(`window.confirm = () => true; const s = document.querySelectorAll("#txt tbody tr")[${n}].querySelector("${sel}"); s.value = s.options[${v}].value; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(200); };
  await add(3000, "引き出し"); await js(`const f = document.querySelector("#txAdd"); f.asset.value = f.asset.options[2].value; f.deposit.value = "3000"; f.description.value = "受け取り"; f.querySelector("button").click(); return 1;`); await sleep(250);
  eq("振替にする前は、両方の明細で残高が動く", await left(), ["76,300", "28,000", "104,300"]);
  await row("引き出し", "[data-transfer]", 1); await waitSaved(); d = await serverDoc();
  eq("振替: 相手側の明細を消して 1 件にまとめ、残高は二重に動かない", [await at("受け取り"), await left(), await kpi()], [-1, ["76,300", "28,000", "104,300"], k0]);
  // CSV の取り込みで資産と振替を選ぶ（銀行の CSV に、もう入っている現金側の入金の相手がある）
  { await js(`const f = document.querySelector("#txAdd"); f.asset.value = f.asset.options[2].value; f.deposit.value = "4000"; f.description.value = "現金の受け取り"; f.querySelector("button").click(); return 1;`); await sleep(250);
    const day = await q(`document.querySelector("#txAdd [name=date]").value`), n0 = await q(`document.querySelectorAll("#txt tbody tr").length`);
    await js(`document.querySelector("#csvBtn").click(); await new Promise(r => setTimeout(r, 100)); const dt = new DataTransfer(); dt.items.add(new File(["日付,出金,入金,内容\\n${day},4000,,ATM 出金\\n${day},6000,,ATM 出金2\\n${day},150,,パン屋\\n"], "b.csv", { type: "text/csv" })); const i = document.querySelector("#csvFile"); i.files = dt.files; i.dispatchEvent(new Event("change")); return 1;`); await sleep(300);
    const heads = () => q(`[...document.querySelectorAll("#csvPrev th")].map(e => e.textContent)`), base = ["日付", "出金", "入金", "内容", "ラベル"], pickA = v => js(`const s = document.querySelector("#impAsset"); s.value = s.options[${v}].value; s.dispatchEvent(new Event("change")); return 1;`);
    eq("CSV: 資産を選ばなければ、どこから・どこへは出ない", await heads(), base);
    await pickA(1); eq("CSV: 資産を選ぶと、どこから・どこへが出る", [await heads(), await q(`[...document.querySelectorAll("#csvPrev tbody tr")].map(r => r.cells[4].textContent)`)], [["日付", "出金", "入金", "内容", "どこから", "どこへ", "ラベル"], ["銀行", "銀行", "銀行"]]);
    for (const i of [0, 1]) await js(`const s = document.querySelector('[data-route="${i}"]'); s.value = s.options[1].value; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
    await pickA(0); eq("CSV: 資産を外すと、また隠れる", await heads(), base); await pickA(1);
    for (const i of [0, 1]) await js(`const s = document.querySelector('[data-route="${i}"]'); s.value = s.options[1].value; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
    await js(`document.querySelector("#csvGo").click(); return 1;`); await waitSaved();
    eq("CSV: 振替の相手がもう入っていれば 1 件にまとめ、残高は両方が 1 回ずつ動く", [await q(`document.querySelectorAll("#txt tbody tr").length`) - n0, await left(), (await q(`document.querySelector("#status").textContent`)).includes("振替にしました")], [2, ["66,150", "38,000", "104,150"], true]);
  }
  await js(`document.querySelector("[data-asdel]").click(); return 1;`); await sleep(150);
  eq("使っている資産は消さずに知らせる", await q(`[document.querySelectorAll("[data-asdel]").length, document.querySelector("#status").textContent.includes("消せません")]`), [2, true]);
  await js(`const s = document.querySelector("#txFilter"); s.value = "*transfer"; s.dispatchEvent(new Event("change")); return 1;`); await sleep(150);
  eq("振替だけに絞れる", await q(`document.querySelectorAll("#txt tbody tr").length`), 4);
  await js(`const s = document.querySelector("#txFilter"); s.value = ""; s.dispatchEvent(new Event("change")); return 1;`); await sleep(150); }

/* ---------- 給与: 自動で計算する欄は直せない・✎ で実績を直す・✓ と ↺ ---------- */
await tab(4);
const slipCell = k => js(`const e = document.querySelector('#salt [data-path="salary|rows|0|${k}"]'); return [e.tagName === "SPAN", e.textContent || e.value, e.title.startsWith("実績")];`);
eq("給与: 控除は自動計算で文字、総支給は入力できる", [await slipCell("std"), await slipCell("pension"), (await slipCell("employ"))[0], (await slipCell("gross"))[0]], [[true, "300,000", false], [true, "27,450", false], true, false]);
{ const net = () => js(`return +[...document.querySelectorAll(".kpi .v")][1].textContent.replaceAll(",", "")`), before = await net();
  await typeInto('#salt [data-path="salary|rows|0|reimburse"]', "3000+240"); await waitSaved();
  eq("給与: 立替費を入れると手取りにだけ足され、式も残る", [await net() - before, (await serverDoc()).salary.rows[0].reimburse, await js(`return document.querySelector('#salt [data-path="salary|rows|0|reimburse"]').dataset.formula`)], [3240, 3240, "=3000+240"]);
  await typeInto('#salt [data-path="salary|rows|0|reimburse"]', ""); await waitSaved(); eq("給与: 立替費を消すと元の手取りに戻る", await net(), before); }
await js(`document.querySelector("#salt [data-edit]").click(); return 1;`); await sleep(150);
await typeInto('#salt [data-path="salary|rows|0|health"]', "14000"); await waitSaved();
await js(`document.querySelector("#salt [data-edit]").click(); return 1;`); await sleep(150);
eq("給与: ✎ の行だけ額を直せて、終えると実績の額として文字に戻る", [await slipCell("health"), (await serverDoc()).salary.rows[0].health], [[true, "14,000", true], 14000]);
await js(`window.confirm = () => true; document.querySelector("#salt [data-auto]").click(); return 1;`); await waitSaved();
{ const note = () => js(`const e = document.querySelector('#salt [data-path="salary|rows|0|note"]'); return [e.tagName, e.value, [...e.options].map(o => o.value)];`);
  const a = await note(); await js(`const e = document.querySelector('#salt [data-path="salary|rows|0|note"]'); e.value = "実績"; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await waitSaved();
  const r0 = (await serverDoc()).salary.rows[0]; eq("給与: 実績か見込みかを選べて、額は変わらない", [a, (await note())[1], r0.note, "health" in r0], [["SELECT", "見込み", ["実績", "見込み"]], "実績", "実績", false]);
  await js(`const e = document.querySelector('#salt [data-path="salary|rows|0|note"]'); e.value = "見込み"; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await waitSaved(); }
eq("給与: ↺ で自動計算に戻る", [(await slipCell("health"))[2], "health" in (await serverDoc()).salary.rows[0]], [false, false]);
{ const copy = i => js(`document.querySelectorAll("#salt [data-copy]")[${i}].click(); return 1;`), rows = async () => (await serverDoc()).salary.rows.map(r => [r.ym, r.kind, r.gross]);
  await copy(0); await waitSaved(); eq("給与: コピーで翌月の行ができる", [await rows(), await js(`return document.querySelectorAll("#salt [data-copy]").length`)], [[[`${Y}-01`, "給与", 300000], [`${Y}-02`, "給与", 300000]], 2]);
  await copy(0); await waitSaved(); eq("給与: 翌月の行がもうあれば作らず、知らせる", [(await rows()).length, await js(`return document.querySelector("#status").textContent.includes("もうある")`)], [2, true]);
  await js(`window.confirm = () => true; document.querySelectorAll("#salt [data-del]")[1].click(); return 1;`); await waitSaved(); }
const rateCell = k => js(`const e = document.querySelector('[data-path="salary|settings|${k}"]'); return [e.tagName === "SPAN", e.textContent || e.value];`);
eq("給与の設定: 厚生年金は自動、健康保険組合などの料率は手入力", [await rateCell("pensionRate"), await rateCell("healthRate")], [[true, "9.15"], [false, "5"]]);
const setSel = (k, v) => js(`const s = document.querySelector('[data-path="salary|settings|${k}"]'); s.value = "${v}"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
await setSel("healthKind", "協会けんぽ"); await sleep(150); await setSel("healthPref", "東京都"); await sleep(150);
eq("給与の設定: 協会けんぽと都道府県を選ぶと健康保険料率も自動", (await rateCell("healthRate"))[0], true);
await setSel("healthKind", "国民健康保険・国民年金"); await sleep(150);
eq("給与の設定: 国民健康保険・国民年金は、健康保険料率の欄を出さず、厚生年金・支援金は 0", [await js(`return !!document.querySelector('[data-path="salary|settings|healthRate"]')`), await rateCell("pensionRate"), await rateCell("childRate")], [false, [true, "0"], [true, "0"]]);
await setSel("healthKind", "共済組合・その他"); await waitSaved();
eq("給与の設定: 使っている表が分かる", await js(`return [document.querySelector("#payInfo").textContent.includes("組み込んだ表"), !!document.querySelector("#payNow")]`), [true, true]);

/* ---------- 7. 税金: 障害者控除の選択で税額が変わる ---------- */
await tab(5);
eq("税金タブ: 給与タブから出る額は文字、控除は入力できる", await js(`const f = k => { const e = document.querySelector('#taxt [data-path$="|' + k + '"]'); return [e.tagName === "SPAN", (e.textContent || e.value) !== ""]; };
  return ["salary", "social", "withheld", "residentPaid", "lifeGeneral"].map(f);`), [[true, true], [true, true], [true, true], [false, false], [false, false]]); // 払った住民税は、前の年の所得が無いので入力
const taxVal = () => js(`return document.querySelector(".kpi .v").textContent`);
await js(`const s = document.querySelector('select[data-path="tax|years|${Y}|disability"]'); s.value = "一般"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
await waitSaved();
eq("障害者控除を選ぶと保存される", (await serverDoc()).tax.years[String(Y)].disability, "一般");
{ const ded = () => js(`const tr = [...document.querySelectorAll("#taxt tr")].find(r => r.cells[0].textContent === "配偶者・扶養・ひとり親など"); return tr.cells[1].textContent;`);
  const before = await ded();
  await js(`const s = document.querySelector('select[data-path="tax|years|${Y}|spouse"]'); s.value = "一般"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
  await waitSaved();
  eq("配偶者控除を選ぶと保存され、所得税の控除に 38万が入る", [(await serverDoc()).tax.years[String(Y)].spouse, before, await ded()], ["一般", "0", "380,000"]);
  await js(`const s = document.querySelector('select[data-path="tax|years|${Y}|spouse"]'); s.value = ""; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
  await waitSaved();
}
eq("障害者控除・その他の所得控除は家族・医療費などの控除の枠に入り、取得の状態が出る", await js(`
  const sec = [...document.querySelectorAll("#taxt .tsec")].find(x => x.querySelector(".ovlabel").textContent.startsWith("家族"));
  return { dis: !!sec.querySelector('[data-path$="|disability"]'), other: !!sec.querySelector('[data-path$="|otherDed"]'),
           info: document.querySelector("#ratesInfo").textContent.includes("まだ国税庁から取っていません"), btn: !!document.querySelector("#ratesNow") };`),
  { dis: true, other: true, info: true, btn: true });
eq("取得した金額が無ければ /api/deduction-rates は空", await js(`return await (await fetch("/api/deduction-rates")).json();`), {});
eq("税金タブ: 一番上で年を選び、選んだ 1 年分をセクションごとの枠にして横に並べる", await js(`
  const v = document.querySelector("#view"), cols = [...document.querySelectorAll("#taxt .tcol")];
  return { first: v.firstElementChild.className, second: v.children[1].dataset.fold, year: document.querySelector("#tyYear").value,
           frames: document.querySelectorAll("#taxt tr.colhead.start").length, ends: document.querySelectorAll("#taxt tr.end").length,
           cols: document.querySelector("#taxt tr.colhead").cells.length,
           perColumn: cols.map(c => c.querySelectorAll(".ovlabel").length),
           sideBySide: innerWidth > 1100 ? new Set(cols.map(c => Math.round(c.getBoundingClientRect().top))).size === 1 : "narrow",
           overflow: [...document.querySelectorAll("#taxt table")].some(t => t.scrollWidth > t.parentElement.clientWidth + 1) };`),
  { first: "period", second: "tax-resident", year: String(Y), frames: 5, ends: 5, cols: 2, perColumn: [2, 2, 1], sideBySide: true, overflow: false });
// 源泉徴収票の PDF を取り込む（tests/fixtures/slip.pdf は架空の値。パスワード 0401）
{ await js(`document.querySelector("#slipBtn").click(); await new Promise(r => setTimeout(r, 100));
    const b = Uint8Array.from(atob("${readFileSync(join(ROOT, "tests/fixtures/slip.pdf")).toString("base64")}"), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([b], "slip.pdf", { type: "application/pdf" }));
    const inp = document.querySelector("#slipFile"); inp.files = dt.files; inp.dispatchEvent(new Event("change")); return 1;`);
  const until = async e => { for (let i = 0; i < 100; i++) { if (await js(`return !!(${e})`)) return true; await sleep(100); } return false; };
  const pressGo = () => js(`document.querySelector("#slipGo").click(); return [document.querySelector("#dlg").open, document.querySelector("#slipGo")?.classList.contains("off"), document.querySelector("#slipWhy")?.textContent]`);
  eq("源泉徴収票: パスワードのかかった PDF は聞く。入れるボタンを押すと理由が出る", [await until(`!document.querySelector("#slipPass").hidden`), await pressGo()], [true, [true, true, "PDF のパスワードを入れて「開く」を押してください"]]);
  await js(`document.querySelector("#slipPw").value = "0401"; document.querySelector("#slipOpen").click(); return 1;`);
  eq("源泉徴収票: 読み取った額を見せる", [await until(`document.querySelector("#slipT")`), await js(`return [document.querySelector("#slipYear").value, [...document.querySelectorAll("#slipT tbody tr")].slice(0, 3).map(r => r.cells[3].textContent)]`)], [true, ["2024", ["3,500,000", "512,345", "69,900"]]]);
  eq("源泉徴収票: どの項目にも名前が出る", await js(`return [...document.querySelectorAll("#slipT tbody tr")].filter(r => /undefined/.test(r.textContent + r.querySelector("input").getAttribute("aria-label"))).length`), 0);
  { const pickYear = v => js(`const s = document.querySelector("#slipYear"); s.value = "${v}"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`), flip = on => js(`for (let i = 0; i < 20; i++) { const c = document.querySelector('#slipT input[data-i="' + i + '"]'); if (c && !c.disabled && c.checked !== ${on}) c.click(); } return 1;`);
    await flip(false); eq("源泉徴収票: チェックが無ければ、閉じずに理由を出す", await pressGo(), [true, true, "入れる項目にチェックを付けてください"]);
    await js(`document.querySelector("#slipYear").add(new Option("選ぶ", "")); return 1;`); await pickYear(""); eq("源泉徴収票: 年が決まっていなければ、選ぶように言う", (await pressGo())[2], "何年分かを選んでください");
    await pickYear(2024); eq("源泉徴収票: 入れられるときは、理由もボタンの薄い色も消える", await js(`return [document.querySelector("#slipGo").classList.contains("off"), document.querySelector("#slipWhy").textContent]`), [false, ""]); }
  await js(`document.querySelector("#slipGo").click(); return 1;`); await waitSaved();
  const D1 = await serverDoc(), t = D1.tax.years["2024"];
  eq("源泉徴収票: 選んだ項目がその年に入り、その年を表示する", [t.salary, t.social, t.withheld, t.quake, t.single, t.depGeneral, "lifeKaigo" in t, await js(`return document.querySelector("#tyYear").value`)], [3500000, 512345, 69900, 5000, "寡婦", "2", false, "2024"]);
  // 給与タブに 1 年分の明細があり、ほかの項目も同じなら、入れるものが無い
  { const rows = D1.salary.rows, pdf = readFileSync(join(ROOT, "tests/fixtures/slip.pdf")).toString("base64");
    D1.salary.rows = Array.from({ length: 12 }, (_, i) => ({ id: "z" + i, ym: `2024-${String(i + 1).padStart(2, "0")}`, kind: "給与", gross: 300000 })); await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) }); await load(); await tab(5);
    await js(`document.querySelector("#slipBtn").click(); const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob("${pdf}"), c => c.charCodeAt(0))], "slip.pdf")); const i = document.querySelector("#slipFile"); i.files = dt.files; i.dispatchEvent(new Event("change")); return 1;`);
    await until(`!document.querySelector("#slipPass").hidden`); await js(`document.querySelector("#slipPw").value = "0401"; document.querySelector("#slipOpen").click(); return 1;`); await until(`document.querySelector("#slipT")`);
    const p = await pressGo(); eq("源泉徴収票: 給与タブの額を使っていて入れる項目が無いときは、その理由を出す", [p[0], p[1], p[2].startsWith("入れる項目がありません。給与収入（支払金額）・社会保険料は、給与タブの2024年")], [true, true, true]); if (!p[2].startsWith("入れる")) console.log(p, await js(`return document.querySelector("#slipT").innerText`));
    if (process.env.SHOT) { const { data } = await cdp("Page.captureScreenshot", {}); (await import("node:fs")).writeFileSync(process.env.SHOT, Buffer.from(data, "base64")); }
    await js(`document.querySelector("#dlg").close("cancel"); return 1;`); D1.salary.rows = rows; }
  // 住民税: 過去の所得から出せない月は入力欄。1 か月入れると、同じ年度の月は文字になる
  { const rows = D1.salary.rows, years = D1.tax.years;
    D1.salary.rows = Array.from({ length: 12 }, (_, i) => ({ id: "w" + i, ym: `${Y}-${String(i + 1).padStart(2, "0")}`, kind: "給与", gross: 300000 })); D1.tax.years = {}; await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) }); await load(); await tab(4);
    const kinds = () => js(`return [...document.querySelectorAll('#salt [data-path$="|residentTax"]')].map(e => e.tagName[0]).join("")`), put = async (i, v) => { await js(`const e = document.querySelectorAll('#salt [data-path$="|residentTax"]')[${i}]; e.value = "${v}"; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(200); };
    const paid = () => js(`const e = document.querySelector('#taxt [data-path$="|residentPaid"]'); return [e.tagName, e.value || e.textContent, e.closest("tr").querySelector(".hint")?.textContent.includes("給与収入が分からない") ?? false];`);
    eq("住民税: 出せない月は入力欄", await kinds(), "IIIIIIIIIIII"); await tab(5); eq("税金タブ: 住民税を出せない年は入力欄と理由", await paid(), ["INPUT", "", true]); await tab(4);
    await put(0, 9000); await put(5, 12500); await put(6, 12000); eq("住民税: 入れた月と同じ年度の月は文字になる", await kinds(), "ISSSSIISSSSS");
    await tab(5); eq("税金タブ: 住民税がそろえば合計を文字で出す", await paid(), ["SPAN", "129,500", false]); await waitSaved(); await load();
    D1.salary.rows = rows; D1.tax.years = years; }
  delete D1.tax.years["2024"]; await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) }); await load(); await tab(5); }
// 年が 1 つしか無ければ ‹ › は押せない。2 つ目の年（翌年）の入力を足すと、› で送れて「今年へ」で戻れる
eq("税金タブ: 年が 1 つなら前後の年には送れない", await js(`return [document.querySelector("#tyPrev").disabled, document.querySelector("#tyNext").disabled]`), [true, true]);
{ const D1 = await serverDoc(); D1.tax.years[String(Y + 1)] = { furusato: 10000 }; await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) }); }
await load(); await tab(5);
await js(`document.querySelector("#tyNext").click(); return 1;`);
eq("税金タブ: 次の年に送ると、表の入力欄とカードがその年になる", await js(`return { path: document.querySelector("#taxt [data-path]").dataset.path, kpi: document.querySelector(".kpi .l").textContent.slice(0, 5), now: !!document.querySelector("#tyNow"), next: document.querySelector("#tyNext").disabled };`),
  { path: `tax|years|${Y + 1}|salary`, kpi: `${Y + 1}年`, now: true, next: true });
await js(`document.querySelector("#tyNow").click(); return 1;`);
eq("税金タブ: 今年へで戻る", await js(`return document.querySelector("#tyYear").value`), String(Y));
// 住民税の自治体設定は、表示中の年に払う年度に使う 1 行だけ。「＋ 年度から設定を変える」でその年度の行を足す
const rsInfo = () => js(`const f = document.querySelector('[data-fold="tax-resident"]');
  return { summary: f.querySelector("summary").textContent, rows: f.querySelectorAll("#rst tbody tr").length,
           from: f.querySelector("#rst tbody td").textContent, add: !!document.querySelector("#addRs"), path: f.querySelector("#rst [data-path]").dataset.path };`);
{ const before = (await serverDoc()).tax.resident.length, r = await rsInfo();
  eq("税金タブ: 自治体設定は表示中の年に払う年度の 1 行だけ", [r.summary.includes(`${Y}年度`), r.rows], [true, 1]);
  if (r.add) {
    await js(`document.querySelector("#addRs").click(); return 1;`); await waitSaved();
    const doc2 = await serverDoc(), r2 = await rsInfo();
    eq("税金タブ: 年度から設定を変えると、その年度の行が足されて表示もその行になる",
       [doc2.tax.resident.length, doc2.tax.resident.some(x => x.from === Y), r2.from.startsWith(`${Y}年度`), r2.add, r2.path.startsWith("tax|resident|")],
       [before + 1, true, true, false, true]);
  }
  await js(`document.querySelector("#tyNext").click(); return 1;`);
  const r3 = await rsInfo();
  eq("税金タブ: 次の年ではその年度に使う設定（前の年度からの引き続き）を見せる", [r3.summary.includes(`${Y + 1}年度`), r3.rows, r3.add], [true, 1, true]);
  await js(`document.querySelector("#tyNow").click(); return 1;`);
}
// 自治体を選ぶと、その自治体の税率と均等割が入る（表示中の年度の行）
{ const pick = (id, v) => js(`const e = document.querySelector("#${id}"); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
  const keep = (await serverDoc()).tax.resident.filter(x => x.from <= Y).sort((a, b) => a.from - b.from).at(-1);
  await pick("rsPref", "大阪府"); await waitSaved();
  const mid = (await serverDoc()).tax.resident.filter(x => x.from <= Y).sort((a, b) => a.from - b.from).at(-1);
  eq("税金タブ: 都道府県だけ選んだときは税率・均等割を変えない", [mid.pref, mid.cityRate, mid.prefRate, mid.flatCity, mid.flatPref], ["大阪府", keep.cityRate, keep.prefRate, keep.flatCity, keep.flatPref]);
  await pick("rsCity", "大阪市"); await waitSaved();
  const D2 = await serverDoc(), rows = D2.tax.resident, r = rows.filter(x => x.from <= Y).sort((a, b) => a.from - b.from).at(-1);
  eq("税金タブ: 自治体を選ぶと税率・均等割・指定都市が入る", [r.pref, r.city, r.designated, r.cityRate, r.prefRate, r.flatCity, r.flatPref], ["大阪府", "大阪市", true, 8, 2, 3000, 2300]);
  eq("税金タブ: 選んだ自治体は年 1 回の自動更新の対象になり、取得の結果を知らせる", [r.auto, await js(`return document.querySelector("#status").textContent.includes("大阪市の税率を入れました")`)], [true, true]);
  eq("税金タブ: 選んだ自治体が画面に残り、税率の欄にも出る", await js(`return [document.querySelector("#rsPref").value, document.querySelector("#rsCity").value, document.querySelector('#rst [data-l="指定都市"]').textContent]`), ["大阪府", "大阪市", "該当"]);
  await js(`document.querySelector('[data-fold="tax-resident"]').open = true; return 1;`); await sleep(100);
  const off = () => js(`return document.querySelectorAll("#rst input").length`);
  eq("税金タブ: 自治体から入れた税率は文字で出る", await off(), 0);
  await js(`document.querySelector("#rsManual").click(); return 1;`); await sleep(150);
  eq("税金タブ: 「税率を手で直す」で入力できる", await off(), 5);
  await typeInto('#rst input[data-path$="|flatCity"]', "3100"); await waitSaved();
  const m = (await serverDoc()).tax.resident.find(x => x.from === r.from);
  eq("税金タブ: 税率を手で直すと自動更新の対象から外れる", [m.flatCity, m.auto], [3100, false]);
}

/* ---------- 行の並べ替え: つまみのドラッグと ↑↓ キー（収支の収入・支出、予算の項目） ---------- */
{ const D0 = await serverDoc(), D1 = structuredClone(D0), v = {};
  D1.overview.incomes = ["給与", "副業"].map((name, i) => ({ id: "din" + i, name, account: "", values: {} }));
  D1.overview.expenses = ["食費", "日用品", "交際費"].map((name, i) => ({ id: "dex" + i, group: "生活", name, values: {} }));
  D1.budget.items = ["食費", "日用品", "交際費"].map(name => ({ name, normal: 1000 }));
  await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) }); await load();
  const center = sel => js(`const e = document.querySelector('${sel}'); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  // from のつまみを押し、to の行の下の端あたりまで少しずつ動かして離す
  const drag = async (from, to, below = true) => {
    // from を 1 回だけ画面の真ん中へ送り、そのあとは送らずに from と to の位置を測る（送るたびに測ると、位置がずれることがある）
    const [x, y0, ty] = await js(`const a = document.querySelector('${from}'); a.scrollIntoView({ block: "center" }); const r = a.getBoundingClientRect(), t = document.querySelector('${to}').getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2, t.top + t.height / 2];`), dy = ty - y0 + (below ? 8 : -8);
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y: y0, button: "left", buttons: 1, clickCount: 1 });
    for (let k = 1; k <= 6; k++) { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: y0 + dy * k / 6, button: "left", buttons: 1 }); await sleep(20); }
    v.marked = await js(`return [!!document.querySelector("tr.dragging"), !!document.querySelector("tr.drop-before, tr.drop-after")]`);
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y: y0 + dy, button: "left", buttons: 0, clickCount: 1 }); await waitSaved();
  };
  await tab(1);
  await drag('.grip[data-grip="ex"][data-i="0"]', '.grip[data-grip="ex"][data-i="2"]');
  const afterEx = (await serverDoc()).overview.expenses.map(r => r.name);
  eq("収支: 支出の行をつまみでドラッグすると並びが変わり、動かしている間は行に印が付く", [afterEx, v.marked, await js(`return document.querySelectorAll("tr.dragging, tr.drop-before, tr.drop-after").length`)], [["日用品", "交際費", "食費"], [true, true], 0]);
  await drag('.grip[data-grip="ex"][data-i="0"]', '.grip[data-grip="in"][data-i="0"]', false);
  eq("収支: 支出の行は収入の一覧へは入らない（支出の先頭に止まる）", [(await serverDoc()).overview.incomes.map(r => r.name), (await serverDoc()).overview.expenses.map(r => r.name)], [["給与", "副業"], ["日用品", "交際費", "食費"]]);
  await js(`document.querySelector('.grip[data-grip="in"][data-i="0"]').focus(); return 1;`);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 }); await waitSaved();
  eq("収支: つまみにフォーカスして ↓ キーで 1 つ下へ動き、フォーカスは動かした行のつまみに残る", [(await serverDoc()).overview.incomes.map(r => r.name), await js(`const a = document.activeElement; return [a?.dataset.grip, a?.dataset.i]`)], [["副業", "給与"], ["in", "1"]]);
  await tab(3);
  await drag('.grip[data-grip="b"][data-i="2"]', '.grip[data-grip="b"][data-i="0"]', false);
  eq("予算: 項目の行をつまみでドラッグして並べ替える", (await serverDoc()).budget.items.map(i => i.name), ["交際費", "食費", "日用品"]);
  await js(`document.querySelector('.grip[data-grip="b"][data-i="0"]').focus(); return 1;`);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 }); await sleep(300);
  eq("予算: 先頭の行で ↑ キーを押しても動かない", (await serverDoc()).budget.items.map(i => i.name), ["交際費", "食費", "日用品"]);
  // 名前を書きかけのまま（Enter を押さずに）別の行を動かしても、書きかけの名前はその行に入る
  await js(`const t = document.querySelector('[data-path="budget|items|0|name"]'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return 1;`);
  await cdp("Input.insertText", { text: "（書きかけ）" }); // 人が打ったのと同じく、欄を離れると change が出る
  await drag('.grip[data-grip="b"][data-i="2"]', '.grip[data-grip="b"][data-i="0"]', false);
  eq("予算: 書きかけの欄があるままドラッグしても、書きかけの名前は元の行に入り、ほかの行の名前は消えない", (await serverDoc()).budget.items.map(i => i.name), ["日用品", "交際費（書きかけ）", "食費"]);
  // 描き直す前に続けて届いたキー（連打・押しっぱなし）は 1 回分だけ動かす
  await js(`const g = document.querySelector('.grip[data-grip="b"][data-i="0"]'); g.focus(); for (let k = 0; k < 2; k++) g.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); return 1;`); await waitSaved();
  eq("予算: ↓ キーを続けて送っても、描き直すまでは 1 つだけ動く（元に戻らない）", (await serverDoc()).budget.items.map(i => i.name), ["交際費（書きかけ）", "日用品", "食費"]);
  // ドラッグが取り消されたら（pointercancel）、印を消して動かさない
  const canceled = await js(`const g = document.querySelector('.grip[data-grip="b"][data-i="0"]'), r = g.getBoundingClientRect(), o = { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, clientX: r.left + 4, clientY: r.top + 4 };
    g.dispatchEvent(new PointerEvent("pointerdown", o)); g.dispatchEvent(new PointerEvent("pointermove", { ...o, clientY: r.top + 200 }));
    const during = !!document.querySelector("tr.dragging"); g.dispatchEvent(new PointerEvent("pointercancel", o)); await new Promise(res => setTimeout(res, 700));
    return [during, document.querySelectorAll("tr.dragging, tr.drop-before, tr.drop-after").length];`);
  eq("予算: ドラッグが取り消されると、印が消えて並びは変わらない", [canceled, (await serverDoc()).budget.items.map(i => i.name)], [[true, 0], ["交際費（書きかけ）", "日用品", "食費"]]);
  eq("並べ替えると、何件中何番目へ動かしたかを右上に出す（読み上げにも届く）", await js(`return document.querySelector("#status").textContent.includes("番目へ動かしました")`), true);
  // 欄に書いている途中でも、つまみをクリック（動かさずに離す）するとつまみが選ばれ、そのまま ↑↓ で動かせる
  { await js(`const t = document.querySelector('[data-path="budget|items|2|name"]'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return 1;`);
    await cdp("Input.insertText", { text: "！" });
    const [x, yy] = await center('.grip[data-grip="b"][data-i="1"]');
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y: yy, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    await sleep(300); const focused = await js(`const a = document.activeElement; return [a?.dataset.grip, a?.dataset.i]`);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 }); await waitSaved();
    eq("予算: 書いている途中につまみをクリックすると、書いた名前を確定してつまみが選ばれ、↑ キーで動く", [focused, (await serverDoc()).budget.items.map(i => i.name)], [["b", "1"], ["日用品", "交際費（書きかけ）", "食費！"]]);
    await js(`document.querySelector('.grip[data-grip="b"][data-i="0"]').focus(); return 1;`);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 }); await sleep(200);
    eq("予算: 先頭で ↑ キーを押すと、先頭だと知らせる", await js(`return document.querySelector("#status").textContent.includes("「日用品」は先頭です")`), true); }
  // 長い一覧: ドラッグの途中で表が描き直されても、ページは送られ続けず、印も残らず、並びも変わらない
  { const D2 = structuredClone(await serverDoc()); D2.budget.items = Array.from({ length: 30 }, (_, k) => ({ name: "項目" + k, normal: 1000 }));
    await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D2) }); await load(); await tab(3);
    const [x, y0] = await center('.grip[data-grip="b"][data-i="0"]'), H = await js(`return innerHeight`);
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y: y0, button: "left", buttons: 1, clickCount: 1 });
    for (let k = 1; k <= 4; k++) { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: y0 + (H - 2 - y0) * k / 4, button: "left", buttons: 1 }); await sleep(20); }
    await sleep(300); const s0 = await js(`return scrollY`);
    await js(`const t = document.querySelector('[data-path="budget|items|29|normal"]'); t.value = "2000"; t.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(300); // 別の欄の確定で描き直す
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y: H - 2, button: "left", buttons: 0, clickCount: 1 }); await sleep(200);
    const s1 = await js(`return scrollY`); await sleep(600); const s2 = await js(`return scrollY`); await waitSaved();
    const d = await serverDoc();
    // 上へ: 上に固定した見出しのすぐ下で止めると、ページが上へ送られる
    { const [gx, gy] = await center('.grip[data-grip="b"][data-i="29"]'), top = await js(`return document.querySelector("header").getBoundingClientRect().bottom`);
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: gx, y: gy, button: "left", buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 4; k++) { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: gx, y: gy + (top + 6 - gy) * k / 4, button: "left", buttons: 1 }); await sleep(20); }
      const u0 = await js(`return scrollY`); await sleep(400); const u1 = await js(`return scrollY`);
      await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: gx, y: top + 6, button: "left", buttons: 0, clickCount: 1 }); await waitSaved();
      eq("予算: 上に固定した見出しのすぐ下で止めると、ページが上へ送られる", [u0 > 0, u1 < u0], [true, true]);
      await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D2) }); await load(); await tab(3); }
    eq("予算: 下の端で止めるとページが送られ、ドラッグ中に描き直されたら送るのをやめて、並びは変えない", [s0 > 0, s2 === s1, await js(`return document.querySelectorAll("tr.dragging, tr.drop-before, tr.drop-after").length`), d.budget.items[0].name, d.budget.items[29].normal], [true, true, 0, "項目0", 2000]); }
  // 収支表の枠（縦 70vh）が画面の下にはみ出していても、画面の下の端で止めると送られる
  { const D3 = structuredClone(await serverDoc()); D3.overview.expenses = Array.from({ length: 25 }, (_, k) => ({ id: "fx" + k, group: "生活", name: "支出" + k, values: {} }));
    await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D3) }); await load(); await tab(1);
    const info = await js(`const b0 = document.querySelector("#ovp").closest(".scroll"); scrollTo(0, scrollY + b0.getBoundingClientRect().top - innerHeight * 0.45); await new Promise(r => setTimeout(r, 100)); // 枠の上を画面の半ばに置き、下を画面の外へはみ出させる
      const b = b0, g = document.querySelector('.grip[data-grip="ex"][data-i="0"]'), r = g.getBoundingClientRect();
      return { boxBottom: b.getBoundingClientRect().bottom, H: innerHeight, x: r.left + r.width / 2, y: r.top + r.height / 2, visible: r.bottom <= innerHeight };`);
    if (info.visible) {
      const before = await js(`return [scrollY, document.querySelector("#ovp").closest(".scroll").scrollTop]`);
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: info.x, y: info.y, button: "left", buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 4; k++) { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: info.x, y: info.y + (info.H - 2 - info.y) * k / 4, button: "left", buttons: 1 }); await sleep(20); }
      await sleep(500); const after = await js(`return [scrollY, document.querySelector("#ovp").closest(".scroll").scrollTop]`);
      await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: info.x, y: info.H - 2, button: "left", buttons: 0, clickCount: 1 }); await waitSaved();
      eq("収支: 枠が画面の下にはみ出していても、画面の下の端で止めると枠かページが送られる", [info.boxBottom > info.H, after[0] + after[1] > before[0] + before[1]], [true, true]);
    } else eq("収支: 支出の先頭のつまみが、開いたときの画面に見える（テストの前提）", info.visible, true); }
  await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D0) }); await load(); }

/* ---------- 7a. スマホの幅: どのタブも画面からはみ出さず、タブは 1 行に収まる ---------- */
await cdp("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await sleep(200);
{ const phone = {};
  for (let i = 1; i <= 5; i++) {
    await tab(i);
    phone[i] = await js(`return { page: document.documentElement.scrollWidth <= innerWidth + 1,
      cards: [...document.querySelectorAll("#view .card, #view .kpi")].every(c => c.getBoundingClientRect().right <= innerWidth + 1) };`);
  }
  eq("スマホ: どのタブもページとカードが画面の幅に収まる", phone, Object.fromEntries([1, 2, 3, 4, 5].map(i => [i, { page: true, cards: true }])));
  eq("スマホ: タブ 5 つが 1 行で画面の中", await js(`const b = [...document.querySelectorAll("nav button")].map(x => x.getBoundingClientRect());
    return { rows: new Set(b.map(r => Math.round(r.top))).size, inside: b.every(r => r.right <= innerWidth) };`), { rows: 1, inside: true });
  await tab(1); await js(`const s = document.querySelector("#pvMonth"); s.value = "6"; s.dispatchEvent(new Event("change")); return 1;`); await sleep(200);
  eq("スマホ: 収支表は横に送らずに、項目名と選んだ月の 2 列・合計が枠の中に見える", await js(`const sc = document.querySelector("#ovt").closest(".scroll"), v = sc.getBoundingClientRect(), r = e => e.getBoundingClientRect();
    const cur = [...document.querySelectorAll("#ovt thead th.cur")].map(r), name = r(document.querySelector("#ovt tr.ex td.nm")), tot = r(document.querySelector("#ovt thead th.tot"));
    return [sc.scrollWidth <= sc.clientWidth + 1, cur.length, name.width > 80, cur[0].left >= name.right - 2, tot.right <= v.right + 1];`), [true, 2, true, true, true]);
  await tab(5); await js(`document.querySelector('[data-fold="tax-resident"]').open = true; return 1;`);
  eq("スマホ: 住民税の自治体設定は見出しつきの 2 列", await js(`const r = document.querySelector("#rst tbody tr"), t = document.querySelector("#rst");
    return { cols: getComputedStyle(r).gridTemplateColumns.split(" ").length, label: getComputedStyle(r.cells[1], "::before").content, fits: t.scrollWidth <= t.parentElement.clientWidth + 1 };`),
    { cols: 2, label: '"市民税率 %"', fits: true });
  // スマホ: 指でつまみを動かす。予算の項目が画面に収まらないほど多くても、下の端で指を止めるとページが送られ、画面の外の位置へ落とせる
  { const D0 = await serverDoc(), D1 = structuredClone(D0);
    D1.budget.items = Array.from({ length: 30 }, (_, k) => ({ name: "項目" + k, normal: 1000 }));
    await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); await load(); await tab(3);
    const [x, y] = await js(`const g = document.querySelector('.grip[data-grip="b"][data-i="0"]'); g.scrollIntoView({ block: "center" }); const r = g.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    const seen = await js(`return [...document.querySelectorAll("#bp .grip")].filter(g => g.getBoundingClientRect().bottom <= innerHeight).length`);
    const pt = yy => [{ x, y: yy, id: 1 }];
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(y) });
    for (let k = 1; k <= 5; k++) { await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(y + (800 - y) * k / 5) }); await sleep(30); }
    const scrolled0 = await js(`return scrollY`); await sleep(2500); const scrolled1 = await js(`return scrollY`);
    await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(800) });
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await waitSaved();
    const at = (await serverDoc()).budget.items.findIndex(i => i.name === "項目0");
    eq("スマホ: 指でつまみを動かせ、下の端で止めるとページが送られて、画面の外だった位置へ落とせる", [scrolled1 > scrolled0, at >= seen, (await serverDoc()).budget.items.length], [true, true, 30]);
    await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D0) }); await load(); }
  // スマホ: つまみの真ん中から外れて触れても動かせる。触れたときにブラウザの長押し・送りを止める
  { const D0 = await serverDoc(); await load(); await tab(1);
    const hit = (sel, off) => js(`const g = document.querySelector('${sel}'); g.scrollIntoView({ block: "center" }); const r = g.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      return ${JSON.stringify(off)}.map(([a, b]) => document.elementFromPoint(x + a, y + b) === g);`);
    eq("スマホ: 収支のつまみは、指の幅（左へ 16px・右へ 22px・上下 18px）ずれて触れても届く", await hit('#ovt .grip[data-grip="ex"]', [[0, 0], [-16, 0], [22, 0], [0, 18], [0, -18]]), [true, true, true, true, true]);
    const ids = async () => (await serverDoc()).overview.expenses.map(r => r.id), before = await ids();
    const [x, y, y2] = await js(`const g = document.querySelectorAll('#ovt .grip[data-grip="ex"]'); g[0].scrollIntoView({ block: "center" }); const r = g[0].getBoundingClientRect(), n = g[1].getBoundingClientRect(); window.stopped = null; document.addEventListener("touchstart", e => { window.stopped = e.defaultPrevented; }, { once: true }); return [r.left + r.width / 2 + 20, r.top + r.height / 2, n.bottom + 4];`);
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] }); await sleep(700);
    for (let k = 1; k <= 5; k++) { await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + (y2 - y) * k / 5, id: 1 }] }); await sleep(30); }
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(200); await waitSaved();
    eq("スマホ: 収支の行を、少しずれて長めに触れてからでも入れ替えられ、行の画面は開かない", [await js(`return window.stopped`), (await ids()).join() !== before.join(), await js(`return !!document.querySelector("dialog[open]")`)], [true, true, false]);
    await tab(3); eq("スマホ: 予算のつまみも上下左に広く、右どなりの名前の真ん中には掛からない", await js(`const g = document.querySelector("#bp .grip"); g.scrollIntoView({ block: "center" }); const r = g.getBoundingClientRect(), n = g.nextElementSibling.getBoundingClientRect(), y = r.top + r.height / 2;
      return [document.elementFromPoint(r.left + 2, r.top - 5) === g, document.elementFromPoint(n.left + n.width / 2, y) === g.nextElementSibling];`), [true, true]);
    await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D0) }); await load(); }
  // スマホ: 画面を左右に払うと、となりのタブへ移る
  { const now = () => js(`return document.querySelector("#tabs .on").dataset.t`);
    const swipe = async (x0, x1, y0, y1 = y0) => { const pt = (x, y) => [{ x, y, id: 1 }];
      await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(x0, y0) });
      for (let k = 1; k <= 5; k++) { await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(x0 + (x1 - x0) * k / 5, y0 + (y1 - y0) * k / 5) }); await sleep(16); }
      await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(350); return now(); };
    await tab(1); await js(`scrollTo(0, 0); return 1;`);
    eq("スマホ: 左へ払うと右どなり、右へ払うと左どなりのタブへ移り、左の端では止まる", [await swipe(300, 100, 130), await swipe(300, 100, 130), await swipe(100, 300, 130), await swipe(100, 300, 130), await swipe(100, 300, 130)], ["tx", "budget", "tx", "overview", "overview"]);
    eq("スマホ: 払って移ったあと、画面は横にずれず、動きの印も残らない", await js(`return [scrollX, document.querySelector("#view").className]`), [0, ""]);
    await tab(2); await js(`const f = document.querySelector("#txAdd"); for (const [k, v] of [["amount", "1200"], ["description", "書きかけの店"]]) { f[k].value = v; f[k].dispatchEvent(new Event("input", { bubbles: true })); } scrollTo(0, 0); return 1;`);
    const draft = () => js(`const f = document.querySelector("#txAdd"); return [f.amount.value, f.description.value];`), n0 = (await serverDoc()).transactions.length;
    eq("スマホ: 明細を書きかけのまま払って移っても、戻ると残っている", [await swipe(300, 100, 130), await swipe(100, 300, 130), await draft()], ["budget", "tx", ["1200", "書きかけの店"]]);
    await js(`document.querySelector("#txAdd").requestSubmit(); return 1;`); await waitSaved(); await sleep(200);
    eq("明細を追加したら、書きかけは消える", [(await serverDoc()).transactions.length - n0, await draft()], [1, ["", ""]]);
    await tab(1); await tab(2); eq("追加したあとにタブを移っても、書きかけは戻らない", await draft(), ["", ""]);
    // 見る月を変えても書きかけの日付は変わらない・桁の多い額も欄に収まる
    { const S0 = await serverDoc(), S1 = structuredClone(S0), put = async d => { await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(d) }); await load(); };
      S1.transactions.push({ ...S0.transactions[0], id: "may", date: `${Y}-05-10` }); S1.transactions[0].deposit = 12345678; S1.transactions[0].amount = 0; S1.assets = [{ id: "big", name: "貯金", kind: "銀行口座", asOf: `${Y}-05-31`, balance: 12345678 }]; S1.budget.items[0].normal = 1234567; await put(S1);
      const wide = sel => js(`const e = [...document.querySelectorAll('${sel}')].filter(e => ["12,345,678", "1,234,567"].includes(e.value)); return [e.length, e.every(x => x.scrollWidth <= x.clientWidth)];`);
      const cells = sel => js(`const t = document.querySelector("${sel}"), s = t.closest(".scroll"); return [t.querySelectorAll("input,select").length, s.scrollWidth <= s.clientWidth + 1, [...t.querySelectorAll("td.amt")].every(e => e.scrollWidth <= e.clientWidth + 1)];`);
      await tab(3); const bud = await cells("#bp"); await js(`document.querySelector("#bp .nmb").click(); return 1;`); await sleep(100); const budIn = await wide("#dlg input.c"); await ovClose();
      await tab(2); const as = [await cells("#asp"), await cells("#txp")]; await js(`document.querySelector("#asp .nmb").click(); return 1;`); await sleep(100); const asIn = await wide("#dlg input.c"); await ovClose();
      eq("スマホ: 予算・資産・明細の表は見るだけで、大きい額でも横にはみ出さない。直す画面の欄でも切れない", [bud, as, budIn, asIn], [[0, true, true], [[0, true, true], [0, true, true]], [1, true], [1, true]]);
      const inside = sel => js(`const e = document.querySelector('${sel}'), b = e.closest(".scroll").getBoundingClientRect(); return e.getBoundingClientRect().right <= b.right + 1;`);
      await tab(1); await js(`document.querySelector("#setupBtn").click(); return 1;`); await sleep(150);
      eq("スマホ: 設定の資産の削除ボタンが、横に送らずに見える", await inside("#suAs button.x"), true); await tab(1); await tab(2);
      const month = async v => { await js(`const m = document.querySelector("#txMonth"); m.value = "${v}"; m.dispatchEvent(new Event("change")); return 1;`); await sleep(100); return js(`return [document.querySelector("#txMonth").value, document.querySelector("#txAdd").date.value]`); };
      const [, day] = await month("all"); await js(`const f = document.querySelector("#txAdd"); f.amount.value = "1200"; f.amount.dispatchEvent(new Event("input", { bubbles: true })); return 1;`);
      eq("明細の書きかけ: 見る月を変えても、日付は変わらない", [await month(`${Y}-05`), (await draft())[0]], [[`${Y}-05`, day], "1200"]);
      await js(`const f = document.querySelector("#txAdd"); f.amount.value = ""; f.date.value = "${Y}-05-01"; f.amount.dispatchEvent(new Event("input", { bubbles: true })); return 1;`);
      eq("明細の書きかけ: 何も書いていなければ、日付は見る月に合わせる", [(await month("all"))[1], (await month(`${Y}-05`))[1]], [day, `${Y}-05-01`]); await put(S0); }
    const small = {}; for (let i = 1; i <= 5; i++) { await tab(i); small[i] = await js(`document.querySelectorAll("#view details").forEach(d => d.open = true); return [...document.querySelectorAll("#view input:not([type=checkbox]):not([type=file]),#view select,#view textarea")].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).length`); }
    eq("スマホ: 入力欄はどれも 16px 以上（iPhone が画面を拡大しないように）", small, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }); await tab(1); await js(`scrollTo(0, 0); return 1;`);
    eq("スマホ: 縦の動き・画面の端からの動きでは移らない", [await swipe(250, 170, 600, 300), await swipe(370, 150, 130)], ["overview", "overview"]);
    // 明細・資産・予算・税金: スマホは見るだけの表と、行を押して直す画面
    { const S0 = await serverDoc(), S1 = structuredClone(S0), put = async d => { await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(d) }); await load(); };
      S1.assets = [{ id: "b1", name: "銀行", kind: "bank", asOf: `${Y}-01-01`, balance: 100000 }, { id: "c1", name: "現金", kind: "cash", asOf: `${Y}-01-01`, balance: 5000 }, { id: "w1", name: "電子マネー", kind: "emoney", asOf: "", balance: 0 }];
      S1.transactions = [{ id: "x1", date: `${Y}-02-10`, amount: 1200, deposit: 0, description: "スーパー", label: "", memo: "", asset: "b1" }, { id: "x2", date: `${Y}-01-05`, amount: 0, deposit: 300, description: "利息", label: "", memo: "", asset: "b1" }];
      S1.budget.items = [{ name: "食費", normal: 50000 }, { name: "住居", normal: 80000 }]; S1.tax.years = {}; await put(S1);
      const press = sel => js(`window.confirm = () => true; document.querySelector('${sel}').click(); return 1;`).then(() => sleep(120)), text = sel => js(`return document.querySelector('${sel}')?.textContent ?? null`);
      const set = (sel, v) => js(`const e = document.querySelector('${sel}'); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`).then(() => sleep(120)), d = () => serverDoc();
      await tab(2); eq("スマホの明細: 見る月を上で選べ、前の月へ送れる", [await js(`return document.querySelector("#txMonth").value`), await js(`return [document.querySelector("#txPrev").disabled, document.querySelector("#txNext").disabled]`)], [`${Y}-02`, [false, true]]);
      await press("#txPrev"); eq("スマホの明細: 前の月の明細が出て、入金には ＋ が付く", [await text("#txp .nmb"), await text("#txp td.amt")], ["利息", "＋300"]); await press("#txNext");
      await press("#txp td.amt"); await js(`document.querySelector("#rowDel").dataset.mark = "1"; return 1;`);
      await typeInto('#dlg [data-path="transactions|0|amount"]', "1200+300"); await set("#dlg [data-label]", "食費"); await waitSaved();
      eq("スマホの明細: 行を押した画面で、式の金額とラベルを直せて、表にも出る", [(await d()).transactions[0].amount, (await d()).transactions[0].label, await text("#txp td.amt"), await text("#txp small"), await js(`return document.querySelector("#rowDel").dataset.mark`)], [1500, "食費", "1,500", "食費・銀行", "1"]);
      await typeInto('#dlg [data-path="transactions|0|amount"]', "12+"); await sleep(200); eq("スマホの明細: 読めない式は元の値のままで、画面の中で知らせる", [await js(`return document.querySelector('#dlg [data-path="transactions|0|amount"]').value`), (await text("#slMsg")).includes("計算できない")], ["1,500", true]);
      await set("#dlg [data-transfer]", "c1"); await waitSaved(); eq("スマホの明細: 振替にすると、ラベルの欄が消え、どこからどこへが表に出る", [(await d()).transactions[0].transfer, await js(`return !!document.querySelector("#dlg [data-label]")`), await text("#txp small")], ["c1", false, "⇄ 銀行 → 現金"]);
      await set("#dlg [data-transfer]", ""); await typeInto('#dlg [data-path="transactions|0|amount"]', "0"); await typeInto('#dlg [data-path="transactions|0|deposit"]', "700"); await sleep(150);
      await set('#dlg select[aria-label="どこへ"]', "c1"); await waitSaved(); { const t = (await d()).transactions[0]; eq("スマホの明細: 出金を入金に変えたあとも、「どこへ」は受け取った資産に書く", [t.asset, t.transfer || "", t.deposit], ["c1", "", 700]); }
      await js(`document.querySelector('#dlg [data-path="transactions|0|date"]').focus(); return 1;`);
      await set('#dlg [data-path="transactions|0|date"]', ""); eq("スマホの明細: 日付は空にできない", [await js(`return document.querySelector('#dlg [data-path="transactions|0|date"]').value`), (await text("#slMsg")).includes("空に")], [`${Y}-02-10`, true]);
      await press("#rowDel"); await waitSaved(); eq("スマホの明細: 削除すると閉じて、消える", [(await d()).transactions.map(t => t.id), await js(`return document.querySelector("#dlg").open`)], [["x2"], false]);
      await press("#asp .nmb"); await typeInto('#dlg [data-path="assets|0|balance"]', "200000"); await waitSaved();
      eq("スマホの資産: 基準日の残高を直すと、開いたまま今の残高も変わる", [(await d()).assets[0].balance, await text("#dlg [data-out=left]")], [200000, "200,300"]);
      await press("#rowDel"); eq("スマホの資産: 消せない資産は、その理由を画面の中で知らせる", [(await d()).assets.length, (await text("#slMsg")).includes("消せません"), await js(`return document.querySelector("#dlg").open`)], [3, true, true]); await ovClose();
      await press("#asAdd"); await waitSaved(); eq("スマホの資産: 足すと、名前を入れる画面が開く", [(await d()).assets.length, await js(`return document.activeElement.dataset.path`)], [4, "assets|3|name"]); await press("#rowDel"); await waitSaved(); eq("スマホの資産: 削除できる", (await d()).assets.length, 3);
      await tab(3); await press("#bp td.amt"); await typeInto('#dlg [data-path="budget|items|0|normal"]', "60000"); await waitSaved();
      eq("スマホの予算: 通常を直すと、節約の薄い額と表が変わる", [(await d()).budget.items[0].normal, await js(`return document.querySelector('#dlg [data-path="budget|items|0|saving"]').placeholder`), await text("#bp td.amt")], [60000, "51,000", "60,000"]); await ovClose();
      await press("#addB"); await waitSaved(); eq("スマホの予算: 足すと、名前を入れる画面が開き、消せる", [(await d()).budget.items.length, await js(`return document.activeElement.dataset.path`)], [3, "budget|items|2|name"]); await press("#rowDel"); await waitSaved(); eq("スマホの予算: 削除できる", (await d()).budget.items.map(i => i.name), ["食費", "住居"]);
      await tab(5); eq("スマホの税金: 内訳はセクションごとに畳み、見出しに額が出る", await js(`const s = [...document.querySelectorAll("#taxt details.tsec")]; return [s.length, s.some(x => x.open), s.every(x => x.querySelector("summary b").textContent !== "")]`), [5, false, true]);
      await js(`document.querySelectorAll("#taxt details.tsec")[1].open = true; return 1;`); await sleep(100); await set('#taxt [data-path$="|ideco"]', "120000"); await sleep(150);
      eq("スマホの税金: 控除を入れると、開いたまま件数が見出しに出る", await js(`const s = document.querySelectorAll("#taxt details.tsec")[1]; return [s.open, s.querySelector("summary b").textContent]`), [true, "1 件"]);
      await waitSaved(); await put(S0); }
    // 給与: スマホは見るだけの表。行を押した画面で、直す・確定する・自動計算に戻す・翌月へコピーする
    { const S0 = await serverDoc(), put0 = async d => { await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(d) }); await load(); await tab(4); }, S1 = structuredClone(S0);
      S1.salary.rows = [{ id: "p1", ym: `${Y}-01`, kind: "給与", gross: 300000 }]; await put0(S1);
{ const press = sel => js(`window.confirm = () => true; document.querySelector('${sel}').click(); return 1;`), text = sel => js(`return document.querySelector('${sel}').textContent`), row0 = async () => (await serverDoc()).salary.rows[0];
  const P = k => `#dlg [data-path="salary|rows|0|${k}"]`, num = async sel => Number((await text(sel)).replaceAll(",", ""));
  const slipCell = k => js(`const e = document.querySelector('${P(k)}'); return [e.tagName === "SPAN", e.textContent || e.value, e.title.startsWith("実績")];`), set = (k, v) => js(`const e = document.querySelector('${P(k)}'); e.value = "${v}"; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`);
  eq("スマホの給与: 表は見るだけで、横にはみ出さない", await js(`const t = document.querySelector("#salp"), s = t.closest(".scroll"); return [t.querySelectorAll("input,select").length, s.scrollWidth <= s.clientWidth + 1]`), [0, true]);
  await press("#salp tbody tr.edit td.net"); await sleep(150);
  eq("スマホの給与: 行のどこを押しても、その明細が開く", [await js(`return document.querySelector("#dlg").open`), await text("#slTitle")], [true, `${Y}年1月の給与`]);
  eq("スマホの給与: 控除は自動計算で文字、総支給は入力できる", [await slipCell("std"), await slipCell("pension"), (await slipCell("employ"))[0], (await slipCell("gross"))[0]], [[true, "300,000", false], [true, "27,450", false], true, false]);
  const before = await num("#dlg [data-out=net]");
  await js(`document.querySelector('${P("gross")}').dataset.mark = "1"; document.querySelector("#slCopy").dataset.mark = "1"; return 1;`);
  await typeInto(P("reimburse"), "3000+240"); await waitSaved();
  eq("スマホの給与: 立替費を入れると、開いたまま手取りにだけ足され、式も残る", [await num("#dlg [data-out=net]") - before, (await row0()).reimburse, await js(`return document.querySelector('${P("reimburse")}').dataset.formula`), await js(`return +document.querySelector("#salp tr.edit td.net").textContent.replaceAll(",", "")`) - before], [3240, 3240, "=3000+240", 3240]);
  eq("スマホの給与: 欄を直しても、ほかの欄とボタンは差し替わらない", await js(`return [document.querySelector('${P("gross")}').dataset.mark, document.querySelector("#slCopy").dataset.mark]`), ["1", "1"]);
  await typeInto(P("reimburse"), ""); await waitSaved(); eq("スマホの給与: 立替費を消すと元の手取りに戻る", await num("#dlg [data-out=net]"), before);
  await press("#slEdit"); await typeInto(P("health"), "14000"); await waitSaved(); await press("#slEdit");
  eq("スマホの給与: 控除の額を直せて、終えると実績の額として文字に戻る", [await slipCell("health"), (await row0()).health], [[true, "14,000", true], 14000]);
  eq("スマホの給与: 実績があるときは「自動計算に戻す」だけを出す", await js(`return [document.querySelector("#slAuto").hidden, document.querySelector("#slFix").hidden]`), [false, true]);
  await press("#slAuto"); await waitSaved(); eq("スマホの給与: 自動計算に戻る", [(await slipCell("health"))[2], "health" in await row0()], [false, false]);
  const note = () => js(`const e = document.querySelector('${P("note")}'); return [e.tagName, e.value, [...e.options].map(o => o.value)];`), a = await note();
  await set("note", "実績"); await waitSaved(); const r0 = await row0();
  eq("スマホの給与: 実績か見込みかを選べて、額は変わらず、表の印も変わる", [a, (await note())[1], r0.note, "health" in r0, await text("#salp .st")], [["SELECT", "見込み", ["実績", "見込み"]], "実績", "実績", false, "実績"]);
  await set("note", "見込み"); await waitSaved();
  await set("ym", ""); await sleep(150); eq("スマホの給与: 年月は空にできない", [(await row0()).ym, await js(`return document.querySelector('${P("ym")}').value`), (await text("#slMsg")).includes("空に")], [`${Y}-01`, `${Y}-01`, true]);
  const rows = async () => (await serverDoc()).salary.rows.map(r => [r.ym, r.kind, r.gross]);
  await press("#slCopy"); await waitSaved(); eq("スマホの給与: コピーで翌月の明細ができて、それが開く", [await rows(), await text("#slTitle")], [[[`${Y}-01`, "給与", 300000], [`${Y}-02`, "給与", 300000]], `${Y}年2月の給与`]);
  await press("#slPrev"); eq("スマホの給与: 前後の明細へ移れる", [await text("#slTitle"), await js(`return [document.querySelector("#slPrev").disabled, document.querySelector("#slNext").disabled]`)], [`${Y}年1月の給与`, [true, false]]);
  await press("#slCopy"); await sleep(150); eq("スマホの給与: 翌月の明細がもうあれば作らず、知らせる", [(await rows()).length, (await text("#slMsg")).includes("もうある")], [2, true]);
  await press("#slNext"); await press("#slDel"); await waitSaved(); eq("スマホの給与: 削除すると閉じて、表から消える", [(await rows()).length, await js(`return document.querySelector("#dlg").open`), await js(`return document.querySelectorAll("#salp tr.edit").length`)], [1, false, 1]);
  await press("#addBonus"); await sleep(150); eq("スマホの給与: 足した明細は、総支給を入れられるように開く", [(await text("#slTitle")).endsWith("賞与"), await js(`return document.activeElement.dataset.path`)], [true, "salary|rows|1|gross"]);
  await press("#slDel"); await waitSaved(); }

      S1.salary.rows = Array.from({ length: 12 }, (_, i) => ({ id: "w" + i, ym: `${Y}-${String(i + 1).padStart(2, "0")}`, kind: "給与", gross: 1000000 })); S1.tax.years = {}; await put0(S1);
    // 12 か月ぶんの住民税の欄の種類（I は入力欄、S は文字）を、明細の画面を順に送って調べる
    const openAt = i => js(`document.querySelectorAll("#salp tr.edit")[${i}].click(); return 1;`), shut = async () => { await js(`document.querySelector("#dlg").close(); return 1;`); await sleep(120); };
    const kinds = async () => { await openAt(0); const r = await js(`let o = ""; for (let i = 0; i < 12; i++) { o += document.querySelector('#dlg [data-path$="|residentTax"]').tagName[0]; document.querySelector("#slNext").click(); } return o;`); await shut(); return r; };
    const need = () => js(`return [...document.querySelectorAll("#salp tr.edit")].map(e => e.querySelector(".need") ? "x" : "-").join("")`);
    const put = async (i, v) => { await openAt(i); await js(`const e = document.querySelector('#dlg [data-path$="|residentTax"]'); e.value = "${v}"; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(150); await shut(); };

      eq("スマホの給与: 住民税を出せない月は「要入力」と出て、入力欄になる", [await kinds(), await need()], ["IIIIIIIIIIII", "xxxxxxxxxxxx"]);
      await put(0, 9000); await put(5, 12500); await put(6, 12000); eq("スマホの給与: 入れた月と同じ年度の月は文字になる", [await kinds(), await need()], ["ISSSSIISSSSS", "------------"]);
      eq("スマホの給与: 年の合計が千万円台でも、表からはみ出さない", await js(`const t = document.querySelector("#salp"), s = t.closest(".scroll"); return [s.scrollWidth <= s.clientWidth + 1, [...t.querySelectorAll("td.amt")].every(e => e.scrollWidth <= e.clientWidth + 1)]`), [true, true]);
      await waitSaved(); await put0(S0); }
    await tab(5); eq("スマホ: 右の端のタブでは止まる", await swipe(300, 100, 130), "tax");
    await tab(4); const at = await js(`document.querySelector("#salp").style.width = "900px"; const s = document.querySelector("#salp").closest(".scroll"); s.scrollIntoView({ block: "center" }); s.scrollLeft = 0; const r = s.getBoundingClientRect(); return [s.scrollWidth > s.clientWidth + 1, r.top + 20];`);
    const stay = await swipe(300, 100, at[1]), moved = await js(`return document.querySelector("#salp").closest(".scroll").scrollLeft > 0`);
    await js(`const s = document.querySelector("#salp").closest(".scroll"); s.scrollLeft = s.scrollWidth; return 1;`); await sleep(100);
    eq("スマホ: 横に送れる表の上では表を送り、端まで送ってあればタブへ移る", [at[0], stay, moved, await swipe(300, 100, at[1])], [true, "salary", true, "tax"]);
    await tab(1); await js(`document.querySelector("#setupBtn").click(); return 1;`); await sleep(200); await swipe(300, 100, 130);
    eq("スマホ: 設定を開いている間は移らない", await now(), "overview"); await tab(1);
    await js(`document.querySelector("#helpBtn").click(); return 1;`); await sleep(100); await swipe(300, 100, 400); eq("スマホ: 使い方の案内の間は移らない", await now(), "overview"); await js(`document.querySelector("#tourSkip").click(); return 1;`);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false }); }
}
await cdp("Emulation.clearDeviceMetricsOverride"); await sleep(200);
await cdp("Emulation.setDeviceMetricsOverride", { width: 500, height: 800, deviceScaleFactor: 1, mobile: false }); await load(); await tab(4);
eq("給与: PC は、ウィンドウを細くしても PC の表のまま", await js(`return [!!document.querySelector("#salt [data-edit]"), !!document.querySelector("#salp")]`), [true, false]);
await cdp("Emulation.clearDeviceMetricsOverride"); await sleep(200);

/* ---------- 7b. 表の枠と見出し ---------- */
// 明細・予算・給与の一覧は角丸の外枠と縦線つき。どのタブも表の見出しは中央揃え
const frameInfo = {};
for (const [i, id] of [[2, "txt"], [3, "bt"], [4, "salt"]]) {
  await tab(i);
  frameInfo[id] = await js(`const t = document.querySelector("#${id}"), th = t.querySelector("thead th"), td = t.querySelector("tbody tr td + td");
    return { frames: t.classList.contains("frames"), outer: getComputedStyle(th).borderLeftWidth, inner: getComputedStyle(td).borderLeftWidth, radius: getComputedStyle(th).borderTopLeftRadius };`);
}
eq("明細・予算・給与の表に外枠と縦線", frameInfo, Object.fromEntries(["txt", "bt", "salt"].map(id => [id, { frames: true, outer: "2px", inner: "1px", radius: "12px" }])));
const aligns = new Set();
for (let i = 1; i <= 5; i++) { await tab(i); (await js(`return [...document.querySelectorAll("#view th, #view tr.colhead td")].filter(e => e.textContent.trim()).map(e => getComputedStyle(e).textAlign)`)).forEach(a => aligns.add(a)); }
eq("表の見出しはどのタブも中央揃え", [...aligns], ["center"]);

/* ---------- 7b-2. 操作の取りこぼし: 欄を書いてすぐのボタン・日付の手打ち・追加の欄の初めの値・読めない CSV（PC） ---------- */
await phone(false);
{ const S0 = await serverDoc(), S1 = structuredClone(S0), put = async d => { await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(d) }); await load(); };
  const at = sel => js(`const e = document.querySelector('${sel}'); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  const mouse = async sel => { const [x, y] = await at(sel); await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }); await sleep(80); await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }); await sleep(150); };
  const key = async k => { await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, text: k, windowsVirtualKeyCode: k.charCodeAt(0) }); await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, windowsVirtualKeyCode: k.charCodeAt(0) }); await sleep(60); };
  S1.transactions = [{ id: "old", date: `${Y - 1}-01-15`, amount: 500, deposit: 0, description: "AMAZON", label: "食費", memo: "" }]; await put(S1); await tab(1);
  const rows = () => js(`return document.querySelectorAll("#ovp [data-del=in]").length`), n = await rows();
  await js(`const e = document.querySelector('[data-path="overview|incomes|0|name"]'); e.focus(); e.select(); return 1;`); await cdp("Input.insertText", { text: "給料" }); await mouse("#addIn"); await waitSaved();
  eq("欄を書いてすぐボタンを押しても、欄もボタンも効く", [(await serverDoc()).overview.incomes[0].name, await rows() - n], ["給料", 1]);
  { const amt = '#ovp input[data-path^="overview|expenses|0|values"]', write = async v => { await js(`const e = document.querySelector('${amt}'); e.focus(); e.select(); return 1;`); await cdp("Input.insertText", { text: v }); };
    const fold = "#view details.fold > summary", was = await js(`return document.querySelector('${fold}').parentElement.open`); await write("111"); await mouse(fold); await sleep(150);
    eq("欄を書いてすぐ畳んだ欄を押しても、1 回で開閉する", await js(`return document.querySelector('${fold}').parentElement.open`), !was);
    await write("222"); const [x, y] = await at("#ovp tbody tr:not(.sum) select[data-row-asset]"); await js(`window.__sel = document.elementFromPoint(${x}, ${y}); return 1;`);
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }); await sleep(150); const kept = await js(`return __sel.tagName === "SELECT" && __sel.isConnected`);
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }); await js(`__sel.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(150);
    eq("欄を書いてすぐ選択欄を押しても、選び終わるまで描き直さず、そのあとに描き直す", [kept, await js(`return __sel.isConnected`)], [true, false]);
    await js(`document.activeElement?.blur(); window.__sel = document.querySelector("#ovp select"); __sel.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); __sel.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true })); return 1;`);
    await write("333"); await js(`document.activeElement.blur(); return 1;`); await sleep(200); eq("選択欄の上から画面を送っただけなら、描き直しを待たせない", await js(`return __sel.isConnected`), false);
    await js(`document.activeElement?.blur(); document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); return 1;`); }
  await tab(2); eq("明細の追加: 前の月の明細しか無くても、日付の初めの値は今日", await js(`const d = new Date(); return document.querySelector("#txAdd").date.value === [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-")`), true);
  eq("明細の追加: 自分で選んだラベルは、内容を書いても変わらない", await js(`const f = document.querySelector("#txAdd"), type = v => { f.description.value = v; f.description.dispatchEvent(new Event("input", { bubbles: true })); }, own = [...f.label.options].map(o => o.value).find(v => v && v !== "食費");
    type("AMAZON"); const g = f.label.value; f.label.value = own; f.label.dispatchEvent(new Event("change", { bubbles: true })); type("AMAZON 2"); const kept = f.label.value === own; f.reset(); f.dispatchEvent(new Event("input", { bubbles: true })); return [g, kept];`), ["食費", true]);
  { const R0 = (await serverDoc()).tax.resident, asked = ok => js(`window.__ask = 0; window.confirm = () => { __ask++; return ${ok}; }; return 1;`), set = (sel, v) => js(`const e = document.querySelector("${sel}"); e.value = "${v}"; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`).then(() => sleep(400));
    const S2 = await serverDoc(); S2.tax.resident = [{ from: 2024, pref: "大阪府", city: "堺市", cityRate: 6, prefRate: 4, flatCity: 3000, flatPref: 2300 }]; await put(S2); await tab(5); await js(`document.querySelectorAll("#view details").forEach(d => d.open = true); return 1;`); await asked(true);
    await set("#rsPref", "神奈川県"); await set("#rsCity", "横浜市"); await waitSaved(); const list = (await serverDoc()).tax.resident.map(r => [r.from, r.city]);
    eq("自治体: 初期設定のあとに変えると、引っ越しかを 1 回だけ聞き、前の年度の設定を残す", [await js(`return __ask`), list.length, list[0], list[1][1]], [1, 2, [2024, "堺市"], "横浜市"]);
    S2.tax.resident = R0; await put(S2); await js(`window.confirm = () => true; return 1;`); await tab(2); }
  const D = '#txt [data-path="transactions|0|date"]', days = async () => (await serverDoc()).transactions.map(t => t.date);
  await js(`document.querySelector('${D}').focus(); return 1;`); for (const k of "12252024") await key(k); const during = await js(`return document.activeElement.type`);
  await js(`document.activeElement.blur(); return 1;`); await waitSaved(); eq("明細の日付: キーボードで打っている間は書かず、欄を離れたときに書く", [during, await days()], ["date", ["2024-12-25"]]);
  await js(`const e = document.querySelector('${D}'); e.value = "0002-01-02"; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await waitSaved();
  eq("明細の日付: ありえない年は、元の値のまま", [await days(), await js(`return document.querySelector('${D}').value`), (await js(`return document.querySelector("#status").textContent`)).includes("読めない")], [["2024-12-25"], "2024-12-25", true]);
  await js(`document.querySelector("#csvBtn").click(); return 1;`); await sleep(100);
  const pick = (name, body) => js(`const dt = new DataTransfer(), file = new File([${JSON.stringify(body)}], "${name}", { type: "text/csv" }); dt.items.add(file); const i = document.querySelector("#csvFile"); i.files = dt.files;
    if ("${name}" === "b.csv") i.files[0].arrayBuffer = () => Promise.reject(new Error("無い")); i.dispatchEvent(new Event("change", { bubbles: true })); await new Promise(r => setTimeout(r, 150)); return document.querySelector("#csvGo").disabled;`);
  eq("CSV: 2 つ目のファイルが読めなければ、前のファイルは取り込めない", [await pick("a.csv", "日付,出金,内容\n2026-01-02,100,店"), await pick("b.csv", "x")], [false, true]); await ovClose();
  await tab(1); await put(S0); }

/* ---------- 7c. 前に別の年を見ていても、開いたときは今の期間 ---------- */
{ const D3 = await serverDoc(); D3.overview.year = Y - 2; await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D3) });
  await load(); await tab(1); p = await pv();
  eq("開いたときは前に見ていた年ではなく今の期間", [p.y, p.m, p.shown], nowM ? [Y, nowM, true] : [Y - 1, 12, true]); }

/* ---------- 8. サーバ ---------- */
const head = await fetch(BASE + "/ui/main.js");
eq("画面のファイルは毎回新しいかを確かめさせる", head.headers.get("cache-control"), "no-cache");
eq("別のデータではシートから取り込めない", (await fetch(BASE + "/api/reimport", { method: "POST", headers: JH })).status, 400);
{ const raw = (method, headers) => new Promise((ok, ng) => { const r = request({ host: "127.0.0.1", port, path: "/api/data", method, headers }, res => { res.resume(); ok(res.statusCode); }); r.on("error", ng); r.end(method === "PUT" ? "{}" : undefined); });
  const before = JSON.stringify(await serverDoc());
  eq("ほかのサイトからの要求は断る（ほかの住所の Host・ほかの Origin・JSON と名乗らない書き込み）", [await raw("GET", { Host: "evil.example:" + port }), await raw("PUT", { "Content-Type": "application/json", Origin: "http://evil.example" }), await raw("PUT", { "Content-Type": "text/plain" }), await raw("GET", { Host: "localhost:" + port })], [403, 403, 403, 200]);
  eq("断った書き込みは保存しない", JSON.stringify(await serverDoc()), before); }

{ await tab(2); const labels = (await serverDoc()).labels;
  await js(`document.querySelector("#labelBtn").click(); document.querySelector('#dlgForm button[value="ok"]').click(); return 1;`); await waitSaved();
  await js(`document.querySelector("#labelBtn").click(); document.querySelector("#lblText").value = "消えるラベル"; document.querySelector("#dlg").close(); return 1;`); await sleep(200);
  eq("前に保存したあとでも、Esc で閉じたラベルの編集は保存しない", (await serverDoc()).labels, labels); }
{ await tab(2); const path = await js(`return document.querySelector('#txt input[type=date]').dataset.path`), i = +path.split("|")[1], before = (await serverDoc()).transactions[i].date;
  await js(`const e = document.querySelector('#txt input[type=date]'); e.value = ""; e.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(300);
  eq("明細の日付を空にしても保存せず、元の日付に戻す", [(await serverDoc()).transactions[i].date, await js(`return document.querySelector('[data-path="${path}"]').value`)], [before, before]); }

{ const D0 = await serverDoc(), bad = '"><img id=xss src=x>', D1 = structuredClone(D0);
  if (D1.overview.incomes[0]) D1.overview.incomes[0].id = bad; D1.labels = [...D1.labels, bad];
  await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) }); await load(); const seen = [];
  for (const t of [1, 2]) { await tab(t); seen.push(await js(`return !!document.querySelector("#xss")`)); }
  eq("読み込んだデータの値は、HTML として出さない", seen, [false, false]);
  await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D0) }); await load(); }

{ const D0 = await serverDoc(), D1 = structuredClone(D0); D1.transactions[0].label = "一覧に無いラベル"; D1.labels = D1.labels.filter(l => l !== "振替");
  await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D1) }); await load(); await tab(2);
  await js(`const s = document.querySelector("#txMonth"); s.value = "all"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1;`); await sleep(150);
  const opts = sel => js(`return [...document.querySelector(${JSON.stringify(sel)}).options].filter(o => !o.disabled).map(o => o.value)`), want = ["", ...D1.labels, "振替"];
  const stray = await js(`const o = [...document.querySelectorAll("#txt [data-label]")].map(s => s.selectedOptions[0]).find(o => o.value === "一覧に無いラベル"); return o ? [o.disabled, o.textContent] : null`);
  const others = await js(`return [...document.querySelectorAll("#txt [data-label]")].filter(s => s.value !== "一覧に無いラベル").every(s => ![...s.options].some(o => o.value === "一覧に無いラベル"))`);
  eq("明細: 選べるラベルは一覧と「振替」だけ（絞り込みは、その後ろに未分類と振替）", [await opts("#txAdd [name=label]"), (await opts("#txFilter")).slice(0, want.length + 1)], [want, [...want, "未分類"]]);
  eq("明細: 一覧に無いラベルは、付いている明細でだけ選べない形で見せる", [stray, others], [[true, "一覧に無いラベル（一覧に無いラベル）"], true]);
  await fetch(BASE + "/api/data", { method: "PUT", headers: JH, body: JSON.stringify(D0) }); await load(); }

eq("画面でエラーが起きていない", pageErrors, []);

ws.close();
console.log("OK " + ok + " / NG " + ng);
await cleanup();
process.exit(ng ? 1 : 0);
