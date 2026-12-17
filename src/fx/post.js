// ポストエフェクト：ブルーム + 自作パス（ラジアルブラー・色収差・ビネット・被弾フラッシュ）
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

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
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uRadial, uCA, uVignette, uFlash, uTime, uDamage; uniform vec3 uFlashColor;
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
      // ビネット
      float vig = smoothstep(0.95, 0.25, r * (1.0 + uRadial * 0.35));
      col *= mix(1.0, vig, 0.55 * uVignette);
      // 被弾時のフラッシュとダメージ時の赤い縁
      col += uFlashColor * uFlash * (0.25 + r);
      col = mix(col, col * vec3(1.2, 0.35, 0.3), uDamage * smoothstep(0.3, 0.9, r) * (0.7 + 0.3 * sin(uTime * 6.0)));
      // フィルムグレイン
      col += (hash(vUv * 900.0 + uTime) - 0.5) * 0.025;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function createPost(renderer, scene, camera, w, h) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.65, 0.5, 0.9);
  composer.addPass(bloom);
  const final = new ShaderPass(FinalShader);
  composer.addPass(final);
  composer.addPass(new OutputPass());
  return {
    composer, bloom, final, renderPass,
    setSize(W, H) { composer.setSize(W, H); },
    render() { composer.render(); },
  };
}
