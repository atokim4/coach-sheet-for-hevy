/** Two lifters of one coach: the same file, the same routine and workout IDs, weeks that overlap. Neither may see, change or slow down the other. */
import { describe, expect, it } from 'vitest';
import type { RoutineBody } from '../src/core/routine.ts';
import { handle, sweep } from '../src/server/app.ts';
import { call } from '../src/server/hevy.ts';
import { catchUp, currentPlan, disconnect, drainInbox, finished, pick, pickable, pushWeek, settle, unpick, tagOf, webhook } from '../src/server/sync.ts';
import { FakeHevy, templates } from './standin/hevy.ts';
import { results } from './standin/results.ts';

const PLAN = 'abcdef123456', NEXT = 'ffffff000000', SITE = 'https://coach.example', MIN = 60_000;
const TABLES = ['account', 'session', 'slot', 'span', 'workout', 'inbox', 'pending', 'pick'];
const day = (n: number, week: number, kg: number, plan: string): RoutineBody => ({
  title: `Day ${n + 1}`, notes: `Week ${week}\n[${tagOf(plan, n)}]`,
  exercises: [{ exercise_template_id: templates[0]!.id, superset_id: null, rest_seconds: 90, pinned_notes: [], sets: [{ type: 'normal', weight_kg: kg, reps: 5, distance_meters: null, duration_seconds: null, rep_range: null }] }],
});
const plan = (week: number, kg: number, id = PLAN) => ({ planId: id, week, days: [day(0, week, kg, id), day(1, week, kg, id)] });

/** `turn` decides whose rows come first in every table: without a filter the first row wins. */
async function pair(turn: 'a first' | 'b first') {
  const hevy = new FakeHevy(), env = Object.assign(hevy.env(), { PICK_USERS: '*' }), one = '00000000-0000-4000-8000-000000000001', two = '00000000-0000-4000-8000-000000000002';
  const a = hevy.addUser(turn === 'a first' ? one : two), b = hevy.addUser(turn === 'a first' ? two : one);
  const jars = new Map<string, string>(), marks = new Map<string, string>(), wait: Promise<unknown>[] = [];
  const go = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await handle(new Request(SITE + path, { method, headers: { cookie: jars.get(who) ?? '', origin: SITE, 'content-type': 'application/json', 'x-account': marks.get(who) ?? '' }, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) }), env, (p) => wait.push(p));
    const set = r.headers.getSetCookie().filter((c) => !/Max-Age=0/.test(c)).map((c) => c.split(';')[0]);
    if (set.length) jars.set(who, set.join('; '));
    await Promise.all(wait.splice(0));
    return r;
  };
  const train = (who: string, id: string, routine: string, kg: number, at = hevy.now) => hevy.save(who, { id, routine_id: routine, title: 't', start_time: new Date(at).toISOString(), exercises: [{ title: 'x', exercise_template_id: templates[0]!.id, sets: [{ type: 'normal', weight_kg: kg, reps: 5, distance_meters: null, duration_seconds: null, rpe: null }] }] });
  const hook = (who: string, id: string) => { const h = hevy.hook(who, id); return webhook(env, h.raw, h.signature); };
  const rows = (who: string) => TABLES.map((t) => env.DB.sqlite.prepare(`SELECT * FROM ${t} WHERE user_id = ? ORDER BY 1, 2, 3`).all(who));
  const kilos = async (who: string, id = PLAN) => (await finished(env, who, id)).filter((f) => !f.picked).map((f) => [f.week, f.day, f.workout.exercises[0]!.sets[0]!.weight_kg]);

  for (const who of [a, b].sort()) {
    const state = new URL((await go(who, 'GET', '/api/auth/start')).headers.get('location')!).searchParams.get('state');
    await go(who, 'GET', `/oauth/callback?code=${hevy.code(who)}&state=${state}`);
    marks.set(who, (await (await go(who, 'GET', '/api/session')).json() as { me: string }).me);
    hevy.now += 1000;
  }
  // Both send week 1; then B alone goes on to week 5, so the same routine stands for different weeks at one moment.
  for (const [who, kg] of [[a, 50], [b, 90]] as const) { hevy.ids = ['routine-1', 'routine-2']; await pushWeek(env, who, plan(1, kg)); hevy.now += MIN; }
  await pushWeek(env, b, plan(5, 95));
  hevy.now += MIN;
  train(a, 'workout-1', 'routine-1', 51); train(b, 'workout-1', 'routine-1', 96);
  await hook(a, 'workout-1'); await hook(b, 'workout-1');
  await drainInbox(env, a); await drainInbox(env, b);
  hevy.now += MIN;
  // One more each, noted but not fetched yet.
  train(a, 'workout-2', 'routine-2', 52); train(b, 'workout-2', 'routine-2', 97);
  await hook(a, 'workout-2'); await hook(b, 'workout-2');
  hevy.now += MIN;
  // The same free workout ID for both, taken in for different days.
  for (const [who, kg, week] of [[a, 40, 2], [b, 80, 6]] as const) {
    hevy.save(who, { id: 'free-1', routine_id: null, title: 'free', start_time: new Date(hevy.now).toISOString(), exercises: [{ title: 'x', exercise_template_id: templates[0]!.id, sets: [{ type: 'normal', weight_kg: kg, reps: 5, distance_meters: null, duration_seconds: null, rpe: null }] }] });
    await pick(env, who, { workoutId: 'free-1', planId: PLAN, week, day: 1 });
  }
  hevy.now += MIN;
  // Rows of B that would answer for A if a filter were missing: the same moment, an earlier one, the next plan, a delivery only B has, a later mark.
  const put = (sql: string, ...v: (string | number)[]) => env.DB.sqlite.prepare(sql).run(...v);
  for (const { routine_id, since } of env.DB.sqlite.prepare('SELECT routine_id, since FROM span WHERE user_id = ?').all(a) as { routine_id: string; since: number }[]) {
    put('INSERT INTO span VALUES (?, ?, ?, 7, 1, ?)', b, routine_id, PLAN, since);
    put('INSERT INTO span VALUES (?, ?, ?, 8, 1, ?)', b, routine_id, PLAN, since - 60 * MIN);
  }
  put('INSERT INTO pending VALUES (?, 0, ?, 9, ?, ?, ?, ?, 1)', b, NEXT, 'routine-1', '[]', 'x', 'x');
  put('INSERT INTO inbox VALUES (?, ?, 1)', b, 'only-b');
  put('UPDATE account SET half = 1, events_since = ? WHERE user_id = ?', '2028-01-01T00:00:00Z', b);
  return { hevy, env, a, b, go, train, hook, rows, kilos };
}

describe.each(['a first', 'b first'] as const)('what A does leaves B alone (%s)', (turn) => {
  const quiet = async (act: (s: Awaited<ReturnType<typeof pair>>) => Promise<void>) => {
    const s = await pair(turn), before = s.rows(s.b);
    expect(before.every((r) => r.length > 0)).toBe(true); // B has something to lose in every table
    await act(s);
    expect(s.rows(s.b)).toEqual(before);
    expect(s.hevy.problems).toEqual([]);
  };

  it('results: only A\'s numbers, in A\'s weeks', () => quiet(async (s) => {
    expect(await s.kilos(s.a)).toEqual([[1, 0, 51]]);
    expect(await s.kilos(s.b)).toEqual([[5, 0, 96]]);
    await drainInbox(s.env, s.a);
    expect(await s.kilos(s.a)).toEqual([[1, 0, 51], [1, 1, 52]]);
    expect(s.rows(s.a)[5]).toEqual([]);
  }));
  it('B\'s workout under a routine ID that both have never reaches A, not even with B\'s span over it', () => quiet(async (s) => {
    s.hevy.now += MIN;
    s.hevy.calls = [];
    expect(await currentPlan(s.env, s.a)).toEqual({ planId: PLAN, week: 1 });
    expect(await currentPlan(s.env, s.b)).toEqual({ planId: PLAN, week: 5, half: true });
    const seen = await results((p) => s.go(s.a, 'POST', p), PLAN) as { finished: { week: number; workout: { exercises: { sets: { weight_kg: number }[] }[] } }[] };
    expect(seen.finished.map((f) => [f.week, f.workout.exercises[0]!.sets[0]!.weight_kg])).toEqual([[1, 51], [1, 52], [2, 40]]);
    expect(s.hevy.calls.join()).not.toContain('/v1/routines'); // B's unanswered write is not A's to look up
  }));
  it('events: edits and deletions', () => quiet(async (s) => {
    s.train(s.a, 'workout-1', 'routine-1', 55, s.hevy.now - 3 * MIN);
    await catchUp(s.env, s.a);
    expect(await s.kilos(s.a)).toContainEqual([1, 0, 55]);
    s.hevy.now += MIN;
    s.hevy.remove(s.a, 'workout-1');
    await catchUp(s.env, s.a);
    expect(await s.kilos(s.a)).toEqual([[1, 1, 52]]);
    expect(await s.kilos(s.b)).toEqual([[5, 0, 96]]);
  }));
  it('a workout from a routine only B has is not stored for A', () => quiet(async (s) => {
    s.env.DB.sqlite.prepare('UPDATE span SET routine_id = ? WHERE user_id = ? AND routine_id = ?').run('routine-9', s.a, 'routine-2');
    await drainInbox(s.env, s.a);
    expect(s.rows(s.a)[4]).toHaveLength(1);
  }));
  it('a workout begun before the first week was sent, and only A\'s own deliveries fetched', () => quiet(async (s) => {
    s.train(s.a, 'workout-0', 'routine-1', 49, s.hevy.now - 300 * MIN);
    await s.hook(s.a, 'workout-0');
    await drainInbox(s.env, s.a);
    expect(await s.kilos(s.a)).toEqual([[1, 0, 49], [1, 0, 51], [1, 1, 52]]);
    expect(s.hevy.calls.join()).not.toContain('only-b');
  }));
  it('the next week, a new plan, and the wait while it is written', () => quiet(async (s) => {
    s.env.DB.sqlite.prepare('UPDATE account SET busy_until = 0 WHERE user_id = ?').run(s.a);
    expect(await (await s.go(s.a, 'POST', '/api/push-week', plan(2, 53))).json()).toMatchObject({ state: 'done', routines: ['routine-1', 'routine-2'] });
    s.hevy.now += MIN;
    expect(await pushWeek(s.env, s.a, plan(1, 54, NEXT))).toMatchObject({ state: 'done', routines: ['routine-1', 'routine-2'] });
    expect([...s.hevy.users.get(s.b)!.routines.values()].map((r) => r.notes)).toEqual([`Week 5\n[${tagOf(PLAN, 0)}]`, `Week 5\n[${tagOf(PLAN, 1)}]`]);
  }));
  it('a lost answer looked up afterwards', () => quiet(async (s) => {
    s.hevy.trouble = (m, _p, moment) => { if (m === 'PUT' && moment === 'after') { s.hevy.trouble = null; throw new TypeError('lost'); } };
    await expect(pushWeek(s.env, s.a, plan(2, 53))).rejects.toThrow('lost');
    s.hevy.now += MIN;
    expect(s.rows(s.a)[6]).toHaveLength(1);
    s.env.DB.sqlite.prepare("UPDATE account SET events_since = '2027-06-01T00:00:00.000Z' WHERE user_id = ?").run(s.a);
    await settle(s.env, s.a);
    expect(s.rows(s.a)[6]).toEqual([]);
    expect(await currentPlan(s.env, s.a)).toEqual({ planId: PLAN, week: 2, half: true });
    expect(await currentPlan(s.env, s.b)).toEqual({ planId: PLAN, week: 5, half: true });
    // Refused outright: the note goes, B's stays.
    s.hevy.trouble = (m) => (m === 'PUT' ? new Response('{}', { status: 400 }) : undefined);
    await expect(pushWeek(s.env, s.a, plan(3, 54))).rejects.toThrow();
    expect(s.rows(s.a)[6]).toEqual([]);
  }));
  it('a delivery Hevy cannot hand out', () => quiet(async (s) => {
    s.hevy.trouble = (_, path) => (path === '/v1/workouts/workout-2' ? new Response('{}', { status: 500 }) : undefined);
    s.hevy.now += MIN;
    await drainInbox(s.env, s.a);
    expect(s.rows(s.a)[5]).toMatchObject([{ workout_id: 'workout-2', arrived: s.hevy.now }]);
  }));
  it('a token refresh that works, fails or is refused', () => quiet(async (s) => {
    const own = [...s.hevy.access].filter(([, v]) => v.user === s.a);
    for (const [k] of own) s.hevy.access.delete(k);
    await call(s.env, s.a, 'GET', '/v1/routines?page=1&pageSize=10');
    for (const lost of [() => { throw new Error('gone'); }, () => new Response(null, { status: 500 })]) {
      for (const [k, v] of s.hevy.access) if (v.user === s.a) s.hevy.access.delete(k);
      s.hevy.trouble = (_, path) => (path === '/api/token' ? lost() : undefined);
      await expect(call(s.env, s.a, 'GET', '/v1/routines?page=1&pageSize=10')).rejects.toThrow();
      s.hevy.trouble = null;
    }
    for (const [k, v] of s.hevy.refresh) if (v === s.a) s.hevy.refresh.delete(k);
    await expect(call(s.env, s.a, 'GET', '/v1/routines?page=1&pageSize=10')).rejects.toThrow('connect');
    s.hevy.problems = [];
  }));
  it('the mark in the feed, although both stand at the same one', async () => {
    const s = await pair(turn);
    s.env.DB.sqlite.exec("UPDATE account SET events_since = '2027-01-04T05:00:00.000Z'");
    const before = s.rows(s.b);
    await catchUp(s.env, s.a);
    expect(s.rows(s.b)).toEqual(before);
    expect(s.rows(s.a)).not.toContainEqual(expect.objectContaining({ events_since: '2027-01-04T05:00:00.000Z' }));
  });
  it('B being busy, waiting for a refresh or cut off does not hold A up', async () => {
    const s = await pair(turn);
    s.env.DB.sqlite.prepare('UPDATE account SET busy_until = ?1, broken = 1, broken_at = ?1 WHERE user_id = ?2').run(s.hevy.now + 9 * MIN, s.b);
    const before = s.rows(s.b);
    expect(await (await s.go(s.a, 'GET', '/api/session')).json()).toMatchObject({ broken: false });
    expect((await s.go(s.a, 'POST', '/api/push-week', plan(2, 53))).status).toBe(200);
    expect(s.rows(s.b)).toEqual(before);
  });
  it('a visit, cleaning up and disconnecting', () => quiet(async (s) => {
    s.hevy.now += MIN;
    expect(await (await s.go(s.a, 'GET', '/api/session')).json()).toMatchObject({ connected: true, plan: { week: 1 } });
    s.env.DB.sqlite.prepare('UPDATE account SET seen_at = 0 WHERE user_id = ?').run(s.a);
    await sweep(s.env);
    expect(s.rows(s.a).flat()).toEqual([]);
    expect(await (await s.go(s.a, 'GET', '/api/session')).json()).toEqual({ connected: false });
    await disconnect(s.env, s.a);
  }));
  it('picked workouts: list, pick, edit, take out', () => quiet(async (s) => {
    const free = async (who: string) => (await finished(s.env, who, PLAN)).filter((f) => f.picked).map((f) => [f.week, f.workout.exercises[0]!.sets[0]!.weight_kg]);
    expect(await free(s.a)).toEqual([[2, 40]]);
    s.hevy.save(s.b, { id: 'secret-b', routine_id: null, title: 'only b', start_time: new Date(s.hevy.now).toISOString(), exercises: [] });
    expect(JSON.stringify(await (await s.go(s.a, 'POST', `/api/workouts?plan=${PLAN}`)).json())).not.toContain('only b');
    expect((await s.go(s.a, 'POST', '/api/pick', { workoutId: 'secret-b', planId: PLAN, week: 1, day: 0 })).status).toBe(404);
    // A routine or a pick that only B has decides nothing for A.
    s.env.DB.sqlite.prepare("INSERT INTO span VALUES (?, 'routine-b', ?, 1, 0, 1)").run(s.b, PLAN);
    s.env.DB.sqlite.prepare("INSERT INTO span VALUES (?, 'routine-b2', 'bbbbbbbbbbbb', 1, 0, 1)").run(s.b);
    s.env.DB.sqlite.prepare("INSERT INTO pick SELECT user_id, 'free-2', plan_id, week, day, started, updated_at, body FROM pick WHERE user_id = ?").run(s.b);
    const save = (id: string, routine: string | null, kg: number) => s.hevy.save(s.a, { id, routine_id: routine, title: id, start_time: new Date(s.hevy.now).toISOString(), exercises: [{ title: 'x', exercise_template_id: templates[0]!.id, sets: [{ type: 'normal', weight_kg: kg, reps: 5, distance_meters: null, duration_seconds: null, rpe: null }] }] });
    save('free-2', null, 41); save('free-3', 'routine-b', 42);
    expect((await pickable(s.env, s.a, PLAN)).map((w) => w.id).sort()).toEqual(['free-2', 'free-3']);
    expect(await pick(s.env, s.a, { workoutId: 'free-2', planId: 'bbbbbbbbbbbb', week: 1, day: 0 })).toBe('plan');
    expect(await pick(s.env, s.a, { workoutId: 'free-3', planId: PLAN, week: 3, day: 0 })).toBe('done');
    await catchUp(s.env, s.a);
    save('free-1', null, 45); s.hevy.now += MIN;
    await catchUp(s.env, s.a);
    expect((await free(s.a)).sort()).toEqual([[2, 45], [3, 42]]);
    expect(await pick(s.env, s.a, { workoutId: 'free-2', planId: PLAN, week: 4, day: 0 })).toBe('done');
    s.hevy.remove(s.a, 'free-2'); s.hevy.remove(s.a, 'free-3'); await catchUp(s.env, s.a); // B has a free-2 as well
    expect(await free(s.a)).toEqual([[2, 45]]);
    await unpick(s.env, s.a, 'free-1');
    expect(await free(s.a)).toEqual([]);
    // Put the three helper rows of B away again, so that "B unchanged" compares what A could have touched.
    s.env.DB.sqlite.prepare("DELETE FROM span WHERE user_id = ? AND routine_id LIKE 'routine-b%'").run(s.b);
    expect(s.env.DB.sqlite.prepare("DELETE FROM pick WHERE user_id = ? AND workout_id = 'free-2'").run(s.b).changes).toBe(1);
  }));
  it('a workout row only B has does not hide A\'s pick', () => quiet(async (s) => {
    s.env.DB.sqlite.prepare("INSERT INTO workout SELECT user_id, 'free-1', routine_id, started, updated_at, body FROM workout WHERE user_id = ? AND workout_id = 'workout-1'").run(s.b);
    expect((await finished(s.env, s.a, PLAN)).filter((f) => f.picked)).toHaveLength(1);
    s.env.DB.sqlite.prepare("DELETE FROM workout WHERE user_id = ? AND workout_id = 'free-1'").run(s.b);
  }));
  it('a delivery for someone who is not connected', () => quiet(async (s) => {
    await disconnect(s.env, s.a);
    expect(await s.hook(s.a, 'workout-3')).toEqual({ status: 200 });
    expect(s.rows(s.a).flat()).toEqual([]);
  }));
});
