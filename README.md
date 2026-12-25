# 家計簿（ローカル版）

Google スプレッドシートの家計簿をもとにしたローカルアプリ。Python 3 標準ライブラリだけで動き、外部への通信は、再取り込み時の Google からの CSV の取得と、年 1 回の国税庁・総務省からの税率の取得だけ（家計簿のデータや選んだ自治体は送らない）。

## 準備
1. `config.example.json` を `config.json` に写し、`sheetId`（スプレッドシートの URL の `/d/` と `/edit` の間）、住民税の自治体設定（`resident`）、社会保険の料率（`salarySettings`）を書く
2. `python3 import_sheet.py --fetch` でシートを取り込み、`data.json` を作る

`config.json`・`data.json`・`backups/`・`seed/*.csv` は個人の情報なので git に入れない（`.gitignore`）。

## 起動
- `start.command` をダブルクリック、または `python3 server.py` → http://127.0.0.1:8765
- 空の家計簿で始める: `python3 server.py 8766 --data sandbox`。収支の項目（給与・家賃・食費など）が最初から入っている（金額は空。画面で名前の変更・追加・削除ができる）

## 画面
| タブ | 元のシート | できること |
|---|---|---|
| 収支概要 | 収支概要 | 27日・10日の支払日ごとの収入/支出を直接編集。月の収支差（27日＋翌10日）をグラフ表示 |
| 明細 | 11月の明細 | 明細の追加・編集・削除、ラベル別集計、½ボタンで割り勘、銀行・カードの CSV ファイル取り込み（文字コード・見出し・列を自動判定、画面で選び直せる）と貼り付け取り込み（どちらも重複スキップ・ラベル自動推測） |
| 予算 | 予算表 | 通常/節約/超節約の3パターン、明細ラベルと紐づけて月の実績と比較 |
| 固定・光熱費 | 固定・光熱費 | 月別の固定費、折半/全額の負担区分、返金、残高の推移 |
| 給与 | 給与・給与計算(未来予測) | 給与明細（実績＋見込み）。空欄の控除は標準報酬月額表・源泉徴収税額表・料率から自動計算。手取りを収支概要へ反映 |
| 税金 | 税金計算 | 年別の所得税・年末調整・翌年度の住民税（月額）・ふるさと納税の上限目安。自治体を選ぶと税率が入る（手でも直せる） |

## データ
- `data.json` に保存（自動保存）。保存のたびに直前の版を `backups/` に残す（30件）
- 年末のバックアップ: 12月31日に、その 1 年分を `backups/yearly/kakeibo-<年>.json` に残す（古くなっても消さない）。31日の間は保存のたびに書き直す。31日にアプリを開かなければ、次に開いたときに前の年の分を作る。給与・税金は計算に要るので前の年までの分も入る。見るときは、空のフォルダに `data.json` という名前で写して `python3 server.py 8766 --data <フォルダ>`
- 税率の取得: 起動中に、前に取ってから 1 年たっていれば取り直して `deduction_rates.json` に書く。税金タブで自治体を選んだときも、今年の分がまだなら取る。`--no-fetch` で止められる
  - 取るもの: 所得税の税率表・基礎控除・給与所得控除の最低額・生命保険料/地震保険料/障害者/配偶者/扶養などの控除（国税庁）、住民税の標準税率・均等割・森林環境税（総務省）
  - 取れないもの: 自治体独自の上乗せ（県の森林税・横浜みどり税など）の額。国がまとめた機械で読める資料が無いので `public/domain/tax/municipalityData.js` の値（2026年度時点）を標準税率に足す。課税期間が過ぎた自治体は画面で知らせる
  - 取った税率が変わったら、自治体を選んで入れた設定に今年度からの行を足す（手で直した設定は変えない）
- スプレッドシートから全部取り込み直す: `python3 import_sheet.py --fetch`（今の data.json は data.backup-*.json に退避）
- 今のデータを残して、無いセクションだけ足す: `python3 import_sheet.py --add-missing`
- 給与・税金の計算は `public/domain/payroll/` と `public/domain/tax/`（令和8年分の基礎控除 104万/67万/62万、給与所得控除の最低 74万 を反映）
- シートに無い国税庁の表は `seed/` に JSON で置いている: `源泉徴収税額表(R9).json`（2027年1月の支払分からの月額表）、`賞与の算出率表.json`（令和8年分・令和9年分）。空の家計簿では `標準報酬月額表.json`・`源泉徴収税額表(R8).json` も使う。取り込み時に `ref` に入る

## コードの構成（ドメイン駆動設計のレイヤー）
画面は `public/` の ES モジュールをビルドなしでそのまま読み込む。依存の向きは 画面 → アプリケーション → ドメイン、インフラ → ドメイン（ドメインは何にも依存しない）。

```
public/
  domain/                 ドメイン層: 家計と給与・税金のルール（純粋な関数とデータ。DOM・通信を知らない）
    shared/               端数処理（rounding）・年月と支払日（calendar）
    ledger/               家計: 明細（transaction）・収支概要（cashflow）・予算（budget）・固定費の折半と残高（sharedCost）
    payroll/              給与: 社会保険（socialInsurance）・源泉徴収（withholding）・給与明細（payslip）
                          ・年間の計算（payrollYear）・手取りの収支概要への反映（netPayReflection）
    tax/                  税金: 所得税（incomeTax）・住民税（residentTax）・年税額と住民税・ふるさと納税（annualTax）
  application/            アプリケーション層: ユースケース（services）・データの保持と自動保存（store）・入力セルの書き込み（editing）
  infrastructure/         インフラ層: サーバとの読み書き（httpRepository）・CSV（bankCsv）と貼り付け（pasteText）の読み取り
  ui/                     画面: 起動とタブ（main）・各タブ（views/）・取り込みのダイアログ（dialogs/）・表示の書式とセル
server.py                 HTTP の受け口（/api/data の GET・PUT、/api/reimport）
data_repository.py        data.json の読み書きとバックアップ（年末の 1 年分も）
deduction_fetch.py        税率・控除の金額の取得（国税庁・総務省）
import_sheet.py           スプレッドシート → data.json の変換（外の形式を家計簿の形にする腐敗防止層）
```

## 計算のテスト
- `node tests/calc.test.js`: 架空のデータ（`tests/fixture.json`）で規則どおりか確かめる（給与所得控除・基礎控除・生命保険料控除・所得税・源泉徴収（令和8年分・令和9年分の月額表、賞与の算出率の表）・社会保険・定時決定・住民税・ふるさと納税の上限）
- `node tests/ledger.test.js`: 家計のルール（明細の重複・ラベルの推測・月の収支差・予算と実績・固定費の残高・手取りの反映・貼り付けの読み取り）
- `node tests/csv.test.js`: 明細 CSV の読み取り（引用符・前置きの行・見出し・± の金額列・返品・Shift_JIS）
- `python3 tests/deduction_fetch_test.py`: 税率・控除の金額の読み取りと取り直す時期（通信はしない）
- `python3 tests/yearly_backup_test.py`: 年末のバックアップと空の家計簿
- `node tests/e2e.test.mjs`: 画面の E2E テスト。使い捨てのデータでサーバを立て、ヘッドレスの Chrome で実際に操作する（収支の年月の選択・金額欄の計算・明細のラベルの反映と自動振り分け・二重の明細・CSV の取り込み・障害者控除）。Node 22 以上と Chrome が要る。いつもの `data.json` には触れない
- `node tests/local.test.js`: 自分の `data.json` と実際の給与明細で照合する（git には入れない）
