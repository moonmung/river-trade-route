// 도트 화풍의 카드·버튼 그림.
// 수채화 그림(public/art/cards/*.webp)을 브라우저에서 한 번 작게 줄여 도트 그림으로 바꾼다.
// 그대로 줄이면 뭉개져 보이던 두 가지를 고쳤다:
// - 그림 둘레의 넓은 투명 여백까지 함께 줄이면 실제 물건은 도트 몇 개밖에 못 받는다 → 물건이 있는 곳만 잘라 칸을 꽉 채운다.
// - 보드 팔레트로 칠하면 흰 양털이 누렇게, 회색 돌이 흙빛이 된다(보드 팔레트엔 흰색·밝은 회색이 없다) → 원래 색을 쓰고 대비만 조금 올린다.
// 도트 수는 도트 하나가 기기 픽셀 정수 개(2개 이상)가 되도록 고른다 (44px 그림이면 보통 화면 22도트, 1.5배 화면 33도트).
// 반투명 가장자리는 잘라 테두리를 또렷하게 하고, 그림 둘레에 짙은 1도트 외곽선을 두른다.
// 처음 부를 때는 원래 그림을 돌려주고, 다 만들면 bumpArt 로 알려 다시 그리게 한다.
import { artStyle, bumpArt, subscribeArt } from './artStyle';

/** 그림 외곽선 색 (보드 외곽선과 같은 짙은 남보라) */
const OUTLINE: [number, number, number] = [42, 31, 51];
/** 이보다 옅은(알파) 가장자리는 지운다 */
const ALPHA_CUT = 110;
/** 물건 둘레에 남길 여백 (자른 네모 한 변에 대한 비율) */
const CROP_MARGIN = 0.06;
/** 줄일 때 올리는 대비·채도 (작게 줄이면 색이 흐려지므로) */
const PIXEL_FILTER = 'contrast(1.2) saturate(1.15)';

const images = new Map<string, Promise<HTMLImageElement>>();
const crops = new Map<string, [number, number, number]>();
const made = new Map<string, string>();
const pending = new Set<string>();
let bumpQueued = false;

/** 보여 줄 크기(CSS 픽셀)에 맞는 도트 수: 도트 하나가 기기 픽셀 정수 개가 되게 한다. */
function dotsFor(size: number): number {
  const dpr = window.devicePixelRatio || 1;
  const perDot = Math.max(2, Math.round(1.5 * dpr));
  return Math.max(12, Math.min(96, Math.round((size * dpr) / perDot)));
}

function load(src: string): Promise<HTMLImageElement> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`그림을 불러오지 못했습니다: ${src}`));
      img.src = src;
    });
    images.set(src, p);
  }
  return p;
}

/** 그림에서 물건이 있는 곳(불투명한 곳)을 감싸는 정사각형 [x, y, 한 변] */
function cropOf(src: string, img: HTMLImageElement): [number, number, number] {
  const cached = crops.get(src);
  if (cached) return cached;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let box: [number, number, number] = [0, 0, Math.max(w, h)];
  if (ctx) {
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 40) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 >= x0) {
      const side = Math.max(x1 - x0 + 1, y1 - y0 + 1) / (1 - 2 * CROP_MARGIN);
      box = [(x0 + x1 + 1) / 2 - side / 2, (y0 + y1 + 1) / 2 - side / 2, side];
    }
  }
  crops.set(src, box);
  return box;
}

async function pixelate(src: string, n: number): Promise<string> {
  const img = await load(src);
  const [sx, sy, side] = cropOf(src, img);
  const canvas = document.createElement('canvas');
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = PIXEL_FILTER;
  // 외곽선 자리로 가장자리 1도트를 비워 둔다.
  ctx.drawImage(img, sx, sy, side, side, 1, 1, n - 2, n - 2);
  ctx.filter = 'none';
  const image = ctx.getImageData(0, 0, n, n);
  const d = image.data;
  const solid = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const o = i * 4;
    if (d[o + 3] < ALPHA_CUT) {
      d[o + 3] = 0;
      continue;
    }
    solid[i] = 1;
    d[o + 3] = 255;
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (solid[i]) continue;
      const near = (x > 0 && solid[i - 1]) || (x < n - 1 && solid[i + 1]) || (y > 0 && solid[i - n]) || (y < n - 1 && solid[i + n]);
      if (!near) continue;
      const o = i * 4;
      d[o] = OUTLINE[0];
      d[o + 1] = OUTLINE[1];
      d[o + 2] = OUTLINE[2];
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

function queueBump(): void {
  if (bumpQueued) return;
  bumpQueued = true;
  setTimeout(() => {
    bumpQueued = false;
    bumpArt();
  }, 0);
}

/** 미리 만들어 둘 그림과 크기 (보드 위 교역로 표지 18px, 작은 아이콘 24px, 버튼 그림 44px) */
const WARM_SIZES = [18, 24, 44];
let warmList: string[] = [];
let warmed = false;

/** 도트 화풍을 켜면 자주 쓰는 그림을 미리 만들어 둔다 (보드 위 표지는 한 번 그리면 다시 그리지 않으므로 먼저 준비한다). */
export function warmPixelArt(srcs: string[]): void {
  warmList = srcs;
  maybeWarm();
}

function maybeWarm(): void {
  if (warmed || artStyle() !== 'pixel' || !warmList.length) return;
  warmed = true;
  for (const src of warmList) for (const size of WARM_SIZES) artSrc(src, size);
}

subscribeArt(maybeWarm);

/**
 * 지금 화풍에 맞는 그림 주소. 수채화면 원래 그림, 도트면 size(CSS 픽셀)에 맞춘 도트 그림.
 * 도트 그림이 아직 없으면 만들기 시작하고 우선 원래 그림을 돌려준다.
 */
export function artSrc(src: string, size = 48): string {
  if (artStyle() !== 'pixel') return src;
  const n = dotsFor(size);
  const key = `${n}|${src}`;
  const url = made.get(key);
  if (url) return url;
  if (!pending.has(key)) {
    pending.add(key);
    pixelate(src, n)
      .then((u) => {
        made.set(key, u);
        queueBump();
      })
      .catch(() => {
        // 못 만들면 원래 그림을 계속 쓴다.
        made.set(key, src);
      });
  }
  return src;
}
