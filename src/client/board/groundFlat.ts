// 도트 화풍용 땅 무늬.
// 땅 텍스처(KTX2)는 수채화에 맞춰 잔무늬가 많아서, 도트로 줄이면 칸 안이 얼룩덜룩해 칸 종류가 한눈에 들어오지 않는다.
// 그래서 도트 화풍에서는 땅 텍스처를 GPU 에서 한 번 다시 구운 사본으로 바꿔 끼운다:
// - 텍스처 전체 평균색(가장 작은 밉맵)을 바탕으로 깔고,
// - 평균에서 조금만 벗어난 잔무늬(흙 알갱이, 풀결)는 거의 지워 바탕색에 붙이고,
// - 평균에서 크게 벗어난 굵은 무늬(돌바닥의 돌, 밭고랑, 큰 풀숲)만 남긴다.
// 결과는 "거의 단색 바탕에 군데군데 무늬"가 되어 도트로 봐도 칸마다 무엇인지 바로 보인다.
import * as THREE from 'three';

/** 잔무늬를 남기는 비율 (0 이면 평균색만, 1 이면 원래 텍스처) */
const KEEP_FINE = 0.18;
/** 평균에서 이만큼(선형 색 거리) 벗어나기 시작하면 굵은 무늬로 보고 남긴다 */
const FEATURE_FROM = 0.05;
/** 이만큼 벗어나면 원래 무늬 그대로 남긴다 */
const FEATURE_FULL = 0.14;

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D tSrc;
uniform float uKeep;
uniform float uFrom;
uniform float uFull;
varying vec2 vUv;
void main() {
  vec4 c = textureLod( tSrc, vUv, 0.0 );
  // 가장 작은 밉맵 = 텍스처 전체 평균색
  vec3 avg = textureLod( tSrc, vUv, 16.0 ).rgb;
  vec3 dev = c.rgb - avg;
  float keep = mix( uKeep, 1.0, smoothstep( uFrom, uFull, length( dev ) ) );
  gl_FragColor = vec4( avg + dev * keep, c.a );
  #include <colorspace_fragment>
}
`;

/** 땅 텍스처를 도트용으로 다시 구운 사본을 만든다. 돌려준 텍스처는 부른 쪽이 정리(dispose)한다. */
export function flattenGroundTexture(renderer: THREE.WebGLRenderer, src: THREE.Texture): THREE.Texture {
  const img = src.image as { width?: number; height?: number } | undefined;
  const w = Math.min(1024, Math.max(16, img?.width ?? 512));
  const h = Math.min(1024, Math.max(16, img?.height ?? 512));
  const target = new THREE.WebGLRenderTarget(w, h, {
    colorSpace: src.colorSpace as THREE.ColorSpace,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: src.wrapS,
    wrapT: src.wrapT,
    depthBuffer: false,
  });
  target.texture.anisotropy = src.anisotropy;
  target.texture.flipY = src.flipY;
  target.texture.repeat.copy(src.repeat);
  target.texture.offset.copy(src.offset);

  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      tSrc: { value: src },
      uKeep: { value: KEEP_FINE },
      uFrom: { value: FEATURE_FROM },
      uFull: { value: FEATURE_FULL },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(quad, camera);
  renderer.setRenderTarget(prev);

  material.dispose();
  quad.geometry.dispose();
  // 렌더 타깃의 텍스처만 넘긴다. 타깃 자체를 정리하면 텍스처도 사라지므로 텍스처 dispose 때 타깃을 함께 정리한다.
  const tex = target.texture;
  tex.addEventListener('dispose', () => target.dispose());
  return tex;
}
