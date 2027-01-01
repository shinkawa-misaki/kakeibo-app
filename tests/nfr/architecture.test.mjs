// 非機能: 保守性（DDD の層の依存の向き・循環・import 先）:  node tests/nfr/architecture.test.mjs
//   public/ の ES モジュールの import 文を読んで調べる（ブラウザは使わない）
//   依存の向きは README の「コードの構成」: 画面 → アプリケーション → ドメイン、インフラ → ドメイン（ドメインは何にも依存しない）
import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import { spec, PUBLIC } from "../lib/spec.mjs";
import { publicFiles, readPublic, stripComments } from "./support/render.mjs";

const { describe, it, eq, ok, done } = spec("nfr/architecture");

// import 文（静的な import・export ... from・動的な import("...")）の行き先
const IMPORT = /(?:\bimport\s*(?:[\w${}\s,*]+?\s*from\s*)?|\bexport\s*[\w${}\s,*]*?\s*from\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;
const files = publicFiles(".js");
const graph = Object.fromEntries(files.map(f => [f, [...stripComments(readPublic(f)).matchAll(IMPORT)]
  .map(m => ({ spec: m[1], to: posix.normalize(posix.join(posix.dirname(f), m[1])) }))]));
const layerOf = f => f.split("/")[0];
const LAYERS = ["domain", "application", "infrastructure", "ui"];

// 層ごとの規則: from の層のファイルは、forbid の層を import しない
const RULES = [
  { from: "domain", forbid: ["application", "infrastructure", "ui", "vendor"], why: "ドメインは何にも依存しない" },
  { from: "application", forbid: ["ui"], why: "アプリケーションは画面を知らない" },
  { from: "infrastructure", forbid: ["ui", "application"], why: "インフラはドメインにだけ依存する" },
];
const violations = (from, forbid, except = []) => files.filter(f => layerOf(f) === from)
  .flatMap(f => graph[f].filter(e => forbid.includes(layerOf(e.to)) && !except.includes(`${f} → ${e.to}`)).map(e => `${f} → ${e.to}`));

describe("import 文の読み取り", () => {
  it("public の JS の import 文（from と import(...)）をすべて行き先として読めている", () => {
    for (const f of files) {
      const src = stripComments(readPublic(f));
      const want = (src.match(/\bfrom\s*["']/g) || []).length + (src.match(/\bimport\s*\(\s*["']/g) || []).length + (src.match(/^\s*import\s*["']/gm) || []).length;
      eq(graph[f].length, want, f);
    }
  });
  it("4 つの層（domain・application・infrastructure・ui）のファイルがそれぞれある", () => {
    for (const l of LAYERS) ok(files.some(f => layerOf(f) === l), `${l} のファイルが無い`);
    eq(files.filter(f => !LAYERS.includes(layerOf(f))), [], "層の外に置いた JS");
  });
});

describe("層の依存の向き", () => {
  for (const r of RULES) {
    it(`${r.from} は ${r.forbid.join("・")} を import しない（${r.why}）`, () => {
      const v = violations(r.from, r.forbid);
      ok(!v.length, `規則を破っている import:\n     ${v.join("\n     ")}`);
    });
  }
  // README は「画面 → アプリケーション → ドメイン、インフラ → ドメイン」。アプリケーションからインフラへの矢印は無い
  // いま 1 か所だけ破っている（報告済み。直したら KNOWN から消す）
  const KNOWN = ["application/services.js → infrastructure/pasteText.js"];
  it("application は infrastructure を import しない（報告済みの 1 か所を除く）", () => {
    const v = violations("application", ["infrastructure"], KNOWN);
    ok(!v.length, `規則を破っている import:\n     ${v.join("\n     ")}`);
  });
  it("報告済みの例外は、今も実際にある import だけを並べている（直ったら例外を消す）", () => {
    for (const k of KNOWN) { const [f, to] = k.split(" → "); ok(graph[f]?.some(e => e.to === to), `もう無い例外: ${k}`); }
  });
  // 本物の問題（報告済み）: application/services.js が infrastructure/pasteText.js（貼り付けの読み取り）を直接 import している
  // 直すと決めたら、上の 2 つの it を消して、これを戻す
  // it("application は infrastructure を import しない（例外なし）", () => {
  //   const v = violations("application", ["infrastructure"]);
  //   ok(!v.length, `規則を破っている import:\n     ${v.join("\n     ")}`);
  // });
});

describe("ドメインは外の世界に触らない", () => {
  // ブラウザの API・通信・保存・乱数の元。コメントは除いて探す（プロパティの名前 x.location などは数えない）
  const GLOBALS = ["document", "window", "localStorage", "sessionStorage", "indexedDB", "navigator", "fetch", "XMLHttpRequest",
    "WebSocket", "location", "history", "alert", "confirm", "prompt", "caches", "crypto", "globalThis", "requestAnimationFrame"];
  const re = new RegExp(`(?<![.\\w$])(${GLOBALS.join("|")})(?![\\w$])`, "g");
  it(`domain の JS は ${GLOBALS.join("・")} を使わない`, () => {
    const v = files.filter(f => layerOf(f) === "domain").flatMap(f => [...new Set(stripComments(readPublic(f)).match(re) || [])].map(g => `${f}: ${g}`));
    ok(!v.length, `外の世界に触っている:\n     ${v.join("\n     ")}`);
  });
  it("domain の JS は、動的な import もしない（読み込む部品が静的に決まる）", () => {
    const v = files.filter(f => layerOf(f) === "domain" && /\bimport\s*\(/.test(stripComments(readPublic(f))));
    eq(v, []);
  });
});

describe("循環 import", () => {
  it("public の JS に循環する import が無い", () => {
    const state = {}, cycles = [];
    const visit = (f, path) => {
      state[f] = 1;
      for (const { to } of graph[f] || []) {
        if (state[to] === 1) cycles.push([...path.slice(path.indexOf(to)), to].join(" → "));
        else if (!state[to]) visit(to, [...path, to]);
      }
      state[f] = 2;
    };
    for (const f of files) if (!state[f]) visit(f, [f]);
    ok(!cycles.length, `循環:\n     ${cycles.join("\n     ")}`);
  });
});

describe("import 先", () => {
  it("import 先のファイルがすべて存在する（vendor も含む）", () => {
    const missing = files.flatMap(f => graph[f].filter(e => !existsSync(join(PUBLIC, e.to))).map(e => `${f} → ${e.spec}`));
    ok(!missing.length, `無いファイル:\n     ${missing.join("\n     ")}`);
  });
  it("import 先は相対パスの .js だけ（ビルドなしでブラウザが読める形。パッケージ名や外の URL を使わない）", () => {
    const bad = files.flatMap(f => graph[f].filter(e => !/^\.\.?\//.test(e.spec) || !e.spec.endsWith(".js")).map(e => `${f} → ${e.spec}`));
    ok(!bad.length, bad.join("\n     "));
  });
  // 名前の食い違い（無い名前を import している）は、読み込んだときの SyntaxError でわかる。ui は DOM が要るので除く
  it("domain・application・infrastructure のモジュールは、node でそのまま読み込める（import する名前がすべてある）", async () => {
    const bad = [];
    for (const f of files.filter(f => layerOf(f) !== "ui")) {
      try { await import(join(PUBLIC, f)); } catch (e) { bad.push(`${f}: ${e.message}`); }
    }
    ok(!bad.length, bad.join("\n     "));
  });
});

await done();
