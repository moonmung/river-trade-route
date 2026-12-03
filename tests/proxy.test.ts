// 프록시(Caddy) 뒤에서 "서버를 켠 PC에서만" 판정: X-Forwarded-For 의 진짜 접속 주소로 본다.
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server/app';
import { clientAddress } from '../src/server/net';

describe('clientAddress', () => {
  it('프록시를 믿지 않으면 헤더를 무시한다', () => {
    expect(clientAddress('127.0.0.1', '203.0.113.9', false)).toBe('127.0.0.1');
  });
  it('프록시(루프백)에서 온 연결이면 X-Forwarded-For 의 마지막 주소를 쓴다', () => {
    expect(clientAddress('::ffff:127.0.0.1', '1.2.3.4, 203.0.113.9', true)).toBe('203.0.113.9');
    expect(clientAddress('127.0.0.1', ['10.0.0.1', '203.0.113.9'], true)).toBe('203.0.113.9');
  });
  it('프록시가 아닌 곳에서 온 연결은 헤더를 무시한다 (꾸민 헤더로 서버 PC 흉내 막기)', () => {
    expect(clientAddress('203.0.113.9', '127.0.0.1', true)).toBe('203.0.113.9');
  });
  it('헤더가 없으면 직접 연결 주소', () => {
    expect(clientAddress('127.0.0.1', undefined, true)).toBe('127.0.0.1');
  });
});

describe('프록시 뒤 서버: 남은 방 목록은 서버 PC 에서만', () => {
  let server: RunningServer;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = await startServer({ port: 0, host: '127.0.0.1', clientDir: null, trustProxy: true });
    url = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await server.close();
  });

  async function listFrom(forwardedFor?: string): Promise<{ ok: boolean; code?: string }> {
    const s = connect(url, {
      forceNew: true,
      transports: ['websocket'],
      reconnection: false,
      extraHeaders: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
    });
    sockets.push(s);
    await new Promise<void>((resolve, reject) => {
      s.once('connect', () => resolve());
      s.once('connect_error', reject);
    });
    return (await s.timeout(5000).emitWithAck('rooms:list', {})) as { ok: boolean; code?: string };
  }

  it('바깥 주소에서 프록시를 거쳐 오면 거절한다', async () => {
    expect(await listFrom('203.0.113.9')).toMatchObject({ ok: false, code: 'NOT_ALLOWED' });
  });

  it('서버 안에서 프록시를 거쳐 오거나(127.0.0.1) 직접 오면 된다', async () => {
    expect((await listFrom('127.0.0.1')).ok).toBe(true);
    expect((await listFrom()).ok).toBe(true);
  });
});
