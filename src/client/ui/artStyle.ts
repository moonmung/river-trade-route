// 화풍(수채화·도트)을 보드 밖 화면 전체에 알린다.
// - <html data-art="pixel"> 을 달아 pixel.css 의 도트용 규칙이 켜지게 한다.
// - 도트 화풍을 처음 켤 때 한글 도트 글꼴(갈무리11, OFL)을 등록한다. 방장 PC 서버가 글꼴 파일도 함께 제공하므로 인터넷 없이도 보인다.
// - 카드 그림·주사위처럼 화풍에 따라 다시 그려야 하는 것은 subscribeArt 로 바뀜을 듣는다.
import { useSyncExternalStore } from 'react';
import galmuri11 from 'galmuri/dist/Galmuri11.woff2?url';
import galmuri11Bold from 'galmuri/dist/Galmuri11-Bold.woff2?url';

export type ArtStyle = 'paint' | 'pixel';

let current: ArtStyle = 'paint';
let version = 0;
const listeners = new Set<() => void>();
let fontAdded = false;

function addPixelFont(): void {
  if (fontAdded) return;
  fontAdded = true;
  const style = document.createElement('style');
  style.dataset.font = 'galmuri11';
  style.textContent = `
@font-face { font-family: 'Galmuri11'; font-weight: 400; font-style: normal; font-display: swap; src: url('${galmuri11}') format('woff2'); }
@font-face { font-family: 'Galmuri11'; font-weight: 700; font-style: normal; font-display: swap; src: url('${galmuri11Bold}') format('woff2'); }`;
  document.head.appendChild(style);
}

export function artStyle(): ArtStyle {
  return current;
}

/** 화풍을 바꾼다. 같은 값이면 아무것도 하지 않는다. */
export function setArtStyle(style: ArtStyle): void {
  if (style === 'pixel') addPixelFont();
  if (style === current) return;
  current = style;
  document.documentElement.dataset.art = style;
  bumpArt();
}

/** 화풍에 딸린 것(도트 카드 그림 등)이 새로 준비되었음을 알린다. */
export function bumpArt(): void {
  version++;
  for (const l of listeners) l();
}

export function subscribeArt(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function artVersion(): number {
  return version;
}

/** 지금 화풍. 바뀌면 다시 그린다. */
export function useArtStyle(): ArtStyle {
  // 세 번째 인자: 보드 위 교역로 표지처럼 renderToStaticMarkup 으로 그릴 때도 같은 값을 쓴다 (없으면 React 가 오류를 낸다).
  return useSyncExternalStore(subscribeArt, artStyle, artStyle);
}

/** 화풍이나 도트 카드 그림이 바뀔 때마다 오르는 번호 (그림을 다시 고르게 한다) */
export function useArtVersion(): number {
  return useSyncExternalStore(subscribeArt, artVersion, artVersion);
}

/** 이 기기에 저장된 화풍 (게임 설정 rr.settings.art) */
export function savedArtStyle(): ArtStyle {
  try {
    const raw = window.localStorage.getItem('rr.settings');
    const art = raw ? (JSON.parse(raw) as { art?: unknown }).art : undefined;
    return art === 'pixel' ? 'pixel' : 'paint';
  } catch {
    return 'paint';
  }
}
