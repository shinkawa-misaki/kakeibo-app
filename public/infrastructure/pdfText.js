// PDF の文字を、紙の上の位置つきで取り出す（pdf.js。端末の中だけで読み、どこにも送らない）
// 返り値: [[{ s, x, y, w }], ...]（ページごと。width は紙の幅。x・y は左上から、y は文字の下端）
const BASE = new URL("../vendor/pdfjs/", import.meta.url).href;

export class PdfPasswordError extends Error {
  constructor(wrong) { super(wrong ? "パスワードが違います" : "パスワードのかかった PDF です"); this.wrong = wrong; }
}

export async function readPdf(data, password, cMapUrl = BASE + "cmaps/") { // cMapUrl: node のテストではファイルの場所を渡す
  const P = await import("../vendor/pdfjs/pdf.js"); // 大きいので、使うときに読む
  P.GlobalWorkerOptions.workerSrc = BASE + "pdf.worker.js";
  const task = P.getDocument({ data: new Uint8Array(data), password, cMapUrl, cMapPacked: true, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  try {
    const doc = await task.promise, pages = [];
    for (let i = 1; i <= Math.min(doc.numPages, 10); i++) {
      const page = await doc.getPage(i), v = page.getViewport({ scale: 1 }), items = Object.assign([], { width: v.width });
      for (const t of (await page.getTextContent()).items) {
        if (!t.str?.trim()) continue;
        const m = P.Util.transform(v.transform, t.transform);
        items.push({ s: t.str, x: m[4], y: m[5], w: t.width });
      }
      // 入力欄つきの PDF に打ち込んだ値は、紙面の文字とは別に入っている
      for (const a of await page.getAnnotations()) {
        const s = typeof a.fieldValue === "string" ? a.fieldValue.trim() : "";
        if (!s || a.hidden || !["Tx", "Ch"].includes(a.fieldType)) continue;
        const [x0, y0, x1, y1] = P.Util.normalizeRect(v.convertToViewportRectangle(a.rect));
        const y = y1 - (y1 - y0) * 0.2, right = a.textAlignment === 2, center = a.textAlignment === 1;
        if (a.comb && a.maxLen) { // 1 マスに 1 文字ずつ入れる欄
          const unit = (x1 - x0) / a.maxLen, from = right ? a.maxLen - s.length : center ? (a.maxLen - s.length) / 2 : 0;
          [...s].forEach((c, k) => items.push({ s: c, x: x0 + (from + k + 0.25) * unit, y, w: unit / 2 }));
        } else {
          const w = Math.min(x1 - x0, s.length * (y1 - y0) * 0.5), gap = x1 - x0 - w;
          items.push({ s, x: x0 + (right ? gap : center ? gap / 2 : 0), y, w });
        }
      }
      pages.push(items);
    }
    return pages;
  } catch (e) {
    if (e?.name === "PasswordException") throw new PdfPasswordError(e.code === P.PasswordResponses.INCORRECT_PASSWORD);
    if (e?.name === "InvalidPDFException") throw new Error("PDF として読めないファイルです");
    throw e;
  } finally { task.destroy(); }
}
