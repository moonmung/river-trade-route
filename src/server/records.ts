// 끝난 판의 결과를 전적(프로필)에 옮긴다. app.ts 가 RoomManager.onGameEnd 에서 부른다.
import type { ProfileStore } from './profiles';
import type { Room } from './rooms';

/** 끝난 판을 앉은 사람의 프로필에 더하고, 결과 창에 보일 통산 전적을 맞춘다. 기록한 사람 수를 돌려준다. */
export function recordFinishedGame(room: Room, profiles: ProfileStore, now = Date.now()): number {
  const g = room.game;
  const result = g?.result;
  if (!g || g.phase !== 'finished' || !result) return 0;
  const winners = new Set(result.winners);
  const entries = [];
  for (const r of result.ranking) {
    const player = room.players.find((p) => p.id === r.playerId);
    if (!player?.profileId) continue;
    entries.push({ profileId: player.profileId, nickname: player.nickname, rank: r.rank, score: r.score, won: winners.has(r.playerId) });
  }
  const n = entries.length ? profiles.recordGame(entries, { players: result.ranking.length, winPoints: g.winPoints, map: room.map.shape }, now) : 0;
  for (const p of room.players) p.record = profiles.summary(p.profileId);
  return n;
}
