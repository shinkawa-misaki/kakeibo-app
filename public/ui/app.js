// 画面の各部品から使う共有の入口（main.js が起動時に中身を入れる）
export const app = {
  store: null,     // application/store.js
  services: null,  // application/services.js
  render: () => {},
  setStatus: () => {},
};

// 画面の表示状態（選んでいるタブ・月・年など。データではないので保存しない）
export const viewState = { tab: "overview", txMonth: null, txFilter: "", bMonth: null, salYear: null, ovMonth: null, taxYear: null };
