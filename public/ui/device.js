// インストールして使う版（データを端末の中だけに置く）の起動まわり
import { $ } from "./format.js";
import { createDeviceRepository } from "../infrastructure/deviceRepository.js";

// build_app.py が組み立てた版か（server.py で動かすときは false）
export const onDevice = !!document.querySelector('meta[name="kakeibo-storage"][content="device"]');
// 同期のサーバが無い置き場（GitHub Pages）で組み立てた版。同期は出さず、ファイルの書き出しと読み込みだけにする
export const noSync = !!document.querySelector('meta[name="kakeibo-sync"][content="off"]');
export const installed = () => navigator.standalone === true
  || ["standalone", "minimal-ui", "window-controls-overlay", "fullscreen"].some(m => matchMedia(`(display-mode: ${m})`).matches);

let installPrompt = null, onPrompt = () => {};
if (onDevice) window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; onPrompt(); });

export const deviceRepository = () => createDeviceRepository({ loadBlank: async () => {
  const r = await fetch("blank.json"); if (!r.ok) throw new Error("家計簿の雛形を読めません"); return r.json();
} });

// アプリのファイルを端末に入れる。新しい版が届いたら onUpdate(切り替える関数) を呼ぶ
export async function installFiles(onUpdate) {
  if (!("serviceWorker" in navigator)) return;
  let asked = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (asked) location.reload(); });
  const reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
  const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) onUpdate(() => { asked = true; if (reg.waiting) reg.waiting.postMessage("update"); else location.reload(); }); };
  const watch = w => w?.addEventListener("statechange", offer);
  offer(); watch(reg.installing);
  reg.addEventListener("updatefound", () => watch(reg.installing));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
}

// 同じ端末で 2 つの画面を開くと、互いの入力を消し合うので、使えるのは 1 つだけにする
export const claimWindow = () => !navigator.locks ? Promise.resolve(true) : new Promise(res => {
  const c = new AbortController(), timer = setTimeout(() => c.abort(), 2000); // AbortSignal.timeout は iOS 15 に無い
  navigator.locks.request("kakeibo-window", { signal: c.signal }, () => { clearTimeout(timer); res(true); return new Promise(() => {}); }).catch(() => res(false));
});

const message = html => { $("#tabs").hidden = true; $("#status").textContent = ""; $("#view").innerHTML = `<div class="card guide">${html}</div>`; };

export function showAlreadyOpen() {
  message(`<h2>家計簿は、別の画面で開いています</h2><p>入力が消し合わないように、使えるのは 1 つの画面だけです。もう一方を閉じてから、開き直してください。</p>
    <button class="b p" id="reopen">開き直す</button>`);
  $("#reopen").onclick = () => location.reload();
}

// インストールする前の案内。ブラウザのままでは使わせない（iPhone などは、入れたアプリとブラウザのデータが別になるため）
export function showInstallGuide() {
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const HOW = {
    ios: ["iPhone・iPad", "<b>Safari</b> でこのページを開き、<b>共有ボタン（□に↑）</b> →「<b>ホーム画面に追加</b>」"],
    android: ["Android", "<b>Chrome</b> のメニュー（︙）→「<b>ホーム画面に追加</b>」→「インストール」"],
    pc: ["Windows・Mac の Chrome / Edge", "アドレスバーの右の <b>インストールのアイコン</b>、またはメニューの「インストール」"],
    safari: ["Mac の Safari", "メニューの「ファイル」→「<b>Dock に追加</b>」"],
  };
  const mine = ios ? "ios" : /Android/.test(ua) ? "android" : /Macintosh/.test(ua) && !/Chrom|Edg|Firefox/.test(ua) ? "safari" : "pc";
  const line = k => `<li><b>${HOW[k][0]}</b><br>${HOW[k][1]}</li>`;
  const draw = () => {
    message(`<h2>家計簿をこの端末に入れる</h2>
      <p>入力したデータは、入れた端末の中だけに保存されます。ログインはありません。</p>
      ${installPrompt ? `<button class="b p" id="install">インストール</button>` : `<ul>${line(mine)}</ul>`}
      <p>入れたあとは、ホーム画面やアプリの一覧の「家計簿」から開いてください。</p>
      <details><summary class="hint">ほかの端末での入れ方</summary><ul>${Object.keys(HOW).filter(k => k !== mine || installPrompt).map(line).join("")}</ul></details>`);
    $("#install") && ($("#install").onclick = async () => { const p = installPrompt; installPrompt = null; await p.prompt(); draw(); });
  };
  onPrompt = draw;
  window.addEventListener("appinstalled", () => message("<h2>入りました</h2><p>この画面は閉じて、アプリの「家計簿」から開いてください。</p>"));
  draw();
}
