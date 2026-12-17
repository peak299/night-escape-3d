// 夜空・遠景スカイライン・環境マップ・ライティング
import * as THREE from 'three';
import { makeSkylineTexture } from './textures.js';

export const FOG_COLOR = new THREE.Color(0x150c22);

export function createSky() {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uHorizon: { value: FOG_COLOR.clone() }, uTime: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 uHorizon; uniform float uTime;
      float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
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
        col += vec3(0.8,0.85,1.0) * star * tw * 0.9;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), mat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  group.add(sky);

  // 月
  const moonMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.4), fog: false });
  const moon = new THREE.Mesh(new THREE.CircleGeometry(18, 32), moonMat);
  moon.position.set(-380, 420, -560);
  moon.lookAt(0, 0, 0);
  group.add(moon);

  // 遠景スカイライン（カメラに追従するリング）
  const skyTex = makeSkylineTexture();
  skyTex.repeat.set(3, 1);
  const ring = new THREE.Mesh(
    new THREE.CylinderGeometry(700, 700, 260, 64, 1, true),
    new THREE.MeshBasicMaterial({ map: skyTex, transparent: true, alphaTest: 0.4, side: THREE.BackSide, fog: false, color: new THREE.Color(0.75, 0.7, 0.9), depthWrite: false })
  );
  ring.position.y = 110;
  ring.renderOrder = -9;
  group.add(ring);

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
