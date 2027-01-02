// 表の行の並べ替え: 行の左のつまみ（⠿）をドラッグして、同じ一覧の中の好きな位置へ動かす
//   マウスでも指でも動くように Pointer Events で動かす（HTML のドラッグ＆ドロップはスマホで動かないことがある）
//   つまみはボタンなので、フォーカスして ↑↓ キーでも 1 つずつ動かせる
import { esc } from "../format.js";

// 行のつまみ。list は一覧の名前（同じ名前のつまみの行どうしで入れ替える）、i は一覧の中の番号
export const gripButton = (list, i, name) =>
  `<button type="button" class="grip" data-grip="${esc(list)}" data-i="${i}" data-name="${esc(name || "名前なし")}" title="ドラッグして並べ替え（↑↓ キーでも動かせます）" aria-label="「${esc(name || "名前なし")}」の行を並べ替え（↑↓ キーで動かす）">⠿</button>`;

// y の高さに落としたときの、一覧の中の行き先の番号（行の真ん中より上なら、その行の前）
export function dropIndex(mids, from, y) {
  let to = mids.filter(m => y > m).length; // 落とした位置より上にある行の数 = 入る位置
  if (to > from) to -= 1; // 自分の行を抜いたあとの番号にする
  return to;
}

// 上下の端（edge px 以内）に近づいたときに送る量。上の端なら負、下の端なら正、それ以外は 0。端に近いほど速い
export function edgeSpeed(y, top, bottom, edge = 40, max = 16) {
  if (y < top + edge) return -Math.ceil(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.ceil(max * Math.min(1, (y - bottom + edge) / edge));
  return 0;
}

// table の中のつまみで並べ替えられるようにする。動かしたら onMove(list, from, to) を呼び、announce(文) で結果を知らせる
//   表は描き直すたびに作り直すので、1 度動かしたらこの表はもう古い（番号が今の並びと合わない）。それからの操作は受け付けない
export function bindDragRows(table, onMove, announce = () => {}) {
  if (!table) return;
  const doc = table.ownerDocument, win = doc.defaultView;
  let stale = false, dragging = false;
  const rowsOf = list => [...table.querySelectorAll(`.grip[data-grip="${CSS.escape(list)}"]`)].map(g => g.closest("tr"));
  const clear = () => table.querySelectorAll("tr.dragging, tr.drop-before, tr.drop-after").forEach(tr => tr.classList.remove("dragging", "drop-before", "drop-after"));
  // 書きかけの欄があれば確定する（change はその欄の今の番号で書き込むので、並びが変わる前に済ませる）
  //   確定で表が描き直されても（読めない式を元に戻したときなど）、家計簿の並びは変わっていないので、番号はそのまま使える
  const settle = () => { const a = doc.activeElement; if (a && !a.classList?.contains("grip") && a.matches?.("input, select, textarea")) a.blur(); };
  // i 番目のつまみを選ぶ。画面の描き直しは main.js の setTimeout(refresh) で後から動くので、それより後に積んだ setTimeout で、描き直した表のつまみを選ぶ
  const focusGrip = (list, i) => setTimeout(() => doc.querySelector(`.grip[data-grip="${CSS.escape(list)}"][data-i="${i}"]`)?.focus({ preventScroll: true }));
  const move = (list, from, to, name) => {
    const n = rowsOf(list).length;
    if (stale) return;
    if (to < 0 || to >= n) { announce(`「${name}」は${to < 0 ? "先頭" : "最後"}です`); return; } // 画面を見ずに ↑↓ で動かしたときに、端だと分かるように
    if (to === from) return;
    settle();
    stale = true;
    onMove(list, from, to);
    announce(`「${name}」を ${n} 件中 ${to + 1} 番目へ動かしました`); // 画面を見ずに ↑↓ で動かしたときにも、今の位置が分かるように
    focusGrip(list, to); // 描き直したあとも、動かした行のつまみにフォーカスを残す（続けて ↑↓ で動かせるように）
  };

  table.addEventListener("keydown", e => {
    const g = e.target.closest?.(".grip"); if (!g || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault(); // 描き直す前に続けて押されたキー（連打・押しっぱなし）は、stale なので動かさない
    const from = Number(g.dataset.i);
    move(g.dataset.grip, from, from + (e.key === "ArrowUp" ? -1 : 1), g.dataset.name);
  });

  // 指で触れたら、ブラウザの送り・長押しの文字選択を始めさせない（始まると pointercancel が来て、並べ替えが途中で止まる。touch-action だけでは、iPhone の長押しを止められない）
  table.addEventListener("touchstart", e => { if (e.target.closest?.(".grip") && e.cancelable) e.preventDefault(); }, { passive: false });
  table.addEventListener("pointerdown", e => {
    const g = e.target.closest?.(".grip"); if (!g || e.button > 0 || !e.isPrimary || dragging || stale) return; // 2 本目の指は無視する
    e.preventDefault();
    dragging = true;
    const list = g.dataset.grip, from = Number(g.dataset.i), rows = rowsOf(list), box = table.closest(".scroll");
    const mids = () => rows.map(tr => { const r = tr.getBoundingClientRect(); return r.top + r.height / 2; });
    let to = from, y = e.clientY, frame = 0;
    const mark = () => {
      to = dropIndex(mids(), from, y);
      rows.forEach(tr => tr.classList.remove("drop-before", "drop-after"));
      if (to !== from) rows[to]?.classList.add(to < from ? "drop-before" : "drop-after");
    };
    // 端で指やマウスを止めていても送り続ける。表の枠が縦に送れて、まだその向きに送れるなら枠を、そうでなければページを送る
    //   見えている範囲は、上に固定した見出し（header）の下から画面の下まで。枠の端はその中に収めて測る（指が届くように）
    //   ページを送るかは画面の端で決める（枠の端で決めると、送るほど枠が指から離れて止まらない）
    const tick = () => {
      if (!g.isConnected) { finish(false); return; } // 描き直されて、つまみが無くなった
      const viewTop = Math.max(0, doc.querySelector("header")?.getBoundingClientRect().bottom || 0), viewBottom = win.innerHeight;
      const r = box?.getBoundingClientRect(), vb = r ? edgeSpeed(y, Math.max(r.top, viewTop), Math.min(r.bottom, viewBottom)) : 0;
      const room = box && vb ? (vb < 0 ? box.scrollTop : box.scrollHeight - box.clientHeight - box.scrollTop) : 0;
      if (room >= 1) box.scrollTop += vb;
      else { const vp = edgeSpeed(y, viewTop, viewBottom); if (vp) win.scrollBy(0, vp); }
      mark(); // 送ったとき・ホイールで送られたときも、印と行き先を今の位置に合わせる
      frame = win.requestAnimationFrame(tick);
    };
    const onMoveEvent = ev => { if (ev.pointerId !== e.pointerId) return; y = ev.clientY; mark(); };
    const onEnd = ev => { if (ev.pointerId === e.pointerId) finish(ev.type === "pointerup"); };
    // 離した・取り消された・描き直しなどでつまみを見失った（lostpointercapture）ときの後始末。離したときだけ動かす
    function finish(drop) {
      if (!dragging) return;
      dragging = false;
      for (const [t, f] of [["pointermove", onMoveEvent], ["pointerup", onEnd], ["pointercancel", onEnd], ["lostpointercapture", onEnd]]) g.removeEventListener(t, f);
      win.cancelAnimationFrame(frame);
      clear();
      if (!drop || !g.isConnected) return;
      if (to !== from) move(list, from, to, g.dataset.name);
      else { settle(); focusGrip(list, from); } // 動かさずに離した（クリックした）ら、つまみを選ぶ。続けて ↑↓ で動かせるように
    }
    rows[from]?.classList.add("dragging");
    try { g.setPointerCapture(e.pointerId); } catch {}
    for (const [t, f] of [["pointermove", onMoveEvent], ["pointerup", onEnd], ["pointercancel", onEnd], ["lostpointercapture", onEnd]]) g.addEventListener(t, f);
    frame = win.requestAnimationFrame(tick);
  });
}
