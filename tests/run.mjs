// すべてのテストを層ごとに流す:  node tests/run.mjs [層...] [--fast]
//   層: domain / application / infrastructure / ui / nfr（省略するとすべて）
//   --fast: ブラウザを使う画面のテスト（ui の e2e・device）を飛ばす
// 各ファイルは単体でも流せる（node tests/domain/ledger.test.mjs、python3 tests/infrastructure/xxx_test.py）
// 1 つのファイルを 1 つのプロセスで流す。テストの中で差し替えたグローバル（document・fetch・setTimeout など）は、そのプロセスの中だけに効く
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT } from "./lib/spec.mjs";

const LAYERS = ["domain", "application", "infrastructure", "ui", "nfr"];
const BROWSER = ["e2e.test.mjs", "device.test.mjs"]; // Chrome が要る
const args = process.argv.slice(2), fast = args.includes("--fast"), want = args.filter(a => !a.startsWith("--"));
const unknown = want.filter(l => !LAYERS.includes(l));
if (unknown.length) { console.error(`知らない層: ${unknown.join(", ")}（使える層: ${LAYERS.join(" / ")}）`); process.exit(2); }
const layers = want.length ? LAYERS.filter(l => want.includes(l)) : LAYERS;
const TIMEOUT = 15 * 60 * 1000; // 1 ファイルの上限。Chrome が固まっても止まるように

const files = dir => readdirSync(dir).sort().flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
const isTest = f => f.endsWith(".test.mjs") || f.endsWith("_test.py");

let total = { ok: 0, ng: 0, skip: 0, known: 0 }, failed = [];
for (const layer of layers) {
  const list = files(join(ROOT, "tests", layer)).filter(isTest).filter(f => !(fast && BROWSER.some(b => f.endsWith(b))));
  let sum = { ok: 0, ng: 0, skip: 0, known: 0 };
  for (const f of list) {
    const py = f.endsWith(".py"), t0 = Date.now();
    // 打ち切るときは SIGTERM。画面のテストは受け取ると Chrome・サーバ・一時フォルダを片付けてから終わる
    const r = spawnSync(py ? "python3" : process.execPath, [f], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20, timeout: TIMEOUT, killSignal: "SIGTERM" });
    const out = (r.stdout || "") + (r.stderr || "") + (r.error ? `\nError: ${r.error.code === "ETIMEDOUT" ? `${TIMEOUT / 60000} 分で打ち切った` : r.error.message}` : "");
    let ok = 0, ng = 0, skip = 0, known = 0;
    if (py) {
      // unittest の終わりの行: 「Ran N tests」と「OK」「OK (skipped=2)」「FAILED (failures=1, errors=2, skipped=1)」
      const res = out.match(/^(OK|FAILED)(?: \(([^)]*)\))?\s*$/m), count = k => Number(res?.[2]?.match(new RegExp(`${k}=(\\d+)`))?.[1] || 0);
      ng = count("failures") + count("errors"); skip = count("skipped");
      ok = Number(out.match(/Ran (\d+) test/)?.[1] || 0) - ng - skip;
    } else { for (const m of out.matchAll(/^OK (\d+) \/ NG (\d+)(?: \/ 既知の問題 (\d+))?/gm)) { ok += Number(m[1]); ng += Number(m[2]); known += Number(m[3] || 0); } }
    const bad = ng > 0 || r.status !== 0 || (ok === 0 && ng === 0);
    if (bad) { failed.push(relative(ROOT, f)); console.log(out.split("\n").filter(l => /^NG|Error|FAIL|Traceback/.test(l)).slice(0, 20).join("\n")); }
    console.log(`${bad ? "✗" : "✓"} ${relative(ROOT, f).padEnd(48)} OK ${String(ok).padStart(4)} / NG ${ng}${skip ? ` / 飛ばした ${skip}` : ""}${known ? ` / 既知の問題 ${known}` : ""}${(r.status || r.signal) && !ng ? ` (終了コード ${r.status ?? r.signal})` : ""}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    sum.ok += ok; sum.ng += ng; sum.skip += skip; sum.known += known;
  }
  console.log(`── ${layer}: OK ${sum.ok} / NG ${sum.ng}${sum.skip ? ` / 飛ばした ${sum.skip}` : ""}${sum.known ? ` / 既知の問題 ${sum.known}（OK に含む）` : ""}\n`);
  total.ok += sum.ok; total.ng += sum.ng; total.skip += sum.skip; total.known += sum.known;
}
console.log(`合計: OK ${total.ok} / NG ${total.ng}${total.skip ? ` / 飛ばした ${total.skip}` : ""}${total.known ? ` / 既知の問題 ${total.known}（OK に含む）` : ""}${fast ? "（画面の E2E は飛ばした）" : ""}`);
if (failed.length) { console.log(`落ちたファイル: ${failed.join(", ")}`); process.exitCode = 1; }
