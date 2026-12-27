/** Added with the repairs. */
import { expect, it, vi } from 'vitest';
import { site, week, sets, A, B } from './kit.ts';
it('a long break is read in several goes, each within the 50 outside calls of one request', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = [...s.mine().keys()][0]!;
  for (let i = 0; i < 700; i++) { s.hevy.now += 20 * 60_000; s.train(id, i + 1); }
  const got = new Set<string>();
  let from = '', asked = 0;
  for (; asked < 200; asked++) {
    s.hevy.calls = []; s.hevy.windows.clear();
    const r = await (await s.go('POST', `/api/sync?plan=${A}${from}`)).json() as { finished: { workout: { id: string } }[]; next?: number; again?: true };
    expect(s.hevy.calls.length).toBeLessThan(10);
    expect(r.finished.length).toBeLessThanOrEqual(30);
    // Looking for new workouts and opening the stored ones are both work; one request does one of them.
    if (s.hevy.calls.length) expect(r.finished).toEqual([]);
    for (const f of r.finished) got.add(f.workout.id);
    if (r.again) continue;
    if (r.next === undefined) break;
    from = `&from=${r.next}`;
  }
  expect(got.size).toBe(700);
}, 30_000);
it('an edited routine after a lost answer is asked about, whether or not Hevy sends the note back', async () => {
  for (const notes of [false, true]) {
    const s = site(); s.hevy.sendsNotes = notes; await s.signIn(); await s.push(week(1));
    const id = [...s.mine().keys()][0]!;
    s.hevy.now += 1000; s.loseAnswer('PUT'); await s.push(week(2));
    s.edit(id, { exercises: sets(77) });
    expect((await s.push(week(2))).state).toBe('edited');
  }
});
it('a lost first write is not mistaken for a routine that was there before with the same content', async () => {
  const s = site(); await s.signIn();
  const w = week(1), { title, exercises } = w.days[0]!;
  s.mine().set('own', { id: 'own', title, exercises, updated_at: new Date(s.hevy.now).toISOString() } as any);
  s.hevy.trouble = (m, p) => { if (m === 'POST' && p === '/v1/routines') { s.hevy.trouble = null; throw new TypeError('never sent'); } };
  await s.push(w); await s.push(w);
  expect(s.mine().size).toBe(2);
  s.hevy.now += 1000; await s.push(week(2));
  expect((s.mine().get('own') as any).exercises[0].sets[0].weight_kg).toBe(61);
});
it('a dead token ends the connection, a refused app or a server fault does not', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const [status, error, broken] of [[400, 'invalid_grant', true], [400, 'something new', true], [400, 'invalid_client', false], [401, 'invalid_client', false], [401, '', false], [500, '', false]] as const) {
    const s = site(); await s.signIn();
    s.hevy.now += 2 * 3_600_000;
    s.hevy.trouble = (_m, p) => (p === '/api/token' ? new Response(JSON.stringify({ error }), { status }) : undefined);
    await s.go('GET', '/api/templates');
    expect((await (await s.go('GET', '/api/session')).json() as any).broken, `${status} ${error}`).toBe(broken);
  }
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  log.mockRestore();
});
it('results of the old plan stay with it when its routines move on', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = [...s.mine().keys()][0]!;
  s.hevy.now += 60_000; s.train(id, 61);
  s.hevy.now += 60_000; await s.push(week(1, 1, B));
  s.hevy.now += 60_000; s.train(id, 71);
  const kg = async (p: string) => (await s.sync(p)).body.map((f: any) => f.workout.exercises[0].sets[0].weight_kg);
  expect([await kg(A), await kg(B), s.mine().size]).toEqual([[61], [71], 1]);
});
