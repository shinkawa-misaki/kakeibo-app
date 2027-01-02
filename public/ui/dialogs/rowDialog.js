// スマホで、表の 1 行を直す画面。欄を変えるとすぐ家計簿に書く（data-path の欄は main.js が書く。式も使える）
import { app } from "../app.js";
import { $ } from "../format.js";
import { patchFields } from "../parts/patchFields.js";
import { parseNum } from "../../application/editing.js";

export const field = (label, html, wide = false) => `<label class="${wide ? "wide" : ""}"><span>${label}</span>${html}</label>`;

// title は見出し、body() は欄の HTML、alive() は行がまだあるか。change(e, say) は data-path でない欄の変更、remove(say) は削除（消したら true）
//   focus は初めに選ぶ欄、back() は閉じたあとにフォーカスを戻す先
export function openRowDialog({ title, body, alive, change, remove, focus = "", back }) {
  const f = $("#dlgForm"), dlg = $("#dlg");
  f.innerHTML = `<h3 style="margin-top:0" tabindex="-1" autofocus>${title}</h3><div class="ovedit" id="rowBody"></div>
    <p class="hint" id="slMsg" role="status"></p>
    <div class="row" style="margin-top:12px"><button class="b" type="button" id="rowDel">🗑 削除</button><span class="sp"></span><button class="b p" value="ok">閉じる</button></div>`;
  const box = $("#rowBody"), say = t => { $("#slMsg").textContent = t; if (t) app.setStatus(t); };
  f.onchange = e => {
    const t = e.target, raw = t.value, bad = t.matches("input.c[data-path]:not(.w)") && raw.trim() && parseNum(raw) == null;
    say(bad ? `「${raw}」は計算できないので、元の値のままにしました` : "");
    change?.(e, say);
    setTimeout(() => { if (!dlg.open) return; if (alive()) patchFields(box, body()); else dlg.close(); }); // main.js が書いたあとに
  };
  $("#rowDel").onclick = () => { if (remove(say)) dlg.close(); };
  dlg.onclose = () => { dlg.onclose = null; f.onchange = null; setTimeout(() => back?.()?.focus()); };
  patchFields(box, body());
  dlg.showModal(); dlg.scrollTop = 0;
  if (focus) box.querySelector(focus)?.select();
}
