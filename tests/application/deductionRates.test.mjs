// 税率・控除の金額の自動取得のユースケース（application/deductionRates.js）:  node tests/application/deductionRates.test.mjs
// 取得の API は偽物。取れた値が計算に入ったかは、障害者控除の額（domain/tax/disability.js）で確かめる
import { spec } from "../lib/spec.mjs";
import { createDeductionRates } from "../../public/application/deductionRates.js";
import { disabilityDeduction } from "../../public/domain/tax/disability.js";

const { describe, it, eq, rejects, done } = spec("application/deductionRates");

const FETCHED = { fetchedAt: "2026-01-05T03:00:00", errors: ["X を読めませんでした"], items: { disability: { from: 2030, general: 280000, special: 410000 } } };
const api = (o = {}) => { const calls = []; const a = { calls, load: async () => { calls.push("load"); return FETCHED; }, refresh: async () => { calls.push("refresh"); return FETCHED; }, ensureThisYear: async () => { calls.push("ensureThisYear"); return FETCHED; }, ...o }; return a; };
const general2030 = () => disabilityDeduction("一般", 2030).it;

describe("起動時の読み込み（load）", () => {
  it("取れた値を計算に入れ、取った日・読めなかった項目を info に見せる", async () => {
    const r = createDeductionRates(api()); await r.load();
    eq([r.info.fetchedAt, r.info.errors, general2030(), disabilityDeduction("一般", 2029).it], ["2026-01-05T03:00:00", ["X を読めませんでした"], 280000, 270000]);
  });
  it("読めなくても止まらず、組み込みの値に戻す", async () => {
    const r = createDeductionRates(api({ load: async () => { throw new Error("通信できません"); } })); await r.load();
    eq([r.info, general2030()], [{}, 270000]);
  });
  it("取れたものが空（null）でも組み込みの値で動く", async () => {
    const r = createDeductionRates(api({ load: async () => null })); await r.load();
    eq([r.info, general2030()], [{}, 270000]);
  });
});

describe("取り直す（refresh・ensureThisYear）", () => {
  it("今すぐ取り直すと、取れた値を入れる", async () => {
    const a = api(), r = createDeductionRates(a); await r.refresh();
    eq([a.calls, general2030()], [["refresh"], 280000]);
  });
  it("取り直しに失敗したら、失敗を返す（画面で知らせる）", async () => {
    const r = createDeductionRates(api({ refresh: async () => { throw new Error("時間切れ"); } }));
    await rejects(r.refresh(), "時間切れ");
  });
  it("自治体を選んだときは、今年の分を取る API を呼ぶ", async () => {
    const a = api(), r = createDeductionRates(a); await r.ensureThisYear();
    eq([a.calls, r.info.fetchedAt], [["ensureThisYear"], "2026-01-05T03:00:00"]);
  });
});

await done();
