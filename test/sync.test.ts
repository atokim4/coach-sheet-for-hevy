import { describe, expect, it } from 'vitest';
import type { RoutineBody } from '../src/core/routine.ts';
import { call, connect, Reconnect } from '../src/server/hevy.ts';
import { catchUp, disconnect, drainInbox, finished, pushWeek, tagOf, webhook } from '../src/server/sync.ts';
import { FakeHevy, templates } from './standin/hevy.ts';

const day = (n: number, week = 1, plan = 'p'): RoutineBody => ({
  title: `Day ${n + 1}`, notes: `Week ${week}\n[${tagOf(plan, n)}]`,
  exercises: [{ exercise_template_id: templates[0]!.id, superset_id: null, rest_seconds: 90, pinned_notes: [], sets: [{ type: 'normal', weight_kg: 60 + week, reps: 5, distance_meters: null, duration_seconds: null, rep_range: null }] }],
});
const week = (n: number, days = 3, plan = 'p') => ({ planId: plan, week: n, days: Array.from({ length: days }, (_, i) => day(i, n, plan)) });
const sets = (kg: number) => [{ title: 'x', exercise_template_id: templates[0]!.id, sets: [{ type: 'normal', weight_kg: kg, reps: 5, distance_meters: null, duration_seconds: null, rpe: null }] }];

async function start(pro = false) {
  const hevy = new FakeHevy(), user = hevy.addUser(undefined, pro), env = hevy.env();
  await connect(env, hevy.code(user));
  const train = (routine: string | null, kg = 61, at = hevy.now) => hevy.save(user, { routine_id: routine, title: 't', start_time: new Date(at).toISOString(), exercises: sets(kg) });
  const deliver = async (id: string) => { const h = hevy.hook(user, id); return webhook(env, h.raw, h.signature); };
  return { hevy, user, env, train, deliver };
}
const pushed = async (r: Promise<Awaited<ReturnType<typeof pushWeek>>>) => { const x = await r; if (x.state !== 'done') throw new Error(JSON.stringify(x)); return x.routines; };

describe('tokens', () => {
  it('spends a refresh token once although ten requests need it at the same moment', async () => {
    const { hevy, user, env } = await start();
    for (let round = 0; round < 5; round++) {
      hevy.now += 3600_000;
      await Promise.all(Array.from({ length: 10 }, () => call(env, user, 'GET', '/v1/routines?page=1&pageSize=10')));
    }
    expect(hevy.problems).toEqual([]);
    expect(hevy.calls.filter((c) => c.includes('/api/token'))).toHaveLength(6);
  });
  it('recovers when Hevy rejects a token early', async () => {
    const { hevy, user, env } = await start();
    hevy.access.clear();
    await Promise.all([1, 2, 3].map(() => call(env, user, 'GET', '/v1/routines?page=1&pageSize=10')));
    expect(hevy.problems).toEqual([]);
  });
  it('asks to connect again when the refresh token is gone, and does not loop', async () => {
    const { hevy, user, env } = await start();
    hevy.refresh.clear();
    hevy.now += 3600_000;
    await expect(call(env, user, 'GET', '/v1/routines')).rejects.toBeInstanceOf(Reconnect);
    const n = hevy.calls.length;
    await expect(call(env, user, 'GET', '/v1/routines')).rejects.toBeInstanceOf(Reconnect);
    expect(hevy.calls.length).toBe(n);
    await connect(env, hevy.code(user));
    await call(env, user, 'GET', '/v1/routines');
  });
  it('survives a refresh that takes longer than its lease', async () => {
    const { hevy, user, env } = await start();
    hevy.now += 3600_000;
    let first = true;
    const slow = { ...env, fetch: (async (u: string, i: RequestInit) => { const r = await env.fetch(u, i); if (first && u.includes('/api/token')) { first = false; await new Promise((r) => setTimeout(r, 40)); } return r; }) as typeof fetch };
    const a = call(slow, user, 'GET', '/v1/routines');
    await new Promise((r) => setTimeout(r, 10));
    hevy.now += 30_000;
    await call(env, user, 'GET', '/v1/routines').catch(() => {});
    await a;
    await call(env, user, 'GET', '/v1/routines');
  });
  it('stores no readable token', async () => {
    const { hevy, env } = await start();
    const row = JSON.stringify(env.DB.sqlite.prepare('SELECT * FROM account').all());
    for (const t of [...hevy.access.keys(), ...hevy.refresh.keys()]) expect(row).not.toContain(t);
  });
});

describe('routines', () => {
  it('moves the same routines to the next week instead of making new ones', async () => {
    const { hevy, user, env } = await start();
    const a = await pushed(pushWeek(env, user, week(1)));
    hevy.now += 1000;
    const b = await pushed(pushWeek(env, user, week(2)));
    expect(b).toEqual(a);
    expect(hevy.users.get(user)!.routines.size).toBe(3);
  });
  it('says there is no room before writing anything', async () => {
    const { hevy, user, env } = await start();
    for (const id of ['own-1', 'own-2']) hevy.users.get(user)!.routines.set(id, { id, title: 'Mine', exercises: [], updated_at: new Date(hevy.now).toISOString() });
    expect(await pushWeek(env, user, week(1))).toEqual({ state: 'no room', have: 2, need: 3, free: 2 });
    expect(hevy.users.get(user)!.routines.size).toBe(2);
  });
  it('does not make a second routine when the answer to the first got lost', async () => {
    const { hevy, user, env } = await start();
    let once = true;
    hevy.trouble = (m, p, moment) => { if (once && m === 'POST' && p === '/v1/routines' && moment === 'after') { once = false; throw new TypeError('connection lost'); } };
    await expect(pushWeek(env, user, week(1))).rejects.toThrow('connection lost');
    await pushed(pushWeek(env, user, week(1)));
    expect(hevy.users.get(user)!.routines.size).toBe(3);
  });
  it('stops before overwriting a routine the lifter changed', async () => {
    const { hevy, user, env } = await start();
    const [first] = await pushed(pushWeek(env, user, week(1)));
    hevy.now += 5000;
    hevy.users.get(user)!.routines.get(first!)!.updated_at = new Date(hevy.now).toISOString();
    expect(await pushWeek(env, user, week(2))).toEqual({ state: 'edited', days: [0] });
    await pushed(pushWeek(env, user, week(2), { overwriteEdits: true }));
  });
  it('pauses at the limit and finishes later without doubles', async () => {
    const { hevy, user, env } = await start(true);
    await pushed(pushWeek(env, user, week(1, 7), { overFreeLimit: true }));
    for (let w = 2; w <= 3; w++) await pushed(pushWeek(env, user, week(w, 7), { overFreeLimit: true }));
    const r = await pushWeek(env, user, week(4, 7), { overFreeLimit: true });
    expect(r).toEqual({ state: 'wait', written: 6, total: 7 });
    hevy.now += 300_000;
    await pushed(pushWeek(env, user, week(4, 7), { overFreeLimit: true }));
    expect(hevy.users.get(user)!.routines.size).toBe(7);
  });
});

describe('workouts', () => {
  it('refuses a wrong signature and a changed body', async () => {
    const { hevy, user, env } = await start();
    const h = hevy.hook(user, 'w');
    expect((await webhook(env, h.raw, null)).status).toBe(401);
    expect((await webhook(env, h.raw, 'sha256=' + '0'.repeat(64))).status).toBe(401);
    expect((await webhook(env, new Uint8Array([...h.raw, 32]), h.signature)).status).toBe(401);
    expect((await webhook(env, h.raw, h.signature)).status).toBe(200);
  });
  it('gives a workout to the week the routine stood for when it began', async () => {
    const { hevy, user, env, train } = await start();
    const [r] = await pushed(pushWeek(env, user, week(1)));
    hevy.now += 86400_000;
    const began = hevy.now;
    hevy.now += 3600_000;
    await pushed(pushWeek(env, user, week(2)));
    hevy.now += 1000;
    train(r!, 61, began); // logged late, after the move
    hevy.now += 86400_000;
    train(r!, 62);
    await catchUp(env, user);
    expect((await finished(env, user, 'p')).map((f) => [f.week, f.workout.exercises[0]!.sets[0]!.weight_kg])).toEqual([[1, 61], [2, 62]]);
  });
  it('sends a week again when its content changed, and nothing when it did not', async () => {
    const { hevy, user, env } = await start();
    const [r] = await pushed(pushWeek(env, user, week(1)));
    const kg = () => (hevy.users.get(user)!.routines.get(r!) as unknown as { exercises: { sets: { weight_kg: number }[] }[] }).exercises[0]!.sets[0]!.weight_kg;
    const writes = () => hevy.calls.filter((c) => /^(PUT|POST) .*routines/.test(c)).length, before = writes();
    await pushed(pushWeek(env, user, week(1)));
    expect(writes()).toBe(before);
    const heavier = week(1);
    heavier.days[0]!.exercises[0]!.sets[0]!.weight_kg = 99;
    await pushed(pushWeek(env, user, heavier));
    expect([kg(), writes()]).toEqual([99, before + 1]);
  });
  it('goes back to an earlier week and on again', async () => {
    const { hevy, user, env, train } = await start();
    const [r] = await pushed(pushWeek(env, user, week(1)));
    for (const n of [2, 1, 2]) { hevy.now += 3600_000; await pushed(pushWeek(env, user, week(n))); hevy.now += 60_000; train(r!, 60 + n); }
    await catchUp(env, user);
    expect((await finished(env, user, 'p')).map((f) => [f.week, f.workout.exercises[0]!.sets[0]!.weight_kg])).toEqual([[2, 62], [1, 61], [2, 62]]);
  });
  it('does not take its own write for an edit when the answer got lost', async () => {
    const { hevy, user, env, train } = await start();
    const [r] = await pushed(pushWeek(env, user, week(1, 1)));
    hevy.now += 3600_000;
    hevy.trouble = (m, _p, moment) => { if (m === 'PUT' && moment === 'after') { hevy.trouble = null; throw new TypeError('connection lost'); } };
    await expect(pushWeek(env, user, week(2, 1))).rejects.toThrow();
    hevy.now += 1000;
    await pushed(pushWeek(env, user, week(2, 1)));
    hevy.now += 1000;
    train(r!, 62);
    await catchUp(env, user);
    expect((await finished(env, user, 'p')).map((f) => f.week)).toEqual([2]);
  });
  it('keeps a delivery until the workout was really fetched', async () => {
    const { hevy, user, env, train, deliver } = await start();
    const [r] = await pushed(pushWeek(env, user, week(1)));
    await deliver(train(r!));
    hevy.trouble = () => { throw new TypeError('connection lost'); };
    await expect(drainInbox(env, user)).rejects.toThrow();
    hevy.trouble = null;
    await drainInbox(env, user);
    expect(await finished(env, user, 'p')).toHaveLength(1);
  });
  it('keeps nothing from workouts outside the plan', async () => {
    const { user, env, train, deliver } = await start();
    await pushed(pushWeek(env, user, week(1)));
    await deliver(train(null));
    await drainInbox(env, user);
    await catchUp(env, user);
    expect(env.DB.sqlite.prepare('SELECT count(*) n FROM workout').get()).toEqual({ n: 0 });
  });
  it('deletes everything on disconnect', async () => {
    const { user, env, train, deliver } = await start();
    const [r] = await pushed(pushWeek(env, user, week(1)));
    await deliver(train(r!));
    await drainInbox(env, user);
    await deliver('later');
    await disconnect(env, user);
    for (const t of ['account', 'slot', 'span', 'workout', 'inbox']) expect(env.DB.sqlite.prepare(`SELECT count(*) n FROM ${t}`).get()).toEqual({ n: 0 });
    expect((await deliver('after')).user).toBeUndefined();
  });

  // Random training life: lost, repeated and late deliveries, edits, deletions, broken connections.
  it('ends with exactly the workouts Hevy has, over 200 random histories', async () => {
    for (let seed = 1; seed <= 200; seed++) {
      let s = seed * 7919;
      const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      const { hevy, user, env, train, deliver } = await start(true);
      const mine = await pushed(pushWeek(env, user, week(1)));
      const made: string[] = [];
      hevy.trouble = (_m, p) => { if (p !== '/api/token' && rnd() < 0.08) throw new TypeError('connection lost'); };
      for (let step = 0; step < 30; step++) {
        hevy.now += Math.floor(rnd() * 40 * 60_000);
        const x = rnd();
        const quiet = (p: Promise<unknown>) => p.catch(() => {});
        if (x < 0.4) { const id = train(rnd() < 0.8 ? mine[Math.floor(rnd() * 3)]! : null, 50 + step); made.push(id); for (let k = Math.floor(rnd() * 3); k > 0; k--) await deliver(id); }
        else if (x < 0.5 && made.length) { const id = made[Math.floor(rnd() * made.length)]!, w = hevy.users.get(user)!.workouts.get(id); if (w) hevy.save(user, { ...w, exercises: sets(200 + step) }); }
        else if (x < 0.6 && made.length) { const id = made.splice(Math.floor(rnd() * made.length), 1)[0]!; hevy.remove(user, id); if (rnd() < 0.5) await deliver(id); }
        else if (x < 0.8) await quiet(Promise.allSettled([drainInbox(env, user), drainInbox(env, user)]));
        else await quiet(catchUp(env, user));
      }
      hevy.trouble = null;
      hevy.now += 1000;
      await drainInbox(env, user);
      await catchUp(env, user);
      const there = [...hevy.users.get(user)!.workouts.values()].filter((w) => mine.includes(w.routine_id!)).map((w) => `${w.id} ${w.exercises[0]!.sets[0]!.weight_kg}`).sort();
      const here = (await finished(env, user, 'p')).map((f) => `${f.workout.id} ${f.workout.exercises[0]!.sets[0]!.weight_kg}`).sort();
      expect(here, `seed ${seed}`).toEqual(there);
      expect(hevy.problems, `seed ${seed}`).toEqual([]);
    }
  }, 60_000);
});
