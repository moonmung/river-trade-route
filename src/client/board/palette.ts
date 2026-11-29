// 도트 화풍의 팔레트.
// 화면에 나가는 모든 색을 이 목록 중 가장 가까운 색으로 바꿔, 도트 그림처럼 정해진 물감 몇 가지로만 칠한 듯 보이게 한다.
//
// 64색. 수채화 때의 땅·바다·플레이어 색 느낌을 그대로 지키도록 지금 장면을 도트로 그린 색에서 뽑았다.
// - 땅·바다 40색: 조각이 없는 육각형 맵(전체 + 확대한 두 곳)의 색을 OKLab 색 공간에서 k-평균으로 묶었다
//   (흔한 색만 남지 않도록 색마다 개수의 제곱근으로 무게를 줬다).
// - 플레이어 24색: 색마다 마을·도시·길을 깔고 바뀐 도트만 모아 밝은 면·그늘 두 단계로 묶었다.
//   땅 색에 섞어 뽑으면 초록·연두가 한 색으로 합쳐지고 하늘·청록이 바닷물 색이 되어 누구 것인지 헷갈린다.
// 다른 팔레트로 바꾸려면 이 목록만 바꾸면 된다 (최대 256색).
import * as THREE from 'three';

export const PIXEL_PALETTE: readonly string[] = [
  // ── 땅·바다 (40색) ──
  // 바다·물빛
  '#d2ebdf', '#a2dad5', '#7bc2cd', '#56a3bd',
  // 벽돌·흙·주황
  '#1e0810', '#391306', '#541c04', '#782503', '#933d02', '#bc3603', '#bb6c1a', '#cf7f2c',
  // 나무·흙·모래
  '#3d2d1d', '#553c17', '#6c4610', '#7d571a', '#956616', '#a57623', '#b3863e', '#be9a5f', '#c8ab80', '#d8be95', '#e6d0a9',
  '#ad9a86', '#5b523d', '#726346', '#8f7d5d', '#9c8e6e',
  // 밀·누런 풀
  '#c69218', '#d5a02a', '#e5ac2f', '#7c7345', '#b7bf6e', '#c8cc7d',
  // 숲·풀
  '#0d2507', '#1e4105', '#2f5307', '#426c09', '#557f0f',
  // 돌
  '#6f7b82',
  // ── 플레이어 색 (12색 × 밝은 면·그늘 2단계) ── theme.ts PLAYER_COLORS 순서
  '#d82402', '#701809', // 빨강
  '#0261b0', '#023d75', // 파랑
  '#d57f29', '#623f15', // 주황
  '#801ea4', '#4c0962', // 보라
  '#5a8f31', '#1f4009', // 초록
  '#d21273', '#670639', // 분홍
  '#058a89', '#025358', // 청록
  '#39322c', '#191720', // 검정
  '#e6a913', '#bf8b03', // 노랑
  '#03a3d1', '#0286a7', // 하늘
  '#7ba914', '#415915', // 연두
  '#7c4505', '#633404', // 갈색
];

/** 두 팔레트 색 사이를 디더링으로 섞어도 되는 최대 거리 (OKLab). 더 먼 색끼리는 섞지 않고 가까운 색 하나로 칠한다. */
const MAX_DITHER_PAIR = 0.11;
/** 색 찾기 표의 한 변 칸 수 (sRGB 각 채널을 이만큼 나눈다) */
export const LUT_SIZE = 48;

function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** sRGB(0~1) → OKLab */
function oklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export interface PaletteTextures {
  /** 팔레트 색 (가로 N칸, 세로 1칸) */
  palette: THREE.DataTexture;
  /**
   * 색 찾기 표 (LUT_SIZE³). 칸마다 R = 가장 가까운 팔레트 색 번호, G = 두 번째로 가까운 색 번호,
   * B = 두 번째 색 쪽으로 얼마나 다가갔는지 (0 = 첫 색과 같음, 255 = 두 색의 한가운데). 너무 다른 두 색이면 0.
   */
  lut: THREE.Data3DTexture;
  size: number;
}

let cached: { key: string; tex: PaletteTextures } | null = null;

/** 팔레트 텍스처와 색 찾기 표를 만든다 (같은 팔레트면 한 번만 만든다). */
export function paletteTextures(colors: readonly string[] = PIXEL_PALETTE): PaletteTextures {
  const key = colors.join(',');
  if (cached && cached.key === key) return cached.tex;
  cached?.tex.palette.dispose();
  cached?.tex.lut.dispose();

  const n = colors.length;
  const rgb = colors.map((hex) => new THREE.Color(hex));
  const pal = new Uint8Array(n * 4);
  const lab: [number, number, number][] = [];
  rgb.forEach((c, i) => {
    // THREE.Color 는 선형 색으로 바꿔 두므로 sRGB 값을 다시 꺼낸다.
    const s = { r: 0, g: 0, b: 0 };
    c.getRGB(s, THREE.SRGBColorSpace);
    pal.set([Math.round(s.r * 255), Math.round(s.g * 255), Math.round(s.b * 255), 255], i * 4);
    lab.push(oklab(s.r, s.g, s.b));
  });
  const palette = new THREE.DataTexture(pal, n, 1, THREE.RGBAFormat);
  palette.magFilter = palette.minFilter = THREE.NearestFilter;
  palette.generateMipmaps = false;
  palette.colorSpace = THREE.NoColorSpace;
  palette.needsUpdate = true;

  const S = LUT_SIZE;
  const data = new Uint8Array(S * S * S * 4);
  for (let bi = 0; bi < S; bi++) {
    for (let gi = 0; gi < S; gi++) {
      for (let ri = 0; ri < S; ri++) {
        const p = oklab(ri / (S - 1), gi / (S - 1), bi / (S - 1));
        let i1 = 0;
        let i2 = 0;
        let d1 = Infinity;
        let d2 = Infinity;
        for (let k = 0; k < n; k++) {
          const q = lab[k];
          const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
          if (d < d1) {
            d2 = d1;
            i2 = i1;
            d1 = d;
            i1 = k;
          } else if (d < d2) {
            d2 = d;
            i2 = k;
          }
        }
        const a = lab[i1];
        const b = lab[i2];
        const pair = Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
        const r1 = Math.sqrt(d1);
        const r2 = Math.sqrt(d2);
        // 두 색 사이에서 어디쯤인지 (0 = 첫 색, 0.5 = 한가운데)
        const t = pair <= MAX_DITHER_PAIR && r1 + r2 > 0 ? r1 / (r1 + r2) : 0;
        const o = ((bi * S + gi) * S + ri) * 4;
        data[o] = i1;
        data[o + 1] = i2;
        data[o + 2] = Math.round(Math.min(1, t * 2) * 255);
        data[o + 3] = 255;
      }
    }
  }
  const lut = new THREE.Data3DTexture(data, S, S, S);
  lut.format = THREE.RGBAFormat;
  lut.type = THREE.UnsignedByteType;
  lut.magFilter = lut.minFilter = THREE.NearestFilter;
  lut.generateMipmaps = false;
  lut.unpackAlignment = 1;
  lut.colorSpace = THREE.NoColorSpace;
  lut.needsUpdate = true;

  const tex = { palette, lut, size: n };
  cached = { key, tex };
  return tex;
}
