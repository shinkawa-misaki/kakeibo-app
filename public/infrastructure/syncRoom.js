// 端末どうしの同期で、AWS に置く「暗号文の置き場」とやりとりする
//   QR コードの中身は 32 バイトの鍵だけ。そこから 暗号の鍵・置き場の番号・書き込みの合言葉 を作る
//   暗号の鍵は端末の外に出さない。サーバに届くのは、番号・合言葉・暗号文だけ
const PREFIX = "kakeibo-sync:1:";
const b64 = u8 => btoa(String.fromCharCode(...u8)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const unb64 = s => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const pipe = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());

export const syncSupported = () => !!globalThis.crypto?.subtle && typeof CompressionStream !== "undefined";
export const newCode = () => PREFIX + b64(crypto.getRandomValues(new Uint8Array(32)));
// 読み取った文字が同期のコードなら、整えて返す。違えば null
export function parseCode(text) {
  const m = String(text || "").trim().match(/^kakeibo-sync:1:([A-Za-z0-9_-]{43})$/);
  return m ? PREFIX + m[1] : null;
}

export class RoomError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const MESSAGES = {
  403: ["denied", "同期のコードが違います"], 404: ["gone", "同期は終了しています"],
  413: ["large", "データが大きすぎて同期できません"], 507: ["full", "同期できる組の数がいっぱいです"],
};

export async function openRoom(code, { base = "api/sync/", fetch = globalThis.fetch.bind(globalThis) } = {}) {
  const master = await crypto.subtle.importKey("raw", unb64(code.slice(PREFIX.length)), "HKDF", false, ["deriveBits", "deriveKey"]);
  const hkdf = info => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode("kakeibo/" + info) });
  const id = hex(await crypto.subtle.deriveBits(hkdf("room"), master, 128));
  const auth = hex(await crypto.subtle.deriveBits(hkdf("auth"), master, 256));
  const key = await crypto.subtle.deriveKey(hkdf("data"), master, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const aad = new TextEncoder().encode(id);

  const seal = async value => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = await pipe(new TextEncoder().encode(JSON.stringify(value)), new CompressionStream("gzip"));
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, plain));
    const out = new Uint8Array(12 + body.length); out.set(iv); out.set(body, 12);
    return out;
  };
  const unseal = async buf => {
    const u8 = new Uint8Array(buf);
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: u8.subarray(0, 12), additionalData: aad }, key, u8.subarray(12)); }
    catch { throw new RoomError("broken", "届いたデータを読めませんでした"); }
    return JSON.parse(new TextDecoder().decode(await pipe(plain, new DecompressionStream("gzip"))));
  };
  async function call(method, rev, body) {
    const headers = { "x-kakeibo-auth": auth };
    // CloudFront から Lambda へ渡す署名に、本文のハッシュが要る
    if (body) { headers["x-amz-content-sha256"] = hex(await crypto.subtle.digest("SHA-256", body)); headers["content-type"] = "application/octet-stream"; }
    let r;
    try { r = await fetch(`${base}${id}?rev=${rev}`, { method, headers, body, cache: "no-store" }); }
    catch { throw new RoomError("offline", "通信できません"); }
    if (r.ok || r.status === 409) return r;
    throw new RoomError(...(MESSAGES[r.status] || ["error", `同期のサーバが応答しません（${r.status}）`]));
  }
  const revOf = r => Number(r.headers.get("x-kakeibo-rev"));

  return {
    // rev より新しければ { rev, value }、同じなら null
    async pull(rev) { const r = await call("GET", rev); return r.status === 204 ? null : { rev: revOf(r), value: await unseal(await r.arrayBuffer()) }; },
    // 置き場の版が rev のままなら書いて、新しい版の番号を返す。先に別の端末が書いていれば null。rev 0 は新しい置き場を作る
    async push(rev, value) { const r = await call("PUT", rev, await seal(value)); return r.status === 409 ? null : revOf(r); },
    async remove() { await call("DELETE", 0); },
  };
}
