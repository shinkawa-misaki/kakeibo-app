// 非機能: セキュリティ:  node tests/nfr/security.test.mjs
//   外部のリソースを読まない・利用者の文字をエスケープして描く・eval を使わない・秘密を git に入れない・同期の暗号化
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spec, ROOT, PUBLIC } from "../lib/spec.mjs";
import { publicFiles, readPublic, stripComments, renderAll } from "./support/render.mjs";
import { currentLedger } from "./support/ledgers.mjs";

const { describe, it, eq, ok, rejects, done, known } = spec("nfr/security");
// describe は async にできないので、使うモジュールはここで読む
const { esc } = await import(join(PUBLIC, "ui/format.js"));
const { openRoom, newCode, parseCode, RoomError } = await import(join(PUBLIC, "infrastructure/syncRoom.js"));

const code = publicFiles(".js");                           // 自分で書いた JS（vendor を除く）
const src = Object.fromEntries(code.map(f => [f, stripComments(readPublic(f))]));
const indexHtml = readPublic("index.html");
const ABS_URL = /^(https?:)?\/\//i;

describe("外部のリソースを読み込まない", () => {
  it("index.html の src・href は、同じ場所のファイルか data: だけ（外の script・CSS・画像を読まない）", () => {
    const urls = [...indexHtml.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/gi)].map(m => m[1]);
    ok(urls.length > 0, "src・href が見つからない（読み取りの誤り）");
    const bad = urls.filter(u => ABS_URL.test(u) || (/^[a-z][\w+.-]*:/i.test(u) && !/^data:/i.test(u)));
    eq(bad, []);
  });
  it("index.html の script は ui/main.js の 1 つだけで、ほかに埋め込みの script は無い", () => {
    const scripts = [...indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    eq(scripts.map(m => [(m[1].match(/src="([^"]+)"/) || [])[1], m[2].trim()]), [["ui/main.js", ""]]);
  });
  it("index.html の CSS は外のファイルを読まない（@import・url(http...) が無い）", () => {
    const css = [...indexHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join("\n");
    ok(css.length > 1000, "CSS が見つからない");
    ok(!/@import/i.test(css), "@import がある");
    ok(!/url\(\s*["']?(https?:)?\/\//i.test(css), "外の url() がある");
  });
  // 外の URL は、説明のコメント（出典）を除くと、予算タブの「家計調査」のリンク 1 つだけ。通信（fetch など）の行き先にはならない
  //   年 1 回の税率・料率の取得は server.py・payroll_fetch.py（Python）の仕事で、画面は同じ場所の /api/deduction-rates・rates.json を読むだけ
  it("public の JS の文字列に外の URL は無い（コメントの出典と、全国平均の出典リンク AVERAGE_URL を除く）", () => {
    const found = code.flatMap(f => [...src[f].matchAll(/["'`]((?:https?:)?\/\/[^"'`\s]*)/g)].map(m => `${f}: ${m[1]}`));
    eq(found, ["domain/ledger/nationalAverage.js: https://www.stat.go.jp/data/kakei/2025np/pdf/summary.pdf"]);
  });
  it("AVERAGE_URL は、新しいタブで開くリンク（rel=noopener）としてだけ使う", () => {
    const noImports = f => src[f].replace(/\b(import|export)\s*\{[^}]*\}\s*from\s*["'][^"']+["'];?/g, "");
    const uses = code.filter(f => f !== "domain/ledger/nationalAverage.js").flatMap(f => [...noImports(f).matchAll(/.{0,20}\bAVERAGE_URL\b.{0,40}/g)].map(m => [f, m[0]]));
    ok(uses.length > 0, "使っている所が見つからない");
    for (const [f, s] of uses) ok(/<a href="\$\{AVERAGE_URL\}" target="_blank" rel="noopener">/.test(s), `${f}: ${s}`);
    eq((src["domain/ledger/nationalAverage.js"].match(/\bAVERAGE_URL\b/g) || []).length, 1, "domain では決めるだけ");
  });
  it("通信の行き先（fetch）は、同じ場所の相対パスか、引数で渡された置き場だけ", () => {
    const calls = code.flatMap(f => [...src[f].matchAll(/\bfetch\(\s*([^,)]+)/g)].map(m => [f, m[1].trim()]));
    ok(calls.length >= 5, "fetch が見つからない");
    for (const [f, arg] of calls) {
      const lit = arg.match(/^["'`]([^"'`$]*)/);
      if (lit && arg[0] !== "`") { ok(!ABS_URL.test(lit[1]) && !/^[a-z]+:/i.test(lit[1]), `${f}: fetch(${arg})`); continue; }
      // 変数のときは、その変数の出どころを確かめる
      if (f === "infrastructure/syncRoom.js") ok(arg.startsWith("`${base}") && /base = "api\/sync\/"/.test(src[f]), `${f}: fetch(${arg})`);
      else if (f === "infrastructure/deductionRatesApi.js" && arg === "path") ok([...src[f].matchAll(/post\(\s*["']([^"']+)/g)].every(m => m[1].startsWith("/api/")), "post の行き先");
      else ok(false, `出どころを確かめていない fetch: ${f}: fetch(${arg})`);
    }
  });
});

describe("外から持ってきた部品（vendor）", () => {
  const vendor = publicFiles(".js", { vendor: true }).filter(f => f.startsWith("vendor/") && !f.includes("/cmaps/"));
  it("vendor の部品には、どれもライセンスが付いている（同じ場所の LICENSE か、先頭の著作権表示）", () => {
    eq(vendor, ["vendor/jsQR.js", "vendor/pdfjs/pdf.js", "vendor/pdfjs/pdf.worker.js", "vendor/qrcode.js"]);
    const lic = { "vendor/jsQR.js": "vendor/jsQR.LICENSE.txt", "vendor/pdfjs/pdf.js": "vendor/pdfjs/LICENSE.txt", "vendor/pdfjs/pdf.worker.js": "vendor/pdfjs/LICENSE.txt" };
    for (const f of vendor) {
      if (lic[f]) ok(/Apache License|MIT License|Permission is hereby granted/i.test(readPublic(lic[f])), `${lic[f]} にライセンスが無い`);
      else ok(/Licensed under the MIT license/i.test(readPublic(f).slice(0, 2000)), `${f} の先頭にライセンスが無い`);
    }
  });
  it("QR コードの部品（qrcode.js・jsQR.js）は通信しない（fetch・XMLHttpRequest・WebSocket・import() が無い）", () => {
    for (const f of ["vendor/qrcode.js", "vendor/jsQR.js"]) ok(!/\bfetch\(|XMLHttpRequest|WebSocket|\bimport\s*\(/.test(readPublic(f)), f);
  });
  it("vendor は同じ場所から読む（pdf.js・その worker・文字の表・jsQR の場所は、どれも相対パス）", () => {
    ok(/const BASE = new URL\("\.\.\/vendor\/pdfjs\/", import\.meta\.url\)\.href/.test(src["infrastructure/pdfText.js"]), "pdf.js の置き場");
    ok(/workerSrc = BASE \+ "pdf\.worker\.js"/.test(src["infrastructure/pdfText.js"]), "worker の場所");
    ok(/cMapUrl = BASE \+ "cmaps\/"/.test(src["infrastructure/pdfText.js"]), "文字の表の場所");
    ok(/s\.src = "vendor\/jsQR\.js"/.test(src["ui/dialogs/dataDialog.js"]), "jsQR の場所");
  });
  it("pdf.js は isEvalSupported: false で使う（中にある new Function を、読み込んだ PDF のために動かさない）", () => {
    ok(/isEvalSupported:\s*false/.test(src["infrastructure/pdfText.js"]));
    eq((src["infrastructure/pdfText.js"].match(/getDocument\(/g) || []).length, 1, "getDocument の呼び出しは 1 か所");
  });
});

describe("eval などの、文字をコードとして動かす仕組みを使わない", () => {
  const bad = [[/\beval\s*\(/, "eval"], [/\bnew\s+Function\b|(?<![.\w$])Function\s*\(/, "new Function"], [/\bdocument\.write(ln)?\s*\(/, "document.write"],
    [/\bset(Timeout|Interval)\s*\(\s*["'`]/, "文字を渡す setTimeout"], [/javascript:/i, "javascript: の URL"], [/\.outerHTML\s*=|insertAdjacentHTML/, "outerHTML・insertAdjacentHTML"]];
  it("public の JS（vendor を除く）と index.html に eval・new Function・document.write などが無い", () => {
    const found = [];
    for (const [f, s] of [...Object.entries(src), ["index.html", indexHtml]]) for (const [re, name] of bad) if (re.test(s)) found.push(`${f}: ${name}`);
    eq(found, []);
  });
  it("入力欄の式（1200+800 など）は eval ではなく、自前の構文解析で計算する", async () => {
    const { evalArithmetic } = await import(join(PUBLIC, "application/arithmetic.js"));
    eq([evalArithmetic("1200+800"), evalArithmetic("alert(1)"), evalArithmetic("constructor.constructor('x')()"), evalArithmetic("1;2")], [2000, null, null, null]);
  });
});

describe("利用者の文字は、エスケープしてから画面の HTML に入れる", () => {
  it("esc は & < > \" をエスケープする", () => {
    eq(esc(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;'&lt;/a&gt;");
    eq([esc(null), esc(undefined), esc(0), esc(12)], ["", "", "0", "12"]);
  });
  // esc は ' を逃がさない。属性をすべて " で囲んでいれば、' からは抜け出せない。その前提を確かめる
  it("画面の HTML の属性に、' で囲んだ値（='${...}'）は無い（esc が ' を逃がさなくても、属性から抜け出せない）", () => {
    const found = code.filter(f => f.startsWith("ui/")).flatMap(f => [...src[f].matchAll(/=\s*'[^']*\$\{/g)].map(m => `${f}: ${m[0]}`));
    eq(found, []);
  });
  // 本物の問題（報告済み・今は攻撃できない）: esc は ' を &#39; にしない。' で囲んだ属性を書くと、そこから抜け出せる
  known("esc は ' もエスケープする", () => eq(esc("'"), "&#39;"), "esc が ' を逃がさない");

  const X = `"'><img src=x onerror=alert(1)>`;
  it("入力セルと選択肢の部品（cell・acell・rcell・fixedCell・labelOptions・assetOptions）は、利用者の文字をタグとして出さない", async () => {
    const C = await import(join(PUBLIC, "ui/cells.js"));
    const parts = [C.cell("transactions|0|memo", X, "w", X), C.cell("a|b", X), C.acell("a|b", X, X), C.rcell("a|b", X), C.fixedCell("a|b", X, X), C.payCell("a|b", null, X, false),
      C.labelOptions([X], X), C.labelOptions(["食費"], X), C.assetOptions([{ id: X, name: X }], X), C.assetOptions([], X, { none: "なし" })];
    for (const h of parts) ok(!/<img/i.test(h) && !/"'>/.test(h), `エスケープされていない: ${h}`);
    ok(parts.join("").includes("&lt;img"), "エスケープした形で出ている");
  });
  it("名前・内容・メモ・ラベルなどに <img onerror> を入れた家計簿で、すべてのタブと取り込みのダイアログを描いても、タグとして出ない", async () => {
    const d = currentLedger();
    d.labels.push(X);
    d.assets[0].name = X;
    d.overview.incomes[0].name = X; d.overview.incomes.push({ id: "in9", name: "副業", account: X, values: {} });
    d.overview.expenses[0].group = X; d.overview.expenses[0].name = X;
    d.transactions[0] = { ...d.transactions[0], description: X, memo: X, label: X };
    d.transactions.push({ ...d.transactions[0], id: "t9" }); // 二重の明細のダイアログにも出す
    d.budget.items.push({ id: "b9", name: X, normal: 1000, labels: [X] });
    d.fixed.items[0].name = X;
    d.tax.resident[0].city = X;
    d.salary.rows[0].note = X;
    const { html, errors } = await renderAll(d);
    eq(errors, {}, "描画の途中の例外");
    const names = Object.keys(html);
    ok(names.length >= 15, `描けた画面が少ない: ${names}`);
    // 属性の値（" で囲んだ中）を除いてから、タグと onerror の属性を探す（esc が " を逃がすので、値の中から属性は増やせない）
    for (const k of names) { const bare = html[k].replace(/"[^"]*"/g, '""'); ok(!/<img/i.test(html[k]) && !/<[^>]*\sonerror\s*=/i.test(bare), `${k} にタグのまま出ている`); }
    // 入れた文字が、エスケープした形で実際に描かれている（描かれずに通っているのではない）
    for (const k of ["overview", "tx", "budget", "fixed", "tax", "setup0", "setup2", "setup3", "openLabels", "openDuplicates"]) ok(html[k].includes("&lt;img src=x onerror=alert(1)&gt;"), `${k} に入れた文字が描かれていない`);
  });
});

describe("git に個人情報や秘密を入れない", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  it("家計のデータ・バックアップ・設定・取った税率のファイルは git に入っていない", () => {
    ok(tracked.length > 50, "git ls-files が読めない");
    const bad = tracked.filter(f => /(^|\/)data\.json(\..*)?$|(^|\/)data\.backup-.*\.json$|(^|\/)backups\/|(^|\/)config\.json$|(^|\/)deduction_rates\.json$|^seed\/.*\.csv$|^sandbox[^/]*\/|^dist\/|^tests\/local\.test\.js$|\.(pem|p12|key)$|(^|\/)\.env$/.test(f));
    eq(bad, []);
  });
  it(".gitignore が、家計のデータ・バックアップ・設定・取った税率・組み立てたファイルを除いている", () => {
    const paths = ["data.json", "data.backup-20260101.json", "backups/data-1.json", "backups/yearly/kakeibo-2026.json", "config.json", "deduction_rates.json",
      "seed/収支.csv", "sandbox/data.json", "sandbox2/data.json", "dist/index.html", "tests/local.test.js"];
    const out = execFileSync("git", ["-c", "core.quotepath=off", "check-ignore", "--no-index", ...paths], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");
    eq(out, paths);
  });
  it("git に入れたファイルに、秘密鍵・AWS のアクセスキー・GitHub のトークンらしき文字が無い", () => {
    const SECRET = [[/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "秘密鍵"], [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/, "AWS のアクセスキー ID"],
      [/aws_secret_access_key\s*[=:]\s*\S{30,}/i, "AWS のシークレットキー"], [/\bgh[pousr]_[A-Za-z0-9]{36}\b/, "GitHub のトークン"], [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, "Slack のトークン"]];
    const found = [];
    for (const f of tracked) {
      let s; try { s = readFileSync(join(ROOT, f), "utf8"); } catch { continue; }
      if (s.includes("\0")) continue; // 画像・PDF・Excel など
      for (const [re, name] of SECRET) if (re.test(s)) found.push(`${f}: ${name}`);
    }
    eq(found, []);
  });
  it("git に入れたファイル（vendor を除く）に、メールアドレスや携帯電話の番号らしき文字が無い", () => {
    const found = [];
    for (const f of tracked.filter(f => !f.startsWith("public/vendor/"))) {
      let s; try { s = readFileSync(join(ROOT, f), "utf8"); } catch { continue; }
      if (s.includes("\0")) continue;
      const m = s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[A-Za-z]{2,}|\b0[789]0-?\d{4}-?\d{4}\b/);
      if (m) found.push(`${f}: ${m[0]}`);
    }
    eq(found, []);
  });
});

describe("同期の暗号化（infrastructure/syncRoom.js）", () => {
  // 置き場（サーバ）の代わり。届いたものを記録し、最後に置かれた暗号文を返す
  const place = () => {
    const s = { rev: 0, body: null, requests: [] };
    s.fetch = async (url, init) => {
      const body = init.body ? new Uint8Array(init.body) : null;
      s.requests.push({ url, headers: init.headers, body });
      if (init.method === "PUT") { s.rev++; s.body = body; return new Response(null, { status: 200, headers: { "x-kakeibo-rev": String(s.rev) } }); }
      if (init.method === "GET") return s.body ? new Response(s.body, { status: 200, headers: { "x-kakeibo-rev": String(s.rev) } }) : new Response(null, { status: 204 });
      return new Response(null, { status: 200 });
    };
    return s;
  };
  const SECRET = "山田花子の給与 3456789 円・口座 1234567";
  const ledger = { labels: ["食費"], transactions: Array.from({ length: 50 }, (_, i) => ({ id: "t" + i, description: SECRET, amount: 3456789 })) };
  const has = (bytes, text) => Buffer.from(bytes).includes(Buffer.from(text));

  it("置き場に届く暗号文・URL・ヘッダーに、家計簿の文字も QR コードの鍵も出ない", async () => {
    const s = place(), code = newCode();
    await (await openRoom(code, { fetch: s.fetch })).push(0, ledger);
    ok(s.body && s.body.length > 12, "暗号文が届いていない");
    for (const t of [SECRET, "山田花子", "3456789", "食費", "description", JSON.stringify(ledger).slice(0, 30)]) ok(!has(s.body, t), `暗号文に「${t}」が見える`);
    const key = code.slice("kakeibo-sync:1:".length);
    for (const r of s.requests) ok(!r.url.includes(key) && !JSON.stringify(r.headers).includes(key) && !(r.body && has(r.body, key)), "鍵が置き場に届いている");
  });
  it("同じ鍵で開けば元の家計簿に戻る。同じ中身でも、送るたびに暗号文は変わる（使い回しの IV が無い）", async () => {
    const s = place(), code = newCode();
    const room = await openRoom(code, { fetch: s.fetch });
    await room.push(0, ledger); const first = s.body;
    await room.push(1, ledger); const second = s.body;
    ok(!Buffer.from(first).equals(Buffer.from(second)), "同じ暗号文になった");
    ok(!Buffer.from(first.subarray(0, 12)).equals(Buffer.from(second.subarray(0, 12))), "IV が同じ");
    eq((await (await openRoom(code, { fetch: s.fetch })).pull(0)).value, ledger);
  });
  it("鍵が違えば開けない（届いたデータを読めない RoomError）", async () => {
    const s = place();
    await (await openRoom(newCode(), { fetch: s.fetch })).push(0, ledger);
    const other = await openRoom(newCode(), { fetch: s.fetch });
    await rejects(() => other.pull(0), "届いたデータを読めませんでした");
    try { await other.pull(0); } catch (e) { ok(e instanceof RoomError && e.kind === "broken", `kind: ${e.kind}`); }
  });
  it("暗号文を 1 バイトでも書き換えると開けない（IV・本文・認証タグのどこでも）", async () => {
    const s = place(), code = newCode();
    const room = await openRoom(code, { fetch: s.fetch });
    await room.push(0, ledger);
    const good = s.body;
    for (const at of [0, 11, 12, Math.floor(good.length / 2), good.length - 1]) {
      s.body = good.slice(); s.body[at] ^= 1;
      await rejects(() => room.pull(0), "届いたデータを読めませんでした");
    }
    s.body = good.slice(0, good.length - 1);
    await rejects(() => room.pull(0), "届いたデータを読めませんでした");
    s.body = good; eq((await room.pull(0)).value, ledger, "元に戻せば開ける");
  });
  it("置き場の番号と書き込みの合言葉は鍵から作るが、鍵ごとに違い、鍵そのものではない", async () => {
    const a = place(), b = place(), ca = newCode(), cb = newCode();
    await (await openRoom(ca, { fetch: a.fetch })).push(0, 1);
    await (await openRoom(cb, { fetch: b.fetch })).push(0, 1);
    const id = s => s.requests[0].url.match(/api\/sync\/([0-9a-f]+)\?/)[1], auth = s => s.requests[0].headers["x-kakeibo-auth"];
    eq([id(a).length, auth(a).length], [32, 64], "番号は 128bit・合言葉は 256bit");
    ok(id(a) !== id(b) && auth(a) !== auth(b), "鍵が違っても同じ番号・合言葉になった");
    ok(id(a) !== auth(a).slice(0, 32), "番号と合言葉が同じ");
  });
  it("QR コードの読み取りは、決まった形（kakeibo-sync:1: と 43 文字）以外を受け付けない", () => {
    const c = newCode();
    eq([parseCode(c) === c, parseCode(` ${c}\n`) === c, parseCode(c + "x"), parseCode("https://example.com"), parseCode(""), parseCode(null)], [true, true, null, null, null, null]);
  });
});

await done();
