// パーティクル（火花・排気・タイヤスモーク・ニトロ炎）とスキッドマーク
import * as THREE from 'three';

export class ParticleSystem {
  constructor(scene, max, additive) {
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.floor = new Float32Array(max); // はね返る床の高さ（出した瞬間の floorY）
    this.floorY = 0;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('color', this.aCol);
    g.setAttribute('size', this.aSize);
    g.setAttribute('alpha', this.aAlpha);
    g.setDrawRange(0, 0);
    this.uniforms = { uScale: { value: 600 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `
        attribute float size; attribute float alpha; attribute vec3 color;
        varying vec3 vColor; varying float vAlpha; uniform float uScale;
        void main(){
          vColor = color; vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * uScale / -mv.z, 1.0, 256.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d) * vAlpha;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vColor, a);
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, grav = 0, drag = 0, alpha = 1) {
    let i = this.count;
    if (i >= this.max) i = Math.floor(Math.random() * this.max); // 満杯なら上書き
    else this.count++;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i3] = r; this.col[i3 + 1] = g; this.col[i3 + 2] = b;
    this.life[i] = life; this.maxLife[i] = life;
    this.size0[i] = s0; this.size1[i] = s1;
    this.grav[i] = grav; this.drag[i] = drag; this.alpha0[i] = alpha;
    this.floor[i] = Math.min(this.floorY, y);
  }

  update(dt) {
    let n = this.count;
    const P = this.aPos.array, C = this.aCol.array, S = this.aSize.array, A = this.aAlpha.array;
    for (let i = 0; i < n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        // 末尾と入れ替えて削除
        n--;
        if (i !== n) {
          const a = i * 3, b = n * 3;
          for (let k = 0; k < 3; k++) { this.pos[a + k] = this.pos[b + k]; this.vel[a + k] = this.vel[b + k]; this.col[a + k] = this.col[b + k]; }
          this.life[i] = this.life[n]; this.maxLife[i] = this.maxLife[n]; this.size0[i] = this.size0[n]; this.size1[i] = this.size1[n];
          this.grav[i] = this.grav[n]; this.drag[i] = this.drag[n]; this.alpha0[i] = this.alpha0[n]; this.floor[i] = this.floor[n];
          i--;
        }
        continue;
      }
      const i3 = i * 3;
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= dr; this.vel[i3 + 1] = this.vel[i3 + 1] * dr - this.grav[i] * dt; this.vel[i3 + 2] *= dr;
      this.pos[i3] += this.vel[i3] * dt; this.pos[i3 + 1] += this.vel[i3 + 1] * dt; this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      if (this.pos[i3 + 1] < this.floor[i] + 0.05) { this.pos[i3 + 1] = this.floor[i] + 0.05; this.vel[i3 + 1] *= -0.4; }
    }
    this.count = n;
    for (let i = 0; i < n; i++) {
      const t = 1 - this.life[i] / this.maxLife[i];
      const i3 = i * 3;
      P[i3] = this.pos[i3]; P[i3 + 1] = this.pos[i3 + 1]; P[i3 + 2] = this.pos[i3 + 2];
      C[i3] = this.col[i3]; C[i3 + 1] = this.col[i3 + 1]; C[i3 + 2] = this.col[i3 + 2];
      S[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      A[i] = this.alpha0[i] * (t < 0.1 ? t / 0.1 : 1 - (t - 0.1) / 0.9);
    }
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = this.aAlpha.needsUpdate = true;
    this.points.geometry.setDrawRange(0, n);
  }

  clear() { this.count = 0; this.points.geometry.setDrawRange(0, 0); }
}

// スキッドマーク：リングバッファのクアッド
export class SkidMarks {
  constructor(scene, max = 1600) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 4 * 3);
    this.alpha = new Float32Array(max * 4);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) {
      const v = i * 4;
      idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos);
    g.setAttribute('alpha', this.aAlpha);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(0.01, 0.01, 0.012, vA * 0.75); }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.last = new Map();
  }

  // id ごとに前回位置からの帯を伸ばす。intensity<=0 で途切れる
  add(id, x, z, dirX, dirZ, intensity, width = 0.26, surfY = 0) {
    if (intensity <= 0) { this.last.delete(id); return; }
    const prev = this.last.get(id);
    if (!prev) { this.last.set(id, { x, z, y: surfY, a: intensity }); return; }
    const dx = x - prev.x, dz = z - prev.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 0.25) return;
    if (d2 > 25 || Math.abs(surfY - prev.y) > 1.5) { this.last.set(id, { x, z, y: surfY, a: intensity }); return; }
    const l = Math.sqrt(d2);
    const px = (-dz / l) * width, pz = (dx / l) * width;
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const o = i * 12, y0 = prev.y + 0.025, y = surfY + 0.025;
    this.pos.set([prev.x - px, y0, prev.z - pz, prev.x + px, y0, prev.z + pz, x + px, y, z + pz, x - px, y, z - pz], o);
    const a0 = Math.min(1, prev.a), a1 = Math.min(1, intensity);
    this.alpha.set([a0, a0, a1, a1], i * 4);
    this.last.set(id, { x, z, y: surfY, a: intensity });
    this.aPos.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
  }

  clear() {
    this.alpha.fill(0);
    this.aAlpha.needsUpdate = true;
    this.last.clear();
  }
}
