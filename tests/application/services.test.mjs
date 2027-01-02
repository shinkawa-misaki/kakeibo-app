// ユースケース（application/services.js）:  node tests/application/services.test.mjs
// store は、文書を持って commit を数えるだけの偽物。データはすべて架空
import { spec, fixture } from "../lib/spec.mjs";
import { createServices } from "../../public/application/services.js";
import { municipalityPreset } from "../../public/domain/tax/municipalities.js";

const { describe, it, eq, ok, done } = spec("application/services");

const ledger = (o = {}) => ({
  labels: ["食費", "日用品", "振替"], transactions: [],
  assets: [{ id: "as1", name: "財布", kind: "cash", asOf: "2026-01-01" }, { id: "as2", name: "みずほ", kind: "bank", asOf: "2026-01-01" }],
  overview: { year: 2026, incomes: [{ id: "in1", name: "給与", account: "", values: {} }], expenses: [{ id: "ex1", group: "生活", name: "食費", values: {} }] },
  budget: { pattern: "normal", items: [] }, fixed: { months: ["2026-01"], items: [], refunds: {}, halfAdjust: {} },
  salary: { settings: {}, rows: [] }, tax: { years: {}, resident: [{ from: 2024 }] }, ref: {}, ...o });
// 偽の store: commit の回数と、auto かどうかを数える
const setup = (o = {}) => {
  const store = { doc: ledger(o), commits: [], renders: 0, commit(rerender, opt) { this.commits.push(opt?.auto ? "auto" : "edit"); if (rerender) this.renders++; } };
  return { store, s: createServices(store), D: store.doc };
};
const tx = (date, amount, description, o = {}) => ({ date, amount, deposit: 0, description, balance: null, label: "", memo: "", ...o });

describe("入力セルの書き込み（edit）", () => {
  it("読める入力なら書き込んで確定する", () => { const { s, D, store } = setup(); eq([s.edit("overview|incomes|0|values|2026-01-27", "300000", false), D.overview.incomes[0].values["2026-01-27"], store.commits], [true, 300000, ["edit"]]); });
  it("読めない入力なら書き込まず、確定もしない", () => { const { s, store } = setup(); eq([s.edit("overview|incomes|0|values|2026-01-27", "1+", false), store.commits], [false, []]); });
  it("資産の名前を変えても、名前で決まっていた種類は変わらない", () => {
    const { s, D } = setup({ assets: [{ id: "a", name: "ゆうちょ銀行" }] });
    s.edit("assets|0|name", "生活費", true);
    eq(D.assets[0], { id: "a", name: "生活費", kind: "bank" });
  });
  it("住民税の税率を手で直したら、自動更新の対象から外す", () => {
    const { s, D } = setup({ tax: { years: {}, resident: [{ from: 2024, auto: true, cityRate: 6 }] } });
    s.edit("tax|resident|0|cityRate", "6.1", false);
    eq([D.tax.resident[0].cityRate, D.tax.resident[0].auto], [6.1, false]);
  });
});

describe("収支概要", () => {
  it("収入・支出の行を並べ替える（収入と支出は別の一覧。動かなければ保存しない）", () => {
    const inc = ["給与", "副業", "手当"].map((name, i) => ({ id: "in" + i, name, values: {} })), exp = ["食費", "家賃"].map((name, i) => ({ id: "ex" + i, group: "", name, values: {} }));
    const { s, D, store } = setup({ overview: { year: 2026, incomes: inc, expenses: exp } });
    s.moveOverviewRow("in", 2, 0); s.moveOverviewRow("ex", 0, 1); s.moveOverviewRow("in", 1, 1); s.moveOverviewRow("ex", 5, 0);
    eq([D.overview.incomes.map(r => r.name), D.overview.expenses.map(r => r.name), store.commits, store.renders], [["手当", "給与", "副業"], ["家賃", "食費"], ["edit", "edit"], 2]);
  });
  it("収入・支出の行を足すと、ID のついた空の行が増える", () => {
    const { s, D, store } = setup(); s.addIncome(); s.addExpense();
    const i = D.overview.incomes.at(-1), e = D.overview.expenses.at(-1);
    eq([i.name, i.values, i.id.startsWith("in"), e.name, e.id.startsWith("ex"), store.commits.length], ["新しい収入", {}, true, "新しい支出", true, 2]);
  });
  it("収支タブの支出: 分類に足すと分類の最後に入り、足した行を返す。分類をまたいで動かすと先の分類に入り、分類の名前はまとめて変わる", () => {
    const exp = [["住居", "家賃"], ["生活", "食費"], ["住居", "管理費"]].map(([group, name], i) => ({ id: "e" + i, group, name, values: {} }));
    const { s, D, store } = setup({ overview: { year: 2026, incomes: [], expenses: exp } });
    const r = s.addExpense("住居"), inc = s.addIncome();
    eq([D.overview.expenses.map(x => x.name), r === D.overview.expenses[2], r.group, inc === D.overview.incomes[0]], [["家賃", "食費", "管理費", "新しい支出"], false, "住居", true]);
    eq(D.overview.expenses.indexOf(r), 3); // 住居の最後（管理費のあと）
    s.moveGroupedExpense(0, 3); // 画面の並び: 家賃・管理費・新しい支出・食費 → 家賃を食費の位置へ
    eq([D.overview.expenses.map(x => [x.group, x.name]), store.commits.length], [[["住居", "管理費"], ["住居", "新しい支出"], ["生活", "食費"], ["生活", "家賃"]], 3]);
    s.moveGroupedExpense(1, 1); s.renameExpenseGroup("住居", "住居"); eq(store.commits.length, 3); // 変わらなければ保存しない
    s.renameExpenseGroup("生活", "暮らし"); eq([D.overview.expenses.filter(x => x.group === "暮らし").length, store.commits.length], [2, 4]);
    const m = D.overview.expenses[0]; s.setExpenseGroup(m, "暮らし"); s.setExpenseGroup(m, "暮らし"); // 同じ分類なら保存しない
    eq([D.overview.expenses.map(x => x.name), store.commits.length], [["新しい支出", "食費", "家賃", "管理費"], 5]); // 暮らしの最後へ
    s.moveExpenseGroup(1, 0); s.moveExpenseGroup(0, 0); eq([D.overview.expenses.map(x => x.group), store.commits.length], [["暮らし", "暮らし", "暮らし", "住居"], 6]);
  });
  it("行を消す（収入・支出のどちらの一覧からも）", () => {
    const { s, D } = setup(); s.removeOverviewRow("in", D.overview.incomes[0]); s.removeOverviewRow("ex", D.overview.expenses[0]);
    eq([D.overview.incomes.length, D.overview.expenses.length], [0, 0]);
  });
  it("中身の足りない家計簿を補う（repairLedger）: 補ったときだけ自動の変更として保存する（これから描くので、描き直しは頼まない）。足りていれば何もしない。家計簿がまだ無くても投げない", () => {
    const { s, D, store } = setup(); D.tax.resident = []; delete D.overview.incomes[0].values;
    const r = [s.repairLedger(), s.repairLedger()];
    const none = createServices({ doc: null, commit() { throw new Error("保存した"); } }).repairLedger();
    eq([r, store.commits, store.renders, D.tax.resident.length, D.overview.incomes[0].values, none], [[true, false], ["auto"], 0, 2, {}, false]);
  });
  it("一覧に無い行を消そうとしても、ほかの行は消さず、保存もしない", () => {
    const { s, D, store } = setup(); s.removeOverviewRow("in", { id: "none" });
    eq([D.overview.incomes.length, store.commits.length], [1, 0]);
  });
  it("見る年の切り替えは自動の変更（最後に直した端末に数えない）", () => { const { s, D, store } = setup(); s.setOverviewYear(2027); eq([D.overview.year, store.commits], [2027, ["auto"]]); });
  it("給料日を変えると、その月から先の日が変わる", () => { const { s, D } = setup(); s.setDay("payday", "2026-03", 25); eq(D.overview.paydays, { "2026-03": 25 }); });
  it("すべての月の日をそろえる", () => { const { s, D } = setup(); s.setDay("payday", "2026-03", 25); s.setAllDays("payday", 20); eq([D.overview.payday, D.overview.paydays], [20, {}]); });
  describe("前の月の金額を写す", () => {
    const with2 = () => setup({ overview: { year: 2026, incomes: [{ id: "in1", name: "給与", values: { "2026-01-27": 300000, "2026-02-27": 310000 } }], expenses: [{ id: "ex1", name: "家賃", values: { "2026-02-10": 80000, formulas: { "2026-02-10": "=40000*2" } } }] } });
    it("写せる欄の数は、前の月に入っていて今月が空いている欄だけ", () => { const { s, store } = with2(); eq([s.prevMonthCopies("2026-02"), store.commits], [1, []]); });
    it("写すと式も一緒に写り、写した数を返して確定する", () => {
      const { s, D, store } = with2();
      eq([s.copyPrevMonth("2026-02"), D.overview.expenses[0].values["2026-03-10"], D.overview.expenses[0].values.formulas["2026-03-10"], D.overview.incomes[0].values["2026-02-27"], store.commits.length], [1, 80000, "=40000*2", 310000, 1]);
    });
    it("写すものが無ければ確定しない", () => { const { s, store } = with2(); eq([s.copyPrevMonth("2026-06"), store.commits], [0, []]); });
  });
});

describe("明細の取り込み（importTransactions）", () => {
  it("もう入っている明細は取り込まず、新しい明細に ID・残高・メモを付けて足す", () => {
    const { s, D, store } = setup({ transactions: [{ id: "t0", ...tx("2026-11-01", 1200, "SUPER MARKET") }] });
    const r = s.importTransactions([tx("2026-11-01", 1200, "super  market"), { date: "2026-11-02", amount: 500, deposit: 0, description: "コンビニ", label: "食費" }]);
    const added = D.transactions.at(-1);
    eq([r.add.length, r.merged, D.transactions.length, added.id.startsWith("tx"), added.balance, added.memo, added.label, store.commits.length], [1, 0, 2, true, null, "", "食費", 1]);
  });
  it("振替として取り込む明細の相手側がもう入っていれば、足さずにそちらを振替にする", () => {
    const { s, D } = setup({ transactions: [{ id: "t0", date: "2026-11-05", amount: 0, deposit: 30000, description: "振込", asset: "as1", label: "", memo: "" }] });
    const r = s.importTransactions([{ date: "2026-11-04", amount: 30000, deposit: 0, description: "ATM", asset: "as2", transfer: "as1" }]);
    eq([r.add.length, r.merged, D.transactions.length, D.transactions[0].transfer], [0, 1, 1, "as2"]);
  });
  it("振替の相手側とみなすのは 1 件だけ。同じ額のほかの入金は取り込む", () => {
    const { s, D } = setup({ transactions: [{ id: "t0", ...tx("2026-05-01", 50000, "振込", { asset: "as1", transfer: "as2" }) }] });
    const p = (date, description) => ({ date, amount: 0, deposit: 50000, description, asset: "as2" }), list = [p("2026-05-03", "フリマ売上"), p("2026-05-01", "振込 本人")];
    eq([s.importDuplicates(list).size, s.importTransactions(list).add.map(t => t.description), D.transactions.length], [1, ["フリマ売上"], 2]);
  });
  it("何も足さなくても確定する（取り込みの結果を画面に出すため）", () => { const { s, store } = setup(); s.importTransactions([]); eq(store.commits.length, 1); });
});

describe("明細", () => {
  it("明細を 1 件足す", () => { const { s, D } = setup(); s.addTransaction({ date: "2026-11-03", amount: 800, description: "本" }); eq([D.transactions.length, D.transactions[0].description, D.transactions[0].id.startsWith("tx")], [1, "本", true]); });
  it("同じ明細がもうあるか", () => { const { s } = setup({ transactions: [tx("2026-11-01", 100, "A")] }); eq([s.isDuplicate(tx("2026-11-01", 100, "a")), s.isDuplicate(tx("2026-11-01", 101, "A"))], [true, false]); });
  it("取り込む明細のうちラベルの無いものに、過去の明細からラベルを推測して付ける", () => {
    const { s } = setup({ transactions: [tx("2026-10-01", 100, "SUPER", { label: "食費" })] });
    eq(s.withGuessedLabels([tx("2026-11-01", 200, "super"), tx("2026-11-02", 300, "super", { label: "日用品" })]).map(p => p.label), ["食費", "日用品"]);
  });
  it("貼り付けの読み取り（infrastructure）は持たない。読んだ明細に推測を付けるのは withGuessedLabels", () => {
    const { s } = setup(); eq("parsePasted" in s, false);
  });
  it("続けて同じ明細を除く", () => { const { s } = setup(); eq(s.dropAdjacentDuplicates([tx("2026-11-01", 1, "A"), tx("2026-11-01", 1, "A")]).dropped.length, 1); });
  it("ラベルを付けると、同じ内容でラベルの無い明細にも付け、付けた件数を返す", () => {
    const { s, D } = setup({ transactions: [tx("2026-11-01", 100, "SUPER"), tx("2026-11-02", 200, "SUPER"), tx("2026-11-03", 300, "SUPER", { label: "日用品" })] });
    eq([s.setTransactionLabel(0, "食費"), D.transactions.map(t => t.label)], [1, ["食費", "食費", "日用品"]]);
  });
  it("ラベルの無い明細に推測したラベルを付ける。付けるものが無ければ確定しない", () => {
    const { s, D, store } = setup({ transactions: [tx("2026-10-01", 100, "SUPER", { label: "食費" }), tx("2026-11-01", 200, "SUPER")] });
    eq([s.autoLabelTransactions(), D.transactions[1].label, s.autoLabelTransactions(), store.commits.length], [1, "食費", 0, 1]);
  });
  it("明細を消す", () => { const { s, D } = setup({ transactions: [tx("2026-11-01", 1, "A"), tx("2026-11-02", 2, "B")] }); s.removeTransaction(0); eq(D.transactions.map(t => t.description), ["B"]); });
  describe("二重に入っている明細", () => {
    it("二重の組を見つける（前に入れたほうを残す）", () => {
      const { s, D } = setup({ transactions: [tx("2026-11-01", 100, "A"), tx("2026-11-01", 100, "A")] });
      const [p] = s.findDuplicateTransactions(); eq([p.keep === D.transactions[0], p.drop === D.transactions[1]], [true, true]);
    });
    it("消すほうのラベル・メモ・資産を、残すほうに無ければ引き継ぐ", () => {
      const { s, D } = setup({ transactions: [tx("2026-11-01", 100, "A", { label: "", memo: "" }), tx("2026-11-01", 100, "A", { label: "食費", memo: "おやつ", asset: "as1", transfer: "as2" })] });
      s.removeDuplicateTransactions(s.findDuplicateTransactions());
      eq(D.transactions.map(t => [t.label, t.memo, t.asset, t.transfer]), [["食費", "おやつ", "as1", "as2"]]);
    });
    it("同じ資産で、消すほうだけが振替なら、振替を引き継ぐ。違う資産の振替は引き継がない", () => {
      const run = asset => { const { s, D } = setup({ transactions: [tx("2026-11-01", 100, "A", { asset: "as1" }), tx("2026-11-01", 100, "A", { asset, transfer: "as2" })] }); s.removeDuplicateTransactions([{ keep: D.transactions[0], drop: D.transactions[1] }]); return D.transactions.map(t => t.transfer); };
      eq([run("as1"), run("as3")], [["as2"], [undefined]]);
    });
    it("残すほうにラベル・メモがあれば、そのまま", () => {
      const { s, D } = setup({ transactions: [tx("2026-11-01", 100, "A", { label: "日用品", memo: "x" }), tx("2026-11-01", 100, "A", { label: "食費", memo: "y" })] });
      s.removeDuplicateTransactions(s.findDuplicateTransactions());
      eq(D.transactions.map(t => [t.label, t.memo]), [["日用品", "x"]]);
    });
  });
});

describe("資産と振替", () => {
  it("資産を足す（名前・種類を渡せば入れる。資産が無い家計簿でも足せる）", () => {
    const { s, D } = setup({ assets: undefined });
    s.addAsset("2026-11-01"); s.addAsset("2026-11-01", "楽天カード", "card");
    eq(D.assets.map(a => [a.name, a.asOf, a.kind, a.id.startsWith("as")]), [["新しい資産", "2026-11-01", undefined, true], ["楽天カード", "2026-11-01", "card", true]]);
  });
  describe("消せるか（assetLock）・消す（removeAsset）", () => {
    const three = (o = {}) => setup({ assets: [{ id: "as1", name: "財布", kind: "cash" }, { id: "as2", name: "みずほ", kind: "bank" }, { id: "as3", name: "ゆうちょ", kind: "bank" }], ...o });
    it("最後の現金・銀行口座は消せない", () => { const { s } = three(); eq([s.assetLock(0), s.assetLock(1)], ["現金と銀行口座は、1 件ずつ必ず要ります", ""]); });
    it("明細や収支の項目で使っている資産は、使っている数を返して消さない", () => {
      const { s, D } = three({ transactions: [tx("2026-11-01", 1, "A", { asset: "as3" }), tx("2026-11-02", 1, "B", { asset: "as2", transfer: "as3" })],
        overview: { year: 2026, incomes: [{ id: "in1", name: "給与", asset: "as3", values: {} }], expenses: [] } });
      eq(s.assetLock(2), "明細 2 件と収支の項目 1 個で使っています");
      s.removeAsset(2); eq(D.assets.length, 3);
    });
    it("使っていなければ消す", () => { const { s, D, store } = three(); s.removeAsset(2); eq([D.assets.map(a => a.id), store.commits.length], [["as1", "as2"], 1]); });
  });
  describe("種類を変える（setAssetKind）", () => {
    it("最後の現金・銀行口座と一番上の固定は変えない", () => {
      const { s, D, store } = setup({ assets: [{ id: "as1", name: "財布", kind: "cash" }, { id: "as2", name: "みずほ", kind: "bank" }, { id: "as3", name: "ゆうちょ", kind: "bank" }] });
      eq([s.setAssetKind(0, "card"), s.setAssetKind(1, "card"), D.assets[0].kind, D.assets[1].kind, store.commits], [false, false, "cash", "bank", []]);
    });
    it("2 つ目の銀行口座や、ほかの種類なら変えられる", () => {
      const { s, D } = setup({ assets: [{ id: "as1", name: "財布", kind: "cash" }, { id: "as2", name: "みずほ", kind: "bank" }, { id: "as3", name: "ゆうちょ", kind: "bank" }, { id: "as4", name: "X", kind: "other" }] });
      eq([s.setAssetKind(2, "saving"), s.setAssetKind(3, "emoney"), D.assets[2].kind, D.assets[3].kind], [true, true, "saving", "emoney"]);
    });
  });
  it("収支の項目の資産を決める（空なら消す。前の文字の口座は空にする）", () => {
    const { s, D } = setup(); const r = D.overview.incomes[0]; r.account = "みずほ";
    s.setRowAsset(r, "as2"); const a = [r.asset, r.account]; s.setRowAsset(r, ""); eq([a, "asset" in r], [["as2", ""], false]);
  });
  it("明細の資産を決める（空なら消す）", () => { const { s, D } = setup({ transactions: [tx("2026-11-01", 1, "A")] }); s.setTransactionAsset(0, "as1"); const a = D.transactions[0].asset; s.setTransactionAsset(0, ""); eq([a, "asset" in D.transactions[0]], ["as1", false]); });
  it("振替にすると、もう入っていた相手側の明細を見つけて消せる。空なら、ふつうの明細に戻す", () => {
    const { s, D } = setup({ transactions: [tx("2026-11-04", 30000, "ATM", { asset: "as2" }), { ...tx("2026-11-04", 0, "入金", { asset: "as1" }), deposit: 30000 }] });
    const leg = s.findOtherLeg(0, "as1"); ok(leg === D.transactions[1], "相手側が見つからない");
    s.setTransfer(0, "as1", leg); const after = [D.transactions.length, D.transactions[0].transfer];
    s.setTransfer(0, ""); eq([after, "transfer" in D.transactions[0]], [[1, "as1"], false]);
  });
  it("振替にするとき、もう無い明細を相手側として渡されても、ほかの明細は消さない", () => {
    const { s, D } = setup({ transactions: [tx("2026-11-04", 30000, "ATM"), tx("2026-11-05", 100, "B")] });
    s.setTransfer(0, "as1", { id: "gone" });
    eq([D.transactions.length, D.transactions[0].transfer], [2, "as1"]);
  });
});

describe("初期設定", () => {
  it("基準日の無い資産に基準日を入れる（自動の変更）。入れるものが無ければ確定しない", () => {
    const { s, D, store } = setup({ assets: [{ id: "a", name: "財布" }, { id: "b", name: "みずほ", asOf: "2025-01-01" }] });
    s.initSetup("2026-11-01"); s.initSetup("2026-12-01");
    eq([D.assets.map(a => a.asOf), store.commits], [["2026-11-01", "2025-01-01"], ["auto"]]);
  });
  it("名前から決まる種類を書いておく（自動の変更）", () => {
    const { s, D, store } = setup({ assets: [{ id: "a", name: "財布" }, { id: "b", name: "なにか" }, { id: "c", name: "みずほ銀行", kind: "cash" }] });
    s.fixAssetKinds(); eq([D.assets.map(a => a.kind), store.commits], [["cash", undefined, "cash"], ["auto"]]);
  });
  it("前の名前「計上済」を「振替」にそろえる（変わらなければ確定しない）", () => {
    const { s, D, store } = setup({ labels: ["食費", "計上済"], transactions: [tx("2026-11-01", 1, "A", { label: "計上済" })] });
    s.renameAlreadyCounted(); s.renameAlreadyCounted();
    eq([D.labels, D.transactions[0].label, store.commits], [["食費", "振替"], "振替", ["auto"]]);
  });
  it("初期設定を終えると印を消す。もう終わっていれば何もしない", () => {
    const { s, D, store } = setup({ setup: { step: 3 } });
    s.finishSetup(); s.finishSetup(); eq(["setup" in D, store.commits], [false, ["edit"]]);
  });
  describe("ラベル", () => {
    it("ラベルを足すと「振替」の前に入る。空・同じ名前は足さない", () => {
      const { s, D } = setup();
      eq([s.addLabel(" 趣味 "), s.addLabel("食費"), s.addLabel("  "), D.labels], [true, false, false, ["食費", "日用品", "趣味", "振替"]]);
    });
    it("「振替」が無ければ最後に足す", () => { const { s, D } = setup({ labels: ["食費"] }); s.addLabel("趣味"); eq(D.labels, ["食費", "趣味"]); });
    it("明細で使っているラベルは消さずに、使っている件数を返す", () => {
      const { s, D, store } = setup({ transactions: [tx("2026-11-01", 1, "A", { label: "食費" }), tx("2026-11-02", 1, "B", { label: "食費" })] });
      eq([s.removeLabel("食費"), s.removeLabel("日用品"), D.labels, store.commits.length], [2, 0, ["食費", "振替"], 1]);
    });
    it("ラベルの一覧を入れ替える", () => { const { s, D } = setup(); s.setLabels(["a"]); eq(D.labels, ["a"]); });
  });
});

describe("予算", () => {
  it("予算の項目を並べ替える（動かなければ保存しない）", () => {
    const { s, D, store } = setup({ budget: { pattern: "normal", items: [{ name: "食費" }, { name: "日用品" }, { name: "交際費" }] } });
    s.moveBudgetItem(0, 2); s.moveBudgetItem(1, 1); s.moveBudgetItem(-1, 0);
    eq([D.budget.items.map(i => i.name), store.commits], [["日用品", "交際費", "食費"], ["edit"]]);
  });
  it("予算の項目を足す・消す・パターンを変える", () => {
    const { s, D } = setup(); s.addBudgetItem(); s.addBudgetItem(); s.removeBudgetItem(0); s.setBudgetPattern("saving");
    eq([D.budget.items.length, D.budget.items[0].name, D.budget.pattern], [1, "新しい項目", "saving"]);
  });
  it("項目が空なら全国平均の予算を入れる。もう項目があれば入れない", () => {
    const { s, D, store } = setup(); s.fillAverageBudget(); const n = D.budget.items.length; s.fillAverageBudget();
    eq([n > 0, D.budget.items.length === n, store.commits.length, D.budget.items.every(i => i.id.startsWith("bg"))], [true, true, 1, true]);
  });
  it("新しい空の家計簿（useAverage）なら、最初の 1 回だけ全国平均を入れる（自動の変更）", () => {
    const { s, D, store } = setup({ budget: { pattern: "normal", items: [], useAverage: true } });
    s.initBudget(); const n = D.budget.items.length; s.initBudget();
    eq([n > 0, "useAverage" in D.budget, D.budget.items.length === n, store.commits], [true, false, true, ["auto"]]);
  });
  it("節約・超節約の額を自動計算に戻す", () => { const { s, D } = setup({ budget: { pattern: "normal", items: [{ name: "a", normal: 100, saving: 50, super: 30 }] } }); s.resetBudgetDerived(); eq(D.budget.items[0], { name: "a", normal: 100 }); });
});

describe("給与", () => {
  it("次の月の給与の見込みを足し、その年を返す", () => {
    const { s, D } = setup({ salary: { settings: {}, rows: [{ id: "a", ym: "2026-12", kind: "給与", gross: 300000 }] } });
    eq([s.addSalaryMonth(2026), D.salary.rows.at(-1).ym, D.salary.rows.at(-1).gross], [2027, "2027-01", 300000]);
  });
  it("賞与の行を足す（その年の 12 月）", () => { const { s, D } = setup(); s.addBonus(2026); eq([D.salary.rows[0].ym, D.salary.rows[0].kind], ["2026-12", "賞与"]); });
  it("行をコピーして翌月の行を足す。翌月に同じ種別の行があれば足さずに null", () => {
    const { s, D, store } = setup({ salary: { settings: {}, rows: [{ id: "a", ym: "2026-11", kind: "給与", gross: 300000, health: 15000, note: "実績" }] } });
    const r = s.copyPayslip(0);
    eq([r.ym, r.gross, "health" in r, r.note, D.salary.rows.length, s.copyPayslip(0), store.commits.length], ["2026-12", 300000, false, "見込み", 2, null, 1]);
  });
  it("種別を変える・行を消す", () => { const { s, D } = setup({ salary: { settings: {}, rows: [{ id: "a", ym: "2026-11", kind: "給与" }, { id: "b", ym: "2026-12", kind: "給与" }] } }); s.setPayslipKind(1, "賞与"); s.removePayslip(0); eq(D.salary.rows.map(r => [r.id, r.kind]), [["b", "賞与"]]); });
  describe("実績と手取りの反映（給与・税金の架空データ fixtures/fixture.json）", () => {
    const real = () => setup({ ...fixture("fixture.json"), overview: { year: 2026, incomes: [], expenses: [] } });
    it("実績として確定すると、計算した控除の額を行に入れる。消すと自動計算に戻る", () => {
      const { s, D } = real(); s.confirmPayslip(0); const r = D.salary.rows[0], got = [r.note, typeof r.health, typeof r.incomeTax];
      s.clearPayslip(0); eq([got, r.note, "health" in r], [["実績", "number", "number"], "見込み", false]);
    });
    it("手取りを収支概要へ反映する計画を立て、反映すると収入の行に入る", () => {
      const { s, D } = real(); const plan = s.planNetPayReflection();
      ok(plan.length > 0, "反映するものが無い");
      s.applyNetPayReflection(plan);
      eq(s.planNetPayReflection(), []);
      ok(plan.every(([n, d, v]) => D.overview.incomes.find(r => r.name === n).values[d] === v), "収入の行に入っていない");
    });
  });
});

describe("税金", () => {
  it("源泉徴収票から読んだ値を入れる。空の値は入力を消す", () => {
    const { s, D } = setup({ tax: { years: { 2026: { a: 1, b: 2 } }, resident: [] } });
    s.applySlip(2026, { a: 10, b: "" }); s.applySlip(2025, { c: 3 });
    eq(D.tax.years, { 2025: { c: 3 }, 2026: { a: 10 } });
  });
  it("住民税の設定を、その年度から足す", () => { const { s, D } = setup({ tax: { years: {}, resident: [{ from: 2024, cityRate: 6 }] } }); s.addResidentSetting(2026); eq(D.tax.resident, [{ from: 2024, cityRate: 6 }, { from: 2026, cityRate: 6 }]); });
  it("指定都市の切り替え・手で直せるようにすると、自動更新の対象から外す", () => {
    const { s, D } = setup({ tax: { years: {}, resident: [{ from: 2024, auto: true }, { from: 2026, auto: true }] } });
    s.setDesignated(0, true); s.unlockResident(1);
    eq(D.tax.resident, [{ from: 2024, auto: false, designated: true }, { from: 2026, auto: false }]);
  });
  describe("自治体を選ぶ（applyMunicipality）", () => {
    it("市区町村まで選ぶと、その自治体の税率・均等割を入れる（適用年度はそのまま）", () => {
      const { s, D } = setup({ tax: { years: {}, resident: [{ from: 2026 }] } });
      eq([s.applyMunicipality(0, "東京都", " 新宿区 ", 2026), D.tax.resident[0]], [true, { from: 2026, ...municipalityPreset("東京都", "新宿区", 2026), auto: true }]);
    });
    it("引っ越しなら、その年度からの設定を足す（前の年度は変えない）", () => {
      const old = { from: 2024, ...municipalityPreset("大阪府", "大阪市", 2024), auto: true }, { s, D } = setup({ tax: { years: {}, resident: [{ ...old }] } });
      s.applyMunicipality(0, "神奈川県", "", 2027, true); s.applyMunicipality(1, "神奈川県", "横浜市", 2027);
      eq(D.tax.resident, [old, { from: 2027, ...municipalityPreset("神奈川県", "横浜市", 2027), auto: true }]);
    });
    it("選び間違いを直すときは、行を足さずに書き換える", () => { const { s, D } = setup(); s.applyMunicipality(0, "大阪府", "大阪市", 2027); s.applyMunicipality(0, "大阪府", "堺市", 2027); eq(D.tax.resident.map(r => [r.from, r.city]), [[2024, "堺市"]]); });
    it("まだ自治体を選んでいない設定・同じ自治体の選び直しは、行を足さない", () => {
      const { s, D } = setup(); s.applyMunicipality(0, "大阪府", "大阪市", 2027); s.applyMunicipality(0, "大阪府", "大阪市", 2027); eq(D.tax.resident.map(r => [r.from, r.city]), [[2024, "大阪市"]]);
    });
    it("都道府県だけなら税率は変えず、自動更新の対象にしない", () => {
      const { s, D } = setup({ tax: { years: {}, resident: [{ from: 2026, cityRate: 6, auto: true }] } });
      eq([s.applyMunicipality(0, "東京都", "", 2026), D.tax.resident[0]], [false, { from: 2026, cityRate: 6, auto: false, pref: "東京都", city: "" }]);
    });
  });
  it("取り直した税率を反映する。変わらなければ確定しない", () => {
    const { s, D, store } = setup({ tax: { years: {}, resident: [{ from: 2026, auto: true, pref: "東京都", city: "新宿区" }] } });
    eq([s.syncResidentRates(2026), D.tax.resident[0].cityRate === municipalityPreset("東京都", "新宿区", 2026).cityRate, s.syncResidentRates(2026), store.commits], [true, true, false, ["auto"]]);
  });
});

await done();
