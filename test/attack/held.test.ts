/** Attacks that were expected to be survived. Logs what happened; a failure here is a fault too. */
import { createHmac } from 'node:crypto';
import { expect, it } from 'vitest';
import { handle } from '../../src/server/app.ts';
import { A, B, SITE, site, week } from './kit.ts';
const TABLES = ['account', 'session', 'slot', 'span', 'workout', 'inbox'];
const hook = async (s: ReturnType<typeof site>, raw: string | Uint8Array<ArrayBuffer>, sig?: string | null) => {
  const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw, bg: Promise<unknown>[] = [];
  const h = sig === undefined ? 'sha256=' + createHmac('sha256', s.hevy.secret).update(bytes).digest('hex') : sig;
  const r = await handle(new Request(SITE + '/api/hevy-webhook', { method: 'POST', body: bytes, headers: h ? { 'hevy-signature': h } : {} }), s.env, (p) => bg.push(p));
  await Promise.all(bg); return r.status;
};
const first = (s: ReturnType<typeof site>) => [...s.mine().keys()][0]!;
/** Runs `then` once, right after Hevy answered the matching call. */
const during = (s: ReturnType<typeof site>, match: (m: string, u: string) => boolean, then: () => Promise<unknown>) => {
  const real = s.env.fetch; let once = false;
  s.env.fetch = (async (u: string, i: RequestInit) => { const r = await real(u, i); if (!once && match(i.method ?? 'GET', u)) { once = true; await then(); } return r; }) as typeof fetch;
};
it('webhook: signatures, garbage, unknown user, huge, replay', async () => {
  const s = site(); await s.signIn(); await s.push(week(1)); s.hevy.now += 1000; const w = s.train(first(s), 61);
  const good = JSON.stringify({ type: 'workout.created', workoutId: w, userId: s.user });
  const out = { none: await hook(s, good, null), wrong: await hook(s, good, 'sha256=' + '0'.repeat(64)), garbage: await hook(s, '{', undefined), unknown: await hook(s, JSON.stringify({ type: 'workout.created', workoutId: w, userId: 'nobody' })), huge: await hook(s, 'x'.repeat(300_000)), ok: await hook(s, good), replay: await hook(s, good), signedNull: await hook(s, 'null') };
  expect(out).toMatchObject({ none: 401, wrong: 401, garbage: 400, unknown: 200, huge: 413, ok: 200, replay: 200 }); expect([s.count('workout'), s.count('inbox')]).toEqual([1, 0]);
});
it.each([
  ['push', (m: string) => m === 'PUT', (s: any) => s.push(week(2))],
  ['drain', (_m: string, u: string) => /workouts\/[^e]/.test(u) || u.includes('/events'), (s: any) => s.sync()],
  ['refresh', (_m: string, u: string) => u.includes('/api/token'), (s: any) => { s.hevy.now += 2 * 3_600_000; return s.sync(); }],
])('disconnect during %s leaves no row', async (_n, match, act) => {
  const s = site(); await s.signIn(); await s.push(week(1)); s.hevy.now += 1000; s.train(first(s), 61);
  during(s, match, () => s.go('POST', '/api/disconnect'));
  const r = await act(s); console.log(JSON.stringify(r), TABLES.map((t) => s.count(t)).join());
  expect(TABLES.map((t) => s.count(t))).toEqual([0, 0, 0, 0, 0, 0]);
});
it('disconnect and reconnect during a sync: no old workout comes back', async () => {
  const s = site(); await s.signIn(); await s.push(week(1)); s.hevy.now += 1000; s.train(first(s), 61);
  during(s, (_m, u) => u.includes('/events'), async () => { const b = s.browser(); await s.go('POST', '/api/disconnect'); await b.signIn(); });
  await s.sync(); expect([s.count('account'), s.count('workout'), s.count('span'), s.count('slot')]).toEqual([1, 0, 0, 0]);
});
it('two users with the same routine_id and plan_id see only their own', async () => {
  const s = site(), bob = s.hevy.addUser(); await s.signIn(); await s.push(week(1)); const id = first(s);
  const b = s.browser(); await b.signIn(bob); await b.push(week(1));
  const bobs = s.hevy.users.get(bob)!.routines, bid = [...bobs.keys()][0]!;
  s.env.DB.sqlite.prepare('UPDATE span SET routine_id = ? WHERE routine_id = ?').run(id, bid);
  s.hevy.now += 1000; s.train(id, 61); s.hevy.save(bob, { routine_id: id, title: 't', start_time: new Date(s.hevy.now).toISOString(), exercises: [] });
  const [x, y] = [await s.sync(), await b.sync()]; expect([x.body.length, y.body.length]).toEqual([1, 1]); expect(x.body[0].workout.id).not.toBe(y.body[0].workout.id);
});
it('refresh: 5xx and unspent timeout recover; spent-then-lost asks to reconnect and keeps the data', async () => {
  const s = site(); await s.signIn(); await s.push(week(1)); s.hevy.now += 1000; s.train(first(s), 61); await s.sync();
  const once = (f: () => Response | void, at = 'before') => { s.hevy.trouble = (_m, p, w) => { if (p === '/api/token' && w === at) { s.hevy.trouble = null; return f(); } }; };
  const seen: number[] = [];
  s.hevy.now += 7_200_000; once(() => new Response(null, { status: 503 })); seen.push((await s.sync()).status, (await s.sync()).status);
  s.hevy.now += 7_200_000; once(() => { throw new TypeError('x'); }); seen.push((await s.sync()).status, (await s.sync()).status);
  s.hevy.now += 7_200_000; once(() => { throw new TypeError('x'); }, 'after'); seen.push((await s.sync()).status, (await s.sync()).status);
  await s.signIn(); const r = await s.sync(); seen.push(r.status); console.log(seen.join());
  expect(seen).toEqual([502, 200, 502, 200, 502, 401, 200]); expect(r.body).toHaveLength(1);
});
it('week change during a workout, later edit, deletion, late webhook of a deleted workout', async () => {
  const s = site(); await s.signIn(); await s.push(week(1)); const id = first(s);
  s.hevy.now += 60_000; const began = s.hevy.now; s.hevy.now += 60_000; await s.push(week(2)); s.hevy.now += 60_000; const w = s.train(id, 61, began);
  expect((await s.sync()).body.map((f: any) => f.week)).toEqual([1]);
  s.hevy.now += 30 * 86_400_000; s.hevy.save(s.user, { ...s.hevy.users.get(s.user)!.workouts.get(w)!, exercises: [] }); expect((await s.sync()).body[0].workout.exercises).toEqual([]);
  s.hevy.now += 86_400_000; s.hevy.remove(s.user, w); await s.sync(); await hook(s, JSON.stringify({ type: 'workout.created', workoutId: w, userId: s.user }));
  expect((await s.sync()).body).toEqual([]);
});
it('workout deleted while its webhook fetch is in the air is gone after the next look', async () => {
  const s = site(); await s.signIn(); await s.push(week(1)); s.hevy.now += 1000; const w = s.train(first(s), 61), other = s.browser(); other.jar.set('__Host-session', s.jar.get('__Host-session')!);
  during(s, (_m, u) => u.endsWith(w), async () => { s.hevy.now += 1000; s.hevy.remove(s.user, w); const { catchUp } = await import('../../src/server/sync.ts'); await catchUp(s.env, s.user); });
  await hook(s, JSON.stringify({ type: 'workout.created', workoutId: w, userId: s.user })); const mid = s.count('workout');
  s.hevy.now += 86_400_000; const r = await s.sync(); console.log('in between', mid, 'after', r.body.length); expect(r.body).toEqual([]);
});
it('two tabs with different weeks; full account; deleted routine; 5xx mid-week', async () => {
  const s = site(); await s.signIn(); expect((await Promise.all([s.push(week(1, 3)), s.push(week(2, 3))])).map((r) => r.status).sort()).toEqual([200, 409]);
  s.hevy.now += 1000; s.mine().delete(first(s)); expect((await s.push(week(3, 3))).state).toBe('done'); expect(s.mine().size).toBe(3);
  let n = 0; s.hevy.now += 1000; s.hevy.trouble = (m, _p, w) => (m === 'PUT' && w === 'before' && ++n === 2 ? new Response(null, { status: 500 }) : undefined);
  expect((await s.push(week(4, 3))).status).toBe(502); s.hevy.trouble = null; expect((await s.push(week(4, 3))).state).toBe('done'); expect(s.mine().size).toBe(3);
  const f = site(); for (const x of 'abcd') f.mine().set(x, { id: x, title: x, updated_at: 'x' } as any); await f.signIn(); expect(await f.push(week(1))).toMatchObject({ state: 'no room' }); expect(f.hevy.calls.some((c) => /^(POST|PUT) .*routines/.test(c))).toBe(false);
});
it('bodies: garbage, oversized, a foreign plan', async () => {
  const s = site(); await s.signIn();
  for (const b of [null, [], 'x', { ...week(1), pad: 'x'.repeat(250_000) }]) expect((await s.push(b as object)).status).toBe(400);
  expect((await s.sync("' OR 1=1 --")).body).toEqual([]); expect((await s.sync(B)).body).toEqual([]); void A;
});
