// スマホか（指で触る、小さい画面）。スマホだけ、見るだけの表と行を直す画面を出す。PC は、ウィンドウを細くしても PC の画面のまま
const media = () => matchMedia("(pointer:coarse) and (max-width:600px), (pointer:coarse) and (max-height:500px)");
export const isPhone = () => media().matches;
// 端末の向きなどで変わったら知らせる
export const onPhoneChange = f => media().addEventListener("change", f);
