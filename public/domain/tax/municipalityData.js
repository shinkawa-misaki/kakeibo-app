// 自治体ごとの個人住民税の上乗せ（超過課税）・独自の税率。令和8年度（2026年度）時点
// 出典: 総務省「超過課税の状況」（令和7年4月1日現在）https://www.soumu.go.jp/main_content/001073098.pdf
//       総務省「市町村民税の税率等別市町村数調（令和7年度）」と各府県・各市の公表資料
//
// PREFECTURES   flatAdd: 県の均等割への上乗せ（円）、rateAdd: 県の所得割への上乗せ（%）、
//               until: 上乗せの課税期間の最後の年度（決まっていなければ null。延長されることが多いので、過ぎたら見直す）
// DESIGNATED_CITIES  政令指定都市。cityRate・flatCity は市の所得割（%）・均等割（円）。県の側は PREFECTURES から
// OTHER_CITIES  指定都市以外で、市の所得割・均等割が標準（6%・3,000円）と違う市町村

export const PREFECTURES = [
  { name: "北海道", flatAdd: 0, rateAdd: 0, until: null },
  { name: "青森県", flatAdd: 0, rateAdd: 0, until: null },
  { name: "岩手県", flatAdd: 1000, rateAdd: 0, until: 2030 },
  { name: "宮城県", flatAdd: 1200, rateAdd: 0, until: 2030 },
  { name: "秋田県", flatAdd: 800, rateAdd: 0, until: 2027 },
  { name: "山形県", flatAdd: 1000, rateAdd: 0, until: 2026 },
  { name: "福島県", flatAdd: 1000, rateAdd: 0, until: 2030 },
  { name: "茨城県", flatAdd: 1000, rateAdd: 0, until: 2026 },
  { name: "栃木県", flatAdd: 700, rateAdd: 0, until: 2027 },
  { name: "群馬県", flatAdd: 700, rateAdd: 0, until: 2028 },
  { name: "埼玉県", flatAdd: 0, rateAdd: 0, until: null },
  { name: "千葉県", flatAdd: 0, rateAdd: 0, until: null },
  { name: "東京都", flatAdd: 0, rateAdd: 0, until: null },
  { name: "神奈川県", flatAdd: 300, rateAdd: 0.025, until: 2026 }, // 水源環境保全税
  { name: "新潟県", flatAdd: 0, rateAdd: 0, until: null },
  { name: "富山県", flatAdd: 500, rateAdd: 0, until: 2026 },
  { name: "石川県", flatAdd: 500, rateAdd: 0, until: 2026 },
  { name: "福井県", flatAdd: 0, rateAdd: 0, until: null },
  { name: "山梨県", flatAdd: 500, rateAdd: 0, until: 2026 },
  { name: "長野県", flatAdd: 500, rateAdd: 0, until: 2027 },
  { name: "岐阜県", flatAdd: 1000, rateAdd: 0, until: 2026 },
  { name: "静岡県", flatAdd: 400, rateAdd: 0, until: 2030 },
  { name: "愛知県", flatAdd: 500, rateAdd: 0, until: 2028 },
  { name: "三重県", flatAdd: 1000, rateAdd: 0, until: 2028 },
  { name: "滋賀県", flatAdd: 800, rateAdd: 0, until: null },
  { name: "京都府", flatAdd: 600, rateAdd: 0, until: 2030 },
  { name: "大阪府", flatAdd: 300, rateAdd: 0, until: 2027 },
  { name: "兵庫県", flatAdd: 800, rateAdd: 0, until: 2030 },
  { name: "奈良県", flatAdd: 500, rateAdd: 0, until: 2030 },
  { name: "和歌山県", flatAdd: 500, rateAdd: 0, until: 2026 },
  { name: "鳥取県", flatAdd: 500, rateAdd: 0, until: 2027 },
  { name: "島根県", flatAdd: 500, rateAdd: 0, until: 2029 },
  { name: "岡山県", flatAdd: 500, rateAdd: 0, until: 2028 },
  { name: "広島県", flatAdd: 500, rateAdd: 0, until: 2026 },
  { name: "山口県", flatAdd: 500, rateAdd: 0, until: 2029 },
  { name: "徳島県", flatAdd: 0, rateAdd: 0, until: null },
  { name: "香川県", flatAdd: 0, rateAdd: 0, until: null },
  { name: "愛媛県", flatAdd: 700, rateAdd: 0, until: 2029 },
  { name: "高知県", flatAdd: 500, rateAdd: 0, until: 2027 },
  { name: "福岡県", flatAdd: 500, rateAdd: 0, until: 2027 },
  { name: "佐賀県", flatAdd: 500, rateAdd: 0, until: 2027 },
  { name: "長崎県", flatAdd: 500, rateAdd: 0, until: 2026 },
  { name: "熊本県", flatAdd: 500, rateAdd: 0, until: 2029 },
  { name: "大分県", flatAdd: 500, rateAdd: 0, until: 2030 },
  { name: "宮崎県", flatAdd: 500, rateAdd: 0, until: 2030 },
  { name: "鹿児島県", flatAdd: 500, rateAdd: 0, until: 2029 },
  { name: "沖縄県", flatAdd: 0, rateAdd: 0, until: null },
];

export const DESIGNATED_CITIES = [
  { name: "札幌市", pref: "北海道", cityRate: 8, flatCity: 3000 },
  { name: "仙台市", pref: "宮城県", cityRate: 8, flatCity: 3000 },
  { name: "さいたま市", pref: "埼玉県", cityRate: 8, flatCity: 3000 },
  { name: "千葉市", pref: "千葉県", cityRate: 8, flatCity: 3000 },
  { name: "横浜市", pref: "神奈川県", cityRate: 8, flatCity: 3900, until: 2028, note: "横浜みどり税（均等割 +900）" },
  { name: "川崎市", pref: "神奈川県", cityRate: 8, flatCity: 3000 },
  { name: "相模原市", pref: "神奈川県", cityRate: 8, flatCity: 3000 },
  { name: "新潟市", pref: "新潟県", cityRate: 8, flatCity: 3000 },
  { name: "静岡市", pref: "静岡県", cityRate: 8, flatCity: 3000 },
  { name: "浜松市", pref: "静岡県", cityRate: 8, flatCity: 3000 },
  { name: "名古屋市", pref: "愛知県", cityRate: 7.7, flatCity: 2800, note: "市民税減税（5%）" },
  { name: "京都市", pref: "京都府", cityRate: 8, flatCity: 3000 },
  { name: "大阪市", pref: "大阪府", cityRate: 8, flatCity: 3000 },
  { name: "堺市", pref: "大阪府", cityRate: 8, flatCity: 3000 },
  { name: "神戸市", pref: "兵庫県", cityRate: 8, flatCity: 3400, until: 2027, note: "均等割 +400（認知症神戸モデル）" },
  { name: "岡山市", pref: "岡山県", cityRate: 8, flatCity: 3000 },
  { name: "広島市", pref: "広島県", cityRate: 8, flatCity: 3000 },
  { name: "北九州市", pref: "福岡県", cityRate: 8, flatCity: 3000 },
  { name: "福岡市", pref: "福岡県", cityRate: 8, flatCity: 3000 },
  { name: "熊本市", pref: "熊本県", cityRate: 8, flatCity: 3000 },
];

export const OTHER_CITIES = [
  { name: "豊岡市", pref: "兵庫県", cityRate: 6.1, flatCity: 3000, note: "所得割の超過課税" },
];
