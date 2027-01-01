// 銀行・カードの Web 画面からコピーした明細のテキストの読み取り（infrastructure/pasteText.js）:  node tests/infrastructure/pasteText.test.mjs
import { spec } from "../lib/spec.mjs";
import { parsePastedText } from "../../public/infrastructure/pasteText.js";

const { describe, it, eq, done } = spec("infrastructure/pasteText");

describe("貼り付けの読み取り", () => {
  it("貼り付け（出金・入金・残高）", () => eq(parsePastedText("2026/11/23\t5599\t\tPAYPAY\t7552\n見出し\t\n2026/11/24\t\t1,000\tATM\t8552"),
    [{ date: "2026-11-23", amount: 5599, deposit: 0, description: "PAYPAY", balance: 7552 },
     { date: "2026-11-24", amount: 0, deposit: 1000, description: "ATM", balance: 8552 }]));
  it("貼り付け カードの見出しつき", () => eq(parsePastedText("ご利用日\tご利用先\tご利用金額\n2026/11/08\tｶﾌｪ\t480\n2026/11/09\tｶﾌｪ ﾍﾝｷﾝ\t-480\n").map(x => [x.date, x.amount, x.deposit, x.description]),
    [["2026-11-08", 480, 0, "ｶﾌｪ"], ["2026-11-09", 0, 480, "ｶﾌｪ ﾍﾝｷﾝ"]]));
  it("日付のある行が 1 つも無ければ空の配列", () => eq(parsePastedText("見出し\t内容\n合計\t100"), []));
  it("空の貼り付けは空の配列", () => eq(parsePastedText(""), []));
  it("タブが無ければカンマ区切りとして読む", () => eq(parsePastedText("2026/11/23,5599,,PAYPAY,7552").map(x => [x.date, x.amount, x.description]), [["2026-11-23", 5599, "PAYPAY"]]));
  it("途中の合計の行は飛ばす", () => eq(parsePastedText("2026/11/01\t100\t\tA\t900\n合計\t100\t\t\t\n2026/11/02\t200\t\tB\t700").map(x => x.description), ["A", "B"]));
});

await done();
