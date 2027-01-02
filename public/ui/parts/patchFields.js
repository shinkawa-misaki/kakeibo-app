// 開いている画面の中身を描き直す。欄の並びが同じなら、要素を入れ替えずに値だけを書き直す（押している途中のボタンや、選んだばかりの欄を無くさないように）
//   計算で変わる文字には data-out を付けておく。作り直したら true
const shape = el => [...el.querySelectorAll("input,select,[data-path],[data-out]")];
const key = e => [e.tagName, e.dataset.path, e.dataset.out, e.getAttribute("aria-label")].join("\n");
export function patchFields(box, html) {
  const next = document.createElement("div"); next.innerHTML = html;
  const a = shape(box), b = shape(next), on = document.activeElement;
  if (!a.length || a.length !== b.length || a.some((e, i) => key(e) !== key(b[i]))) {
    const k = box.contains(on) ? key(on) : "";
    box.replaceChildren(...next.childNodes);
    if (k) shape(box).find(e => key(e) === k)?.focus();
    return true;
  }
  a.forEach((e, i) => {
    const n = b[i];
    // 書く先も合わせる（「どこから」「どこへ」は、出金と入金で data-asset と data-transfer が入れ替わる）
    for (const k of ["asset", "transfer", "label"]) if (n.dataset[k] === undefined) delete e.dataset[k]; else e.dataset[k] = n.dataset[k];
    if (e.tagName === "SELECT") { if (e.innerHTML !== n.innerHTML) e.innerHTML = n.innerHTML; e.value = n.value; return; }
    if (e.tagName !== "INPUT") { e.innerHTML = n.innerHTML; e.title = n.title; return; }
    if (e === on) return; // 書いている欄は、そのまま
    e.defaultValue = n.defaultValue; e.placeholder = n.placeholder; e.title = n.title;
    if (n.dataset.formula) e.dataset.formula = n.dataset.formula; else delete e.dataset.formula;
    e.value = n.value;
  });
  return false;
}
