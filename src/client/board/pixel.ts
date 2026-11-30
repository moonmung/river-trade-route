// 도트(픽셀 아트) 그리기.
// 장면은 수채화와 같은 3D 장면을 쓰되, 화면보다 훨씬 작은 버퍼에 그린 뒤 확대 필터 없이 정수배로 키워 네모난 도트로 보이게 한다.
// - 도트 하나 = CSS 픽셀 PIXEL_SIZE 개. 기기 해상도와 관계없이 도트 크기가 같고, 도트마다 기기 픽셀 수가 고르다.
// - 카메라를 끌 때 도트가 지글지글 기어다니지 않도록 카메라를 도트 격자에 맞춰(스냅) 그리고,
//   남는 1도트 미만의 어긋남은 확대할 때 화면 전체를 그만큼 밀어 메운다. 그래서 땅의 도트는 땅에 붙어 있고 움직임은 매끄럽다.
//   (HTML 표지·타일 누르기는 스냅하지 않은 원래 카메라로 계산하므로 그림과 어긋나지 않는다.)
// - 후처리: 깊이 경계의 1도트 외곽선, 물체 윗가장자리 1도트 빛, 팔레트 색으로만 칠하기(palette.ts) +
//   비슷한 두 색 사이에만 거는 땅에 붙은 규칙 디더링.
import * as THREE from 'three';
import { LUT_SIZE, paletteTextures } from './palette';

/**
 * 도트 하나의 크기 (CSS 픽셀). 3·4 로 키우면 도트 느낌은 세지만 양·우물·나무 같은 소품 모양이 뭉개져
 * 칸마다 무엇이 있는지 읽기 어려워서, 2 로 두어 칸 하나에 도트가 약 60개 들어가게 한다.
 */
export const PIXEL_SIZE = 2;

/** 외곽선 색: 짙은 남보라 (검정보다 덜 딱딱하다) */
const OUTLINE_COLOR = '#2a1f33';

const vertexShader = /* glsl */ `
void main() {
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uLow;      // 작은 버퍼 크기 (도트 수, 가장자리 여유 1도트씩 포함)
uniform float uScale;   // 도트 하나의 기기 픽셀 수
uniform vec2 uShift;    // 스냅으로 생긴 어긋남 (도트 단위, ±0.5 이내)
uniform vec2 uOrigin;   // 스냅한 카메라 위치 (도트 단위 정수). 디더링 무늬를 땅에 붙인다.
uniform float uDepthRange;
uniform float uPersp;
uniform float uNear;
uniform float uFar;
uniform vec3 uOutline;
uniform float uRim;     // 물체 윗가장자리를 밝히는 세기 (0 이면 끈다)
uniform float uPieceLine; // 플레이어 조각 둘레 먹선 세기 (0 이면 끈다)
uniform float uUsePalette; // 1 이면 팔레트 색으로만 칠한다
uniform highp sampler3D tLut; // 색 찾기 표 (palette.ts)
uniform sampler2D tPalette;
uniform float uLutSize;
uniform float uPaletteSize;
uniform float uDither;     // 두 팔레트 색 사이 디더링 세기 (0~1)
uniform float uDitherFrom; // 두 색 사이에서 이만큼(0~0.5) 넘어서야 디더링을 시작한다

float invDist( float d ) { return ( uFar - d * ( uFar - uNear ) ) / ( uNear * uFar ); }

float bayer4( vec2 p ) {
  vec2 q = mod( p, 4.0 );
  int i = int( q.x ) + int( q.y ) * 4;
  // 4×4 규칙 디더 행렬 (0~15)
  float m[16] = float[16]( 0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0 );
  return ( m[i] + 0.5 ) / 16.0;
}

void main() {
  // 기기 픽셀 → 작은 버퍼의 도트. 버퍼는 왼쪽·아래로 1도트씩 여유가 있다.
  vec2 cell = floor( ( gl_FragCoord.xy + uScale * ( 1.0 - uShift ) ) / uScale );
  vec2 px = 1.0 / uLow;
  vec2 uv = ( cell + 0.5 ) * px;
  vec3 col = texture2D( tColor, uv ).rgb;
  float d = texture2D( tDepth, uv ).x;

  // 외곽선: 이웃 도트가 확 가까우면 이 도트는 물체 바로 바깥이다. 바깥쪽에 그어 작은 물체도 또렷하게 남긴다.
  float d1 = texture2D( tDepth, uv + vec2( px.x, 0.0 ) ).x;
  float d2 = texture2D( tDepth, uv - vec2( px.x, 0.0 ) ).x;
  float d3 = texture2D( tDepth, uv + vec2( 0.0, px.y ) ).x;
  float d4 = texture2D( tDepth, uv - vec2( 0.0, px.y ) ).x;
  float line;
  if ( uPersp > 0.5 ) {
    float w0 = invDist( d );
    float closer = max( max( invDist( d1 ), invDist( d2 ) ), max( invDist( d3 ), invDist( d4 ) ) );
    line = step( 0.18, ( closer - w0 ) / w0 );
  } else {
    float nearest = min( min( d1, d2 ), min( d3, d4 ) );
    line = step( 0.06, ( d - nearest ) * uDepthRange );
  }
  // 윗가장자리 빛: 바로 위 도트가 확 멀면(물체의 위쪽 윤곽) 한 도트를 밝혀 도트 그림의 하이라이트처럼 보이게 한다.
  if ( uPersp < 0.5 && uRim > 0.0 && line < 0.5 ) {
    float rim = step( 0.06, ( d3 - d ) * uDepthRange );
    col = mix( col, col * ( 1.0 + uRim ) + vec3( 0.04, 0.035, 0.02 ) * uRim, rim );
  }
  col = mix( col, uOutline * 0.35 + col * 0.25, line * 0.85 );

  // 플레이어 조각 외곽선: 알파 0.5 로 표시된 조각(마을·도시·길) 바로 바깥 도트를 짙은 먹색으로 칠한다.
  // 노란 조각이 밀밭에, 갈색 조각이 흙 위에 묻히지 않게 한다. 조각이 이 도트보다 앞에 있을 때만 긋는다.
  if ( uPieceLine > 0.0 && texture2D( tColor, uv ).a > 0.9 ) {
    float p1 = step( texture2D( tColor, uv + vec2( px.x, 0.0 ) ).a, 0.9 ) * step( d1, d );
    float p2 = step( texture2D( tColor, uv - vec2( px.x, 0.0 ) ).a, 0.9 ) * step( d2, d );
    float p3 = step( texture2D( tColor, uv + vec2( 0.0, px.y ) ).a, 0.9 ) * step( d3, d );
    float p4 = step( texture2D( tColor, uv - vec2( 0.0, px.y ) ).a, 0.9 ) * step( d4, d );
    col = mix( col, uOutline * 0.3, max( max( p1, p2 ), max( p3, p4 ) ) * uPieceLine );
  }

  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>

  // 팔레트: 화면에 나가는 sRGB 색을 색 찾기 표로 가장 가까운 팔레트 색으로 바꾼다.
  // 비슷한 두 색의 한가운데쯤인 곳(부드러운 그늘, 물가의 물빛 변화)만 땅에 붙은 규칙 무늬로 두 색을 섞는다.
  if ( uUsePalette > 0.5 ) {
    vec3 c = clamp( gl_FragColor.rgb, 0.0, 1.0 );
    vec4 e = texture( tLut, ( c * ( uLutSize - 1.0 ) + 0.5 ) / uLutSize );
    float i1 = floor( e.r * 255.0 + 0.5 );
    float i2 = floor( e.g * 255.0 + 0.5 );
    float t = e.b * 0.5;
    float p = smoothstep( uDitherFrom, 0.5, t ) * 0.5 * uDither;
    float idx = bayer4( cell + uOrigin ) < p ? i2 : i1;
    gl_FragColor.rgb = texture2D( tPalette, vec2( ( idx + 0.5 ) / uPaletteSize, 0.5 ) ).rgb;
  }
}
`;

const right = new THREE.Vector3();
const up = new THREE.Vector3();
const fwd = new THREE.Vector3();
const savedPos = new THREE.Vector3();

/** 장면을 작은 버퍼에 그린 뒤 도트로 키워 캔버스에 옮긴다. PaintedRenderer 와 같은 자리에 끼운다. */
export class PixelRenderer {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** 캔버스의 기기 픽셀 크기 */
  private deviceW = 1;
  private deviceH = 1;
  /** 도트 하나의 기기 픽셀 수 */
  private scale = 1;
  private pixelRatio = 1;
  /** 지난번 그린 직교 카메라의 확대 배율 */
  private zoom = 1;
  private lowW = 1;
  private lowH = 1;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const pal = paletteTextures();
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      samples: 0,
      colorSpace: THREE.SRGBColorSpace,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        uLow: { value: new THREE.Vector2(1, 1) },
        uScale: { value: 1 },
        uShift: { value: new THREE.Vector2() },
        uOrigin: { value: new THREE.Vector2() },
        uDepthRange: { value: 1 },
        uPersp: { value: 0 },
        uNear: { value: 0.1 },
        uFar: { value: 100 },
        uOutline: { value: new THREE.Color(OUTLINE_COLOR) },
        uRim: { value: 0.18 },
        uPieceLine: { value: 1 },
        uUsePalette: { value: 1 },
        tLut: { value: pal.lut },
        tPalette: { value: pal.palette },
        uLutSize: { value: LUT_SIZE },
        uPaletteSize: { value: pal.size },
        // 디더링은 비슷한 두 색의 한가운데쯤에서만 건다. 모든 면에 걸면 평평한 면이 바둑판 무늬가 된다.
        uDither: { value: 1 },
        uDitherFrom: { value: 0.3 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
  }

  /** 도트 모드의 캔버스 해상도: 기기 해상도 그대로 (마지막 확대만 하므로 비싸지 않다). */
  static pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, 3);
  }

  /**
   * 도트 하나의 기기 픽셀 수. 기본 확대(1)보다 멀리 볼수록 도트도 같은 비율로 작게 해서, 도트 하나가 덮는 보드 넓이를
   * 기본 확대 때와 비슷하게 둔다 (멀리 보면 소품이 도트 몇 개로 뭉개져 굵어 보이던 것). 가까이 볼 때는 그대로 둔다.
   * 기기 픽셀 정수로만 바뀌므로 확대 배율이 몇 군데 문턱을 지날 때만 한 번씩 바뀐다.
   */
  private scaleFor(zoom: number): number {
    return Math.max(1, Math.round(PIXEL_SIZE * this.pixelRatio * Math.min(1, zoom)));
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    // three.js 가 캔버스 크기를 정하는 방식(내림)과 맞춘다.
    this.deviceW = Math.max(1, Math.floor(width * pixelRatio));
    this.deviceH = Math.max(1, Math.floor(height * pixelRatio));
    this.pixelRatio = pixelRatio;
    this.applyScale(this.scaleFor(this.zoom));
  }

  private applyScale(scale: number): void {
    this.scale = scale;
    // 스냅 어긋남을 메우려고 사방에 1도트씩 여유를 둔다.
    this.lowW = Math.ceil(this.deviceW / this.scale) + 2;
    this.lowH = Math.ceil(this.deviceH / this.scale) + 2;
    this.target.setSize(this.lowW, this.lowH);
    const u = this.material.uniforms;
    u.uLow.value.set(this.lowW, this.lowH);
    u.uScale.value = this.scale;
  }

  /** 도트 모드는 다중 샘플링을 쓰지 않는다 (계단이 곧 도트다). */
  setSamples(_samples: number): void {}

  render(scene: THREE.Scene, camera: THREE.OrthographicCamera | THREE.PerspectiveCamera): void {
    const u = this.material.uniforms;
    if (camera instanceof THREE.OrthographicCamera) {
      this.zoom = camera.zoom;
      const want = this.scaleFor(this.zoom);
      if (want !== this.scale) this.applyScale(want);
    }
    const s = this.scale;
    u.uDepthRange.value = camera.far - camera.near;
    u.uPersp.value = camera instanceof THREE.PerspectiveCamera ? 1 : 0;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;

    // 작은 버퍼가 덮는 영역: 캔버스보다 왼쪽·아래로 1도트, 오른쪽·위로는 남는 만큼 넓다.
    // setViewOffset 의 y 는 위에서부터 잰다.
    const offX = -s;
    const offY = this.deviceH - this.lowH * s + s;
    camera.setViewOffset(this.deviceW, this.deviceH, offX, offY, this.lowW * s, this.lowH * s);

    // 직교 카메라는 도트 격자에 맞춰 스냅한다 (원근 카메라는 깊이에 따라 도트 크기가 달라 스냅하지 않는다).
    let snapped = false;
    if (camera instanceof THREE.OrthographicCamera) {
      camera.updateMatrixWorld();
      camera.matrixWorld.extractBasis(right, up, fwd);
      // 도트 하나가 덮는 장면 길이
      const unit = ((camera.right - camera.left) / camera.zoom / this.deviceW) * s;
      const px = camera.position.dot(right) / unit;
      const py = camera.position.dot(up) / unit;
      const rx = Math.round(px);
      const ry = Math.round(py);
      savedPos.copy(camera.position);
      camera.position.addScaledVector(right, (rx - px) * unit).addScaledVector(up, (ry - py) * unit);
      camera.updateMatrixWorld();
      snapped = true;
      // 스냅한 그림은 원래보다 (rx - px) 도트 왼쪽에서 본 것이라 그만큼 오른쪽으로 밀어 보여 준다.
      u.uShift.value.set(rx - px, ry - py);
      u.uOrigin.value.set(rx, ry);
    } else {
      u.uShift.value.set(0, 0);
      u.uOrigin.value.set(0, 0);
    }

    this.renderer.setRenderTarget(this.target);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);

    if (snapped) {
      camera.position.copy(savedPos);
      camera.updateMatrixWorld();
    }
    camera.clearViewOffset();

    this.renderer.render(this.quad, this.quadCamera);
  }

  dispose(): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
