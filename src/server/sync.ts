/** Routines out, workouts back. Every step can be repeated without doing it twice. */
import type { RoutineBody } from '../core/routine.ts';
import type { Finished, Workout } from '../core/fill.ts';
import { digest, seal, unseal, verifySignature } from './crypto.ts';
import { call, HevyError, type Env } from './hevy.ts';

interface Routine { id: string; title: string; notes?: string | null; updated_at: string }
interface Page { page: number; page_count: number; [key: string]: unknown }
export const FREE_ROUTINES = 4;

/** Cloudflare's free plan allows 50 outside calls per request. */
const MOST_PAGES = 40;
async function pages<T>(env: Env, user: string, path: string, name: string, size: number): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1, last = 1; page <= last; page++) {
    if (page > MOST_PAGES) throw new HevyError(413, 'too many', 'There is more in this Hevy account than can be read in one go.');
    const r = await call<Page>(env, user, 'GET', `${path}?page=${page}&pageSize=${size}`);
    last = r.page_count;
    out.push(...((r[name] as T[] | undefined) ?? []));
  }
  return out;
}
export const listTemplates = (env: Env, user: string) => pages<{ id: string; title: string; type: string; is_custom: boolean }>(env, user, '/v1/exercise_templates', 'exercise_templates', 100);
const listRoutines = (env: Env, user: string) => pages<Routine>(env, user, '/v1/routines', 'routines', 10);

export interface Week { planId: string; week: number; days: RoutineBody[] }
export type Pushed =
  | { state: 'done'; routines: string[] }
  | { state: 'no room'; have: number; need: number; free: number }
  | { state: 'edited'; days: number[] }
  | { state: 'wait'; written: number; total: number };

export const tagOf = (planId: string, day: number) => `coach-sheet ${planId}-${day + 1}`;

/** What a routine says, in the fields Hevy documents for reading it back. The routine's own note is not among them. */
const shapeOf = (r: Pick<RoutineBody, 'title'> & { exercises?: Partial<RoutineBody['exercises'][number]>[] }) => digest(JSON.stringify([r.title, (r.exercises ?? []).map((e) => [
  e.exercise_template_id, e.superset_id ?? null, e.rest_seconds ?? null, (e.pinned_notes ?? []).map((n) => n.content),
  (e.sets ?? []).map((s) => [s.type, s.weight_kg ?? null, s.reps ?? null, s.distance_meters ?? null, s.duration_seconds ?? null, s.rep_range?.start ?? null, s.rep_range?.end ?? null]),
])]));

interface Slot { day: number; routine_id: string; routine_updated_at: string; sent: string }
interface Pending { day: number; plan_id: string; week: number; routine_id: string | null; known: string; shape: string; sent: string; began: number }
const slotsOf = async (env: Env, user: string) => new Map((await env.DB.prepare('SELECT day, routine_id, routine_updated_at, sent FROM slot WHERE user_id = ?').bind(user).all<Slot>()).results.map((s) => [s.day, s]));

/** Hevy has it: the routine stands for this week since the moment the write began. The week counts as half until its last day is in. */
const stored = (env: Env, user: string, p: Omit<Pending, 'known' | 'shape'>, r: Routine) => [
  env.DB.prepare('INSERT INTO slot (user_id, day, routine_id, routine_updated_at, sent) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(user_id, day) DO UPDATE SET routine_id = ?3, routine_updated_at = ?4, sent = ?5').bind(user, p.day, r.id, r.updated_at, p.sent),
  env.DB.prepare('INSERT INTO span (user_id, routine_id, plan_id, week, day, since) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET plan_id = excluded.plan_id, week = excluded.week, day = excluded.day').bind(user, r.id, p.plan_id, p.week, p.day, p.began),
  env.DB.prepare('DELETE FROM pending WHERE user_id = ? AND day = ? AND began = ?').bind(user, p.day, p.began),
  env.DB.prepare('UPDATE account SET half = 1 WHERE user_id = ?').bind(user),
];

/** A write whose answer got lost: look whether it arrived, and take it over if so. */
export async function settle(env: Env, user: string, routines?: Routine[]): Promise<void> {
  const { results } = await env.DB.prepare('SELECT day, plan_id, week, routine_id, known, shape, sent, began FROM pending WHERE user_id = ?').bind(user).all<Pending>();
  if (!results.length) return;
  const live = routines ?? (await listRoutines(env, user)), slots = await slotsOf(env, user), taken = new Set([...slots.values()].map((s) => s.routine_id));
  for (const p of results) {
    const before = new Set(JSON.parse(p.known) as string[]);
    const may = p.routine_id
      ? live.filter((r) => r.id === p.routine_id && r.updated_at !== slots.get(p.day)?.routine_updated_at)
      : live.filter((r) => !before.has(r.id) && !taken.has(r.id));
    let hit: Routine | undefined;
    for (const r of may) if ((await shapeOf(r)) === p.shape) { hit = r; break; }
    if (!hit) continue; // not arrived, or changed since: then the lifter is asked
    taken.add(hit.id);
    // Workouts begun meanwhile were not known to be ours, so the feed is read again from there.
    const from = new Date(p.began - OVERLAP).toISOString();
    await env.DB.batch([...stored(env, user, p, hit), env.DB.prepare('UPDATE account SET events_since = ?1 WHERE user_id = ?2 AND events_since > ?1').bind(from, user)]);
  }
}

/** PUT refuses `rep_range: null`, although Hevy's document allows it. So a set without a range is sent without the field. */
const asSent = (exercises: RoutineBody['exercises']) => exercises.map((e) => ({ ...e, sets: e.sets.map(({ rep_range, ...s }) => (rep_range ? { ...s, rep_range } : s)) }));

/** No new write is begun later than this into a request, so the week's lock (90 s) outlives the last one. */
const LAST_START = 60_000;

/** Writes one week. Creates a routine per day the first time and moves the same routines on after that. */
export async function pushWeek(env: Env, user: string, w: Week, may: { overFreeLimit?: boolean; overwriteEdits?: boolean } = {}): Promise<Pushed> {
  const start = env.now();
  const existing = await listRoutines(env, user);
  await settle(env, user, existing);
  const slots = await slotsOf(env, user), used = new Set([...slots.values()].map((s) => s.routine_id));
  const edited: number[] = [];
  const todo: { day: number; id: string | null }[] = w.days.map((_, day) => {
    const s = slots.get(day), live = s && existing.find((r) => r.id === s.routine_id);
    if (live) { if (live.updated_at !== s.routine_updated_at) edited.push(day); return { day, id: live.id }; }
    // Left from an earlier connection, or a copy the lifter made: only ours by its note, so ask.
    const tagged = existing.find((r) => !used.has(r.id) && r.notes?.includes(`[${tagOf(w.planId, day)}]`));
    if (tagged) edited.push(day);
    return { day, id: tagged?.id ?? null };
  });
  const create = todo.filter((t) => t.id === null).length;
  if (create && existing.length + create > FREE_ROUTINES && !may.overFreeLimit) {
    return { state: 'no room', have: existing.length, need: create, free: Math.max(0, FREE_ROUTINES - existing.length) };
  }
  if (edited.length && !may.overwriteEdits) return { state: 'edited', days: edited };

  const routines: string[] = [], known = existing.map((r) => r.id);
  for (const t of todo) {
    const { title, notes, exercises } = w.days[t.day]!;
    const sent = await digest(JSON.stringify([w.planId, w.week, title, notes, exercises]));
    const slot = slots.get(t.day), live = existing.find((r) => r.id === t.id);
    // Exactly this is already there: nothing to send.
    if (t.id && slot?.routine_id === t.id && slot.sent === sent && live?.updated_at === slot.routine_updated_at) { routines.push(t.id); continue; }
    if (env.now() - start > LAST_START) throw new HevyError(504, 'slow', 'Hevy is very slow right now. What is written stays, press the button again in a minute.');
    const p = { day: t.day, plan_id: w.planId, week: w.week, routine_id: t.id, sent, began: env.now() };
    await env.DB.prepare('INSERT INTO pending (user_id, day, plan_id, week, routine_id, known, shape, sent, began) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) ON CONFLICT(user_id, day) DO UPDATE SET plan_id = ?3, week = ?4, routine_id = ?5, known = ?6, shape = ?7, sent = ?8, began = ?9')
      .bind(user, p.day, p.plan_id, p.week, p.routine_id, JSON.stringify(known), await shapeOf(w.days[t.day]!), sent, p.began).run();
    const body = asSent(exercises);
    try {
      const saved = t.id
        ? await call<{ routine: Routine }>(env, user, 'PUT', `/v1/routines/${t.id}`, { routine: { title, notes, exercises: body } })
        : await call<{ routine: Routine }>(env, user, 'POST', '/v1/routines', { routine: { title, notes, folder_id: null, exercises: body } });
      const r = one(saved.routine);
      await env.DB.batch(stored(env, user, p, r));
      routines.push(r.id);
      known.push(r.id);
    } catch (e) {
      // A plain refusal means nothing was written. Anything else stays noted, to be looked up next time.
      if (e instanceof HevyError && e.status < 500) await env.DB.prepare('DELETE FROM pending WHERE user_id = ? AND day = ? AND began = ?').bind(user, p.day, p.began).run();
      if (e instanceof HevyError && e.code === 'routine-limit-exceeded') return { state: 'no room', have: known.length, need: w.days.length - routines.length, free: 0 };
      if (e instanceof HevyError && e.status === 429) return { state: 'wait', written: routines.length, total: w.days.length };
      throw e;
    }
  }
  await env.DB.prepare('UPDATE account SET half = 0 WHERE user_id = ?').bind(user).run();
  return { state: 'done', routines };
}
/** The document says an object; the workout endpoint next door returns a one-element list. Accept both. */
const one = <T>(x: T | T[]): T => (Array.isArray(x) ? x[0]! : x);

/** Answers fast: checks the signature and notes the workout. Fetching happens afterwards. */
export async function webhook(env: Env, raw: Uint8Array<ArrayBuffer>, signature: string | null): Promise<{ status: number; user?: string; workout?: string }> {
  if (!(await verifySignature(raw, signature, env.CLIENT_SECRET))) return { status: 401 };
  let b: { type?: string; workoutId?: string; userId?: string } | null;
  try { b = JSON.parse(new TextDecoder().decode(raw)); } catch { return { status: 400 }; }
  if (b?.type !== 'workout.created' || typeof b.workoutId !== 'string' || typeof b.userId !== 'string') return { status: 200 };
  const got = await env.DB.prepare('INSERT INTO inbox (user_id, workout_id, arrived) SELECT user_id, ?1, ?2 FROM account WHERE user_id = ?3 ON CONFLICT DO NOTHING').bind(b.workoutId, env.now(), b.userId).run();
  return got.meta.changes ? { status: 200, user: b.userId, workout: b.workoutId } : { status: 200 };
}

/** Keeps what belongs to the plan and drops the rest. One statement for all, however many there are. */
async function keep(env: Env, user: string, list: Workout[]): Promise<void> {
  if (!list.length) return;
  const { results } = await env.DB.prepare('SELECT DISTINCT routine_id FROM span WHERE user_id = ?').bind(user).all<{ routine_id: string }>();
  const ours = new Set(results.map((r) => r.routine_id));
  const rows = await Promise.all(list.filter((w) => w.routine_id && ours.has(w.routine_id)).map(async (w) => {
    const body: Workout = {
      id: w.id, routine_id: w.routine_id, title: '', start_time: w.start_time, updated_at: w.updated_at,
      exercises: w.exercises.map((e) => ({
        title: e.title, exercise_template_id: e.exercise_template_id,
        sets: e.sets.map(({ type, weight_kg, reps, distance_meters, duration_seconds, rpe }) => ({ type, weight_kg, reps, distance_meters, duration_seconds, rpe })),
      })),
    };
    return { id: w.id, routine: w.routine_id, started: Date.parse(w.start_time), updated: w.updated_at, body: await seal(env.TOKEN_KEY, JSON.stringify(body), user) };
  }));
  // An older version arriving late must not replace a newer one.
  for (let i = 0; i < rows.length; i += 100) {
    await env.DB.prepare(`INSERT INTO workout (user_id, workout_id, routine_id, started, updated_at, body)
      SELECT ?1, value ->> 'id', value ->> 'routine', value ->> 'started', value ->> 'updated', value ->> 'body' FROM json_each(?2) WHERE true
      ON CONFLICT(user_id, workout_id) DO UPDATE SET routine_id = excluded.routine_id, started = excluded.started, updated_at = excluded.updated_at, body = excluded.body
      WHERE unixepoch(updated_at, 'subsec') <= unixepoch(excluded.updated_at, 'subsec')`).bind(user, JSON.stringify(rows.slice(i, i + 100))).run();
  }
}

/** `only`: a delivery fetches its own workout. If each took everything that waits, fifty at once would fetch each other's fifty. */
export async function drainInbox(env: Env, user: string, only?: string): Promise<void> {
  const { results } = only ? { results: [{ workout_id: only }] } : await env.DB.prepare('SELECT workout_id FROM inbox WHERE user_id = ? ORDER BY arrived LIMIT 8').bind(user).all<{ workout_id: string }>();
  for (const { workout_id } of results) {
    try {
      await keep(env, user, [one(await call<Workout | Workout[]>(env, user, 'GET', `/v1/workouts/${encodeURIComponent(workout_id)}`))]);
    } catch (e) {
      if (!(e instanceof HevyError) || e.status === 429) throw e; // no connection: it stays for the next try
      // One workout Hevy can't hand out must not hold up the others. It waits at the back of the line, and the feed brings it as well.
      if (e.status !== 404) { await env.DB.prepare('UPDATE inbox SET arrived = ? WHERE user_id = ? AND workout_id = ?').bind(env.now(), user, workout_id).run(); continue; }
    }
    await env.DB.prepare('DELETE FROM inbox WHERE user_id = ? AND workout_id = ?').bind(user, workout_id).run();
  }
}

type Event = { type: 'updated'; workout: Workout } | { type: 'deleted'; id: string; deleted_at?: string };
const OVERLAP = 10 * 60_000;

/** Whatever the webhook missed: edits, deletions, lost deliveries. True when there is more than one request can read. */
export async function catchUp(env: Env, user: string): Promise<boolean> {
  const a = await env.DB.prepare('SELECT events_since FROM account WHERE user_id = ?').bind(user).first<{ events_since: string }>();
  if (!a) return false;
  const began = env.now();
  const read = (page: number) => call<Page & { events: Event[] }>(env, user, 'GET', `/v1/workouts/events?since=${encodeURIComponent(a.events_since)}&page=${page}&pageSize=10`);
  const first = await read(1), all: Event[] = [];
  // Newest first in the reply, so the oldest are on the last page. Read from there: something new meanwhile only pushes events towards us, never past us.
  // Three pages in one go, because decoding and sealing more could pass the 10 ms of computing time a free request has.
  const stop = Math.max(2, first.page_count - 1);
  for (let page = first.page_count; page >= stop; page--) all.push(...(await read(page)).events.reverse());
  const more = stop > 2;
  if (!more) all.push(...[...first.events].reverse());
  const last = new Map<string, Event>(); // the newest word on each workout
  for (const e of all) last.set(e.type === 'updated' ? e.workout.id : e.id, e);
  await keep(env, user, [...last.values()].flatMap((e) => (e.type === 'updated' ? [e.workout] : [])));
  const gone = [...last.values()].flatMap((e) => (e.type === 'deleted' ? [e.id] : []));
  if (gone.length) await env.DB.prepare('DELETE FROM workout WHERE user_id = ? AND workout_id IN (SELECT value FROM json_each(?))').bind(user, JSON.stringify(gone)).run();
  const reached = more ? Math.max(...all.map((e) => Date.parse((e.type === 'updated' ? e.workout.updated_at : e.deleted_at) ?? ''))) - 1000 : began - OVERLAP;
  if (!Number.isFinite(reached)) throw new HevyError(502, 'events', 'Hevy sent an unexpected answer.');
  // Only if nobody moved the mark meanwhile, or a workout noted for a second reading would be skipped.
  await env.DB.prepare('UPDATE account SET events_since = ?, events_at = ? WHERE user_id = ? AND events_since = ?').bind(new Date(reached).toISOString(), began, user, a.events_since).run();
  return more && new Date(reached).toISOString() !== a.events_since;
}

/** Stored workouts with the week and day their routine stood for when the workout began. */
export async function finished(env: Env, user: string, planId: string, from = 0, most = -1): Promise<Finished[]> {
  const { results } = await env.DB.prepare(`SELECT w.body, s.week, s.day FROM workout w JOIN span s ON s.user_id = w.user_id AND s.routine_id = w.routine_id
    WHERE w.user_id = ?1 AND s.plan_id = ?2 AND s.since = COALESCE(
      (SELECT MAX(since) FROM span WHERE user_id = ?1 AND routine_id = w.routine_id AND since <= w.started),
      (SELECT MIN(since) FROM span WHERE user_id = ?1 AND routine_id = w.routine_id))
    ORDER BY w.started, w.workout_id LIMIT ?3 OFFSET ?4`).bind(user, planId, most, from).all<{ body: string; week: number; day: number }>();
  return Promise.all(results.map(async (r) => ({ week: r.week, day: r.day, workout: JSON.parse(await unseal(env.TOKEN_KEY, r.body, user)) as Workout })));
}

export async function disconnect(env: Env, user: string): Promise<void> {
  await env.DB.batch(['inbox', 'workout', 'span', 'pending', 'slot', 'session', 'account'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user)));
}

export async function currentPlan(env: Env, user: string): Promise<{ planId: string; week: number; half?: true } | null> {
  const p = await env.DB.prepare('SELECT s.plan_id AS planId, s.week, a.half FROM span s JOIN account a ON a.user_id = s.user_id WHERE s.user_id = ? ORDER BY since DESC, week DESC LIMIT 1').bind(user).first<{ planId: string; week: number; half: number }>();
  return p && { planId: p.planId, week: p.week, ...(p.half ? { half: true as const } : {}) };
}
