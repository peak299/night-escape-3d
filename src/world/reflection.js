// 濡れた路面の映り込み。
// 発光物（ネオン・街灯・車のライト）だけを鏡像カメラで低解像度テクスチャに描き、
// 路面シェーダーで画面座標から縦にぼかしながら読み出して加算する。
import * as THREE from 'three';
import { LAYER_GLOW } from '../config.js';

export class WetReflection {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: true });
    this.cam = new THREE.PerspectiveCamera();
    this.cam.matrixAutoUpdate = false;
    this.cam.matrixWorldAutoUpdate = false;
    this.cam.layers.set(LAYER_GLOW);
    this.mirror = new THREE.Matrix4().makeScale(1, -1, 1);
    this.flip = new THREE.Matrix4().makeScale(1, -1, 1);
    this.uniforms = {
      tReflect: { value: this.rt.texture },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uReflStrength: { value: 1.0 },
    };
    this.enabled = true;
  }

  setSize(w, h) {
    this.rt.setSize(Math.max(4, Math.floor(w / 2)), Math.max(4, Math.floor(h / 2)));
    this.uniforms.uResolution.value.set(w, h);
  }

  patch(material, strength = 1) {
    const uniforms = this.uniforms;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.tReflect = uniforms.tReflect;
      shader.uniforms.uResolution = uniforms.uResolution;
      shader.uniforms.uReflStrength = uniforms.uReflStrength;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D tReflect; uniform vec2 uResolution; uniform float uReflStrength;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          {
            vec2 suv = gl_FragCoord.xy / uResolution;
            suv.y = 1.0 - suv.y;
            float wet = clamp(1.0 - roughnessFactor * 1.4, 0.0, 1.0);
            float spread = 0.008 + roughnessFactor * 0.03;
            float jit = (fract(sin(dot(floor(gl_FragCoord.xy * 0.5), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.0015;
            vec3 refl = vec3(0.0);
            float wsum = 0.0;
            for (int i = 0; i < 9; i++) {
              float o = (float(i) - 4.0) / 4.0;
              float w = 1.0 - abs(o) * 0.75;
              refl += texture2D(tReflect, suv + vec2(jit, o * spread)).rgb * w;
              wsum += w;
            }
            refl /= wsum;
            // 映り込みのテクスチャに NaN・無限大・極端に明るい値が入っても、路面全体を壊さないようにする
            if (any(isnan(refl)) || any(isinf(refl))) refl = vec3(0.0);
            refl = clamp(refl, 0.0, 16.0);
            totalEmissiveRadiance += refl * uReflStrength * ${strength.toFixed(2)} * (0.08 + wet * 0.85);
          }`);
    };
    material.customProgramCacheKey = () => 'wet' + strength;
    material.needsUpdate = true;
  }

  render(scene, camera) {
    if (!this.enabled) return;
    const r = this.renderer;
    camera.updateMatrixWorld();
    const cam = this.cam;
    cam.projectionMatrix.multiplyMatrices(this.flip, camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.matrixWorld.multiplyMatrices(this.mirror, camera.matrixWorld);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const bg = scene.background;
    scene.background = null;
    const prevTarget = r.getRenderTarget();
    const prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(prevTarget);
    r.shadowMap.autoUpdate = prevShadow;
    scene.background = bg;
  }
}
