/** Workouts that were not started from one of our routines: taken in by hand, one at a time, only where it is switched on. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { openBook } from '../src/core/book.ts';
import { cellAt } from '../src/core/grid.ts';
import { fill, type Finished } from '../src/core/fill.ts';
import { analyze } from '../src/core/plan.ts';
import { A, B, sets, site, week } from './attack/kit.ts';
import { templates } from './standin/hevy.ts';

const MIN = 60_000;
async function start(on: 'on' | 'off' | 'everybody' | 'someone else' = 'on') {
  const s = site();
  if (on !== 'off') s.env.PICK_USERS = on === 'on' ? ` x, ${s.user} ` : on === 'everybody' ? '*' : 'x,y';
  await s.signIn(); await s.push(week(1, 2)); s.hevy.now += MIN;
  /** Fields as given: a real answer may leave some out. */
  const free = (kg = 70, extra: object = { routine_id: null }) => s.hevy.save(s.user, { title: 'Evening', start_time: new Date(s.hevy.now).toISOString(), exercises: sets(kg), ...extra } as never);
  const list = async (plan = A) => { const r = await s.go('POST', `/api/workouts?plan=${plan}`); return { status: r.status, body: await r.json() as any }; };
  const pick = async (workoutId: unknown, w: unknown = 1, day: unknown = 1, planId: unknown = A) => { const r = await s.go('POST', '/api/pick', { workoutId, planId, week: w, day }); return { status: r.status, ...(await r.json()) as any }; };
  const unpick = (workoutId: unknown) => s.go('POST', '/api/unpick', { workoutId });
  const got = async (plan = A) => ((await s.sync(plan)).body as Finished[]).map((f) => [f.week, f.day, f.workout.exercises[0]?.sets[0]?.weight_kg, f.picked]);
  return { ...s, free, list, pick, unpick, got };
}

describe('switched off', () => {
  it.each(['off', 'someone else'] as const)('is not there at all (%s)', async (on) => {
    const s = await start(on), id = s.free();
    s.hevy.calls = [];
    expect((await s.list()).status).toBe(404);
    expect((await s.pick(id)).status).toBe(404);
    expect((await s.unpick(id)).status).toBe(404);
    expect(await (await s.go('GET', '/api/session')).json()).not.toHaveProperty('pick');
    expect(s.hevy.calls).toEqual([]);
    expect(s.count('pick')).toBe(0);
  });
  it('again after it was on: nothing picked shows any more, and nothing is lost', async () => {
    const s = await start(), id = s.free();
    await s.pick(id);
    s.env.PICK_USERS = '';
    expect(await s.got()).toEqual([]);
    s.env.PICK_USERS = '*';
    expect(await s.got()).toEqual([[1, 1, 70, true]]);
  });
});

describe('looking', () => {
  it('names the free workouts, newest first, without numbers, and stores nothing', async () => {
    const s = await start('everybody'), old = s.free(); s.hevy.now += MIN;
    const young = s.free(71, {}); s.train([...s.mine().keys()][0]!, 72);
    const { body } = await s.list();
    expect(body.workouts.map((w: any) => w.id)).toEqual([young, old]);
    expect(Object.keys(body.workouts[0]).sort()).toEqual(['exercises', 'id', 'start_time', 'title']);
    expect(body.workouts[0].exercises).toEqual(['x']);
    expect(s.count('pick') + s.count('workout') + s.count('inbox')).toBe(0);
    expect(await (await s.go('GET', '/api/session')).json()).toMatchObject({ pick: true });
  });
  it('happens only on request: a look for results never opens the workout list', async () => {
    const s = await start(); s.free(); s.hevy.calls = [];
    expect(await s.got()).toEqual([]);
    expect(s.hevy.calls).not.toContain('GET /v1/workouts');
  });
  it('needs a session, our own origin and the right person', async () => {
    const s = await start(); s.as('someone');
    expect((await s.list()).status).toBe(409);
    s.jar.clear();
    expect((await s.list()).status).toBe(401);
  });
});

describe('picking', () => {
  it.each([['null', { routine_id: null }], ['missing', {}], ['of another app', { routine_id: 'not-ours' }]])('a workout whose routine_id is %s reaches the week and day that were said', async (_, extra) => {
    const s = await start(), id = s.free(70, extra);
    expect(await s.got()).toEqual([]);
    expect(await s.pick(id, 1, 1)).toMatchObject({ status: 200, state: 'done' });
    expect(await s.got()).toEqual([[1, 1, 70, true]]);
    expect((await s.list()).body.workouts).toEqual([]);
    expect(JSON.stringify(s.env.DB.sqlite.prepare('SELECT * FROM pick').all())).not.toMatch(/weight_kg|Evening/);
  });
  it('twice is once, and a second day does not move it', async () => {
    const s = await start(), id = s.free();
    const both = await Promise.all([s.pick(id, 1, 1), s.pick(id, 1, 1)]);
    expect(both.map((r) => r.state).sort()).toEqual(['already', 'done']);
    expect((await s.pick(id, 1, 0)).state).toBe('already');
    expect(await s.got()).toEqual([[1, 1, 70, true]]);
  });
  it('is refused for a workout from one of our routines, a missing one, an unknown plan and nonsense', async () => {
    const s = await start(), ours = s.train([...s.mine().keys()][0]!, 72), id = s.free();
    expect(await s.pick(ours)).toMatchObject({ status: 409 });
    expect(await s.pick('gone')).toMatchObject({ status: 404 });
    expect(await s.pick(id, 1, 1, B)).toMatchObject({ status: 409 });
    for (const [w, d, p, x] of [[0, 1, A, id], [1.5, 1, A, id], [1, -1, A, id], [1, 14, A, id], ['1', 1, A, id], [1, 1, '../x', id], [1, 1, A, '../events'], [1, 1, A, 7]]) expect((await s.pick(x, w, d, p)).status).toBe(400);
    expect((await s.unpick({})).status).toBe(400);
    expect(s.count('pick')).toBe(0);
  });
  it('moves with the lifter to a new plan, because the old plan\'s results are no longer shown', async () => {
    const s = await start(), id = s.free();
    await s.pick(id); await s.push(week(1, 2, B));
    expect((await s.list(B)).body.workouts.map((w: any) => w.id)).toEqual([id]);
    expect((await s.pick(id, 1, 0, B)).state).toBe('done');
    expect(await s.got(B)).toEqual([[1, 0, 70, true]]);
    expect(await s.got(A)).toEqual([]);
  });
  it('is undone, and can be done again for another day', async () => {
    const s = await start(), id = s.free();
    await s.pick(id, 1, 1); expect((await s.unpick(id)).status).toBe(200);
    expect(await s.got()).toEqual([]); expect(s.count('pick')).toBe(0);
    await s.pick(id, 1, 0); expect(await s.got()).toEqual([[1, 0, 70, true]]);
  });
});

describe('afterwards', () => {
  it('an edit in Hevy arrives, an older version does not come back, a deletion takes it out', async () => {
    const s = await start(), id = s.free(); await s.pick(id); s.hevy.now += MIN;
    s.free(75, { id, routine_id: null });
    expect(await s.got()).toEqual([[1, 1, 75, true]]);
    const real = s.env.fetch;
    s.env.fetch = (async (u: string, i: RequestInit) => { const r = await real(u, i); return u.includes('/events') ? new Response((await r.text()).replace('"weight_kg":75', '"weight_kg":1').replace(/"updated_at":"[^"]+"/, '"updated_at":"2027-01-04T06:00:30.000Z"'), { status: r.status }) : r; }) as typeof fetch;
    expect(await s.got()).toEqual([[1, 1, 75, true]]);
    s.env.fetch = real; s.hevy.now += MIN; s.hevy.remove(s.user, id);
    expect(await s.got()).toEqual([]); expect(s.count('pick')).toBe(0);
  });
  it('a workout that turns out to be ours is counted once', async () => {
    const s = await start(), routine = [...s.mine().keys()][0]!, id = s.free(); await s.pick(id); s.hevy.now += MIN;
    s.free(76, { id, routine_id: routine });
    expect(await s.got()).toEqual([[1, 0, 76, undefined]]);
  });
  it('picked and ordinary results come in helpings without loss', async () => {
    const s = await start(), routine = [...s.mine().keys()][0]!;
    for (let i = 0; i < 40; i++) { s.hevy.now += MIN; if (i % 8) s.train(routine, i); else { s.free(i); await s.pick(s.free(i)); } }
    const all = (await s.sync()).body as Finished[];
    expect(new Set(all.map((f) => f.workout.id)).size).toBe(40); expect(all).toHaveLength(40);
    expect(all.filter((f) => f.picked)).toHaveLength(5);
  });
  it('disconnecting deletes it', async () => {
    const s = await start(); await s.pick(s.free()); expect(s.count('pick')).toBe(1);
    await s.go('POST', '/api/disconnect'); expect(s.count('pick')).toBe(0);
  });
});

it('a 10 s plank with nothing but duration_seconds lands in the practice sheet, and the rest is listed', async () => {
  const s = await start(), book = openBook(new Uint8Array(readFileSync(new URL('./plank-sheet.xlsx', import.meta.url))), 'plank-sheet.xlsx');
  const a = analyze(book, { unit: 'kg' }, templates);
  expect(a.questions).toEqual([]);
  const plank = a.plan!.weeks[0]!.days[0]!.exercises[0]!;
  expect([plank.template!.title, plank.sets.map((x) => x.seconds)]).toEqual(['Plank', [10]]);
  const id = s.free(0, { exercises: [{ title: 'Plank', exercise_template_id: plank.template!.id, sets: [{ duration_seconds: 10 }] }, { title: 'Squat', exercise_template_id: templates[0]!.id, sets: [{ reps: 5, weight_kg: 60 }] }] });
  await s.pick(id, 1, 0);
  const f = fill(book, a.plan!, (await s.sync()).body as Finished[]);
  expect(f.writes.map((w) => w.value)).toEqual(['10s']);
  expect(f.differences).toMatchObject([{ kind: 'extra', exercise: 'Squat', detail: '60x5' }]);
  const again = openBook(book.write(f.writes), 'x.xlsx'), w = f.writes[0]!;
  expect(cellAt(again.sheets[0]!, w.row, w.col)?.text).toBe('10s');
});
