// 夜空・遠景スカイライン・環境マップ・ライティング
import * as THREE from 'three';
import { makeSkylineTexture } from './textures.js';
import { makeMoonTexture } from './detailTextures.js';

export const FOG_COLOR = new THREE.Color(0x150c22);
const MOON_POS = new THREE.Vector3(-380, 420, -560);
const MOON_DIR = MOON_POS.clone().normalize();

export function createSky() {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uHorizon: { value: FOG_COLOR.clone() }, uTime: { value: 0 }, uMoonDir: { value: MOON_DIR.clone() } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 uHorizon; uniform float uTime; uniform vec3 uMoonDir;
      float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
        return mix(mix(h2(i), h2(i+vec2(1,0)), u.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), u.x), u.y); }
      float fbm(vec2 p){ float a = 0.5, v = 0.0; for (int i = 0; i < 5; i++){ v += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return v; }
      void main(){
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 zenith = vec3(0.004, 0.006, 0.022);
        vec3 col = mix(uHorizon * 1.25, zenith, pow(clamp(h*1.6,0.0,1.0), 0.55));
        // 街明かりで地平線付近が赤紫に光る
        col += vec3(0.32, 0.08, 0.22) * exp(-max(h,0.0)*9.0) * 0.55;
        col += vec3(0.05, 0.12, 0.2) * exp(-max(h,0.0)*4.0) * 0.25;
        // 星
        vec3 d = vDir * 260.0;
        vec3 cell = floor(d);
        float s = hash(cell);
        float star = step(0.9965, s) * smoothstep(0.08, 0.35, h);
        float tw = 0.6 + 0.4*sin(uTime*2.0 + s*90.0);
        // 薄い雲：空を平面に投影したノイズ。下（街）からの明かりで赤紫に、月の近くは白っぽく照らされる
        vec2 cuv = vDir.xz / (max(vDir.y, 0.0) + 0.18) * 1.4 + vec2(uTime * 0.004, uTime * 0.0015);
        float cl = smoothstep(0.48, 0.82, fbm(cuv)) * smoothstep(0.02, 0.16, h) * (1.0 - smoothstep(0.55, 0.95, h));
        float md = max(dot(vDir, uMoonDir), 0.0);
        vec3 cloudCol = mix(vec3(0.16, 0.06, 0.15), vec3(0.06, 0.05, 0.1), smoothstep(0.05, 0.5, h)) + vec3(0.25, 0.26, 0.3) * pow(md, 12.0);
        col += vec3(0.8,0.85,1.0) * star * tw * 0.9 * (1.0 - cl);
        col = mix(col, cloudCol, cl * 0.75);
        // 月のまわりの光（かさ）
        col += vec3(0.35, 0.38, 0.5) * (pow(md, 900.0) * 0.6 + pow(md, 60.0) * 0.12 + pow(md, 8.0) * 0.03);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), mat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  group.add(sky);

  // 月（クレーターの模様）
  const moonMat = new THREE.MeshBasicMaterial({ map: makeMoonTexture(), color: new THREE.Color(1.7, 1.7, 1.8), transparent: true, fog: false, depthWrite: false });
  const moon = new THREE.Mesh(new THREE.CircleGeometry(18, 40), moonMat);
  moon.position.copy(MOON_POS);
  moon.lookAt(0, 0, 0);
  moon.renderOrder = -9;
  group.add(moon);

  // 遠景スカイライン（カメラに追従するリング 2 枚。奥ほど薄く高く、手前ほど暗く低い）
  const ring = (radius, height, y, seed, color, rep, order) => {
    const t = makeSkylineTexture(seed);
    t.repeat.set(rep, 1);
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, height, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.4, side: THREE.BackSide, fog: false, color, depthWrite: false }),
    );
    m.position.y = y;
    m.renderOrder = order;
    group.add(m);
  };
  ring(700, 260, 110, 7, new THREE.Color(0.62, 0.58, 0.8), 3, -9);
  ring(520, 150, 55, 11, new THREE.Color(0.42, 0.38, 0.55), 4, -8);
  // 地平線の霧の帯（遠くのビルの足元を霧に溶かす）
  const hz = document.createElement('canvas'); hz.width = 4; hz.height = 128;
  const hg = hz.getContext('2d');
  const gd = hg.createLinearGradient(0, 0, 0, 128);
  gd.addColorStop(0, 'rgba(255,255,255,0)'); gd.addColorStop(0.6, 'rgba(255,255,255,0.55)'); gd.addColorStop(1, 'rgba(255,255,255,0.95)');
  hg.fillStyle = gd; hg.fillRect(0, 0, 4, 128);
  const haze = new THREE.Mesh(new THREE.CylinderGeometry(480, 480, 70, 48, 1, true),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(hz), color: FOG_COLOR.clone().multiplyScalar(1.6), transparent: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  haze.position.y = 25;
  haze.renderOrder = -7;
  group.add(haze);

  group.userData.update = (cam, t) => {
    group.position.set(cam.position.x, 0, cam.position.z);
    mat.uniforms.uTime.value = t;
  };
  return group;
}

// ネオン色のパネルを並べた小部屋を PMREM で焼き、反射用の環境マップにする
export function createEnvironment(renderer) {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x020205);
  const panel = (w, h, color, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, y * 0.5, 0);
    env.add(m);
  };
  const cols = [
    new THREE.Color(3, 0.25, 1.6), new THREE.Color(0.2, 1.6, 3), new THREE.Color(3, 1.4, 0.3),
    new THREE.Color(1.2, 0.4, 3), new THREE.Color(2.5, 2.2, 1.8),
  ];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const r = 18;
    panel(2 + (i % 3) * 2, 0.6 + (i % 4) * 0.6, cols[i % cols.length], Math.cos(a) * r, 2 + (i % 5) * 2.2, Math.sin(a) * r);
  }
  // 地面は暗く、空はわずかに紫
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.MeshBasicMaterial({ color: 0x050407 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -1;
  env.add(ground);
  const top = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.03, 0.1) }));
  top.rotation.x = Math.PI / 2; top.position.y = 25;
  env.add(top);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.02);
  pmrem.dispose();
  return rt.texture;
}

export function createLights(scene) {
  const hemi = new THREE.HemisphereLight(0x3a4a80, 0x120a18, 0.55);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8fa6ff, 0.9);
  moon.position.set(-40, 80, -30);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  const s = 70;
  Object.assign(moon.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 260 });
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.04;
  scene.add(moon);
  scene.add(moon.target);
  const offset = new THREE.Vector3(-40, 90, -30);
  return {
    hemi, moon,
    follow(x, z) {
      // シャドウのちらつきを抑えるためテクセル単位にスナップ
      const texel = (2 * s) / 2048;
      const sx = Math.round(x / texel) * texel, sz = Math.round(z / texel) * texel;
      moon.position.set(sx + offset.x, offset.y, sz + offset.z);
      moon.target.position.set(sx, 0, sz);
    },
  };
}
