// 画面の各部品から使う共有の入口（main.js が起動時に中身を入れる）
export const app = {
  store: null,     // application/store.js
  services: null,  // application/services.js
  rates: null,     // application/deductionRates.js（国税庁から取った控除の金額）
  device: null,    // infrastructure/deviceRepository.js（インストールして使う版だけ）
  render: () => {},
  whenIdle: f => f(), // 入力の途中なら、終わるのを待ってから f を動かして描き直す
  setStatus: () => {},
};

// 画面の表示状態（選んでいるタブ・月・年など。データではないので保存しない）
// txPicked は見る月を自分で選んだか、txOwnLabel は追加の欄のラベルを自分で選んだか
export const viewState = { tab: "overview", setup: null, // setup は初期設定で開いている段（開いていなければ null）
  txMonth: null, txFilter: "", txAsset: "", txAdd: "", txDraft: {}, txPicked: false, txOwnLabel: false, bMonth: null, salYear: null, ovMonth: null, ovScroll: false, taxYear: null };
