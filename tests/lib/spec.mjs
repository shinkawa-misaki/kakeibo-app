// テストの書き方をそろえる小さな道具（追加のパッケージは使わない）
//   const { describe, it, eq, ok, throws, done } = spec("domain/ledger");
//   describe("明細の重複", () => { it("同じ日・同じ額・同じ内容は重複", () => eq(isDuplicate(...), true)); });
//   await done();   // 結果を出し、NG があれば終了コード 1
// it の名前は、振る舞いを 1 文で書く（TDD の仕様として読めるように）。describe は機能のまとまり
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PUBLIC = join(ROOT, "public");
export const fixture = name => JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", name), "utf8"));
export const fixturePath = name => join(ROOT, "tests", "fixtures", name);

// キーの順番によらず比べる（JSON にしたときに同じなら同じ）
const sort = v => Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
const show = v => v === undefined ? "undefined" : JSON.stringify(sort(v));

export function spec(suite) {
  const queue = [], path = [];
  let ok = 0, ng = 0, current = "";
  const fail = (msg) => { throw Object.assign(new Error(msg), { expectation: true }); };
  const api = {
    describe(name, fn) { path.push(name); try { fn(); } finally { path.pop(); } },
    it(name, fn) { queue.push({ name: [...path, name].join(" › "), fn }); },
    // 値が同じか（オブジェクト・配列は中身で比べる）
    eq(got, want, note = "") { const a = show(got), b = show(want); if (a !== b) fail(`${note ? note + ": " : ""}\n     got  ${a}\n     want ${b}`); },
    ok(cond, note = "条件が成り立たない") { if (!cond) fail(note); },
    // 例外を投げるか（message を含むか）
    throws(fn, part = "") { try { fn(); } catch (e) { if (part && !String(e.message).includes(part)) fail(`例外の文が違う: ${e.message}`); return; } fail("例外を投げなかった"); },
    async rejects(p, part = "") { try { await (typeof p === "function" ? p() : p); } catch (e) { if (part && !String(e.message).includes(part)) fail(`例外の文が違う: ${e.message}`); return; } fail("例外を投げなかった"); },
    async done() {
      for (const t of queue) {
        current = t.name;
        try { await t.fn(); ok++; }
        catch (e) { ng++; console.log(`NG [${suite}] ${t.name}: ${e.expectation ? e.message : e.stack}`); }
      }
      console.log(`OK ${ok} / NG ${ng}  (${suite})`);
      if (ng) process.exitCode = 1;
      return { ok, ng };
    },
  };
  return api;
}
