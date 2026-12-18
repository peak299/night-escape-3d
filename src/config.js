// ワールドとゲームの定数
// 町の形（道路・街区・地区・ロータリー・塔の位置）は src/world/map.js にまとめてある（2026-12-18 に碁盤の目の無限の町から作り直した）

export const LAYER_GLOW = 1; // 濡れた路面に映り込む発光物のレイヤー

export const PLAYER_PARAMS = {
  maxSpeed: 60,
  nitroSpeed: 82,
  accel: 17,
  nitroAccel: 1.8,
  // プレイヤーの曲がり方・グリップ・ドリフトの数値は src/vehicles/arcadeBody.js の先頭（ARCADE）にまとめてあります。
  // ゲーム中に T キーで開く「操作の調整パネル」からも変えられます。
};

export const POLICE_BASE = {
  maxSpeed: 50,
  accel: 15,
  gripLimit: 22, // 警察の物理は src/vehicles/carBody.js（タイヤの計算をする版）。無理に追うと曲がり角で外へふくらむので、交差点で振り切れる。大きくすると警察が手ごわくなる
  driftGripLimit: 18, // 警察がすべったときの横の踏ん張り（プレイヤーは 36）。強くすると、警察が高速の曲がり角をドリフトで速く抜けて手ごわくなる
  steerRate: 5, // AI はハンドルを素早く切る
  mass: 1.15,
};

export const GAME = {
  maxHealth: 100,
  nitroMax: 100,
  nitroUse: 26, // /s
  nitroRegen: 3.5, // /s
  nearMissBonus: 200,
  nearMissNitro: 14,
  bustTime: 3.0,
};
