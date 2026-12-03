// 전적(프로필): 기기별 프로필 확인, 판 결과 기록, 순위표, 기기 잇기, 저장과 다시 읽기, 서버에서 판이 끝날 때 기록되는지.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LeaderRow, ProfileView, SessionInfo } from '../src/shared/protocol';
import { startServer, type RunningServer } from '../src/server/app';
import { ProfileStore } from '../src/server/profiles';
import { NAMES, TestClient } from './helpers';

const pid = (n: number) => `pf_testprofile${String(n).padStart(6, '0')}`;
const secret = (n: number, salt = 's') => `${salt}${'x'.repeat(39)}${n}`.slice(0, 48);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-profiles-'));

describe('ProfileStore', () => {
  it('처음 보는 번호는 새로 만들고, 비밀 값이 틀리거나 형식이 맞지 않으면 거절한다', () => {
    const store = new ProfileStore(null);
    const a = store.authenticate(pid(1), secret(1));
    expect(a?.id).toBe(pid(1));
    expect(store.authenticate(pid(1), secret(1))?.id).toBe(pid(1));
    expect(store.authenticate(pid(1), secret(2))).toBeNull();
    expect(store.authenticate('nope', secret(1))).toBeNull();
    expect(store.authenticate(pid(2), 'short')).toBeNull();
  });

  it('판 결과를 더하고 순위표는 승리 많은 순, 같으면 승률 순이다', () => {
    const store = new ProfileStore(null);
    for (const n of [1, 2, 3]) store.authenticate(pid(n), secret(n));
    const meta = { players: 3, winPoints: 10, map: 'hex' };
    store.recordGame(
      [
        { profileId: pid(1), nickname: '강나루', rank: 1, score: 10, won: true },
        { profileId: pid(2), nickname: '버들', rank: 2, score: 7, won: false },
        { profileId: pid(3), nickname: '돌다리', rank: 3, score: 4, won: false },
      ],
      meta,
    );
    store.recordGame(
      [
        { profileId: pid(2), nickname: '버들', rank: 1, score: 11, won: true },
        { profileId: pid(1), nickname: '강나루', rank: 2, score: 8, won: false },
      ],
      { ...meta, players: 2 },
    );
    store.recordGame([{ profileId: pid(3), nickname: '돌다리', rank: 1, score: 10, won: true }], { ...meta, players: 2 });
    const v = store.view(pid(1))!;
    expect(v).toMatchObject({ games: 2, wins: 1, bestScore: 10, nickname: '강나루' });
    expect(v.recent[0]).toMatchObject({ rank: 2, won: false, players: 2 });
    const board = store.leaderboard(pid(3));
    // 셋 다 1승: 승률이 높은 돌다리(2판 1승 = 50%)… 강나루·버들도 2판 1승이라 같은 순위
    expect(board.map((r) => r.wins)).toEqual([1, 1, 1]);
    expect(board.every((r) => r.rank === 1)).toBe(true);
    expect(board.filter((r) => r.me).map((r) => r.nickname)).toEqual(['돌다리']);
    expect(store.summary(pid(1))).toEqual({ wins: 1, games: 2 });
  });

  it('한 판에 같은 프로필이 두 자리에 앉아도 한 번만 센다', () => {
    const store = new ProfileStore(null);
    store.authenticate(pid(1), secret(1));
    const n = store.recordGame(
      [
        { profileId: pid(1), nickname: 'a', rank: 1, score: 10, won: true },
        { profileId: pid(1), nickname: 'b', rank: 2, score: 5, won: false },
      ],
      { players: 2, winPoints: 10, map: 'hex' },
    );
    expect(n).toBe(1);
    expect(store.summary(pid(1))).toEqual({ wins: 1, games: 1 });
  });

  it('연결 코드로 다른 기기를 이으면 두 기기 모두 같은 전적을 쓰고, 코드는 한 번만 쓴다', () => {
    const store = new ProfileStore(null);
    store.authenticate(pid(1), secret(1));
    const link = store.createLinkCode(pid(1))!;
    expect(link.code).toMatch(/^\d{6}$/);
    const linked = store.redeemLinkCode(link.code, secret(9, 'n'));
    expect(linked?.id).toBe(pid(1));
    expect(store.authenticate(pid(1), secret(1))?.id).toBe(pid(1));
    expect(store.authenticate(pid(1), secret(9, 'n'))?.id).toBe(pid(1));
    expect(store.redeemLinkCode(link.code, secret(8, 'n'))).toBeNull();
    // 만료된 코드는 쓸 수 없다
    const old = store.createLinkCode(pid(1), 0)!;
    expect(store.redeemLinkCode(old.code, secret(7, 'n'), 11 * 60 * 1000)).toBeNull();
  });

  it('판을 끝낸 프로필만 파일에 저장하고 다시 읽는다 (비밀 값은 해시로만)', () => {
    const file = path.join(tmp, 'unit', 'profiles.json');
    const a = new ProfileStore(file, { debounceMs: 0 });
    a.authenticate(pid(1), secret(1));
    a.authenticate(pid(2), secret(2));
    a.recordGame([{ profileId: pid(1), nickname: '강나루', rank: 1, score: 10, won: true }], { players: 2, winPoints: 10, map: 'islands' });
    a.flush();
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain(secret(1));
    const b = new ProfileStore(file);
    expect(b.load()).toBe(1);
    expect(b.summary(pid(1))).toEqual({ wins: 1, games: 1 });
    expect(b.authenticate(pid(1), secret(1))?.id).toBe(pid(1));
    expect(b.authenticate(pid(1), secret(2))).toBeNull();
  });

  it('망가진 파일은 옆으로 치우고 빈 채로 시작한다', () => {
    const file = path.join(tmp, 'broken', 'profiles.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ 망가짐');
    const s = new ProfileStore(file);
    expect(s.load()).toBe(0);
    expect(fs.readdirSync(path.dirname(file)).some((f) => f.startsWith('profiles.json.broken-'))).toBe(true);
  });
});

describe('서버: 판이 끝나면 앉은 사람의 전적에 기록한다', () => {
  let server: RunningServer;
  let url: string;
  const profilesFile = path.join(tmp, 'server', 'profiles.json');

  beforeAll(async () => {
    server = await startServer({ port: 0, host: '127.0.0.1', clientDir: null, profilesFile });
    url = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    await server.close();
  });

  const auth = (n: number, salt = 's') => ({ profileId: pid(100 + n), profileSecret: secret(100 + n, salt) });

  async function seated(n: number): Promise<{ clients: TestClient[]; code: string }> {
    const clients: TestClient[] = [];
    let code = '';
    for (let i = 0; i < n; i++) {
      const c = new TestClient(url, auth(i));
      await c.connected();
      const res = i === 0 ? await c.emit<SessionInfo>('room:create', { nickname: NAMES[i] }) : await c.emit<SessionInfo>('room:join', { code, nickname: NAMES[i] });
      if (!res.ok) throw new Error(res.error);
      c.session = res;
      code = res.roomCode;
      clients.push(c);
    }
    for (const c of clients) expect((await c.emit('room:ready', { ready: true })).ok).toBe(true);
    await clients[0].waitFor((v) => v.players.length === n && v.players.every((p) => p.ready));
    expect(await clients[0].emit('room:start', {})).toEqual({ ok: true });
    for (const c of clients) await c.waitFor((v) => v.phase === 'game');
    return { clients, code };
  }

  /** 승부를 빨리 내려고 서버의 게임 상태를 끝난 판으로 바꾸고, 상태가 바뀔 때처럼 확인을 돌린다. */
  function finish(code: string, winnerSeat = 0): void {
    const room = server.rooms.rooms.get(code)!;
    const g = room.game!;
    g.phase = 'finished';
    g.result = {
      ranking: g.order.map((playerId, i) => ({ playerId, score: 10 - i, resourceTotal: 0, rank: i + 1 })),
      winners: [g.order[winnerSeat]],
      decidedBy: 'score',
    } as never;
    server.rooms.syncClock(room);
  }

  it('자리에 프로필이 붙고, 판이 끝나면 판 수·승리·순위표가 쌓인다 (같은 판은 한 번만)', async () => {
    const { clients, code } = await seated(3);
    const room = server.rooms.rooms.get(code)!;
    expect(room.players.map((p) => p.profileId)).toEqual([0, 1, 2].map((i) => auth(i).profileId));
    finish(code);
    server.rooms.syncClock(room);
    const winnerId = room.game!.order[0];
    const winner = clients.find((c) => c.id === winnerId)!;
    const got = await winner.emit<{ profile: ProfileView; leaderboard: LeaderRow[] }>('profile:get', {});
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.profile).toMatchObject({ games: 1, wins: 1, bestScore: 10 });
    expect(got.leaderboard).toHaveLength(3);
    expect(got.leaderboard[0]).toMatchObject({ rank: 1, wins: 1, me: true });
    // 결과 창에 보일 통산 전적
    expect(room.players.find((p) => p.id === winnerId)!.record).toEqual({ wins: 1, games: 1 });
    server.flush();
    expect(JSON.parse(fs.readFileSync(profilesFile, 'utf8')).profiles).toHaveLength(3);
    clients.forEach((c) => c.close());
  });

  it('다른 기기에서 연결 코드를 넣으면 같은 전적을 쓰고, 틀린 코드는 거절한다', async () => {
    const a = new TestClient(url, auth(0));
    await a.connected();
    const link = await a.emit<{ code: string; expiresAt: number }>('profile:link', {});
    expect(link.ok).toBe(true);
    if (!link.ok) return;
    const b = new TestClient(url, auth(9, 'n'));
    await b.connected();
    const wrong = String((Number(link.code) + 1) % 1_000_000).padStart(6, '0');
    expect((await b.emit('profile:redeem', { code: wrong, secret: secret(500, 'n') })).ok).toBe(false);
    const ok = await b.emit<{ profileId: string; profile: ProfileView }>('profile:redeem', { code: link.code, secret: secret(500, 'n') });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.profileId).toBe(auth(0).profileId);
    expect(ok.profile.games).toBeGreaterThanOrEqual(1);
    // 새 비밀 값으로 다시 연결해도 같은 프로필이다
    const c = new TestClient(url, { profileId: auth(0).profileId, profileSecret: secret(500, 'n') });
    await c.connected();
    const got = await c.emit<{ profile: ProfileView }>('profile:get', {});
    expect(got.ok && got.profile.games).toBeGreaterThanOrEqual(1);
    [a, b, c].forEach((x) => x.close());
  });

  it('남의 프로필 번호를 틀린 비밀 값으로 보내면 프로필이 붙지 않는다', async () => {
    const c = new TestClient(url, { profileId: auth(0).profileId, profileSecret: secret(777, 'q') });
    await c.connected();
    const got = await c.emit<{ profile: ProfileView | null }>('profile:get', {});
    expect(got.ok && got.profile).toBeNull();
    c.close();
  });
});
