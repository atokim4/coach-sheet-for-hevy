/** The HTTP side: sign-in with Hevy, one session cookie, a few JSON endpoints. */
import type { RoutineBody, RoutineSet } from '../core/routine.ts';
import { digest } from './crypto.ts';
import { connect, HevyError, Reconnect, type Env } from './hevy.ts';
import { catchUp, currentPlan, disconnect, drainInbox, finished, listTemplates, mayPick, pick, pickable, pushWeek, settle, tagOf, unpick, webhook, type Choice, type Week } from './sync.ts';

const DAY = 86_400_000;
const SESSION = '__Host-session', STATE = '__Host-state';
const SESSION_DAYS = 60;
const PUSH_LEASE = 90_000;
const MAX_BODY = 200_000;
const HELPING = 30;
/** Errors that already say what to do. */
const OURS = new Set(['token', 'busy', 'slow', 'too many', 'events']);

const json = (status: number, body: unknown, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const problem = (status: number, code: string, message: string) => json(status, { error: code, message });
const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
const cookies = (req: Request) => new Map((req.headers.get('cookie') ?? '').split(/;\s*/).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)] as const; }));
const random = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

function redirect(to: string, set: string[]): Response {
  const headers = new Headers({ location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  for (const c of set) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
}

const markOf = async (user: string) => (await digest(`page ${user}`)).slice(0, 16);

async function whoIs(env: Env, req: Request): Promise<string | null> {
  const c = cookies(req).get(SESSION);
  if (!c) return null;
  const s = await env.DB.prepare('SELECT user_id FROM session WHERE id = ? AND until > ?').bind(await digest(c), env.now()).first<{ user_id: string }>();
  return s?.user_id ?? null;
}

/** There is no clock on the free plan, so visits do the cleaning: ended connections after a week, unused ones after half a year. */
export async function sweep(env: Env): Promise<void> {
  const now = env.now();
  const { results } = await env.DB.prepare('SELECT user_id FROM account WHERE (broken = 1 AND broken_at < ?) OR seen_at < ? LIMIT 5').bind(now - 7 * DAY, now - 180 * DAY).all<{ user_id: string }>();
  for (const r of results) await disconnect(env, r.user_id);
  await env.DB.prepare('DELETE FROM session WHERE until < ?').bind(now).run();
}

const finite = (v: unknown, max: number) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max);
const whole = (v: unknown, max: number) => v === null || (Number.isInteger(v) && finite(v, max));
/** Copies only the known fields. Returns null when anything looks off. */
export function readWeek(b: unknown): Week | null {
  const w = b as Week;
  if (!w || typeof w.planId !== 'string' || !PLAN_ID.test(w.planId) || !Number.isInteger(w.week) || w.week < 1 || w.week > 104) return null;
  if (!Array.isArray(w.days) || !w.days.length || w.days.length > 14) return null;
  const days: RoutineBody[] = [];
  for (const [i, d] of w.days.entries()) {
    if (typeof d?.title !== 'string' || !d.title.trim() || d.title.length > 100 || typeof d.notes !== 'string' || d.notes.length > 5000) return null;
    if (!d.notes.includes(`[${tagOf(w.planId, i)}]`) || !Array.isArray(d.exercises) || d.exercises.length > 60) return null;
    const exercises: RoutineBody['exercises'] = [];
    for (const e of d.exercises) {
      if (typeof e?.exercise_template_id !== 'string' || !/^[\w-]{1,64}$/.test(e.exercise_template_id)) return null;
      if (!whole(e.superset_id, 100) || !whole(e.rest_seconds, 3600) || !Array.isArray(e.sets) || !e.sets.length || e.sets.length > 40) return null;
      if (!Array.isArray(e.pinned_notes) || e.pinned_notes.length > 1 || e.pinned_notes.some((n) => typeof n?.content !== 'string' || !n.content || n.content.length > 10_000)) return null;
      const sets: RoutineSet[] = [];
      for (const s of e.sets) {
        if (!s || !finite(s.weight_kg, 2000) || !whole(s.reps, 1000) || !whole(s.distance_meters, 1e6) || !whole(s.duration_seconds, 86_400)) return null;
        const r = s.rep_range;
        if (r !== null && (!Number.isInteger(r?.start) || !Number.isInteger(r?.end) || r.start < 0 || r.end < r.start || r.end > 1000)) return null;
        sets.push({ type: 'normal', weight_kg: s.weight_kg, reps: s.reps, distance_meters: s.distance_meters, duration_seconds: s.duration_seconds, rep_range: r && { start: r.start, end: r.end } });
      }
      exercises.push({ exercise_template_id: e.exercise_template_id, superset_id: e.superset_id, rest_seconds: e.rest_seconds, pinned_notes: e.pinned_notes.map((n) => ({ content: n.content })), sets });
    }
    days.push({ title: d.title, notes: d.notes, exercises });
  }
  return { planId: w.planId, week: w.week, days };
}

const HEVY_ID = /^[\w-]{1,64}$/, PLAN_ID = /^[a-z0-9]{8,32}$/;
const REFUSED = {
  ours: 'This workout was started from one of your routines, so it is filled in by itself.',
  plan: 'Send a week of this plan to Hevy first.',
  gone: 'Hevy does not have this workout any more.',
};

async function body(req: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const raw = new Uint8Array(await req.arrayBuffer());
  return raw.length > MAX_BODY ? null : raw;
}

export async function handle(req: Request, env: Env, later: (p: Promise<unknown>) => void): Promise<Response> {
  const url = new URL(req.url), at = `${req.method} ${url.pathname}`;
  try {
    if (at === 'POST /api/hevy-webhook') {
      const raw = await body(req);
      if (!raw) return new Response(null, { status: 413 });
      const r = await webhook(env, raw, req.headers.get('hevy-signature'));
      if (r.user) later(drainInbox(env, r.user, r.workout).catch(() => {})); // stays in the inbox; the next visit fetches it
      return new Response(null, { status: r.status });
    }
    if (at === 'GET /api/auth/start') {
      const state = random();
      const to = new URL('https://hevy.com/oauth/authorize');
      to.search = new URLSearchParams({ client_id: env.CLIENT_ID, redirect_uri: `${url.origin}/oauth/callback`, state }).toString();
      return redirect(to.href, [cookie(STATE, state, 900)]);
    }
    if (at === 'GET /oauth/callback') {
      const clear = cookie(STATE, '', 0), state = cookies(req).get(STATE);
      if (!state || url.searchParams.get('state') !== state) return redirect('/?hevy=expired', [clear]);
      const code = url.searchParams.get('code');
      if (!code) return redirect(url.searchParams.get('error') === 'access_denied' ? '/?hevy=declined' : '/?hevy=failed', [clear]);
      let who;
      try { who = await connect(env, code); } catch { return redirect('/?hevy=failed', [clear]); }
      const token = random(), old = cookies(req).get(SESSION);
      if (old) await env.DB.prepare('DELETE FROM session WHERE id = ?').bind(await digest(old)).run();
      await env.DB.prepare('INSERT INTO session (id, user_id, until) VALUES (?, ?, ?)').bind(await digest(token), who.userId, env.now() + SESSION_DAYS * DAY).run();
      later(sweep(env).catch(() => {}));
      return redirect('/?hevy=connected', [clear, cookie(SESSION, token, SESSION_DAYS * 86_400)]);
    }
    if (!url.pathname.startsWith('/api/')) return problem(404, 'not found', 'There is nothing here.');

    // Other websites cannot make a visitor's browser do anything here.
    if (req.method !== 'GET' && (req.headers.get('origin') !== url.origin || !req.headers.get('content-type')?.startsWith('application/json'))) return problem(403, 'origin', 'This request did not come from this site.');

    const user = await whoIs(env, req);
    if (at === 'GET /api/session') {
      if (!user) return json(200, { connected: false });
      later(sweep(env).catch(() => {}));
      await env.DB.prepare('UPDATE account SET seen_at = ? WHERE user_id = ?').bind(env.now(), user).run();
      const a = await env.DB.prepare('SELECT username, broken FROM account WHERE user_id = ?').bind(user).first<{ username: string; broken: number }>();
      return json(200, { connected: true, me: await markOf(user), username: a?.username ?? '', broken: Boolean(a?.broken), plan: await currentPlan(env, user), ...(mayPick(env, user) ? { pick: true } : {}) });
    }
    if (!user) return problem(401, 'signed out', 'Please connect Hevy first.');

    // A page opened as one person must not act for another who signed in from a second tab since.
    if (req.method !== 'GET' && req.headers.get('x-account') !== (await markOf(user))) return problem(409, 'account', 'This browser is now connected to another Hevy account. Reload the page and look before you go on.');

    if (at === 'POST /api/disconnect') {
      await disconnect(env, user);
      return json(200, { gone: true }, { 'set-cookie': cookie(SESSION, '', 0) });
    }
    if (at === 'GET /api/templates') return json(200, (await listTemplates(env, user)).map(({ id, title, type, is_custom }) => ({ id, title, type, is_custom })));
    if (at === 'POST /api/push-week') {
      const raw = await body(req);
      let b: { overFreeLimit?: unknown; overwriteEdits?: unknown } | null = null;
      try { b = raw && JSON.parse(new TextDecoder().decode(raw)); } catch { /* answered below */ }
      const week = readWeek(b);
      if (!week || !b) return problem(400, 'plan', 'This week could not be read. Please reload the page and try again.');
      // Two tabs or a double click must not create the routines twice.
      const until = env.now() + PUSH_LEASE;
      const got = await env.DB.prepare('UPDATE account SET busy_until = ?1 WHERE user_id = ?2 AND busy_until < ?3').bind(until, user, env.now()).run();
      if (!got.meta.changes) return problem(409, 'busy', 'This week is being written already. Give it a minute.');
      try {
        return json(200, await pushWeek(env, user, week, { overFreeLimit: b.overFreeLimit === true, overwriteEdits: b.overwriteEdits === true }));
      } finally {
        await env.DB.prepare('UPDATE account SET busy_until = 0 WHERE user_id = ? AND busy_until = ?').bind(user, until).run();
      }
    }
    if (at === 'POST /api/sync') {
      const plan = url.searchParams.get('plan') ?? '';
      // In small steps, because one request may not compute for long: first look for new workouts, then hand the stored ones over in helpings.
      const from = /^\d{1,6}$/.exec(url.searchParams.get('from') ?? '');
      if (!from) {
        await settle(env, user);
        if (await catchUp(env, user)) return json(200, { finished: [], again: true });
        await drainInbox(env, user);
        return json(200, { finished: [], next: 0 });
      }
      const list = await finished(env, user, plan, Number(from[0]), HELPING);
      return json(200, { finished: list, ...(list.length === HELPING ? { next: Number(from[0]) + HELPING } : {}) });
    }
    if (mayPick(env, user)) {
      if (at === 'POST /api/workouts') return json(200, { workouts: await pickable(env, user, url.searchParams.get('plan') ?? '') });
      if (at === 'POST /api/pick' || at === 'POST /api/unpick') {
        const raw = await body(req);
        let b: Partial<Choice> | null = null;
        try { b = raw && JSON.parse(new TextDecoder().decode(raw)); } catch { /* answered below */ }
        const { workoutId, planId, week, day } = b ?? {};
        const odd = () => problem(400, 'workout', 'This choice could not be read. Please reload the page and try again.');
        if (typeof workoutId !== 'string' || !HEVY_ID.test(workoutId)) return odd();
        if (at === 'POST /api/unpick') { await unpick(env, user, workoutId); return json(200, { gone: true }); }
        if (typeof planId !== 'string' || !PLAN_ID.test(planId) || !Number.isInteger(week) || week! < 1 || week! > 104 || !Number.isInteger(day) || day! < 0 || day! > 13) return odd();
        const state = await pick(env, user, { workoutId, planId, week: week!, day: day! });
        return state === 'done' || state === 'already' ? json(200, { state }) : problem(state === 'gone' ? 404 : 409, state, REFUSED[state]);
      }
    }
    return problem(404, 'not found', 'There is nothing here.');
  } catch (e) {
    if (e instanceof Reconnect) return problem(401, 'reconnect', 'Hevy ended this connection. Please connect again.');
    if (e instanceof HevyError) return problem(e.status === 429 ? 429 : 502, 'hevy', e.status === 429 || OURS.has(e.code) ? e.message : `Hevy did not accept this: ${e.message}`);
    console.error(e instanceof Error ? e.name : 'error'); // never the message: it may hold an answer from Hevy
    return problem(502, 'connection', 'Hevy could not be reached. Nothing is lost, please try again.');
  }
}
