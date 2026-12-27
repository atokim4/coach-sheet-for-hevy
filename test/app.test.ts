import { describe, expect, it } from 'vitest';
import { buildRoutine } from '../src/core/routine.ts';
import { handle, readWeek, sweep } from '../src/server/app.ts';
import { tagOf } from '../src/server/sync.ts';
import { FakeHevy, templates } from './standin/hevy.ts';
import { results } from './standin/results.ts';

const SITE = 'https://coach.example', PLAN = 'abcdef123456';
const week = (n = 1, days = 1, plan = PLAN) => ({ planId: plan, week: n, days: Array.from({ length: days }, (_, i) => ({
  title: `Day ${i + 1}`, notes: `Week ${n}\n[${tagOf(plan, i)}]`,
  exercises: [{ exercise_template_id: templates[0]!.id, superset_id: null, rest_seconds: 60, pinned_notes: [{ content: 'RPE 8' }], sets: [{ type: 'normal' as const, weight_kg: 60 + n, reps: 5, distance_meters: null, duration_seconds: null, rep_range: null }] }],
})) });

function start() {
  const hevy = new FakeHevy(), user = hevy.addUser(), env = hevy.env(), background: Promise<unknown>[] = [];
  let jar = new Map<string, string>(), me = '';
  const go = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await handle(new Request(SITE + path, {
      method, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(method === 'POST' ? { origin: SITE, 'content-type': 'application/json', 'x-account': me } : {}), ...headers },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    }), env, (p) => background.push(p));
    for (const c of r.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair!.indexOf('='); if (/Max-Age=0/.test(c)) jar.delete(pair!.slice(0, i)); else jar.set(pair!.slice(0, i), pair!.slice(i + 1)); }
    await Promise.all(background.splice(0));
    if (path === '/api/session') me = ((await r.clone().json()) as { me?: string }).me ?? '';
    return r;
  };
  const signIn = async (who = user) => {
    const to = new URL((await go('GET', '/api/auth/start')).headers.get('location')!);
    const r = await go('GET', `/oauth/callback?code=${hevy.code(who)}&state=${to.searchParams.get('state')}`);
    await go('GET', '/api/session');
    return r;
  };
  return { hevy, user, env, go, signIn, jar: () => jar, swap: (j: Map<string, string>) => { const old = jar; jar = j; return old; } };
}

describe('sign-in', () => {
  it('sends the person to Hevy with a fresh state and the exact return address', async () => {
    const { go } = start();
    const r = await go('GET', '/api/auth/start'), to = new URL(r.headers.get('location')!);
    expect(to.origin + to.pathname).toBe('https://hevy.com/oauth/authorize');
    expect(to.searchParams.get('redirect_uri')).toBe(`${SITE}/oauth/callback`);
    expect(to.searchParams.get('state')).toMatch(/^[0-9a-f]{64}$/);
    expect(r.headers.get('set-cookie')).toMatch(/^__Host-state=.*Path=\/; Secure; HttpOnly; SameSite=Lax/);
  });
  it('refuses a wrong, missing or reused state and never spends the code', async () => {
    const { hevy, user, go, signIn } = start();
    const code = hevy.code(user);
    expect((await go('GET', `/oauth/callback?code=${code}&state=x`)).headers.get('location')).toBe('/?hevy=expired');
    await go('GET', '/api/auth/start');
    expect((await go('GET', `/oauth/callback?code=${code}`)).headers.get('location')).toBe('/?hevy=expired');
    expect(hevy.codes.has(code)).toBe(true);
    await signIn();
    expect((await go('GET', `/oauth/callback?code=${code}&state=undefined`)).headers.get('location')).toBe('/?hevy=expired');
  });
  it('keeps no readable cookie or token in the database', async () => {
    const { hevy, env, signIn, jar } = start();
    await signIn();
    const all = ['account', 'session'].map((t) => JSON.stringify(env.DB.sqlite.prepare(`SELECT * FROM ${t}`).all())).join();
    for (const s of [jar().get('__Host-session')!, ...hevy.access.keys(), ...hevy.refresh.keys()]) expect(all).not.toContain(s);
  });
  it('ends a session after 60 days', async () => {
    const { hevy, go, signIn } = start();
    await signIn();
    hevy.now += 61 * 86_400_000;
    expect(await (await go('GET', '/api/session')).json()).toEqual({ connected: false });
  });
});

describe('two people', () => {
  it('never see or touch each other\'s plan', async () => {
    const s = start(), other = s.hevy.addUser();
    await s.signIn();
    await s.go('POST', '/api/push-week', week());
    const [mine] = s.hevy.users.get(s.user)!.routines.values();
    s.hevy.save(s.user, { routine_id: mine!.id, title: 't', start_time: new Date(s.hevy.now + 1000).toISOString(), exercises: [] });
    expect((await results((p) => s.go('POST', p), PLAN)).finished).toHaveLength(1);
    const first = s.swap(new Map());
    await s.signIn(other);
    expect((await results((p) => s.go('POST', p), PLAN)).finished).toEqual([]);
    expect(await (await s.go('GET', '/api/session')).json()).toMatchObject({ connected: true, plan: null });
    await s.go('POST', '/api/push-week', week(3));
    expect(mine!.updated_at).toBe([...s.hevy.users.get(s.user)!.routines.values()][0]!.updated_at);
    await s.go('POST', '/api/disconnect');
    s.swap(first);
    await s.go('GET', '/api/session');
    expect((await results((p) => s.go('POST', p), PLAN)).finished).toHaveLength(1);
  });
});

describe('requests', () => {
  it('need a session, our own origin and JSON', async () => {
    const { go, signIn } = start();
    for (const [m, p] of [['GET', '/api/templates'], ['POST', '/api/push-week'], ['POST', '/api/sync'], ['POST', '/api/disconnect']] as const) expect((await go(m, p)).status).toBe(401);
    await signIn();
    expect((await go('POST', '/api/disconnect', {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await go('POST', '/api/disconnect', {}, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await go('GET', '/api/disconnect')).status).toBe(404);
  });
  it('write a week once although the button is pressed five times at the same moment', async () => {
    const { hevy, user, go, signIn } = start();
    await signIn();
    const all = await Promise.all(Array.from({ length: 5 }, () => go('POST', '/api/push-week', week(1, 3))));
    expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(hevy.users.get(user)!.routines.size).toBe(3);
    expect((await go('POST', '/api/push-week', week(2, 3))).status).toBe(200); // free again afterwards
    expect(hevy.problems).toEqual([]);
  });
  it('move the routines on to a new plan, and back, without a fifth one', async () => {
    const { hevy, user, go, signIn } = start();
    await signIn();
    for (const plan of [PLAN, 'ffffff000000', PLAN]) { hevy.now += 60_000; expect(await (await go('POST', '/api/push-week', week(1, 4, plan))).json()).toMatchObject({ state: 'done' }); }
    expect(hevy.users.get(user)!.routines.size).toBe(4);
  });
  it('do not repeat what an unexpected error says', async () => {
    const { hevy, go, signIn } = start();
    await signIn();
    hevy.trouble = () => { throw new Error('secret detail'); };
    const r = await go('GET', '/api/templates');
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain('secret');
  });
});

describe('deliveries', () => {
  it('thirty at once cost thirty fetches, not thirty times thirty', async () => {
    const { hevy, user, env, go, signIn } = start();
    await signIn();
    await go('POST', '/api/push-week', week());
    const [r] = hevy.users.get(user)!.routines.values(), background: Promise<unknown>[] = [];
    const ids = Array.from({ length: 30 }, () => hevy.save(user, { routine_id: r!.id, title: 't', start_time: new Date(hevy.now).toISOString(), exercises: [] }));
    hevy.calls = [];
    const send = (id: string) => { const h = hevy.hook(user, id); return handle(new Request(`${SITE}/api/hevy-webhook`, { method: 'POST', body: h.raw, headers: { 'hevy-signature': h.signature } }), env, (p) => background.push(p)); };
    expect((await Promise.all(ids.map(send))).every((x) => x.status === 200)).toBe(true);
    await Promise.all(background);
    expect(hevy.calls).toHaveLength(30);
    expect((await results((p) => go('POST', p), PLAN)).finished).toHaveLength(30);
  });
});

describe('a week from the browser', () => {
  it('passes when the page built it', () => {
    const e = { sheet: 's', name: 'x', nameRef: 'A1', week: 1, template: templates[0]!, sets: [{ reps: null, range: [8, 10] as [number, number], seconds: null, meters: null, open: false, kg: 22.6796 }], rest: 90, superset: null, note: 'RPE 8', sources: {}, slots: [] };
    const w = { planId: PLAN, week: 1, days: [buildRoutine({ label: 'Day 1', exercises: [e] }, 1, tagOf(PLAN, 0))] };
    expect(readWeek(w)).toEqual(w);
  });
  it.each([
    ['no days', { ...week(), days: [] }], ['a foreign plan id', { ...week(), planId: '../x' }], ['week 0', week(0)], ['a missing tag', { ...week(), days: [{ ...week().days[0]!, notes: 'hi' }] }],
    ['null', null], ['days that are no list', { ...week(), days: 'x' }], ['a null day', { ...week(), days: [null] }], ['a null exercise', { ...week(), days: [{ ...week().days[0]!, exercises: [null] }] }],
    ['a negative weight', JSON.parse(JSON.stringify(week()).replace('61', '-1'))], ['half reps', JSON.parse(JSON.stringify(week()).replace('"reps":5', '"reps":5.5'))],
    ['half metres', JSON.parse(JSON.stringify(week()).replace('"distance_meters":null', '"distance_meters":20.5'))],
    ['a range backwards', JSON.parse(JSON.stringify(week()).replace('"rep_range":null', '"rep_range":{"start":9,"end":3}'))],
  ])('is refused with %s', (_, w) => { expect(readWeek(w)).toBeNull(); });
});

describe('cleaning', () => {
  it('drops ended connections after a week and unused ones after half a year, and keeps the rest', async () => {
    const { hevy, user, env, go, signIn } = start();
    await signIn();
    const left = () => (env.DB.sqlite.prepare('SELECT count(*) n FROM account').get() as { n: number }).n;
    hevy.now += 100 * 86_400_000; await sweep(env); expect(left()).toBe(1);
    await signIn();
    hevy.access.clear(); hevy.refresh.clear(); hevy.now += 3_600_000;
    expect((await go('GET', '/api/templates')).status).toBe(401);
    hevy.now += 6 * 86_400_000; await sweep(env); expect(left()).toBe(1);
    hevy.now += 2 * 86_400_000; await sweep(env); expect(left()).toBe(0);
    await signIn(user); hevy.now += 181 * 86_400_000; await sweep(env); expect(left()).toBe(0);
  });
});
