/** Shared set-up. These tests were written by a separate attacker against the first version, where the numbered ones failed. */
import type { RoutineBody } from '../../src/core/routine.ts';
import { handle } from '../../src/server/app.ts';
import { tagOf } from '../../src/server/sync.ts';
import { FakeHevy, templates } from '../standin/hevy.ts';
import { results } from '../standin/results.ts';
export const SITE = 'https://coach.example', A = 'aaaaaaaaaaaa', B = 'bbbbbbbbbbbb', C = 'cccccccccccc';
export const DAY = 86_400_000;
export const sets = (kg: number) => [{ title: 'x', exercise_template_id: templates[0]!.id, sets: [{ type: 'normal', weight_kg: kg, reps: 5, distance_meters: null, duration_seconds: null, rpe: null }] }];
export const week = (n = 1, days = 1, plan = A) => ({ planId: plan, week: n, days: Array.from({ length: days }, (_, i): RoutineBody => ({
  title: `Day ${i + 1}`, notes: `Week ${n} from your coach's sheet.\n[${tagOf(plan, i)}]`,
  exercises: [{ exercise_template_id: templates[0]!.id, superset_id: null, rest_seconds: 60, pinned_notes: [], sets: [{ type: 'normal', weight_kg: 60 + n, reps: 5, distance_meters: null, duration_seconds: null, rep_range: null }] }],
})) });
export function site(pro = false) {
  const hevy = new FakeHevy(), user = hevy.addUser(undefined, pro), env = hevy.env(), background: Promise<unknown>[] = [];
  const browser = () => {
    const jar = new Map<string, string>();
    let me = '';
    const go = async (method: string, path: string, body?: unknown) => {
      const r = await handle(new Request(SITE + path, { method, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(method === 'POST' ? { origin: SITE, 'content-type': 'application/json', 'x-account': me } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) }), env, (p) => background.push(p));
      for (const c of r.headers.getSetCookie()) { const pair = c.split(';')[0]!, i = pair.indexOf('='); if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1)); }
      await Promise.all(background.splice(0));
      if (path === '/api/session') me = (await r.clone().json() as any).me ?? '';
      return r;
    };
    const signIn = async (who = user) => { const to = new URL((await go('GET', '/api/auth/start')).headers.get('location')!); const r = await go('GET', `/oauth/callback?code=${hevy.code(who)}&state=${to.searchParams.get('state')}`); await go('GET', '/api/session'); return r; };
    const push = async (w: object): Promise<Record<string, any>> => { const r = await go('POST', '/api/push-week', w); return { status: r.status, ...(await r.json()) as Record<string, any> }; };
    const sync = async (plan = A) => { const r = await results((p) => go('POST', p), plan); return { status: r.status, body: r.status === 200 ? r.finished : r.body }; };
    /** A tab opened earlier keeps the mark it was given then. */
    const as = (mark: string) => { me = mark; };
    return { jar, go, signIn, push, sync, as };
  };
  const mine = () => hevy.users.get(user)!.routines;
  const edit = (id: string, change: object) => { hevy.now += 1000; mine().set(id, { ...mine().get(id)!, ...change, updated_at: new Date(hevy.now).toISOString() }); };
  const train = (routine: string, kg: number, at = hevy.now) => hevy.save(user, { routine_id: routine, title: 't', start_time: new Date(at).toISOString(), exercises: sets(kg) });
  /** Hevy does the work, the answer never arrives. */
  const loseAnswer = (method: string, nth = 1) => { hevy.trouble = (m, p, when) => { if (m === method && p.startsWith('/v1/routines') && when === 'after' && --nth === 0) { hevy.trouble = null; throw new TypeError('connection lost'); } }; };
  const count = (t: string) => (env.DB.sqlite.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n;
  return { hevy, user, env, browser, mine, edit, train, loseAnswer, count, ...browser() };
}
/** Hevy answering with exactly the fields its Routine schema documents (ref/openapi.json: there is no `notes`). */
export function asDocumented(s: ReturnType<typeof site>) {
  const real = s.env.fetch, strip = ({ notes: _n, ...r }: any) => r;
  s.env.fetch = (async (u: string, i: RequestInit) => {
    const r = await real(u, i);
    if (!u.includes('/v1/routines') || !r.ok) return r;
    const b = await r.json() as any;
    if (b.routines) b.routines = b.routines.map(strip);
    if (b.routine) b.routine = strip(b.routine);
    return new Response(JSON.stringify(b), { status: r.status });
  }) as typeof fetch;
}
