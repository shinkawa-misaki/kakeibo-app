// ユースケース: 画面からの操作を受けて、ドメインのルールで文書を変え、保存を依頼する
import { moveItem } from "../domain/shared/order.js";
import { setPath } from "./editing.js";
import { repairLedger } from "../domain/ledger/document.js";
import { addResidentSettingFrom, residentSetting, syncResidentSetting } from "../domain/tax/residentTax.js";
import { municipalityPreset } from "../domain/tax/municipalities.js";
import { newId } from "./ids.js";
import { newIncome, newExpense, moveGroupedExpense, moveExpenseGroup, setExpenseGroup, renameExpenseGroup, addGroupedExpense, incomeRowNamed, setDay, setAllDays, prevMonthCopies, copyPrevMonth } from "../domain/ledger/cashflow.js";
import { ALREADY_COUNTED, renameAlreadyCounted, labelChoices, guessLabel, labelGuesser, applyLabel, autoLabel, findDuplicates, isDuplicate, importDuplicates, dropAdjacentDuplicates, newTransaction } from "../domain/ledger/transaction.js";
import { newAsset, assetUses, findOtherLeg, settledKind, isLastRequired, fixedKind } from "../domain/ledger/assets.js";
import { fillAverageBudget, changeHousehold, dropCopiedAverages } from "../domain/ledger/nationalAverage.js";
import { newBudgetItem, resetDerived } from "../domain/ledger/budget.js";
import { confirmAsActual, clearActual, copyToNextMonth, nextSalary, newBonus } from "../domain/payroll/payslip.js";
import { computeAll } from "../domain/payroll/payrollYear.js";
import { planNetPayReflection } from "../domain/payroll/netPayReflection.js";

export function createServices(store) {
  const D = () => store.doc;
  const commit = opt => store.commit(true, opt), AUTO = { auto: true };

  // 資産の名前を変える前に、今の名前で決まっている種類を書いておく（名前を変えても、銀行口座が「その他」にならないように）
  const keepAssetKind = path => { const k = path.split("|"), a = k[0] === "assets" && k[2] === "name" && D().assets?.[k[1]], kind = a && settledKind(a); if (kind) a.kind = kind; };
  // 自治体の税率を手で直したら、年 1 回の自動更新の対象から外す
  const markManualRate = path => { const k = path.split("|"); if (k[0] === "tax" && k[1] === "resident") D().tax.resident[k[2]].auto = false; };

  return {
    // 入力セルの値を書き込む
    // 読めない入力なら false（元の値のまま描き直す）
    edit(path, raw, isText) { keepAssetKind(path); const ok = setPath(D(), path, raw, isText); if (ok) { markManualRate(path); commit(); } return ok; },

    /* ---------- 収支概要 ---------- */
    setOverviewYear(y) { D().overview.year = y; commit(AUTO); },
    // 給料日（payday）・固定費最終引き落とし日（lastDebit）を決める。給料日は ym の月から先、引き落とし日は ym の月だけに効く。setAllDays はすべての月。入れた金額は動かさない
    setDay(key, ym, day) { setDay(D().overview, key, ym, day); commit(); },
    setAllDays(key, day) { setAllDays(D().overview, key, day); commit(); },
    addIncome() { const r = newIncome(newId("in")); D().overview.incomes.push(r); commit(); return r; },
    // group を渡すと、その分類の最後に足す（収支タブの分類ごとの「＋」）
    addExpense(group) { const r = newExpense(newId("ex")); if (group === undefined) D().overview.expenses.push(r); else addGroupedExpense(D().overview.expenses, r, group); commit(); return r; },
    // 前の月の金額を ym の月の空いている欄へ写す。写せる欄の数（prevMonthCopies）と、写した欄の数（copyPrevMonth）
    prevMonthCopies(ym) { return prevMonthCopies(D().overview, ym).length; },
    copyPrevMonth(ym) { const n = copyPrevMonth(D().overview, ym); if (n) commit(); return n; },
    // 収入（kind "in"）・支出（"ex"）の行を from 番目から to 番目へ動かす
    // 収支タブの支出: 分類ごとにまとめた並びの番号で動かし、落とした先の分類に入れる
    moveGroupedExpense(from, to) { if (moveGroupedExpense(D().overview.expenses, from, to)) commit(); },
    setExpenseGroup(r, group) { if (setExpenseGroup(D().overview.expenses, r, group)) commit(); },
    moveExpenseGroup(from, to) { if (moveExpenseGroup(D().overview.expenses, from, to)) commit(); },
    renameExpenseGroup(from, to) { if (renameExpenseGroup(D().overview.expenses, from, to)) commit(); },
    moveOverviewRow(kind, from, to) { if (moveItem(kind === "in" ? D().overview.incomes : D().overview.expenses, from, to)) commit(); },
    removeOverviewRow(kind, row) { const list = kind === "in" ? D().overview.incomes : D().overview.expenses, i = list.indexOf(row); if (i < 0) return; list.splice(i, 1); commit(); },

    /* ---------- 明細 ---------- */
    guessLabel(desc) { return guessLabel(D().transactions, desc, labelChoices(D().labels)); },
    isDuplicate(p) { return isDuplicate(D().transactions, p); },
    // まとめて取り込む明細のうち、もう入っているもの（Set）。取り込み（importTransactions）と同じ数え方
    importDuplicates(list) { return importDuplicates(D().transactions, list); },
    addTransaction(input) { D().transactions.push(newTransaction(newId("tx"), input)); commit(); },
    // 同じ日で前後がまったく同じ明細を除く（{ kept, dropped }）
    dropAdjacentDuplicates(list) { return dropAdjacentDuplicates(list); },
    // 取り込む明細にラベルの推測を付ける（貼り付け・CSV 共通）
    withGuessedLabels(list) { const guess = labelGuesser(D().transactions, labelChoices(D().labels)); return list.map(p => ({...p, label: p.label || guess(p)})); },
    // 重複を除いて取り込む。取り込んだ明細を返す
    // 振替として取り込む明細の相手側が、ふつうの出金・入金でもう入っていれば、足さずにそちらを振替にする（二重に数えないため）
    importTransactions(list) {
      const add = [], dup = importDuplicates(D().transactions, list); let merged = 0;
      for (const p of list.filter(p => !dup.has(p))) {
        const leg = p.asset && p.transfer && findOtherLeg(D().transactions.filter(t => !t.transfer), p, p.transfer);
        if (leg) { leg.transfer = p.asset; merged++; } else add.push(p);
      }
      D().transactions.push(...add.map(p => ({...p, id: newId("tx"), balance: p.balance ?? null, memo: ""})));
      commit();
      return { add, merged };
    },
    // ラベルの無い明細に、過去の明細から推測したラベルを付ける。付けた件数を返す
    autoLabelTransactions() { const n = autoLabel(D().transactions, labelChoices(D().labels)); if (n) commit(); return n; },
    // 二重に入っている明細の組 [{ keep, drop }]
    findDuplicateTransactions() { return findDuplicates(D().transactions); },
    // 組の drop を消す。残すほうにラベル・メモが無ければ、消すほうのものを引き継ぐ
    removeDuplicateTransactions(pairs) {
      for (const { keep, drop } of pairs) {
        if (!keep.label && drop.label) keep.label = drop.label;
        if (!keep.memo && drop.memo) keep.memo = drop.memo;
        if (!keep.asset && drop.asset) { keep.asset = drop.asset; if (drop.transfer) keep.transfer = drop.transfer; }
        else if (!keep.transfer && drop.transfer && keep.asset === drop.asset) keep.transfer = drop.transfer; // 振替の印も引き継ぐ（無くすと、ただの支出に戻ってしまう）
        const i = D().transactions.indexOf(drop); if (i >= 0) D().transactions.splice(i, 1);
      }
      commit();
    },
    // ラベルを付け、同じ内容でラベルの無い明細にも反映する。反映した件数を返す
    setTransactionLabel(i, label) { const n = applyLabel(D().transactions, D().transactions[i], label); commit(); return n; },
    removeTransaction(i) { D().transactions.splice(i, 1); commit(); },
    /* ---------- 資産と振替 ---------- */
    addAsset(asOf, name, kind) { (D().assets ??= []).push({ ...newAsset(newId("as"), asOf), ...(name ? { name } : {}), ...(kind ? { kind } : {}) }); commit(); },
    // 使っている資産と、最後の現金・銀行口座は消さない（消せない理由を返す。消せるなら ""）
    assetLock(i) {
      const as = D().assets, u = assetUses(D(), as[i].id), used = [u.tx && `明細 ${u.tx} 件`, u.rows && `収支の項目 ${u.rows} 個`].filter(Boolean).join("と");
      return isLastRequired(as, as[i]) ? "現金と銀行口座は、1 件ずつ必ず要ります" : used ? `${used}で使っています` : "";
    },
    removeAsset(i) { if (!this.assetLock(i)) { D().assets.splice(i, 1); commit(); } },
    // 種類を変える。最後の現金・銀行口座なら変えずに false
    setAssetKind(i, kind) { const as = D().assets; if (isLastRequired(as, as[i]) || fixedKind(as, as[i])) return false; as[i].kind = kind; commit(); return true; },
    // 収支の項目の、入る先・支払い元の資産を決める（空なら未設定）
    setRowAsset(r, id) { if (id) r.asset = id; else delete r.asset; if ("account" in r) r.account = ""; commit(); },
    setTransactionAsset(i, asset) { const t = D().transactions[i]; if (asset) t.asset = asset; else delete t.asset; commit(); },
    // 明細を other との振替にする（もう片方の資産は、あとから選んでもよい。空なら、ふつうの出金・入金に戻す）。drop は、もう入っていた相手側の明細（消して 1 件にまとめる）
    findOtherLeg(i, other) { return findOtherLeg(D().transactions, D().transactions[i], other); },
    setTransfer(i, other, drop) {
      const t = D().transactions[i]; if (other) t.transfer = other; else delete t.transfer;
      const at = drop ? D().transactions.indexOf(drop) : -1; if (at >= 0) D().transactions.splice(at, 1); // 無い明細を渡されても、ほかの明細は消さない
      commit();
    },
    /* ---------- 初期設定 ---------- */
    // 最初から入っている資産に基準日を入れる（今の残高を入れれば、今日からの明細で増減する）
    initSetup(asOf) { const as = (D().assets || []).filter(a => !a.asOf); for (const a of as) a.asOf = asOf; if (as.length) commit(AUTO); },
    // 画面が前提にしている中身の足りない家計簿を補う（描く前に毎回呼ぶ。足りていれば何もしない）
    //   これから描くところなので、描き直しは頼まずに保存だけする
    repairLedger() { if (D() && repairLedger(D(), new Date().getFullYear())) { store.commit(false, AUTO); return true; } return false; },
    renameAlreadyCounted() { if (renameAlreadyCounted(D())) commit(AUTO); },
    // 名前から推測した種類を書いておく（あとで名前を変えても、種類が変わらないように）
    fixAssetKinds() { const as = (D().assets || []).filter(settledKind); for (const a of as) a.kind = settledKind(a); if (as.length) commit(AUTO); },
    finishSetup() { if (D().setup) { delete D().setup; commit(); } },
    addLabel(l) { const ls = D().labels, name = l.trim(); if (!name || ls.includes(name)) return false; const at = ls.indexOf(ALREADY_COUNTED); ls.splice(at < 0 ? ls.length : at, 0, name); commit(); return true; },
    // 明細で使っているラベルは消さない（使っている件数を返す。消したら 0）
    removeLabel(l) { const n = D().transactions.filter(t => t.label === l).length; if (!n) { D().labels = D().labels.filter(x => x !== l); commit(); } return n; },
    setLabels(labels) { D().labels = labels; commit(); },

    /* ---------- 予算 ---------- */
    setBudgetPattern(p) { D().budget.pattern = p; commit(); },
    fillAverageBudget() { if (fillAverageBudget(D(), () => newId("bg"))) commit(); },
    // 新しく作った空の家計簿なら、最初の 1 回だけ全国平均の予算を入れる
    initBudget() { const B = D().budget; if (dropCopiedAverages(B)) commit(AUTO); if (!B.useAverage) return; delete B.useAverage; if (!fillAverageBudget(D(), () => newId("bg"))) return; commit(AUTO); },
    setBudgetHousehold(h) { changeHousehold(D().budget, h); commit(); },
    resetBudgetDerived() { resetDerived(D().budget); commit(); },
    addBudgetItem() { D().budget.items.push(newBudgetItem(newId("bg"))); commit(); },
    removeBudgetItem(i) { D().budget.items.splice(i, 1); commit(); },
    moveBudgetItem(from, to) { if (moveItem(D().budget.items, from, to)) commit(); },

    /* ---------- 給与 ---------- */
    // 次の月の給与の見込みを足し、その年を返す
    addSalaryMonth(year) { const r = nextSalary(D().salary.rows, newId("sl"), year); D().salary.rows.push(r); commit(); return Number(r.ym.slice(0, 4)); },
    addBonus(year) { D().salary.rows.push(newBonus(newId("sl"), year)); commit(); },
    // 行をコピーして翌月の行を足し、足した行を返す。翌月に同じ種別の行があれば、足さずに null
    copyPayslip(i) { const rows = D().salary.rows, r = copyToNextMonth(rows, rows[i], newId("sl")); if (r) { rows.push(r); commit(); } return r; },
    setPayslipKind(i, kind) { D().salary.rows[i].kind = kind; commit(); },
    confirmPayslip(i) { const r = D().salary.rows[i]; confirmAsActual(r, computeAll(D()).rows[r.id]); commit(); },
    // 実績の額を消して、自動計算に戻す
    clearPayslip(i) { clearActual(D().salary.rows[i]); commit(); },
    removePayslip(i) { D().salary.rows.splice(i, 1); commit(); },
    // 手取りを収支概要へ反映する計画（[行名, 日付, 新しい値] の配列）
    planNetPayReflection() { return planNetPayReflection(D().overview, D().salary.rows, computeAll(D())); },
    applyNetPayReflection(diffs) { for (const [n, d, v] of diffs) incomeRowNamed(D().overview, n, () => newId("in")).values[d] = v; commit(); },

    /* ---------- 税金 ---------- */
    // 源泉徴収票から読み取った値を、その年の入力に入れる。空の値は、入力を消す
    applySlip(year, values) {
      const y = D().tax.years[year] ??= {};
      for (const [k, v] of Object.entries(values)) if (v === "") delete y[k]; else y[k] = v;
      commit();
    },
    addResidentSetting(fiscal) { addResidentSettingFrom(D().tax.resident, fiscal); commit(); },
    setDesignated(i, on) { D().tax.resident[i].designated = on; D().tax.resident[i].auto = false; commit(); },
    // 自治体から入れた税率を、手で直せるようにする（年 1 回の自動更新の対象からも外れる）
    unlockResident(i) { D().tax.resident[i].auto = false; commit(); },
    // 自治体を選ぶと、その自治体の税率・均等割を入れる（適用年度はそのまま）。
    // 都道府県だけのとき（市区町村をこれから選ぶ）は、税率は今のまま変えない
    // move（引っ越したとき）は、前の年度から使っている設定なら fiscal 年度からの設定を足す（前の年度の税額は変えない）。選び間違いを直すときは、そのまま書き換える
    applyMunicipality(i, pref, city, fiscal, move = false) {
      const list = D().tax.resident, name = (city || "").trim(), old = list[i], moved = move && old.city && old.from < fiscal && residentSetting(list, fiscal) === old && (old.pref !== pref || old.city !== name);
      const rs = moved ? list[addResidentSettingFrom(list, fiscal)] : old, v = name && municipalityPreset(pref, name, fiscal);
      if (!v) { rs.pref = pref || ""; rs.city = name; rs.auto = false; commit(); return false; }
      Object.assign(rs, v, { auto: true }); commit(); return true;
    },
    // 取り直した税率を、fiscal 年度の自治体の設定に反映する。変わったら true
    syncResidentRates(fiscal) { const c = syncResidentSetting(D().tax.resident, fiscal, municipalityPreset); if (c) commit(AUTO); return c; },
  };
}
