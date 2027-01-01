// テストの道具（tests/lib/spec.mjs・tests/run.mjs）が、失敗を見逃さないことのテスト:  node tests/nfr/testTools.test.mjs
// 小さなテストのファイルを一時ディレクトリに書いて、別のプロセスで流し、出力と終了コードを見る
import { spec, ROOT } from "../lib/spec.mjs";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const { describe, it, eq, ok, done } = spec("nfr/testTools");
const dir = mkdtempSync(join(tmpdir(), "kakeibo-spec-"));
const SPEC = pathToFileURL(join(ROOT, "tests/lib/spec.mjs")).href;
// body を流したときの [OK の数, NG の数, 終了コード, 出力]
const run = (name, body) => {
  const f = join(dir, name + ".test.mjs");
  writeFileSync(f, `import { spec } from ${JSON.stringify(SPEC)};\nconst { describe, it, eq, ok, throws, known, done } = spec("t");\n${body}\nawait done();\n`);
  const r = spawnSync(process.execPath, [f], { encoding: "utf8" }), out = r.stdout + r.stderr, m = out.match(/OK (\d+) \/ NG (\d+)/);
  return [Number(m?.[1] ?? -1), Number(m?.[2] ?? -1), r.status, out];
};

describe("比べ方（eq）", () => {
  it("JSON にすると同じになる値（Infinity・NaN と null、undefined の欄の有無、Map・Set の中身）を取り違えない", () => {
    const r = run("eq", `
      it("a", () => eq(Infinity, null)); it("b", () => eq([NaN], [null])); it("c", () => eq({ a: undefined }, {}));
      it("d", () => eq(new Map([[1, 2]]), new Map())); it("e", () => eq(new Set([1]), new Set([2]))); it("f", () => eq(new Date(0), new Date(1)));`);
    eq(r.slice(0, 3), [0, 6, 1]);
  });
  it("キーの順番は問わず、-0 と 0 は同じとみなす", () => eq(run("eq2", `it("a", () => eq({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })); it("b", () => eq(-0, 0));`).slice(0, 3), [2, 0, 0]));
});

describe("it の集め方", () => {
  it("describe に async 関数を渡すと NG（await より後の it が流れずに消えるのを防ぐ）", () => {
    const r = run("async", `describe("x", async () => { await null; it("消える", () => eq(1, 2)); });`);
    ok(r[2] !== 0 && /async 関数は渡せない/.test(r[3]), r[3]);
  });
  it("done() が始まってから足された it は、流れていないと NG にする", () => {
    const r = run("late", `it("先", async () => { it("後から", () => {}); });`);
    eq([r[0], r[1], r[2], /done\(\) のあとに足された it/.test(r[3])], [1, 1, 1, true]);
  });
  it("例外を投げた it は NG で、ほかの it は流れ続ける", () => eq(run("throw", `it("a", () => { throw new Error("x"); }); it("b", () => eq(1, 1));`).slice(0, 3), [1, 1, 1]));
});

describe("分かっている問題の確認（known）", () => {
  it("まだ失敗するなら OK、通ったら「直ったので it に戻す」と NG", () => {
    const r = run("known", `known("まだ", () => eq(1, 2), "課題"); known("例外", () => null.x, "課題", /^TypeError: .*reading 'x'/); known("直った", () => eq(1, 1), "課題");`);
    eq([r[0], r[1], /直ったようなので known を it に戻す（課題）/.test(r[3]), /OK 2 \/ NG 1 \/ 既知の問題 3/.test(r[3])], [2, 1, true, true]);
  });
  it("渡した throws に合わない例外（関数名の打ち間違いの TypeError・ReferenceError・別の壊れ方）は NG", () => {
    const r = run("known2", `const C = { parseAmount: () => 1 };
      known("打ち間違い", () => eq(C.parseAmout("9"), null), "課題");
      known("書き間違い", () => notDefined(), "課題");
      known("別の壊れ方", () => null.y, "課題", /^TypeError: .*reading 'x'/);`);
    eq(r.slice(0, 2), [0, 3]);
  });
});

describe("まとめて流す（run.mjs）", () => {
  it("知らない層の名前を渡すと、何も流さずに失敗で終わる", () => {
    const r = spawnSync(process.execPath, [join(ROOT, "tests/run.mjs"), "domian"], { encoding: "utf8" });
    eq([r.status, /知らない層: domian/.test(r.stderr)], [2, true]);
  });
});

await done();
rmSync(dir, { recursive: true, force: true });
