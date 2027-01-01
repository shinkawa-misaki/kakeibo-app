// テストの書き方をそろえる小さな道具（追加のパッケージは使わない）
//   const { describe, it, eq, ok, throws, done } = spec("domain/ledger");
//   describe("明細の重複", () => { it("同じ日・同じ額・同じ内容は重複", () => eq(isDuplicate(...), true)); });
//   await done();   // 結果を出し、NG があれば終了コード 1
// 1 つのテストのファイルは 1 つのプロセスで流す前提（tests/run.mjs）。ファイルの中で差し替えたグローバルは戻さなくてよい
// it の名前は、振る舞いを 1 文で書く（TDD の仕様として読めるように）。describe は機能のまとまり
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PUBLIC = join(ROOT, "public");
export const fixture = name => JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", name), "utf8"));
export const fixturePath = name => join(ROOT, "tests", "fixtures", name);

// 値を、比べられる文字にする。オブジェクトはキーの順番によらない。
//   JSON にすると見分けられなくなる値（Infinity・NaN・undefined・Map・Set・Date）も区別する。-0 は 0 と同じとみなす（お金の計算では区別しない）
const tag = v => `«${v}»`;
const norm = v => {
  if (v === undefined) return tag("undefined");
  if (typeof v === "number") return Number.isFinite(v) ? (Object.is(v, -0) ? 0 : v) : tag(v);
  if (typeof v === "bigint") return tag(`${v}n`);
  if (v instanceof Date) return tag(`Date ${isNaN(v) ? "Invalid" : v.toISOString()}`);
  if (v instanceof Map) return { [tag("Map")]: [...v].map(([k, x]) => [norm(k), norm(x)]) };
  if (v instanceof Set) return { [tag("Set")]: [...v].map(norm) };
  if (Array.isArray(v)) return Array.from(v, norm);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map(k => [k, norm(v[k])]));
  return v;
};
const show = v => JSON.stringify(norm(v));

export function spec(suite) {
  const queue = [], path = [];
  let ok = 0, ng = 0, running = false, late = [], knownCount = 0;
  const fail = (msg) => { throw Object.assign(new Error(msg), { expectation: true }); };
  const api = {
    // describe の中身はその場で動かして it を集める。async にすると、await より後の it が流れずに消えるので受け付けない
    describe(name, fn) {
      path.push(name);
      try { const r = fn(); if (r && typeof r.then === "function") throw new Error(`describe「${name}」に async 関数は渡せない（import はファイルの先頭の await で）`); }
      finally { path.pop(); }
    },
    it(name, fn) { const full = [...path, name].join(" › "); if (running) late.push(full); else queue.push({ name: full, fn }); },
    // 分かっている問題（報告済み・まだ直していない）の確認。今は失敗するのが正しく、通ったら「直ったので it に戻す」と NG にする
    //   「まだ直っていない」とみなすのは、期待と違う（eq・ok が外れた）ときだけ。例外を投げるのが問題なら、throws にその例外を
    //   「名前: 文」に合う正規表現で渡す（/TypeError: .*reading 'cityRate'/ など）。それ以外の例外（テストの書き間違い・別の壊れ方）は NG
    known(name, fn, issue, throws = null) { knownCount++; api.it(`【既知の問題】${name}`, async () => {
      let passed = false;
      try { await fn(); passed = true; }
      catch (e) { if (!e.expectation && !(throws && throws.test(`${e.name}: ${e.message}`))) throw e; }
      if (passed) fail(`直ったようなので known を it に戻す（${issue}）`);
    }); },
    // 値が同じか（オブジェクト・配列は中身で比べる）
    eq(got, want, note = "") { const a = show(got), b = show(want); if (a !== b) fail(`${note ? note + ": " : ""}\n     got  ${a}\n     want ${b}`); },
    ok(cond, note = "条件が成り立たない") { if (!cond) fail(note); },
    // 例外を投げるか（message を含むか）
    throws(fn, part = "") { try { fn(); } catch (e) { if (part && !String(e.message).includes(part)) fail(`例外の文が違う: ${e.message}`); return; } fail("例外を投げなかった"); },
    async rejects(p, part = "") { try { await (typeof p === "function" ? p() : p); } catch (e) { if (part && !String(e.message).includes(part)) fail(`例外の文が違う: ${e.message}`); return; } fail("例外を投げなかった"); },
    async done() {
      running = true;
      for (const t of queue) {
        try { await t.fn(); ok++; }
        catch (e) { ng++; console.log(`NG [${suite}] ${t.name}: ${e.expectation ? e.message : e.stack}`); }
      }
      for (const n of late) { ng++; console.log(`NG [${suite}] ${n}: done() のあとに足された it（流れていない）`); }
      console.log(`OK ${ok} / NG ${ng}${knownCount ? ` / 既知の問題 ${knownCount}` : ""}  (${suite})`);
      if (ng) process.exitCode = 1;
      return { ok, ng };
    },
  };
  return api;
}
