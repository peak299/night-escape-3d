// ワールドとゲームの定数
export const BLOCK = 64; // 街区の周期（道路中心から道路中心まで, m）
export const ROAD = 18; // 道路幅
export const HALF_ROAD = ROAD / 2;
export const SIDEWALK = 3;
export const LOT_HALF = (BLOCK - ROAD) / 2; // 街区（歩道込み）の半幅 = 23
export const BUILD_HALF = LOT_HALF - SIDEWALK; // ビル敷地の半幅 = 20（衝突判定に使う）
export const GRID_RADIUS = 3; // プレイヤー周辺に置く街区の半径（7x7）
export const LANES = [2.25, 6.75]; // 道路中心からの車線オフセット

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
