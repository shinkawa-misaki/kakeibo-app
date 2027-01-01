// 端末どうしの同期の「暗号文の置き場」とのやりとり（infrastructure/syncRoom.js）:  node tests/infrastructure/syncRoom.test.mjs
// サーバは fetch の偽物（メモリの中）。通信はしない
import { spec } from "../lib/spec.mjs";
import { openRoom, newCode, parseCode, syncSupported, RoomError } from "../../public/infrastructure/syncRoom.js";

const { describe, it, eq, ok, rejects, done } = spec("infrastructure/syncRoom");

// 置き場の偽物: PUT で預かった暗号文を、GET で返す。最後に届いた要求を sent に残す
let sent = null;
const server = async (url, o) => { sent = { url, ...o }; if (o.method === "PUT") { server.blob = o.body; return new Response(null, { status: 200, headers: { "x-kakeibo-rev": "1" } }); } return new Response(server.blob, { headers: { "x-kakeibo-rev": "1" } }); };
// 決まった状態を返すだけの偽物
const answer = (status, headers = {}) => { const calls = []; const f = async (url, o) => { calls.push({ url, ...o }); return new Response(status === 204 ? null : new Uint8Array(), { status, headers }); }; f.calls = calls; return f; };

describe("暗号化して送る・読む", () => {
  const code = newCode(), secret = { memo: "給与 300000", list: [1, 2] };
  let room;
  it("コードの形", async () => {
    room = await openRoom(code, { fetch: server });
    eq([parseCode(` ${code}\n`), parseCode("https://example.com"), parseCode(code + "x"), newCode() === newCode()], [code, null, null, false]);
  });
  it("送れる", async () => eq(await room.push(0, secret), 1));
  it("送る中身に平文も鍵も入っていない", () => {
    const wire = sent.url + JSON.stringify(sent.headers) + Buffer.from(sent.body).toString("latin1");
    eq([wire.includes("300000"), wire.includes(code.slice(15)), wire.includes(Buffer.from(code.slice(15), "base64url").toString("hex"))], [false, false, false]);
  });
  it("同じコードなら読める", async () => eq(await (await openRoom(code, { fetch: server })).pull(0), { rev: 1, value: secret }));
  it("違うコードでは読めない", async () => eq(await (await openRoom(newCode(), { fetch: server })).pull(0).catch(e => e.kind), "broken"));
  it("書き換えられた暗号文は受け付けない", async () => {
    server.blob = server.blob.slice(); server.blob[40] ^= 1;
    eq(await room.pull(0).catch(e => e.kind), "broken");
  });
  it("同じ内容でも、送るたびに暗号文は変わる", async () => {
    const r = await openRoom(code, { fetch: server });
    await r.push(0, secret); const a = Buffer.from(sent.body).toString("hex");
    await r.push(0, secret); const b = Buffer.from(sent.body).toString("hex");
    ok(a !== b, "同じ暗号文になった");
  });
});

describe("同期のコード", () => {
  it("コードは kakeibo-sync:1: のあとに 43 文字", () => ok(/^kakeibo-sync:1:[A-Za-z0-9_-]{43}$/.test(newCode())));
  it("コードでない文字・空は null", () => eq([parseCode(""), parseCode(null), parseCode(undefined), parseCode("kakeibo-sync:2:" + newCode().slice(15))], [null, null, null, null]));
  it("この node では同期が使える（crypto.subtle と CompressionStream がある）", () => eq(syncSupported(), true));
});

describe("置き場への要求", () => {
  it("要求は置き場の番号と版をつけた URL に、合言葉を付けて送る（鍵は送らない）", async () => {
    const f = answer(204), r = await openRoom(newCode(), { base: "https://sync.example/api/", fetch: f });
    await r.pull(3);
    const c = f.calls[0];
    eq([/^https:\/\/sync\.example\/api\/[0-9a-f]{32}\?rev=3$/.test(c.url), c.method, /^[0-9a-f]{64}$/.test(c.headers["x-kakeibo-auth"]), c.cache], [true, "GET", true, "no-store"]);
  });
  it("同じコードなら置き場の番号と合言葉は同じ、違うコードなら違う", async () => {
    const code = newCode(), f = answer(204);
    for (const c of [code, code, newCode()]) await (await openRoom(c, { fetch: f })).pull(0);
    const keyOf = c => c.url.split("?")[0] + c.headers["x-kakeibo-auth"];
    eq([keyOf(f.calls[0]) === keyOf(f.calls[1]), keyOf(f.calls[0]) === keyOf(f.calls[2])], [true, false]);
  });
  it("送るときは本文の SHA-256 を付ける", async () => {
    const f = answer(200, { "x-kakeibo-rev": "2" }), r = await openRoom(newCode(), { fetch: f });
    await r.push(1, { a: 1 });
    const c = f.calls[0], digest = Buffer.from(await crypto.subtle.digest("SHA-256", c.body)).toString("hex");
    eq([c.method, c.headers["x-amz-content-sha256"], c.headers["content-type"]], ["PUT", digest, "application/octet-stream"]);
  });
  it("版が同じなら（204）読むものは無く null", async () => eq(await (await openRoom(newCode(), { fetch: answer(204) })).pull(1), null));
  it("先に別の端末が書いていたら（409）送れずに null", async () => eq(await (await openRoom(newCode(), { fetch: answer(409) })).push(1, {}), null));
  it("消すときは DELETE を送る", async () => { const f = answer(200); await (await openRoom(newCode(), { fetch: f })).remove(); eq([f.calls[0].method, f.calls[0].url.endsWith("?rev=0")], ["DELETE", true]); });
});

describe("置き場からの断り・通信の失敗", () => {
  const kindOf = async (status) => (await openRoom(newCode(), { fetch: answer(status) })).pull(0).then(() => "なし", e => [e instanceof RoomError, e.kind, e.message]);
  it("403 はコードが違う", async () => eq(await kindOf(403), [true, "denied", "同期のコードが違います"]));
  it("404 は同期が終わっている", async () => eq(await kindOf(404), [true, "gone", "同期は終了しています"]));
  it("413 はデータが大きすぎる", async () => eq(await kindOf(413), [true, "large", "データが大きすぎて同期できません"]));
  it("507 は組の数がいっぱい", async () => eq(await kindOf(507), [true, "full", "同期できる組の数がいっぱいです"]));
  it("ほかの失敗は状態の番号を見せる", async () => eq(await kindOf(500), [true, "error", "同期のサーバが応答しません（500）"]));
  it("通信できないときは offline", async () => {
    const r = await openRoom(newCode(), { fetch: async () => { throw new TypeError("fetch failed"); } });
    await rejects(r.pull(0), "通信できません");
    eq(await r.push(0, {}).catch(e => e.kind), "offline");
  });
});

await done();
