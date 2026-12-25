// 同期のまとめ方・暗号化・年末のバックアップのテスト:  node tests/sync.test.js
import("../public/domain/shared/merge.js").then(async ({ merge }) => {
  const { mergeLedgers, sameLedger, isLedger } = await import("../public/domain/ledger/document.js");
  const { extractYear, hasYear, yearToArchive } = await import("../public/domain/ledger/yearArchive.js");
  const { openRoom, newCode, parseCode } = await import("../public/infrastructure/syncRoom.js");
  const { execFileSync } = require("node:child_process"), path = require("node:path");
  let ok = 0, ng = 0;
  const sort = v => Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  const eq = (name, got, want) => { const a = JSON.stringify(sort(got)), b = JSON.stringify(sort(want)); if (a === b) ok++; else { ng++; console.log(`NG ${name}:\n   got  ${a}\n   want ${b}`); } };
  const ids = l => l.map(x => x.id).join("");

  /* まとめ方 */
  const row = (id, v) => ({ id, v });
  eq("違う項目の変更は両方残る", merge({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3 }, true), { a: 2, b: 3 });
  eq("同じ項目は、後から直した端末のほう", [merge({ a: 1 }, { a: 2 }, { a: 3 }, true), merge({ a: 1 }, { a: 2 }, { a: 3 }, false)], [{ a: 2 }, { a: 3 }]);
  eq("両方で足した行は両方残る", ids(merge([row("a")], [row("a"), row("x")], [row("a"), row("y")], true)), "axy");
  eq("間に足した行は、その場所に入る", ids(merge([row("a"), row("b")], [row("a"), row("x"), row("b")], [row("a"), row("b"), row("y")], true)), "axby");
  eq("片方で消した行は消える", ids(merge([row("a"), row("b")], [row("b")], [row("a"), row("b"), row("c")], true)), "bc");
  eq("消した行を、もう片方が直していたら残す", [merge([row("a", 1), row("b", 1)], [row("b", 1)], [row("a", 2), row("b", 1)], true).length, merge([row("a", 1), row("b", 1)], [row("a", 2), row("b", 1)], [row("b", 1)], false).length], [2, 2]);
  eq("同じ行の違う欄は両方残る", merge([{ id: "a", x: 1, y: 1 }], [{ id: "a", x: 2, y: 1 }], [{ id: "a", x: 1, y: 2 }], true), [{ id: "a", x: 2, y: 2 }]);
  eq("消した欄は消えたまま・両方で足した欄は残る", merge({ v: { p: 1, q: 1 } }, { v: { q: 1, r: 1 } }, { v: { p: 1, q: 1, s: 1 } }, true), { v: { q: 1, r: 1, s: 1 } });
  eq("ラベル・月の並び", [merge(["食費"], ["食費", "ペット"], ["食費", "車"], true).toSorted(), merge(["2026-01"], ["2026-01", "2026-03"], ["2026-01", "2026-02"], true)], [["ペット", "車", "食費"].toSorted(), ["2026-01", "2026-02", "2026-03"]]);
  eq("住民税の設定は適用年度ごと", merge([{ from: 2024, r: 6 }], [{ from: 2024, r: 7 }], [{ from: 2024, r: 6 }, { from: 2026, r: 8 }], true), [{ from: 2024, r: 7 }, { from: 2026, r: 8 }]);
  eq("同じ年度が 2 行あって見分けられない表は丸ごと", merge([[1]], [[2]], [[3]], false), [[3]]);

  const led = (o = {}) => ({ labels: [], transactions: [], overview: { year: 2026, incomes: [], expenses: [] }, budget: { items: [] }, fixed: { months: [], items: [], refunds: {}, halfAdjust: {} }, salary: { settings: {}, rows: [] }, tax: { years: {}, resident: [] }, ref: {}, ...o });
  const y = n => led({ overview: { year: n, incomes: [], expenses: [] } });
  eq("見ている年は同期しない", [sameLedger(y(2025), y(2026)), mergeLedgers(y(2024), y(2025), y(2026), false).overview.year], [true, 2025]);
  eq("家計簿の形か", [isLedger(led()), isLedger({}), isLedger(null), isLedger([]), isLedger({ ...led(), transactions: {} })], [true, false, false, false, false]);

  // でたらめな操作をしても、2 台が同じ内容に落ち着き、片方だけが足した行は失われない
  { let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    let bad = 0;
    for (let t = 0; t < 400; t++) {
      const base = Array.from({ length: 5 }, (_, i) => ({ id: "b" + i, x: 0, y: 0 }));
      const edit = tag => { const l = structuredClone(base); for (let i = 0; i < 4; i++) { const k = rnd(3), at = rnd(l.length || 1); if (k === 0) l.splice(at, 0, { id: tag + i, x: 1, y: 1 }); else if (k === 1) l.splice(at, 1); else if (l[at]) l[at][rnd(2) ? "x" : "y"] = tag; } return l; };
      const A = edit("A"), B = edit("B"), b2 = merge(base, B, A, true); // A が先に送り、B がまとめて送る
      const a2 = merge(A, A, b2, false);
      if (JSON.stringify(a2) !== JSON.stringify(b2) || new Set(b2.map(r => r.id)).size !== b2.length || [...A, ...B].some(r => !r.id.startsWith("b") && !b2.some(q => q.id === r.id))) bad++;
    }
    eq("でたらめな 400 組でも同じ内容に落ち着き、足した行は残る", bad, 0); }

  /* 暗号化 */
  let sent = null;
  const server = async (url, o) => { sent = { url, ...o }; if (o.method === "PUT") { server.blob = o.body; return new Response(null, { status: 200, headers: { "x-kakeibo-rev": "1" } }); } return new Response(server.blob, { headers: { "x-kakeibo-rev": "1" } }); };
  const code = newCode(), secret = { memo: "給与 300000", list: [1, 2] }, room = await openRoom(code, { fetch: server });
  eq("コードの形", [parseCode(` ${code}\n`), parseCode("https://example.com"), parseCode(code + "x"), newCode() === newCode()], [code, null, null, false]);
  eq("送れる", await room.push(0, secret), 1);
  const wire = sent.url + JSON.stringify(sent.headers) + Buffer.from(sent.body).toString("latin1");
  eq("送る中身に平文も鍵も入っていない", [wire.includes("300000"), wire.includes(code.slice(15)), wire.includes(Buffer.from(code.slice(15), "base64url").toString("hex"))], [false, false, false]);
  eq("同じコードなら読める", await (await openRoom(code, { fetch: server })).pull(0), { rev: 1, value: secret });
  eq("違うコードでは読めない", await (await openRoom(newCode(), { fetch: server })).pull(0).catch(e => e.kind), "broken");
  server.blob = server.blob.slice(); server.blob[40] ^= 1;
  eq("書き換えられた暗号文は受け付けない", await room.pull(0).catch(e => e.kind), "broken");

  /* 年末のバックアップ: server.py の版（data_repository.py）と同じ結果か */
  const py = JSON.parse(execFileSync("python3", ["-c", `
import json, sys
sys.path[:0] = ["tests", "."]
import yearly_backup_test as t
from data_repository import extract_year, has_year
doc = {**t.DOC, "budget": {"items": []}}
print(json.dumps({"doc": doc, "years": {str(y): [has_year(doc, y), extract_year(doc, y)] for y in range(2024, 2029)}}))`], { cwd: path.join(__dirname, ".."), encoding: "utf8" }));
  for (const yr of Object.keys(py.years)) eq(`${yr}年の 1 年分が Python 版と同じ`, [hasYear(py.doc, +yr), extractYear(py.doc, +yr)], py.years[yr]);
  eq("どの年を残すか", [yearToArchive(new Date(2026, 11, 31)), yearToArchive(new Date(2027, 0, 1))], [{ year: 2026, rewrite: true }, { year: 2026, rewrite: false }]);

  console.log("OK " + ok + " / NG " + ng);
  process.exit(ng ? 1 : 0);
});
