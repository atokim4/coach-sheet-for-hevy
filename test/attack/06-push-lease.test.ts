import { expect, it } from 'vitest';
import { site, week } from './kit.ts';
it('a write that hangs is given up long before the lock ends, and a second press makes no doubles', async () => {
  const s = site(true); await s.signIn();
  let signal: unknown;
  const real = s.env.fetch;
  s.env.fetch = (async (u: string, i: RequestInit) => { if (i.method !== 'POST' || !u.endsWith('/v1/routines')) return real(u, i); s.env.fetch = real; signal = i.signal; s.hevy.now += 10_000; throw new DOMException('too slow', 'TimeoutError'); }) as typeof fetch;
  expect((await s.push(week(1, 2))).status).toBe(502);
  expect(signal).toBeInstanceOf(AbortSignal);
  expect((await s.push(week(1, 2))).state).toBe('done');
  expect(s.mine().size).toBe(2);
});
it('no write is begun when the lock could end before it does', async () => {
  const s = site(true); await s.signIn();
  const begun: number[] = [], from = s.hevy.now;
  s.hevy.trouble = (m, p, when) => { if (m === 'POST' && p === '/v1/routines') { if (when === 'before') begun.push(s.hevy.now - from); else s.hevy.now += 9_000; } };
  const r = await s.push({ ...week(1, 12), overFreeLimit: true });
  expect([r.status, r.error]).toEqual([502, 'hevy']);
  expect(Math.max(...begun)).toBeLessThanOrEqual(60_000);
  expect((await s.push({ ...week(1, 12), overFreeLimit: true })).state).toBe('done');
  expect(s.mine().size).toBe(12);
});
it('a request that lost its lock does not open the lock of the next one', async () => {
  const s = site(true); await s.signIn();
  s.hevy.trouble = (m, _p, when) => { if (m === 'POST' && when === 'after') { s.env.DB.sqlite.prepare('UPDATE account SET busy_until = ?').run(s.hevy.now + 999_999); s.hevy.trouble = null; } };
  await s.push(week(1));
  expect((await s.push(week(1))).status).toBe(409);
});
