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
  grip: 7.5,
  slideGrip: 3.0,
};

export const POLICE_BASE = {
  maxSpeed: 50,
  accel: 15,
  grip: 9,
  slideGrip: 4.5,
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
