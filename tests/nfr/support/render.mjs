// 非機能のテストで使う道具: 画面（ui/views・ui/dialogs）の描画関数を node で動かし、innerHTML に入れた HTML 文字列を集める
//   ブラウザの DOM は無いので、どの要素を探しても「何でも受け付ける偽の要素」を返す。innerHTML に入れた文字だけを記録する
//   描画のあとの操作の取り付け（onclick など）も偽の要素が受け止めるので、描画そのものは最後まで動く
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { PUBLIC } from "../../lib/spec.mjs";

// public の下のファイルを並べる（vendor は外から持ってきた部品なので、既定では除く）
export function publicFiles(ext = ".js", { vendor = false } = {}) {
  const walk = d => readdirSync(d).flatMap(f => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return !vendor && relative(PUBLIC, p) === "vendor" ? [] : walk(p);
    return [p];
  });
  return walk(PUBLIC).filter(p => p.endsWith(ext)).map(p => relative(PUBLIC, p)).sort();
}
export const readPublic = rel => readFileSync(join(PUBLIC, rel), "utf8");

// JS のコメントを消す（文字列・テンプレートの中の // や /* は残す）。URL やキーワードを探すときに、説明の文を拾わないように
export function stripComments(src) {
  let out = "", i = 0, q = null;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (q) { out += c; if (c === "\\") { out += n ?? ""; i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; out += c; i++; continue; }
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 2; continue; }
    out += c; i++;
  }
  return out;
}

const written = [];
function fakeElement(name) {
  const kids = {};
  const base = {
    dataset: {}, value: "", hidden: false, disabled: false, checked: false, textContent: "", returnValue: "", files: [],
    style: new Proxy({}, { get: (t, k) => k === "setProperty" || k === "removeProperty" ? () => {} : t[k] }),
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    querySelector: s => fakeElement(s), querySelectorAll: () => [], closest: s => fakeElement(s),
    addEventListener() {}, removeEventListener() {}, append() {}, appendChild() {}, prepend() {}, remove() {},
    focus() {}, blur() {}, select() {}, click() {}, scrollIntoView() {}, setAttribute() {}, getAttribute: () => null, toggleAttribute() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }), showModal() {}, close() {},
    _html: "",
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); written.push({ at: name, html: String(v) }); },
  };
  return new Proxy(base, {
    get(t, k) { if (k in t || typeof k === "symbol" || k === "then" || k === "toJSON") return t[k]; return kids[k] ??= fakeElement(`${name}.${String(k)}`); },
  });
}

let installed = null;
// 偽の document・window を置き、画面の部品（app）に家計簿とユースケースをつなぐ。何度呼んでも 1 回だけ置く
export async function installFakeDom() {
  if (installed) return installed;
  const g = globalThis;
  g.document = { querySelector: s => fakeElement(s), querySelectorAll: () => [], getElementById: s => fakeElement("#" + s),
    createElement: t => fakeElement(t), addEventListener() {}, body: fakeElement("body"), head: fakeElement("head"), documentElement: fakeElement("html") };
  g.window ??= g;
  g.scrollTo = () => {};
  g.addEventListener ??= () => {};
  g.confirm = () => false;
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  const { app, viewState } = await import(join(PUBLIC, "ui/app.js"));
  const { createServices } = await import(join(PUBLIC, "application/services.js"));
  installed = { app, viewState, createServices };
  return installed;
}

// doc を開いた状態で、各タブと、描ける取り込みのダイアログを描き、{ 名前: HTML } を返す
//   初期設定はすべての段を描く。描画の途中で投げた例外は errors に入れる（HTML はそこまでに書いた分）
export async function renderAll(doc) {
  const { app, viewState, createServices } = await installFakeDom();
  const store = { doc, dirty: false, commit() {}, flush: async () => {}, replace(d) { this.doc = d; } };
  Object.assign(app, { store, services: createServices(store), rates: { info: {}, ensureThisYear: async () => {} }, render() {}, setStatus() {} });
  const views = [["overview", "overview", "renderOverview"], ["tx", "transactions", "renderTx"], ["budget", "budget", "renderBudget"],
    ["salary", "salary", "renderSalary"], ["tax", "tax", "renderTax"]];
  const out = {}, errors = {};
  const capture = (key, fn) => {
    written.length = 0;
    try { fn(); } catch (e) { errors[key] = e.message; }
    out[key] = written.map(w => w.html).join("\n");
  };
  for (const [tab, file, fn] of views) {
    const m = await import(join(PUBLIC, `ui/views/${file}.js`));
    viewState.setup = null; viewState.tab = tab;
    capture(tab, () => m[fn]());
  }
  // スマホの画面
  { const pc = globalThis.matchMedia; globalThis.matchMedia = () => ({ ...pc(), matches: true });
    for (const [tab, file, fn] of views) { const m = await import(join(PUBLIC, `ui/views/${file}.js`)); viewState.tab = tab; capture(`${tab}Phone`, () => m[fn]()); }
    globalThis.matchMedia = pc; }
  const setup = await import(join(PUBLIC, "ui/views/setup.js"));
  for (let i = 0; i < 20; i++) {
    viewState.setup = i; viewState.tab = "overview";
    capture(`setup${i}`, () => setup.renderSetup());
    if (!out[`setup${i}`] || viewState.setup !== i) { delete out[`setup${i}`]; delete errors[`setup${i}`]; break; }
  }
  viewState.setup = null;
  const dlg = await import(join(PUBLIC, "ui/dialogs/importDialogs.js"));
  for (const name of ["openPaste", "openCsv", "openLabels", "openDuplicates"]) capture(name, () => dlg[name]());
  // 給与明細の画面（行ごと。控除を直しているときも）。中身は偽の要素を通さず、HTML をそのまま受け取る
  const slip = await import(join(PUBLIC, "ui/dialogs/payslipDialog.js"));
  for (const ed of [false, true]) { const key = ed ? "payslipEdit" : "payslip"; try { out[key] = doc.salary.rows.map(r => slip.payslipBody(r, ed)).join("\n"); } catch (e) { errors[key] = e.message; } }
  return { html: out, errors };
}
