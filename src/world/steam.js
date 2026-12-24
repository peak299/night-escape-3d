// マンホールから立ちのぼる蒸気（ニューヨークらしさ）。1 つの InstancedMesh に、ゆっくり上がって消える板を並べる。
// 板はシェーダーでカメラの方を向かせ、時間で上昇・拡大・フェードさせる（CPU では動かさない）。
import * as THREE from 'three';
// ふわっとした煙のテクスチャ（縁がくっきりしないよう、なだらかに消える円 + 細かいむら）
function puffTexture() {
  const S = 128;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blobs = []; for (let k = 0; k < 9; k++) blobs.push([0.3 + rnd() * 0.4, 0.3 + rnd() * 0.4, 0.12 + rnd() * 0.16]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    const d = Math.hypot(u - 0.5, v - 0.5) / 0.5;
    let a = Math.exp(-d * d * 3.2) * (1 - Math.min(1, d) ** 4);
    let m = 0; for (const [bx, by, br] of blobs) m += Math.exp(-((u - bx) ** 2 + (v - by) ** 2) / (br * br));
    a *= 0.55 + 0.45 * Math.min(1, m * 0.6);
    const i = (y * S + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = Math.round(a * 255);
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

const PUFFS = 10; // 1 か所あたりの板の数

export class Steam {
  constructor(scene, maxSources = 16) {
    this.max = maxSources;
    const geo = new THREE.InstancedBufferGeometry();
    const base = new THREE.PlaneGeometry(1, 1);
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    this.src = new Float32Array(maxSources * PUFFS * 4);
    this.attr = new THREE.InstancedBufferAttribute(this.src, 4);
    geo.setAttribute('aSrc', this.attr);
    geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: { ...THREE.UniformsLib.fog, uTime: { value: 0 }, uMap: { value: puffTexture() }, uStrength: { value: 1 } },
      vertexShader: `#include <common>
        #include <fog_pars_vertex>
        attribute vec4 aSrc; uniform float uTime; varying vec2 vUv; varying float vA;
        void main() {
          float life = fract(uTime * 0.16 + aSrc.w);
          vec3 c = aSrc.xyz + vec3(sin(aSrc.w * 40.0 + uTime * 0.7) * 0.6 * life, 0.2 + life * 7.5, cos(aSrc.w * 31.0) * 0.6 * life);
          float size = 1.6 + life * 5.5;
          vec4 mv = modelViewMatrix * vec4(c, 1.0);
          float rot = aSrc.w * 6.28 + life * 1.5;
          mv.xy += mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * position.xy * size;
          vA = smoothstep(0.0, 0.12, life) * (1.0 - life) * (1.0 - life);
          vUv = uv;
          vec4 mvPosition = mv;
          gl_Position = projectionMatrix * mv;
          #include <fog_vertex>
        }`,
      fragmentShader: `#include <common>
        #include <fog_pars_fragment>
        uniform sampler2D uMap; uniform float uStrength; varying vec2 vUv; varying float vA;
        void main() {
          float a = texture2D(uMap, vUv).a * vA * 0.5 * uStrength;
          gl_FragColor = vec4(vec3(0.62, 0.62, 0.7), a);
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    scene.add(this.mesh);
    this.enabled = true;
  }
  // sources: [{x, z}]（近い順）
  setSources(list) {
    const n = Math.min(this.max, list.length);
    for (let i = 0; i < n; i++) for (let k = 0; k < PUFFS; k++) {
      const o = (i * PUFFS + k) * 4;
      this.src[o] = list[i].x; this.src[o + 1] = 0.1 + (list[i].y || 0); this.src[o + 2] = list[i].z; this.src[o + 3] = k / PUFFS + (i * 0.37) % 1;
    }
    this.mesh.geometry.instanceCount = n * PUFFS;
    this.attr.needsUpdate = true;
  }
  setMax(n) { this.max = Math.min(n, this.src.length / (PUFFS * 4)); }
  update(t) { this.mat.uniforms.uTime.value = t; this.mesh.visible = this.enabled && this.mesh.geometry.instanceCount > 0; }
}
