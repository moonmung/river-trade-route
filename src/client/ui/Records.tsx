// 처음 화면의 내 전적과 순위표, 다른 기기와 전적 잇기.
// 가입 없이 이 기기에 저장된 프로필(net/profile.ts)로 판이 끝날 때마다 서버가 전적을 쌓는다.
import { useEffect, useState } from 'react';
import { LINK_CODE_LENGTH, type LeaderRow, type ProfileGame, type ProfileView } from '../../shared/protocol';
import { MAP_SHAPE_LABEL } from '../../shared/maps';
import type { MapShape } from '../../shared/types';
import { client, type ClientSnapshot } from '../net/client';
import { AsyncButton } from './common';
import { showToast } from './toast';

function rate(wins: number, games: number): string {
  return games ? `${Math.round((wins / games) * 100)}%` : '-';
}

function gameLine(g: ProfileGame): string {
  const d = new Date(g.at);
  const when = `${d.getMonth() + 1}월 ${d.getDate()}일`;
  const map = MAP_SHAPE_LABEL[g.map as MapShape] ?? g.map;
  return `${when} · ${map} 맵 · ${g.players}명 중 ${g.rank}등 · ${g.score}점`;
}

/** 다른 기기와 잇기: 이 기기에서 코드 만들기, 다른 기기의 코드 넣기 */
function DeviceLink({ games, onLinked }: { games: number; onLinked: () => void }) {
  const [link, setLink] = useState<{ code: string; expiresAt: number } | null>(null);
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);

  const make = async () => {
    const res = await client.createLinkCode();
    if (!res.ok) return showToast(res.error, 'error');
    setLink({ code: res.code, expiresAt: res.expiresAt });
  };
  const redeem = async () => {
    const code = input.replace(/\D/g, '');
    if (code.length !== LINK_CODE_LENGTH) return showToast(`${LINK_CODE_LENGTH}자리 숫자 코드를 넣으세요.`, 'error');
    if (games > 0 && !window.confirm(`이 기기에 쌓인 전적(${games}판) 대신 코드를 만든 기기의 전적을 쓰게 됩니다. 이을까요?`)) return;
    const res = await client.redeemLinkCode(code);
    if (!res.ok) return showToast(res.error, 'error');
    showToast('다른 기기와 전적을 이었습니다.');
    setInput('');
    setOpen(false);
    onLinked();
  };

  if (!open) {
    return (
      <button type="button" className="btn btn-small records-link-open" onClick={() => setOpen(true)}>
        다른 기기와 전적 잇기
      </button>
    );
  }
  const minutes = link ? Math.max(1, Math.round((link.expiresAt - Date.now()) / 60000)) : 0;
  return (
    <div className="records-link">
      <p className="muted small">휴대폰을 바꾸거나 PC·휴대폰에서 같은 전적을 쓰려면, 전적이 있는 기기에서 코드를 만들고 다른 기기에서 그 코드를 넣으세요.</p>
      <div className="records-link-row">
        <AsyncButton className="btn btn-small" onClick={make}>
          이 기기에서 코드 만들기
        </AsyncButton>
        {link && (
          <span className="records-link-code" aria-live="polite">
            <b>{link.code}</b> <span className="muted small">{minutes}분 안에 다른 기기에 넣으세요</span>
          </span>
        )}
      </div>
      <div className="records-link-row">
        <input
          className="input records-link-input"
          inputMode="numeric"
          maxLength={LINK_CODE_LENGTH + 2}
          placeholder={'0'.repeat(LINK_CODE_LENGTH)}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="다른 기기에서 받은 코드"
        />
        <AsyncButton className="btn btn-small btn-primary" onClick={redeem}>
          코드 넣고 잇기
        </AsyncButton>
      </div>
    </div>
  );
}

export function Records({ snap }: { snap: ClientSnapshot }) {
  const [data, setData] = useState<{ profile: ProfileView | null; leaderboard: LeaderRow[] } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (snap.conn !== 'connected') return;
    let alive = true;
    void client.getProfile().then((res) => {
      if (alive && res.ok) setData({ profile: res.profile, leaderboard: res.leaderboard });
    });
    return () => {
      alive = false;
    };
  }, [snap.conn, snap.connectCount, tick]);
  if (!data) return null;
  const p = data.profile;
  const games = p?.games ?? 0;

  return (
    <section className="card records" aria-label="내 전적과 순위표">
      <h2>내 전적</h2>
      {games > 0 && p ? (
        <>
          <dl className="records-stats">
            <div>
              <dt>판 수</dt>
              <dd>{p.games}</dd>
            </div>
            <div>
              <dt>승리</dt>
              <dd>{p.wins}</dd>
            </div>
            <div>
              <dt>승률</dt>
              <dd>{rate(p.wins, p.games)}</dd>
            </div>
            <div>
              <dt>최고 점수</dt>
              <dd>{p.bestScore}</dd>
            </div>
          </dl>
          <ol className="records-recent" aria-label="최근 경기">
            {p.recent.slice(0, 5).map((g) => (
              <li key={g.at} className={g.won ? 'is-win' : ''}>
                <span className="records-result">{g.won ? '승리' : `${g.rank}등`}</span>
                <span className="muted small">{gameLine(g)}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="muted small">아직 끝낸 판이 없어요. 한 판을 끝까지 하면 이 기기에 전적이 쌓여요.</p>
      )}
      <DeviceLink games={games} onLinked={() => setTick((n) => n + 1)} />

      {data.leaderboard.length > 0 && (
        <>
          <h2>순위표</h2>
          <table className="records-board">
            <thead>
              <tr>
                <th>순위</th>
                <th>닉네임</th>
                <th>승리</th>
                <th>판 수</th>
                <th>승률</th>
              </tr>
            </thead>
            <tbody>
              {data.leaderboard.map((r, i) => (
                <tr key={i} className={r.me ? 'is-me' : ''}>
                  <td>{r.rank}</td>
                  <td>
                    {r.nickname}
                    {r.me && <span className="records-me"> 나</span>}
                  </td>
                  <td>{r.wins}</td>
                  <td>{r.games}</td>
                  <td>{rate(r.wins, r.games)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
