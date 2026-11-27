// ユースケース: 画面からの操作を受けて、ドメインのルールで文書を変え、保存を依頼する
import { setPath } from "./editing.js";
import { newId } from "./ids.js";
import { newIncome, newExpense, incomeRowNamed } from "../domain/ledger/cashflow.js";
import { guessLabel, isDuplicate, newTransaction, halve } from "../domain/ledger/transaction.js";
import { parseLabelList, newBudgetItem } from "../domain/ledger/budget.js";
import { appendNextMonth, newSharedItem } from "../domain/ledger/sharedCost.js";
import { confirmAsActual, nextSalary, newBonus } from "../domain/payroll/payslip.js";
import { computeAll } from "../domain/payroll/payrollYear.js";
import { planNetPayReflection } from "../domain/payroll/netPayReflection.js";
import { parsePastedText } from "../infrastructure/pasteText.js";

export function createServices(store) {
  const D = () => store.doc;
  const commit = () => store.commit();

  return {
    // 入力セルの値を書き込む
    edit(path, raw, isText) { setPath(D(), path, raw, isText); commit(); },

    /* ---------- 収支概要 ---------- */
    setOverviewYear(y) { D().overview.year = y; commit(); },
    addIncome() { D().overview.incomes.push(newIncome(newId("in"))); commit(); },
    addExpense() { D().overview.expenses.push(newExpense(newId("ex"))); commit(); },
    removeOverviewRow(kind, row) { const list = kind === "in" ? D().overview.incomes : D().overview.expenses; list.splice(list.indexOf(row), 1); commit(); },

    /* ---------- 明細 ---------- */
    guessLabel(desc) { return guessLabel(D().transactions, desc); },
    isDuplicate(p) { return isDuplicate(D().transactions, p); },
    addTransaction(input) { D().transactions.push(newTransaction(newId("tx"), input)); commit(); },
    // 取り込む明細にラベルの推測を付ける（貼り付け・CSV 共通）
    withGuessedLabels(list) { return list.map(p => ({...p, label: guessLabel(D().transactions, p.description)})); },
    parsePasted(text) { return this.withGuessedLabels(parsePastedText(text)); },
    // 重複を除いて取り込む。取り込んだ明細を返す
    importTransactions(list) {
      const add = list.filter(p => !isDuplicate(D().transactions, p));
      D().transactions.push(...add.map(p => ({...p, id: newId("tx"), balance: p.balance ?? null, memo: ""})));
      commit();
      return add;
    },
    setTransactionLabel(i, label) { D().transactions[i].label = label; commit(); },
    halveTransaction(i) { halve(D().transactions[i]); commit(); },
    removeTransaction(i) { D().transactions.splice(i, 1); commit(); },
    setLabels(labels) { D().labels = labels; commit(); },

    /* ---------- 予算 ---------- */
    setBudgetPattern(p) { D().budget.pattern = p; commit(); },
    addBudgetItem() { D().budget.items.push(newBudgetItem(newId("bg"))); commit(); },
    setBudgetLabels(i, text) { D().budget.items[i].labels = parseLabelList(text); commit(); },
    removeBudgetItem(i) { D().budget.items.splice(i, 1); commit(); },

    /* ---------- 固定・光熱費 ---------- */
    addSharedItem() { D().fixed.items.push(newSharedItem(newId("fx"))); commit(); },
    setShare(i, share) { D().fixed.items[i].share = share; commit(); },
    appendSharedMonth(fallbackYm) { appendNextMonth(D().fixed, fallbackYm); commit(); },
    removeSharedItem(i) { D().fixed.items.splice(i, 1); commit(); },

    /* ---------- 給与 ---------- */
    // 次の月の給与の見込みを足し、その年を返す
    addSalaryMonth(year) { const r = nextSalary(D().salary.rows, newId("sl"), year); D().salary.rows.push(r); commit(); return Number(r.ym.slice(0, 4)); },
    addBonus(year) { D().salary.rows.push(newBonus(newId("sl"), year)); commit(); },
    setPayslipKind(i, kind) { D().salary.rows[i].kind = kind; commit(); },
    confirmPayslip(i) { const r = D().salary.rows[i]; confirmAsActual(r, computeAll(D()).rows[r.id]); commit(); },
    removePayslip(i) { D().salary.rows.splice(i, 1); commit(); },
    // 手取りを収支概要へ反映する計画（[行名, 日付, 新しい値] の配列）
    planNetPayReflection() { return planNetPayReflection(D().overview, D().salary.rows, computeAll(D())); },
    applyNetPayReflection(diffs) { for (const [n, d, v] of diffs) incomeRowNamed(D().overview, n, () => newId("in")).values[d] = v; commit(); },

    /* ---------- 税金 ---------- */
    addResidentSetting(currentYear) { const T = D().tax, l = T.resident.at(-1); T.resident.push({...l, from: (l?.from || currentYear) + 1}); commit(); },
    setDesignated(i, on) { D().tax.resident[i].designated = on; commit(); },
    removeResidentSetting(i) { D().tax.resident.splice(i, 1); commit(); },
  };
}
