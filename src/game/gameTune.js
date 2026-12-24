// ゲームの調整（操作の調整パネル＝T キーの下の段）：追手の強さ・スローモーション・雨
// 走りの数値（ARCADE）とは別にブラウザへ保存する（localStorage の ne3d-game-tune。初期値との差だけ）。

export const GAME_TUNE = {
  chase: 1.0, // 追手の強さ。1 が標準。0.5 でかなり楽、1.5 でかなり手ごわい（警察の速さ・台数・しつこさ・捕まりやすさ・逃げ切りに必要な時間）
  slowOn: 1, // スローモーション 1 = ON、0 = OFF
  slowScale: 0.4, // スローの間の時間の速さ（0.4 = 0.4 倍の速さ）。小さいほどゆっくり
  rainOn: 1, // 雨 1 = ON、0 = OFF（見た目だけ。滑りやすさは変わらない）
  rain: 1.0, // 雨の強さ。1 = 100%（0〜2 = 0〜200%）
};

export const GAME_TUNE_UI = [
  { key: 'chase', label: '追手の強さ', min: 0.5, max: 1.5, step: 0.05, hint: '1 が標準。大きいほど警察が速く・多く・しつこい' },
  { key: 'slowOn', label: 'スローモーション', toggle: true, hint: '危機一髪・長いドリフト・パトカーを振り切ったとき' },
  { key: 'slowScale', label: 'スローの強さ（時間の速さ）', min: 0.3, max: 0.6, step: 0.05, hint: '小さいほどゆっくり。0.4 なら 0.4 倍の速さ' },
  { key: 'rainOn', label: '雨', toggle: true, hint: '見た目だけ。車の滑りやすさは変わらない' },
  { key: 'rain', label: '雨の強さ', min: 0, max: 2, step: 0.05, percent: true, hint: '雨粒の量と、水たまりの波紋の濃さ' },
];

const KEY = 'ne3d-game-tune';

export function loadGameTune() {
  const t = { ...GAME_TUNE };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const k of Object.keys(GAME_TUNE)) if (typeof saved[k] === 'number' && isFinite(saved[k])) t[k] = saved[k];
  } catch { /* 壊れた保存データは無視 */ }
  return t;
}

export function saveGameTune(t) {
  const diff = {};
  for (const k of Object.keys(GAME_TUNE)) if (t[k] !== GAME_TUNE[k]) diff[k] = t[k];
  try { localStorage.setItem(KEY, JSON.stringify(diff)); } catch { /* 保存できない環境 */ }
}
