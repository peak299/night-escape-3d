// 画質の切り替え（高 / 標準 / 低）。Q キーで順番に切り替わり、ブラウザに保存される。URL の ?quality=high|standard|low でも指定できる。
//   高   … 解像度 最大 1.5 倍、影 2048、映り込み、軽い SSAO（物の隙間や足元を少し暗くする）
//   標準 … 解像度 最大 1.0 倍、影 1024、映り込み（60fps 近くを目標）
//   低   … 解像度 0.75 倍、影なし、映り込みなし、表示する街区を狭く・小物を減らす
export const QUALITY = {
  high: { label: '高', pr: 1.5, shadows: true, shadowSize: 2048, reflection: true, ao: true, bloom: true },
  standard: { label: '標準', pr: 1.0, shadows: true, shadowSize: 1024, reflection: true, ao: false, bloom: true },
  low: { label: '低', pr: 0.75, shadows: false, shadowSize: 512, reflection: false, ao: false, bloom: true },
};
export const QUALITY_ORDER = ['high', 'standard', 'low'];
const KEY = 'ne3d-quality';

export function loadQuality(params) {
  const q = params.get('quality');
  if (q && QUALITY[q]) return q;
  try { const s = localStorage.getItem(KEY); if (s && QUALITY[s]) return s; } catch { /* 保存できない環境 */ }
  return 'standard';
}
export function saveQuality(level) { try { localStorage.setItem(KEY, level); } catch { /* 保存できない環境 */ } }
export function nextQuality(level) { return QUALITY_ORDER[(QUALITY_ORDER.indexOf(level) + 1) % QUALITY_ORDER.length]; }
