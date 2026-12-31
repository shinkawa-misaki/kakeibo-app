// 使い方の案内（ツアー）。画面の部品を 1 つずつ明るく囲み、横の吹き出しで何をする所かを説明する
//   初期設定を終えたときに 1 度出し、そのあとは右上の ❓ からいつでも見られる
import { app, viewState } from "../app.js";
import { $ } from "../format.js";
import { noSync } from "../device.js";

// at は囲む部品（無い・見えないときはその段を飛ばす）。at が無い段は画面の真ん中に出す
const STEPS = () => [
  { title: "ようこそ、家計簿へ 🔰", text: "画面のどこで何をするのかを、順に案内します。1 分ほどで終わります。あとから右上の ❓ でいつでも見直せます。" },
  { at: '#tabs [data-t="overview"]', title: "🏠 収支", text: "月ごとの収入と支出の表です。給料日から、固定費の最後の引き落とし日までを 1 か月として数えます。" },
  { at: "#view .period", title: "見る月を変える", text: "‹ › や、年・月の欄で見る月を変えられます。下のグラフの棒を押しても、その月に移ります。" },
  { at: "#view #firstSteps", title: "🔰 はじめにやること", text: "使い始めに済ませておくと便利なことの一覧です。「やってみる」を押すと、その画面に移ります。済んだものには ✅ が付きます。" },
  { at: '#tabs [data-t="tx"]', title: "🧾 明細", text: "銀行やカードの明細を入れる所です。CSV ファイルを取り込むか、貼り付けて入れます。ラベル（食費など）を付けると、予算と比べられます。" },
  { at: '#tabs [data-t="budget"]', title: "🐷 予算", text: "ラベルごとの予算と、その月に使った額を比べます。通常・節約・超節約の 3 つの予算を持てます。" },
  { at: '#tabs [data-t="fixed"]', title: "💡 固定費", text: "家賃や光熱費など、毎月かかる費用を月ごとに記録します。" },
  { at: '#tabs [data-t="salary"]', title: "💴 給与", text: "給与明細の額を入れる所です。手取りは、収支の表へ反映できます。給与明細の PDF からも読み取れます。" },
  { at: '#tabs [data-t="tax"]', title: "🏛️ 税金", text: "1 年分の所得税と住民税の見込みです。扶養や医療費などの控除を入れると、計算に反映されます。" },
  { at: "#dataBtn", title: noSync ? "🔄 データ" : "🔄 データと同期", text: noSync ? "家計簿をファイルに書き出したり、読み込んだりできます。ときどき書き出しておくと安心です。" : "家計簿をファイルに書き出したり、ほかの端末と同期したりできます。" },
  { at: "#setupBtn", title: "⚙️ 設定", text: "初期設定で入れた資産・給料日・ラベル・予算・住民税は、ここからいつでも直せます。" },
  { at: "#helpBtn", title: "❓ 使い方", text: "この案内は、ここからいつでも見直せます。では、はじめましょう！" },
];
const shown = el => !!el && !el.closest("[hidden]") && el.getClientRects().length > 0;

let close = null;
export function startTour() {
  close?.();
  // 案内は収支タブの上で行う（⚙️ の設定などを開いていれば閉じる）
  if (viewState.setup !== null || viewState.tab !== "overview") {
    viewState.setup = null; viewState.tab = "overview"; try { localStorage.setItem("kakeibo.tab", "overview"); } catch {}
    app.render();
  }
  const steps = STEPS().filter(s => !s.at || shown($(s.at))), back = document.activeElement;
  let at = 0;
  const box = document.createElement("div");
  box.id = "tour"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-labelledby", "tourTitle");
  box.innerHTML = `<div class="tour-hole"></div><div class="tour-tip"><p class="hint" id="tourCount"></p><h3 id="tourTitle"></h3><p id="tourText"></p>
    <div class="row"><button class="b" id="tourSkip">スキップ</button><span class="sp"></span><button class="b" id="tourBack">戻る</button><button class="b p" id="tourNext"></button></div></div>`;
  document.body.append(box);
  const hole = $(".tour-hole", box), tip = $(".tour-tip", box);

  // 部品の位置に合わせて、囲みと吹き出しを置く（描き直しで部品が入れ替わっても、毎回探し直す）
  function place() {
    const s = steps[at], el = s.at && $(s.at), W = innerWidth, H = innerHeight, tw = tip.offsetWidth, th = tip.offsetHeight;
    if (!shown(el)) {
      Object.assign(hole.style, { left: W / 2 + "px", top: H / 2 + "px", width: "0px", height: "0px" });
      Object.assign(tip.style, { left: (W - tw) / 2 + "px", top: Math.max(12, (H - th) / 2) + "px" });
      return;
    }
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(hole.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
    const below = r.bottom + pad + 12 + th <= H || r.top - pad - 12 - th < 0;
    const top = below ? Math.min(r.bottom + pad + 12, H - th - 12) : r.top - pad - 12 - th;
    Object.assign(tip.style, { left: Math.min(Math.max(12, r.left + r.width / 2 - tw / 2), W - tw - 12) + "px", top: Math.max(12, top) + "px" });
  }
  function show(n) {
    at = n; const s = steps[at], last = at === steps.length - 1;
    $("#tourCount", box).textContent = `${at + 1} / ${steps.length}`;
    $("#tourTitle", box).textContent = s.title; $("#tourText", box).textContent = s.text;
    $("#tourBack", box).hidden = !at; $("#tourNext", box).textContent = last ? "はじめる" : "次へ";
    $("#tourSkip", box).hidden = last;
    const el = s.at && $(s.at); if (shown(el)) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    place(); $("#tourNext", box).focus();
  }
  const keys = e => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab") { // 吹き出しの中のボタンだけを行き来する
      const bs = [...box.querySelectorAll("button:not([hidden])")], i = bs.indexOf(document.activeElement);
      e.preventDefault(); bs[(i + (e.shiftKey ? bs.length - 1 : 1)) % bs.length].focus();
    }
  };
  close = () => {
    removeEventListener("resize", place); removeEventListener("scroll", place, true); document.removeEventListener("keydown", keys, true);
    box.remove(); close = null; (back !== document.body && shown(back) ? back : $("#helpBtn"))?.focus?.(); // 元の欄が無くなっていれば ❓ へ
  };
  addEventListener("resize", place); addEventListener("scroll", place, true); document.addEventListener("keydown", keys, true);
  $("#tourSkip", box).onclick = () => close();
  $("#tourBack", box).onclick = () => show(at - 1);
  $("#tourNext", box).onclick = () => at === steps.length - 1 ? close() : show(at + 1);
  show(0);
}
export const tourOpen = () => !!close;
