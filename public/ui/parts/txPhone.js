// 明細タブのスマホの表: 明細と資産を、見るだけの表で見せる。行を押すと、その 1 件を直す画面が開く。PC の表は views/transactions.js
import { app } from "../app.js";
import { $, yen, esc, today } from "../format.js";
import { cell, labelOptions, assetOptions } from "../cells.js";
import { openRowDialog, field } from "../dialogs/rowDialog.js";
import { assetBalance, canRoute, isTransfer, isOutgoing } from "../../domain/ledger/assets.js";

const doc = () => app.store.doc;
const nameOf = id => (doc().assets || []).find(a => a.id === id)?.name ?? "（消した資産）";
const day = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

// 明細の一覧（日付 | 内容とラベル・資産 | 金額。入金は ＋ を付ける）。withYear は年も出すか（全期間を見ているとき）
export const txPhoneTable = (shown, withYear) => shown.length ? `<div class="scroll ovbox"><table id="txp" class="frames boxed vt">
      <thead><tr><th class="t">日付</th><th class="t">内容</th><th>金額</th></tr></thead>
      <tbody>${shown.map(t => {
        const out = isOutgoing(t), own = t.asset && nameOf(t.asset), other = t.transfer && nameOf(t.transfer);
        const sub = isTransfer(t) ? `⇄ ${out ? `${own || "？"} → ${other}` : `${other} → ${own || "？"}`}` : [t.label || "未分類", own].filter(Boolean).join("・");
        return `<tr class="edit tag-${esc(t.label)}" data-id="${esc(t.id)}"><td class="t dt">${withYear ? `<small>${esc(t.date.slice(0, 4))}</small>` : ""}${esc(day(t.date))}</td>
        <td class="t nm"><button class="nmb" title="押すと、この明細を直せます" aria-label="${esc(day(t.date))} ${esc(t.description || "（内容なし）")} を直す">${esc(t.description || "（内容なし）")}</button><small class="${!isTransfer(t) && !t.label ? "neg" : ""}">${esc(sub)}${t.memo ? ` 📝 ${esc(t.memo)}` : ""}</small></td>
        <td class="amt">${t.amount ? yen(t.amount) : ""}${t.deposit ? `${t.amount ? "<br>" : ""}<span class="pos">＋${yen(t.deposit)}</span>` : ""}</td></tr>`; }).join("")}
      </tbody></table></div>
    <p class="hint">行を押すと、金額・内容・ラベルなどを直せます。</p>` : `<p class="hint">ここに出す明細はありません。</p>`;

// change は、ラベル・資産・日付の変更を書く関数（PC の表と共通）
export function bindTxPhone(change) {
  const table = $("#txp"); if (!table) return;
  const S = app.services, list = () => doc().transactions;
  table.onclick = e => {
    const id = e.target.closest("tr[data-id]")?.dataset.id, t = list().find(x => x.id === id); if (!t) return;
    openRowDialog({
      title: "明細", alive: () => list().includes(t), change, back: () => document.querySelector(`#txp tr[data-id="${CSS.escape(id)}"] .nmb`),
      body: () => {
        const i = list().indexOf(t), p = k => `transactions|${i}|${k}`, out = isOutgoing(t), assets = doc().assets || [];
        const own = `<select class="c" data-asset="${i}" aria-label="${out ? "どこから" : "どこへ"}">${assetOptions(assets, t.asset, { except: t.transfer })}</select>`;
        const other = `<select class="c" data-transfer="${i}" aria-label="${out ? "どこへ" : "どこから"}">${assetOptions(assets, t.transfer, { none: out ? "支出" : "収入", except: t.asset })}</select>`;
        return field("内容", cell(p("description"), t.description, "w", "内容"), true)
          + field("出金", cell(p("amount"), t.amount || null, "", "出金")) + field("入金", cell(p("deposit"), t.deposit || null, "", "入金"))
          + field("日付", `<input class="c w" type="date" data-path="${p("date")}" value="${esc(t.date)}" aria-label="日付">`)
          + (isTransfer(t) ? `<div class="note">⇄ 振替（支出にも入金にも数えません）</div>` : field("ラベル", `<select class="c" data-label="${i}" aria-label="ラベル">${labelOptions(doc().labels, t.label)}</select>`))
          + (canRoute(assets) ? field("どこから", out ? own : other) + field("どこへ", out ? other : own) : "")
          + field("メモ", cell(p("memo"), t.memo, "w", "メモ"), true);
      },
      remove: () => confirm(`${t.date} ${t.description}（${yen(t.amount || t.deposit)}）を削除しますか？`) && (S.removeTransaction(list().indexOf(t)), true),
    });
  };
}

// 資産の一覧（名前 | 今の残高）
export const assetPhoneTable = (assets, left) => `<div class="scroll ovbox"><table id="asp" class="frames boxed vt">
      <thead><tr><th class="t">名前</th><th>今の残高</th></tr></thead>
      <tbody>${assets.map((a, i) => `<tr class="edit" data-id="${esc(a.id)}"><td class="t nm"><button class="nmb" title="押すと、名前や残高を直せます" aria-label="${esc(a.name)} を直す">${esc(a.name || "（名前なし）")}</button></td><td class="amt"><b class="${left[i] < 0 ? "neg" : ""}">${yen(left[i])}</b></td></tr>`).join("")}
      <tr class="sum"><td class="t">合計</td><td class="amt">${yen(left.reduce((x, v) => x + v, 0))}</td></tr></tbody></table></div>
    <p class="hint">行を押すと、名前・残高を直せます。</p>`;

export function openAsset(a, isNew = false) {
  const S = app.services, list = () => doc().assets || [];
  openRowDialog({
    title: "資産", alive: () => list().includes(a), focus: isNew ? '[data-path$="|name"]' : "", back: () => document.querySelector(`#asp tr[data-id="${CSS.escape(a.id)}"] .nmb`),
    body: () => { const p = k => `assets|${list().indexOf(a)}|${k}`;
      return field("名前", cell(p("name"), a.name, "w", "資産の名前"), true)
        + field("基準日", `<input class="c w" type="date" data-path="${p("asOf")}" value="${esc(a.asOf)}" aria-label="基準日">`) + field("基準日の残高", cell(p("balance"), a.balance, "", "基準日の残高"))
        + `<div class="wide slnet"><span>今の残高</span><b data-out="left">${yen(assetBalance(a, doc().transactions, today()))}</b></div>`; },
    remove: say => { const i = list().indexOf(a), why = S.assetLock(i);
      if (why) { say(`「${a.name}」は消せません。${why}`); return false; }
      return confirm(`資産「${a.name}」を削除しますか？`) && (S.removeAsset(i), true); },
  });
}
export function bindAssetPhone() {
  const table = $("#asp"); if (!table) return;
  table.onclick = e => { const id = e.target.closest("tr[data-id]")?.dataset.id, a = doc().assets.find(x => x.id === id); if (a) openAsset(a); };
}
