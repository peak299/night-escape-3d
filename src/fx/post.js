// ポストエフェクト：軽い SSAO（画質「高」のみ）+ ブルーム + 自作パス（ラジアルブラー・色収差・色調整・ビネット・フィルムグレイン・被弾フラッシュ・パトランプの光のにじみ）
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SanitizeShader, makeTarget } from '../safety.js';

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRadial: { value: 0 },
    uCA: { value: 0.0015 },
    uVignette: { value: 1.0 },
    uFlash: { value: 0 },
    uFlashColor: { value: new THREE.Color(1, 0.1, 0.05) },
    uTime: { value: 0 },
    uDamage: { value: 0 },
    uSat: { value: 1.08 },
    uGrain: { value: 0.018 },
    uSirenL: { value: new THREE.Color(0, 0, 0) }, // 近くのパトカーの赤・青の光が画面の左右の端ににじむ（強さ込みの色）
    uSirenR: { value: new THREE.Color(0, 0, 0) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uRadial, uCA, uVignette, uFlash, uTime, uDamage, uSat, uGrain; uniform vec3 uFlashColor, uSirenL, uSirenR;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 c = vec2(0.5, 0.52);
      vec2 d = vUv - c;
      float r = length(d);
      float ca = uCA + uRadial * 0.006;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + d * ca).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - d * ca).b;
      if (uRadial > 0.001) {
        vec3 acc = col; float wsum = 1.0;
        float k = uRadial * smoothstep(0.08, 0.6, r) * 0.09;
        for (int i = 1; i < 10; i++) {
          float t = float(i) / 9.0;
          float w = 1.0 - t * 0.6;
          acc += texture2D(tDiffuse, vUv - d * k * t).rgb * w; wsum += w;
        }
        col = acc / wsum;
      }
      // 色調整：少しだけ彩度を上げ、暗い所を青紫へ、明るい所をわずかに暖色へ（暗くしすぎない）
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = max(mix(vec3(l), col, uSat), 0.0);
      col += vec3(0.002, 0.0, 0.008) * (1.0 - smoothstep(0.0, 0.25, l));
      col *= mix(vec3(1.0), vec3(1.03, 1.0, 0.97), smoothstep(0.4, 1.5, l));
      // ビネット（周辺を少し暗く）
      float vig = smoothstep(0.95, 0.25, r * (1.0 + uRadial * 0.35));
      col *= mix(1.0, vig, 0.45 * uVignette);
      // パトカーの赤・青の光が画面の端ににじむ（左右と下）
      float exL = smoothstep(0.26, 0.0, vUv.x), exR = smoothstep(0.74, 1.0, vUv.x), eyB = smoothstep(0.32, 0.0, vUv.y);
      col += uSirenL * exL * exL + uSirenR * exR * exR + (uSirenL + uSirenR) * 0.35 * eyB * eyB;
      // 被弾時のフラッシュとダメージ時の赤い縁
      col += uFlashColor * uFlash * (0.25 + r);
      col = mix(col, col * vec3(1.2, 0.35, 0.3), uDamage * smoothstep(0.3, 0.9, r) * (0.7 + 0.3 * sin(uTime * 6.0)));
      // フィルムグレイン
      col += (hash(vUv * 900.0 + fract(uTime) * 61.0) - 0.5) * uGrain * (0.6 + l);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function createPost(renderer, scene, camera, w, h, flags) {
  const rt = makeTarget(w, h, flags);
  const composer = new EffectComposer(renderer, rt);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  // 軽い SSAO：解像度を半分にして計算を軽くする。半透明（光の円錐・影・パーティクル）は隙間の計算から外す
  const ao = new GTAOPass(scene, camera, w / 2, h / 2);
  ao.blendIntensity = 0.55;
  ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12 });
  ao.updatePdMaterial({ rings: 2, samples: 8, radius: 6 });
  const baseOverride = ao._overrideVisibility.bind(ao);
  ao._overrideVisibility = function () {
    baseOverride();
    const cache = this._visibilityCache;
    this.scene.traverse((o) => {
      if (o.visible && o.material && !Array.isArray(o.material) && (o.material.transparent || o.material.blending === THREE.AdditiveBlending || o.material.side === THREE.BackSide)) { o.visible = false; cache.push(o); }
    });
  };
  const aoSetSize = ao.setSize.bind(ao);
  ao.setSize = (W, H) => aoSetSize(Math.max(2, Math.floor(W / 2)), Math.max(2, Math.floor(H / 2)));
  ao.enabled = false;
  composer.addPass(ao);
  // ブルームの前に NaN・無限大を 0 にし、明るすぎる値を抑える（1 画素の NaN が画面全体を黒くするのを防ぐ）
  const sanitize = new ShaderPass(SanitizeShader);
  sanitize.enabled = flags.sanitize;
  composer.addPass(sanitize);
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.65, 0.5, 0.9);
  bloom.enabled = flags.bloom;
  composer.addPass(bloom);
  const final = new ShaderPass(FinalShader);
  final.enabled = flags.fx;
  if (!flags.grain) final.uniforms.uGrain.value = 0;
  composer.addPass(final);
  composer.addPass(new OutputPass());
  return {
    composer, bloom, final, renderPass, ao, sanitize,
    setSize(W, H) { composer.setSize(W, H); },
    render() { composer.render(); },
  };
}
