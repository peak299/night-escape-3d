// 画質の切り替え（高 / 標準 / 低）。Q キーで順番に切り替わり、ブラウザに保存される。URL の ?quality=high|standard|low でも指定できる。
//   reflection：路面の映り込み 2 = しっかり、1 = 簡易、0 = なし（src/world/reflection.js）。雨の本数は src/fx/rain.js
//   高   … 解像度 最大 1.5 倍、影 2048、映り込み、軽い SSAO（物の隙間や足元を少し暗くする）
//   標準 … 解像度 最大 1.0 倍、映り込み、月の影なし（内蔵 GPU でも 60fps 近くを目標。影の代わりに車や小物の足元のぼかした影は出る）
//   低   … 解像度 0.75 倍、影なし、映り込みなし、表示する街区を狭く・小物を減らす
//   最小 … 低に加えて、画面の仕上げ（ブルーム・色調整など）をすべて切る。黒画面の安全装置の最後の段
export const QUALITY = {
  high: { label: '高', pr: 1.5, shadows: true, shadowSize: 2048, reflection: 2, ao: true, bloom: true, post: true },
  standard: { label: '標準', pr: 1.0, shadows: false, shadowSize: 1024, reflection: 1, ao: false, bloom: true, post: true },
  low: { label: '低', pr: 0.75, shadows: false, shadowSize: 512, reflection: 0, ao: false, bloom: true, post: true },
  min: { label: '最小', pr: 0.75, shadows: false, shadowSize: 512, reflection: 0, ao: false, bloom: false, post: false },
};
export const QUALITY_ORDER = ['high', 'standard', 'low', 'min'];
const KEY = 'ne3d-quality';

export function loadQuality(params) {
  const q = params.get('quality');
  if (q && QUALITY[q]) return q;
  try { const s = localStorage.getItem(KEY); if (s && QUALITY[s]) return s; } catch { /* 保存できない環境 */ }
  return 'standard';
}
export function saveQuality(level) { try { localStorage.setItem(KEY, level); } catch { /* 保存できない環境 */ } }
export function nextQuality(level) { return QUALITY_ORDER[(QUALITY_ORDER.indexOf(level) + 1) % QUALITY_ORDER.length]; }
