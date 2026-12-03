// 이 기기의 전적 프로필 (가입 없음).
// 처음 들어올 때 보이지 않는 프로필 번호와 비밀 값을 만들어 localStorage 에 두고, 서버에 연결할 때마다 보낸다.
// 서버는 비밀 값의 해시만 저장한다. 브라우저 기록을 지우면 새 프로필이 되므로, 기기를 바꿀 때는 연결 코드로 잇는다.

const KEY = 'rr.profile';

export interface ProfileCreds {
  id: string;
  secret: string;
}

function randomToken(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let s = '';
  for (const b of buf) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 새 비밀 값 (기기를 이을 때 이 기기 몫으로 새로 만든다) */
export function newProfileSecret(): string {
  return randomToken(32);
}

function valid(v: unknown): v is ProfileCreds {
  const c = v as ProfileCreds | null;
  return !!c && typeof c.id === 'string' && /^pf_[A-Za-z0-9_-]{16,40}$/.test(c.id) && typeof c.secret === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(c.secret);
}

let cached: ProfileCreds | null = null;

/** 이 기기의 프로필. 없으면 새로 만들어 저장한다. 저장소를 못 쓰면 이번 화면에서만 쓴다. */
export function loadProfile(): ProfileCreds {
  if (cached) return cached;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (valid(parsed)) return (cached = parsed);
  } catch {
    /* 새로 만든다 */
  }
  const creds = { id: `pf_${randomToken(16)}`, secret: newProfileSecret() };
  saveProfile(creds);
  return creds;
}

export function saveProfile(creds: ProfileCreds): void {
  cached = creds;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(creds));
  } catch {
    /* 저장소를 못 쓰면 이번 화면에서만 쓴다 */
  }
}
