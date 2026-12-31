// 収支タブの上に出す「はじめにやること」の枠。すべて済むか「もう出さない」を押すと消える（端末ごとに覚える）
import { app, viewState } from "../app.js";
import { $, esc } from "../format.js";
import { firstSteps } from "../../domain/ledger/firstSteps.js";

const KEY = "kakeibo.firstSteps";
const hidden = () => { try { return localStorage.getItem(KEY) === "hidden"; } catch { return false; } };

export function firstStepsCard(doc) {
  if (hidden()) return "";
  const { steps, count, allDone } = firstSteps(doc);
  if (allDone) return "";
  return `<div class="card first" id="firstSteps"><h2>🔰 はじめにやること <span class="hint">${count} / ${steps.length} 済み</span><span class="sp"></span>
      <button class="b" id="tourStart">使い方を見る</button><button class="b" id="firstHide" title="この枠をもう出さない">もう出さない</button></h2>
    <ol class="steps-list">${steps.map(s => `<li class="${s.ok ? "ok" : ""}"><span class="mark" aria-hidden="true">${s.ok ? "✅" : s.icon}</span>
      <span class="what"><b>${esc(s.name)}</b>${s.ok ? `<span class="hint">済み</span>` : `<br><span class="hint">${esc(s.how)}</span>`}</span>
      ${s.ok || s.tab === viewState.tab ? "" : `<button class="b" data-first-go="${s.tab}">やってみる</button>`}</li>`).join("")}</ol>
  </div>`;
}
export function bindFirstSteps(startTour) {
  const card = $("#firstSteps"); if (!card) return;
  $("#firstHide").onclick = () => { try { localStorage.setItem(KEY, "hidden"); } catch {} app.render(); };
  $("#tourStart").onclick = () => startTour();
  card.querySelectorAll("[data-first-go]").forEach(b => b.onclick = () => {
    viewState.tab = b.dataset.firstGo; try { localStorage.setItem("kakeibo.tab", viewState.tab); } catch {}
    app.render(); scrollTo(0, 0);
  });
}
