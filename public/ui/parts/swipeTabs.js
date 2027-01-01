// スマホで、画面を指で左右に払うと、となりのタブへ移る
//   左へ払うと右どなり、右へ払うと左どなり。両端では止まる。上のタブを押したのと同じ動きにする
import { viewState } from "../app.js";
import { $ } from "../format.js";

const EDGE = 24;   // 画面の端から始まる指は、スマホの「戻る」の操作に譲る
const MIN = 60;    // 払ったとみなす横の長さ（px）
const SLOW = 800;  // これより長くかかった動きは、払ったとみなさない（ms）

// 指の動きから、進む向きを決める（1: 右どなりのタブ、-1: 左どなり、0: 移らない）
export function swipeStep({ dx, dy, ms }) {
  return Math.abs(dx) < MIN || Math.abs(dx) < Math.abs(dy) * 2 || ms > SLOW ? 0 : dx < 0 ? 1 : -1;
}
// 横に送れる表の上では、その向きにまだ送れるなら表を送るのが先
export function canScroll(el, step) {
  const room = el.scrollWidth - el.clientWidth;
  return room > 1 && (step > 0 ? el.scrollLeft < room - 1 : el.scrollLeft > 1);
}

export function swipeTabs() {
  const view = $("#view"), phone = matchMedia("(max-width:600px), (max-height:500px)");
  let from = null, timer = 0;
  const usable = e => phone.matches && e.touches.length === 1 && viewState.setup === null && !$("#tabs").hidden
    && !document.querySelector("dialog[open],#tour") && !((window.visualViewport?.scale || 1) > 1.01) // 拡大している間は、画面を送る操作
    && !e.target.closest(".grip,input[type=range]") && !(e.target === document.activeElement && e.target.matches("input,textarea")); // 書いている欄では、カーソルを動かす操作
  view.addEventListener("touchstart", e => {
    from = null; const t = e.touches[0];
    if (!usable(e) || t.clientX < EDGE || t.clientX > innerWidth - EDGE) return;
    // 表が送れるかは、触ったときの位置で決める（端まで送った指で、そのままタブまで移らないように）
    const boxes = []; for (let n = e.target; n && n !== view; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowX)) boxes.push(n);
    from = { x: t.clientX, y: t.clientY, at: e.timeStamp, tab: viewState.tab, blocked: [1, -1].filter(s => boxes.some(b => canScroll(b, s))) };
  }, { passive: true });
  view.addEventListener("touchmove", e => { if (e.touches.length > 1) from = null; }, { passive: true });
  view.addEventListener("touchcancel", () => { from = null; });
  view.addEventListener("touchend", e => {
    const f = from, t = e.changedTouches[0]; from = null;
    if (!f || f.tab !== viewState.tab || document.querySelector("dialog[open]")) return;
    const step = swipeStep({ dx: t.clientX - f.x, dy: t.clientY - f.y, ms: e.timeStamp - f.at });
    if (!step || f.blocked.includes(step)) return;
    const tabs = [...document.querySelectorAll("#tabs button")], next = tabs[tabs.findIndex(b => b.dataset.t === viewState.tab) + step];
    if (!next) return;
    if (view.contains(document.activeElement)) document.activeElement.blur(); // 書きかけの欄を確定してから移る
    next.click(); scrollTo(0, 0);
    const side = step > 0 ? "from-right" : "from-left";
    view.classList.remove("slide"); view.classList.add(side); void view.offsetWidth; // ずらした位置を 1 度決めてから、元の位置へ動かす
    view.classList.add("slide"); view.classList.remove(side);
    clearTimeout(timer); timer = setTimeout(() => view.classList.remove("slide"), 250);
  }, { passive: true });
}
