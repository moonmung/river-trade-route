// 가벼운 회원(프로필)과 전적.
// - 가입이 없다. 브라우저가 처음 들어올 때 보이지 않는 프로필 번호와 비밀 값을 만들어 기기에 저장하고 연결할 때 보낸다.
//   서버는 비밀 값을 그대로 두지 않고 SHA-256 으로만 저장한다.
// - 한 판이 끝나면 그 판에 앉은 사람마다 프로필에 판 수·승리·최고 점수·최근 경기를 더한다.
// - 다른 기기로 옮길 때는 한 기기에서 6자리 연결 코드를 만들고 다른 기기에서 넣는다. 두 기기가 같은 전적을 쓴다.
// - 저장은 DATA_DIR 의 profiles.json 하나 (rooms.json 과 같은 방식으로 임시 파일에 쓰고 바꿔치기한다).
//   판을 한 번도 끝내지 않은 프로필은 저장하지 않는다 (들어왔다 나간 기기로 파일이 불어나지 않게).
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { LINK_CODE_LENGTH, type LeaderRow, type ProfileGame, type ProfileView } from '../shared/protocol';
import { writeFileAtomic } from './persist';

export interface Profile {
  id: string;
  /** 기기마다 하나씩, 비밀 값의 SHA-256 (hex). 여러 기기를 연결하면 여러 개가 된다. */
  secrets: string[];
  /** 마지막으로 끝낸 판에서 쓴 닉네임 */
  nickname: string;
  createdAt: number;
  lastSeenAt: number;
  games: number;
  wins: number;
  bestScore: number;
  recent: ProfileGame[];
}

export interface GameEntry {
  profileId: string;
  nickname: string;
  rank: number;
  score: number;
  won: boolean;
}

const FORMAT = 1;
const RECENT_MAX = 10;
const SECRETS_MAX = 8;
/** 메모리에 들고 있을 프로필 수 상한 (아무도 판을 끝내지 않은 프로필이 끝없이 늘지 않게) */
const PROFILES_MAX = 50_000;
const LINK_CODE_MS = 10 * 60 * 1000;
const ID_RE = /^pf_[A-Za-z0-9_-]{16,40}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{32,64}$/;

function hash(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

export function isProfileId(v: unknown): v is string {
  return typeof v === 'string' && ID_RE.test(v);
}

export function isProfileSecret(v: unknown): v is string {
  return typeof v === 'string' && SECRET_RE.test(v);
}

export interface ProfileStoreOptions {
  debounceMs?: number;
  log?: (msg: string) => void;
}

export class ProfileStore {
  private readonly profiles = new Map<string, Profile>();
  /** 연결 코드 → 프로필 번호·만료 시각. 몇 분만 쓰는 값이라 저장하지 않는다. */
  private readonly links = new Map<string, { profileId: string; expiresAt: number }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private readonly debounceMs: number;
  private readonly log: (msg: string) => void;

  /** file 이 null 이면 메모리에만 둔다 (테스트용). */
  constructor(
    private readonly file: string | null,
    opts: ProfileStoreOptions = {},
  ) {
    this.debounceMs = opts.debounceMs ?? 500;
    this.log = opts.log ?? (() => {});
  }

  /** 저장해 둔 프로필을 읽는다. 읽은 수를 돌려준다. 망가진 파일은 옆으로 치워 두고 비어 있는 채로 시작한다. */
  load(): number {
    if (!this.file || !fs.existsSync(this.file)) return 0;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { format?: number; profiles?: unknown[] };
      for (const raw of data.profiles ?? []) {
        const p = reviveProfile(raw);
        if (p) this.profiles.set(p.id, p);
      }
      return this.profiles.size;
    } catch (err) {
      const broken = `${this.file}.broken-${Date.now()}`;
      try {
        fs.renameSync(this.file, broken);
      } catch {
        /* 치우지 못해도 빈 채로 시작한다 */
      }
      this.log(`[전적] ${this.file} 을 읽지 못해 ${broken} 으로 옮겼습니다: ${(err as Error).message}`);
      return 0;
    }
  }

  /**
   * 기기가 보낸 프로필 번호와 비밀 값을 확인한다. 처음 보는 번호면 새 프로필로 받아들인다.
   * 번호는 있는데 비밀 값이 맞지 않으면 null (남의 번호를 흉내 낸 경우).
   */
  authenticate(id: unknown, secret: unknown, now = Date.now()): Profile | null {
    if (!isProfileId(id) || !isProfileSecret(secret)) return null;
    const h = hash(secret);
    const found = this.profiles.get(id);
    if (found) {
      if (!found.secrets.some((s) => sameHash(s, h))) return null;
      found.lastSeenAt = now;
      return found;
    }
    if (this.profiles.size >= PROFILES_MAX) this.dropUnplayed();
    const p: Profile = { id, secrets: [h], nickname: '', createdAt: now, lastSeenAt: now, games: 0, wins: 0, bestScore: 0, recent: [] };
    this.profiles.set(id, p);
    return p;
  }

  get(id: string | null | undefined): Profile | null {
    return id ? (this.profiles.get(id) ?? null) : null;
  }

  /** 판 수와 승리 (결과 창의 "통산 N승") */
  summary(id: string | null | undefined): { wins: number; games: number } | null {
    const p = this.get(id);
    return p && p.games > 0 ? { wins: p.wins, games: p.games } : null;
  }

  view(id: string | null | undefined): ProfileView | null {
    const p = this.get(id);
    if (!p) return null;
    return { nickname: p.nickname, games: p.games, wins: p.wins, bestScore: p.bestScore, recent: p.recent.map((g) => ({ ...g })), devices: p.secrets.length };
  }

  /** 승리 많은 순 (같으면 승률, 그다음 판 수가 많은 순). 한 판이라도 끝낸 사람만. */
  leaderboard(me: string | null | undefined, limit = 10): LeaderRow[] {
    const list = [...this.profiles.values()].filter((p) => p.games > 0);
    list.sort((a, b) => b.wins - a.wins || b.wins / b.games - a.wins / a.games || b.games - a.games || a.createdAt - b.createdAt);
    const rows: LeaderRow[] = [];
    let rank = 0;
    let prev: Profile | null = null;
    list.slice(0, limit).forEach((p, i) => {
      // 승리와 판 수가 같으면 같은 순위
      if (!prev || prev.wins !== p.wins || prev.games !== p.games) rank = i + 1;
      prev = p;
      rows.push({ rank, nickname: p.nickname || '이름 없음', wins: p.wins, games: p.games, me: p.id === me });
    });
    return rows;
  }

  /** 한 판의 결과를 그 판에 앉은 사람마다 더한다. 같은 프로필이 두 자리에 앉았으면(한 기기로 두 자리) 한 번만 센다. */
  recordGame(entries: readonly GameEntry[], meta: { players: number; winPoints: number; map: string }, now = Date.now()): number {
    const seen = new Set<string>();
    let n = 0;
    for (const e of entries) {
      const p = this.profiles.get(e.profileId);
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      p.games += 1;
      if (e.won) p.wins += 1;
      p.bestScore = Math.max(p.bestScore, e.score);
      p.nickname = e.nickname;
      p.lastSeenAt = now;
      p.recent.unshift({ at: now, players: meta.players, rank: e.rank, score: e.score, winPoints: meta.winPoints, won: e.won, map: meta.map });
      if (p.recent.length > RECENT_MAX) p.recent.length = RECENT_MAX;
      n++;
    }
    if (n) this.schedule();
    return n;
  }

  /** 다른 기기와 연결할 6자리 코드를 만든다 (10분 동안 한 번만 쓸 수 있다). 같은 프로필의 예전 코드는 지운다. */
  createLinkCode(profileId: string, now = Date.now()): { code: string; expiresAt: number } | null {
    if (!this.profiles.has(profileId)) return null;
    this.pruneLinks(now);
    for (const [code, l] of this.links) if (l.profileId === profileId) this.links.delete(code);
    let code = '';
    do {
      code = String(randomInt(10 ** LINK_CODE_LENGTH)).padStart(LINK_CODE_LENGTH, '0');
    } while (this.links.has(code));
    const expiresAt = now + LINK_CODE_MS;
    this.links.set(code, { profileId, expiresAt });
    return { code, expiresAt };
  }

  /**
   * 연결 코드를 넣은 기기를 그 프로필에 더한다. 이 기기의 새 비밀 값을 정해 해시를 더하고, 기기에 저장할 값을 돌려준다.
   * 연결된 기기가 너무 많으면 가장 오래된 기기부터 뺀다.
   */
  redeemLinkCode(code: string, newSecret: string, now = Date.now()): Profile | null {
    this.pruneLinks(now);
    const l = this.links.get(code);
    if (!l || !isProfileSecret(newSecret)) return null;
    this.links.delete(code);
    const p = this.profiles.get(l.profileId);
    if (!p) return null;
    p.secrets.push(hash(newSecret));
    if (p.secrets.length > SECRETS_MAX) p.secrets.splice(0, p.secrets.length - SECRETS_MAX);
    p.lastSeenAt = now;
    this.schedule();
    return p;
  }

  private pruneLinks(now: number): void {
    for (const [code, l] of this.links) if (l.expiresAt <= now) this.links.delete(code);
  }

  /** 한 판도 끝내지 않은 프로필을 오래된 것부터 지운다 (메모리 상한에 닿았을 때만). */
  private dropUnplayed(): void {
    const idle = [...this.profiles.values()].filter((p) => p.games === 0).sort((a, b) => a.lastSeenAt - b.lastSeenAt);
    for (const p of idle.slice(0, Math.max(1, Math.floor(idle.length / 2)))) this.profiles.delete(p.id);
  }

  private schedule(): void {
    if (!this.file) return;
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.debounceMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** 기다리는 저장을 지금 쓴다. */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty || !this.file) return;
    this.dirty = false;
    try {
      const keep = [...this.profiles.values()].filter((p) => p.games > 0 || p.secrets.length > 1);
      writeFileAtomic(this.file, JSON.stringify({ format: FORMAT, savedAt: Date.now(), profiles: keep }));
    } catch (err) {
      this.dirty = true;
      this.log(`[전적] ${this.file} 에 쓰지 못했습니다: ${(err as Error).message}`);
      this.timer = setTimeout(() => this.flush(), 3000);
      (this.timer as { unref?: () => void }).unref?.();
    }
  }
}

function reviveProfile(raw: unknown): Profile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Profile>;
  if (!isProfileId(r.id) || !Array.isArray(r.secrets) || !r.secrets.every((s) => typeof s === 'string')) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    id: r.id,
    secrets: r.secrets.slice(-SECRETS_MAX),
    nickname: typeof r.nickname === 'string' ? r.nickname : '',
    createdAt: num(r.createdAt),
    lastSeenAt: num(r.lastSeenAt),
    games: num(r.games),
    wins: num(r.wins),
    bestScore: num(r.bestScore),
    recent: Array.isArray(r.recent) ? (r.recent.filter((g) => g && typeof g === 'object') as ProfileGame[]).slice(0, RECENT_MAX) : [],
  };
}
