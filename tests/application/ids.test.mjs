// 行の ID（application/ids.js）:  node tests/application/ids.test.mjs
import { spec } from "../lib/spec.mjs";
import { newId } from "../../public/application/ids.js";

const { describe, it, eq, ok, done } = spec("application/ids");

describe("行の ID", () => {
  it("まとめて作っても ID は重ならない", () => eq(new Set(Array.from({ length: 20000 }, () => newId("tx"))).size, 20000));
  it("ID は種類の接頭辞で始まる", () => eq(["tx", "in", "as"].map(p => newId(p).startsWith(p)), [true, true, true]));
  it("ID は英小文字・数字と区切りの _ だけで、乱数の部分は 8 文字", () => ok(/^tx[0-9a-z]+_[0-9a-z]{8}$/.test(newId("tx")), newId("tx")));
  it("乱数が同じでも、通し番号で重ならない", () => {
    const orig = Math.random; Math.random = () => 0.5;
    try { const a = newId("x"), b = newId("x"); ok(a !== b, `${a} と ${b}`); } finally { Math.random = orig; }
  });
});

await done();
