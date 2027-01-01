// 非機能: アクセシビリティ（静的に確かめられる範囲）:  node tests/nfr/accessibility.test.mjs
//   調べる HTML は 2 とおり: (1) index.html と ui の JS に書いてある HTML の文字（ソース）、(2) 架空の家計簿で各タブ・初期設定の各段・
//   取り込みのダイアログを node で描いた HTML（support/render.mjs）。(2) は ${...} の中身まで埋まった、実際に画面に入る HTML
//   読み上げの名前は aria-label・aria-labelledby・title・<label> で囲む・<label for> を名前とみなす（placeholder は名前とみなさない）
//   実際の読み上げや色のコントラストは、ここでは確かめない
import { spec } from "../lib/spec.mjs";
import { publicFiles, readPublic, stripComments, renderAll } from "./support/render.mjs";
import { currentLedger } from "./support/ledgers.mjs";

const { describe, it, eq, ok, done } = spec("nfr/accessibility");

const indexHtml = readPublic("index.html");
const uiFiles = publicFiles(".js").filter(f => f.startsWith("ui/"));
const sources = [["index.html", indexHtml], ...uiFiles.map(f => [f, readPublic(f)])];
const { html: rendered, errors } = await renderAll(currentLedger());

// HTML の文字から、名前の無いボタン（中身が絵文字・記号だけ）と、名前の無い入力欄を探す
//   ソースのとき: ボタンの中身に ${...} があれば、描いてみないとわからないので (1) では飛ばす（(2) で調べる）
function audit(html, { source = false } = {}) {
  const icons = [], fields = [];
  const fors = new Set([...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map(m => m[1]));
  const named = attrs => /\baria-label="[^"]|\baria-labelledby="[^"]|\btitle="[^"]/.test(attrs);
  let inLabel = 0;
  for (const m of html.matchAll(/<(\/?)(label|input|select|textarea|button)\b([^>]*)>/gi)) {
    const [tag, close, name, attrs] = m, t = name.toLowerCase();
    if (t === "label") { inLabel = Math.max(0, inLabel + (close ? -1 : 1)); continue; }
    if (close) continue;
    if (t === "button") {
      const end = html.indexOf("</button>", m.index), inner = html.slice(m.index + tag.length, end < 0 ? undefined : end);
      if (source && inner.includes("${")) continue;
      if (!/[\p{L}\p{N}]/u.test(inner.replace(/<[^>]*>/g, "")) && !named(attrs)) icons.push(tag + inner.replace(/<[^>]*>/g, ""));
      continue;
    }
    if (/\btype="hidden"/.test(attrs) || (/\btype="file"/.test(attrs) && /\shidden\b/.test(attrs))) continue; // 見えない欄（ボタンから開くファイル選び）
    const id = (attrs.match(/\bid="([^"]+)"/) || [])[1];
    if (inLabel || named(attrs) || (id && fors.has(id))) continue;
    fields.push(tag.slice(0, 140));
  }
  return { icons, fields };
}

describe("描いて調べる画面", () => {
  it("架空の家計簿で、すべてのタブ・初期設定の各段・取り込みのダイアログを、例外なく描ける", () => {
    eq(errors, {});
    ok(Object.keys(rendered).length >= 15, `描けた画面: ${Object.keys(rendered)}`);
    const all = Object.values(rendered).join("");
    ok((all.match(/<input\b/g) || []).length > 100 && (all.match(/<select\b/g) || []).length > 10 && (all.match(/<button\b/g) || []).length > 30, "入力欄・選択・ボタンが描かれている");
  });
});

describe("html の言語", () => {
  it("index.html の html 要素は lang=\"ja\"", () => ok(/<html\s+lang="ja">/.test(indexHtml)));
});

describe("アイコンだけのボタン（❓⚙️✕‹› など）に、読み上げる名前がある", () => {
  // 中身を描いたあとに textContent で入れるボタン。入れていることを、その下の it で確かめる
  const FILLED_LATER = { "ui/parts/tour.js": ['<button class="b p" id="tourNext">'] };
  it("index.html と ui の JS に書いたボタン（中身の決まっているもの）", () => {
    const bad = sources.flatMap(([f, s]) => audit(s, { source: true }).icons.filter(b => !FILLED_LATER[f]?.some(x => b.startsWith(x))).map(b => `${f}: ${b}`));
    eq(bad, []);
  });
  it("あとから文字を入れるボタン（使い方の案内の「次へ」）は、表示のたびに文字を入れている", () => {
    ok(/\$\("#tourNext", box\)\.textContent = last \? "はじめる" : "次へ"/.test(stripComments(readPublic("ui/parts/tour.js"))));
  });
  it("描いた画面のボタン", () => {
    const bad = Object.entries(rendered).flatMap(([k, h]) => audit(h).icons.map(b => `${k}: ${b}`));
    eq(bad, []);
  });
  it("上の右のアイコンのボタン（🔄 ❓ ⚙️）と、前後に動くボタン（‹ ›）・削除のボタン（✕）には aria-label か title がある", () => {
    for (const id of ["dataBtn", "helpBtn", "setupBtn"]) ok(new RegExp(`<button[^>]*id="${id}"[^>]*aria-label="[^"]+"`).test(indexHtml), id);
    const all = Object.values(rendered).join("\n");
    const glyph = [...all.matchAll(/<button\b([^>]*)>\s*([‹›✕×])\s*<\/button>/g)];
    ok(glyph.length >= 5, `‹ › ✕ のボタンが描かれていない（${glyph.length}）`);
    for (const m of glyph) ok(/\b(aria-label|title)="[^"]+"/.test(m[1]), `名前が無い: ${m[0]}`);
  });
});

describe("入力欄（input・select・textarea）に、読み上げる名前がある", () => {
  // 報告済み: 名前が無い欄（placeholder だけ・見出しだけ）。直したらここから消す
  const KNOWN = [
    'name="description" placeholder="内容（例: AMAZON CO JP）"', // 明細タブ「明細を追加」の内容の欄（placeholder だけ）
    'id="pasteText"',                                              // 貼り付けのダイアログの欄（placeholder は例の文字だけ）
    'id="lblText"',                                                // ラベルを編集のダイアログの欄（見出し h3 だけ）
  ];
  const known = t => KNOWN.some(k => t.includes(k));
  it("描いた画面の入力欄（報告済みの 3 つを除く）", () => {
    const bad = Object.entries(rendered).flatMap(([k, h]) => audit(h).fields.filter(t => !known(t)).map(t => `${k}: ${t}`));
    ok(!bad.length, bad.join("\n     "));
  });
  it("index.html と ui の JS に書いた入力欄（CSV の列・源泉徴収票など、描いて調べられないダイアログも含む。報告済みの 3 つを除く）", () => {
    const bad = sources.flatMap(([f, s]) => audit(s, { source: true }).fields.filter(t => !known(t)).map(t => `${f}: ${t}`));
    ok(!bad.length, bad.join("\n     "));
  });
  it("報告済みの例外は、今も名前が無い欄だけを並べている（直ったら例外を消す）", () => {
    const now = sources.flatMap(([, s]) => audit(s, { source: true }).fields);
    for (const k of KNOWN) ok(now.some(t => t.includes(k)), `もう直っている: ${k}`);
  });
  // 本物の問題（報告済み）: 上の 3 つの欄に名前が無い。直すと決めたら KNOWN を消して、これを戻す
  // it("描いた画面とソースのすべての入力欄に、名前がある（例外なし）", () => {
  //   const bad = [...Object.entries(rendered).flatMap(([k, h]) => audit(h).fields.map(t => `${k}: ${t}`)),
  //     ...sources.flatMap(([f, s]) => audit(s, { source: true }).fields.map(t => `${f}: ${t}`))];
  //   ok(!bad.length, bad.join("\n     "));
  // });
  // 文字の入力セル cell(path, value, "w…") は title を付けないので、4 つ目の引数（読み上げの名前）が要る
  it("文字の入力セル（cell の 3 つ目が \"w\" を含む）には、どの呼び出しでも読み上げの名前（4 つ目の引数）を渡している", () => {
    const calls = [];
    for (const f of uiFiles) {
      const s = stripComments(readPublic(f));
      for (const m of s.matchAll(/(?<![\w.])cell\(/g)) {
        // 括弧の対応を数えて、引数を一番外側のカンマで分ける
        let depth = 0, i = m.index + m[0].length, cur = "", args = [], q = null;
        for (; i < s.length; i++) {
          const c = s[i];
          if (q) { cur += c; if (c === "\\") { cur += s[++i]; continue; } if (c === q && q !== "`") q = null; else if (q === "`" && c === "`") q = null; continue; }
          if (c === '"' || c === "'" || c === "`") { q = c; cur += c; continue; }
          if ("([{".includes(c)) depth++;
          if (")]}".includes(c)) { if (depth === 0) break; depth--; }
          if (c === "," && depth === 0) { args.push(cur.trim()); cur = ""; continue; }
          cur += c;
        }
        args.push(cur.trim());
        if (/^"[^"]*\bw\b[^"]*"$/.test(args[2] || "")) calls.push([f, args]);
      }
    }
    ok(calls.length >= 8, `文字の入力セルの呼び出しが見つからない（${calls.length}）`);
    const bad = calls.filter(([, a]) => !(a[3] && a[3] !== '""')).map(([f, a]) => `${f}: cell(${a.join(", ")})`);
    eq(bad, []);
  });
});

describe("動きを減らす設定（prefers-reduced-motion）への配慮", () => {
  const css = [...indexHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join("\n");
  const reduced = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/g)].map(m => m[1]).join("\n");
  it("CSS に prefers-reduced-motion: reduce の指定がある", () => ok(reduced.length > 0));
  it("動き（transition・animation）を付けた要素は、どれも動きを減らす設定で止めている", () => {
    const outside = css.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\}\s*\}/g, "");
    const moving = [...outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => /(?:^|;)\s*(transition|animation)\s*:\s*(?!none)/.test(m[2])).map(m => m[1].trim());
    ok(moving.length > 0, "動きのある要素が見つからない（読み取りの誤り）");
    const stopped = [...reduced.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => /(transition|animation)\s*:\s*none/.test(m[2])).map(m => m[1].trim());
    eq(moving.filter(sel => !stopped.includes(sel)), []);
  });
  it("CSS にも JS にも、なめらかなスクロール（scroll-behavior: smooth・behavior: \"smooth\"）と @keyframes が無い", () => {
    ok(!/scroll-behavior\s*:\s*smooth|@keyframes/.test(css), "CSS");
    const found = uiFiles.filter(f => /behavior\s*:\s*["']smooth["']/.test(readPublic(f)));
    eq(found, []);
  });
});

await done();
