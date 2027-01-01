// 税率・控除の金額の読み込み（infrastructure/deductionRatesApi.js・deductionRatesFile.js）:  node tests/infrastructure/deductionRates.test.mjs
// fetch は偽物。通信はしない
import { spec } from "../lib/spec.mjs";
import { deductionRatesApi } from "../../public/infrastructure/deductionRatesApi.js";
import { deductionRatesFile } from "../../public/infrastructure/deductionRatesFile.js";

const { describe, it, eq, rejects, done } = spec("infrastructure/deductionRates");

// 決まった答えを返す fetch の偽物。呼ばれた URL と設定を calls に残す
const serve = (status, body) => { const calls = []; globalThis.fetch = async (url, o = {}) => { calls.push([url, o]); return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }); }; return calls; };

describe("ローカルサーバ（server.py）から読む（deductionRatesApi）", () => {
  it("読み込みは /api/deduction-rates の中身を返す", async () => { const c = serve(200, { items: { basic: 1 } }); eq([await deductionRatesApi.load(), c[0][0]], [{ items: { basic: 1 } }, "/api/deduction-rates"]); });
  it("読み込みに失敗したら空のオブジェクト（組み込みの値で動く）", async () => { serve(500, { error: "x" }); eq(await deductionRatesApi.load(), {}); });
  it("取り直しは JSON と名乗った POST で送る", async () => {
    const c = serve(200, { ok: 1 }); await deductionRatesApi.refresh(); await deductionRatesApi.ensureThisYear();
    eq(c.map(([u, o]) => [u, o.method, o.headers["Content-Type"]]), [["/api/deduction-rates/refresh", "POST", "application/json"], ["/api/deduction-rates/this-year", "POST", "application/json"]]);
  });
  it("取り直しに失敗したら、サーバの error の文で失敗を返す", async () => { serve(502, { error: "国税庁に届きません" }); await rejects(deductionRatesApi.refresh(), "国税庁に届きません"); });
});

describe("アプリといっしょに置いたファイルから読む（deductionRatesFile）", () => {
  it("読み込み・取り直し・今年の分は、どれも rates.json をキャッシュなしで読む", async () => {
    const c = serve(200, { v: 3 });
    const got = [await deductionRatesFile.load(), await deductionRatesFile.refresh(), await deductionRatesFile.ensureThisYear()];
    eq([got, c.map(([u, o]) => [u, o.cache])], [[{ v: 3 }, { v: 3 }, { v: 3 }], [["rates.json", "no-store"], ["rates.json", "no-store"], ["rates.json", "no-store"]]]);
  });
  it("ファイルを読めなければ失敗を返す", async () => { serve(404, {}); await rejects(deductionRatesFile.load(), "税率のファイルを読めません"); });
});

await done();
