/** Answers in the form the real Hevy gave on 2026-12-27, where it differed from what its description led us to expect. */
import { expect, it, vi } from 'vitest';
import { site, week } from './kit.ts';
const plan = async (s: ReturnType<typeof site>) => (await (await s.go('GET', '/api/session')).json() as any).plan;
const refuse = (s: ReturnType<typeof site>, method: string, after = 0) => { let n = 0; s.hevy.trouble = (m, p, when) => (m === method && p.startsWith('/v1/routines') && when === 'before' && ++n > after ? new Response(JSON.stringify({ error: 'Expected object, received null' }), { status: 400 }) : undefined); };

it('a week refused at its first routine leaves the week before whole', async () => {
  const s = site(); await s.signIn(); await s.push(week(1, 3)); s.hevy.now += 1000;
  refuse(s, 'PUT');
  expect((await s.push(week(2, 3))).status).toBe(502);
  expect(await plan(s)).toEqual({ planId: week().planId, week: 1 });
});
it('refused at its second routine: the new week is partly there', async () => {
  const s = site(); await s.signIn(); await s.push(week(1, 3)); s.hevy.now += 1000;
  refuse(s, 'PUT', 1); await s.push(week(2, 3));
  expect(await plan(s)).toMatchObject({ week: 2, half: true });
});
it('a half week stays half when the next try is refused at once, and is whole after a good one', async () => {
  const s = site(); await s.signIn(); await s.push(week(1, 3)); s.hevy.now += 1000;
  refuse(s, 'PUT', 1); await s.push(week(2, 3));
  refuse(s, 'PUT'); s.hevy.now += 1000; await s.push(week(2, 3));
  expect(await plan(s)).toMatchObject({ week: 2, half: true });
  s.hevy.trouble = null; await s.push(week(2, 3));
  expect(await plan(s)).toEqual({ planId: week().planId, week: 2 });
});
it('a first routine whose answer got lost is found later, and its week counts as partly there', async () => {
  const s = site(); await s.signIn(); await s.push(week(1, 3)); s.hevy.now += 1000;
  s.loseAnswer('PUT'); await s.push(week(2, 3));
  expect(await plan(s)).toEqual({ planId: week().planId, week: 1 }); // nobody knows yet
  await s.sync();
  expect(await plan(s)).toMatchObject({ week: 2, half: true });
});
it('a refused app named only in `message` does not end the connection', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const s = site(); await s.signIn(); s.hevy.now += 2 * 3_600_000;
  s.hevy.trouble = (_m, p) => (p === '/api/token' ? new Response(JSON.stringify({ message: 'invalid_client' }), { status: 400 }) : undefined);
  await s.go('GET', '/api/templates');
  expect((await (await s.go('GET', '/api/session')).json() as any).broken).toBe(false);
  log.mockRestore();
});
it('the routine limit is known by its code, whichever field carries it', async () => {
  const s = site(); await s.signIn();
  s.hevy.trouble = (m, p) => (m === 'POST' && p === '/v1/routines' ? new Response(JSON.stringify({ message: 'routine-limit-exceeded' }), { status: 403 }) : undefined);
  expect((await s.push(week(1))).state).toBe('no room');
});
it('an answer that is plain text or empty JSON is an answer, not a lost connection', async () => {
  for (const [text, said] of [["Forbidden access to scope 'modify-routine'", 'Hevy answered 403'], ['null', 'Hevy answered 403'], ['{"message":"Forbidden access to scope \'modify-routine\'"}', "Forbidden access to scope 'modify-routine'"]] as const) {
    const s = site(); await s.signIn();
    s.hevy.trouble = (m, p) => (m === 'POST' && p === '/v1/routines' ? new Response(text, { status: 403 }) : undefined);
    const r = await s.push(week(1));
    expect(r.error).toBe('hevy'); expect(r.message).toContain(said);
    expect(s.count('pending')).toBe(0);
  }
});
it('a workout that is gone (404 in plain text) leaves the inbox', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = s.train([...s.mine().keys()][0]!, 61); const h = s.hevy.hook(s.user, id);
  s.hevy.remove(s.user, id);
  await (await import('../../src/server/sync.ts')).webhook(s.env, h.raw, h.signature);
  expect(s.count('inbox')).toBe(1);
  expect((await s.sync()).status).toBe(200);
  expect(s.count('inbox')).toBe(0);
});
