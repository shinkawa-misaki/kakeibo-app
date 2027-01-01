// すべてのテストを層ごとに流す:  node tests/run.mjs [層...] [--fast]
//   層: domain / application / infrastructure / ui / nfr（省略するとすべて）
//   --fast: ブラウザを使う画面のテスト（ui の e2e・device）を飛ばす
// 各ファイルは単体でも流せる（node tests/domain/ledger.test.mjs、python3 tests/infrastructure/xxx_test.py）
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT } from "./lib/spec.mjs";

const LAYERS = ["domain", "application", "infrastructure", "ui", "nfr"];
const BROWSER = ["e2e.test.mjs", "device.test.mjs"]; // Chrome が要る
const args = process.argv.slice(2), fast = args.includes("--fast"), want = args.filter(a => !a.startsWith("--"));
const layers = want.length ? LAYERS.filter(l => want.includes(l)) : LAYERS;

const files = dir => readdirSync(dir).sort().flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
const isTest = f => f.endsWith(".test.mjs") || f.endsWith("_test.py");

let total = { ok: 0, ng: 0 }, failed = [];
for (const layer of layers) {
  const list = files(join(ROOT, "tests", layer)).filter(isTest).filter(f => !(fast && BROWSER.some(b => f.endsWith(b))));
  let sum = { ok: 0, ng: 0 };
  for (const f of list) {
    const py = f.endsWith(".py"), t0 = Date.now();
    const r = spawnSync(py ? "python3" : process.execPath, [f], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
    const out = (r.stdout || "") + (r.stderr || "");
    let ok = 0, ng = 0;
    if (py) { ok = Number(out.match(/Ran (\d+) test/)?.[1] || 0); const m = out.match(/FAILED \(([^)]*)\)/); if (m) ng = [...m[1].matchAll(/(?:failures|errors)=(\d+)/g)].reduce((a, x) => a + Number(x[1]), 0); ok -= ng; }
    else { for (const m of out.matchAll(/^OK (\d+) \/ NG (\d+)/gm)) { ok += Number(m[1]); ng += Number(m[2]); } }
    const bad = ng > 0 || r.status !== 0 || (ok === 0 && ng === 0);
    if (bad) { failed.push(relative(ROOT, f)); console.log(out.split("\n").filter(l => /^NG|Error|FAIL|Traceback/.test(l)).slice(0, 20).join("\n")); }
    console.log(`${bad ? "✗" : "✓"} ${relative(ROOT, f).padEnd(48)} OK ${String(ok).padStart(4)} / NG ${ng}${r.status && !ng ? ` (終了コード ${r.status})` : ""}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    sum.ok += ok; sum.ng += ng;
  }
  console.log(`── ${layer}: OK ${sum.ok} / NG ${sum.ng}\n`);
  total.ok += sum.ok; total.ng += sum.ng;
}
console.log(`合計: OK ${total.ok} / NG ${total.ng}${fast ? "（画面の E2E は飛ばした）" : ""}`);
if (failed.length) { console.log(`落ちたファイル: ${failed.join(", ")}`); process.exitCode = 1; }
