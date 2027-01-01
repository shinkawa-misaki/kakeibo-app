// ローカルサーバ（server.py）と家計簿の文書を読み書きするリポジトリ（infrastructure/httpRepository.js）:  node tests/infrastructure/httpRepository.test.mjs
// fetch は偽物。通信はしない
import { spec } from "../lib/spec.mjs";
import { httpRepository } from "../../public/infrastructure/httpRepository.js";

const { describe, it, eq, rejects, done } = spec("infrastructure/httpRepository");

const serve = (status, text) => { const calls = []; globalThis.fetch = async (url, o = {}) => { calls.push([url, o]); return new Response(text, { status }); }; return calls; };

describe("家計簿の読み書き", () => {
  it("読み込みは /api/data の JSON を返す", async () => { const c = serve(200, '{"labels":["食費"]}'); eq([await httpRepository.load(), c[0][0]], [{ labels: ["食費"] }, "/api/data"]); });
  it("保存は /api/data へ JSON で PUT する", async () => {
    const c = serve(200, ""); await httpRepository.save({ labels: ["食費"] });
    eq([c[0][0], c[0][1].method, c[0][1].headers["Content-Type"], JSON.parse(c[0][1].body)], ["/api/data", "PUT", "application/json", { labels: ["食費"] }]);
  });
  it("保存に失敗したら、サーバの返した文で失敗を返す", async () => { serve(400, "家計簿のデータではありません"); await rejects(httpRepository.save({}), "家計簿のデータではありません"); });
});

await done();
