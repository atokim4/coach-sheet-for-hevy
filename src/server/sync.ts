/** Routines out, workouts back. Every step can be repeated without doing it twice. */
import type { RoutineBody } from '../core/routine.ts';
import type { Finished, Workout } from '../core/fill.ts';
import { digest, seal, unseal, verifySignature } from './crypto.ts';
import { call, HevyError, type Env } from './hevy.ts';

interface Routine { id: string; title: string; notes?: string | null; updated_at: string }
interface Page { page: number; page_count: number; [key: string]: unknown }
export const FREE_ROUTINES = 4;

async function pages<T>(env: Env, user: string, path: string, name: string, size: number): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1, last = 1; page <= last && page <= 200; page++) {
    const r = await call<Page>(env, user, 'GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&pageSize=${size}`);
    last = r.page_count;
    out.push(...((r[name] as T[] | undefined) ?? []));
  }
  return out;
}
export const listTemplates = (env: Env, user: string) => pages<{ id: string; title: string; type: string; is_custom: boolean }>(env, user, '/v1/exercise_templates', 'exercise_templates', 100);

export interface Week { planId: string; week: number; days: RoutineBody[] }
export type Pushed =
  | { state: 'done'; routines: string[] }
  | { state: 'no room'; have: number; need: number; free: number }
  | { state: 'edited'; days: number[] }
  | { state: 'wait'; written: number; total: number };

export const tagOf = (planId: string, day: number) => `coach-sheet ${planId}-${day + 1}`;

/** Writes one week. Creates a routine per day the first time and moves the same routines on after that. */
export async function pushWeek(env: Env, user: string, w: Week, may: { overFreeLimit?: boolean; overwriteEdits?: boolean } = {}): Promise<Pushed> {
  const slots = new Map((await env.DB.prepare('SELECT day, routine_id, routine_updated_at, sent FROM slot WHERE user_id = ? AND plan_id = ?').bind(user, w.planId).all<{ day: number; routine_id: string; routine_updated_at: string; sent: string }>()).results.map((s) => [s.day, s]));
  const existing = await pages<Routine>(env, user, '/v1/routines', 'routines', 10);
  const edited: number[] = [];
  const todo: { day: number; id: string | null }[] = w.days.map((_, day) => {
    const s = slots.get(day);
    const live = s && existing.find((r) => r.id === s.routine_id);
    // A write whose answer got lost looks like an edit; its note gives it away.
    const ours = live && live.updated_at !== s.routine_updated_at && live.title === w.days[day]!.title && live.notes === w.days[day]!.notes;
    if (live) { if (live.updated_at !== s.routine_updated_at && !ours) edited.push(day); return { day, id: live.id }; }
    // Created earlier, but the answer never reached us: find it by its tag.
    const lostOne = existing.find((r) => r.notes?.includes(`[${tagOf(w.planId, day)}]`));
    return { day, id: lostOne?.id ?? null };
  });
  const create = todo.filter((t) => t.id === null).length;
  if (create && existing.length + create > FREE_ROUTINES && !may.overFreeLimit) {
    return { state: 'no room', have: existing.length, need: create, free: Math.max(0, FREE_ROUTINES - existing.length) };
  }
  if (edited.length && !may.overwriteEdits) return { state: 'edited', days: edited };

  const routines: string[] = [];
  for (const t of todo) {
    const { title, notes, exercises } = w.days[t.day]!;
    const sent = await digest(JSON.stringify([w.week, title, notes, exercises]));
    const slot = slots.get(t.day), live = existing.find((r) => r.id === t.id);
    // Exactly this is already there: nothing to send.
    if (t.id && slot?.routine_id === t.id && slot.sent === sent && live?.updated_at === slot.routine_updated_at) { routines.push(t.id); continue; }
    try {
      const saved = t.id
        ? await call<{ routine: Routine }>(env, user, 'PUT', `/v1/routines/${t.id}`, { routine: { title, notes, exercises } })
        : await call<{ routine: Routine }>(env, user, 'POST', '/v1/routines', { routine: { title, notes, folder_id: null, exercises } });
      const r = one(saved.routine);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO slot (user_id, plan_id, day, routine_id, routine_updated_at, sent) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(user_id, plan_id, day) DO UPDATE SET routine_id = ?4, routine_updated_at = ?5, sent = ?6').bind(user, w.planId, t.day, r.id, r.updated_at, sent),
        env.DB.prepare('INSERT INTO span (user_id, routine_id, plan_id, week, day, since) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET week = excluded.week').bind(user, r.id, w.planId, w.week, t.day, env.now()),
      ]);
      routines.push(r.id);
    } catch (e) {
      if (e instanceof HevyError && e.code === 'routine-limit-exceeded') return { state: 'no room', have: existing.length + routines.length, need: w.days.length - routines.length, free: 0 };
      if (e instanceof HevyError && e.status === 429) return { state: 'wait', written: routines.length, total: w.days.length };
      throw e;
    }
  }
  return { state: 'done', routines };
}
/** The document says an object; the workout endpoint next door returns a one-element list. Accept both. */
const one = <T>(x: T | T[]): T => (Array.isArray(x) ? x[0]! : x);

/** Answers fast: checks the signature and notes the workout. Fetching happens afterwards. */
export async function webhook(env: Env, raw: Uint8Array<ArrayBuffer>, signature: string | null): Promise<{ status: number; user?: string }> {
  if (!(await verifySignature(raw, signature, env.CLIENT_SECRET))) return { status: 401 };
  let b: { type?: string; workoutId?: string; userId?: string };
  try { b = JSON.parse(new TextDecoder().decode(raw)); } catch { return { status: 400 }; }
  if (b.type !== 'workout.created' || typeof b.workoutId !== 'string' || typeof b.userId !== 'string') return { status: 200 };
  const got = await env.DB.prepare('INSERT INTO inbox (user_id, workout_id, arrived) SELECT user_id, ?1, ?2 FROM account WHERE user_id = ?3 ON CONFLICT DO NOTHING').bind(b.workoutId, env.now(), b.userId).run();
  return got.meta.changes ? { status: 200, user: b.userId } : { status: 200 };
}

async function keep(env: Env, user: string, w: Workout): Promise<void> {
  const mine = w.routine_id && (await env.DB.prepare('SELECT 1 AS yes FROM span WHERE user_id = ? AND routine_id = ? LIMIT 1').bind(user, w.routine_id).first());
  if (!mine) return; // not from the coach's plan: not ours to store
  const body: Workout = {
    id: w.id, routine_id: w.routine_id, title: '', start_time: w.start_time, updated_at: w.updated_at,
    exercises: w.exercises.map((e) => ({
      title: e.title, exercise_template_id: e.exercise_template_id,
      sets: e.sets.map(({ type, weight_kg, reps, distance_meters, duration_seconds, rpe }) => ({ type, weight_kg, reps, distance_meters, duration_seconds, rpe })),
    })),
  };
  // An older version arriving late must not replace a newer one.
  await env.DB.prepare(`INSERT INTO workout (user_id, workout_id, routine_id, started, updated_at, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT(user_id, workout_id) DO UPDATE SET routine_id = ?3, started = ?4, updated_at = ?5, body = ?6 WHERE unixepoch(updated_at, 'subsec') <= unixepoch(?5, 'subsec')`)
    .bind(user, w.id, w.routine_id, Date.parse(w.start_time), w.updated_at, await seal(env.TOKEN_KEY, JSON.stringify(body), user)).run();
}

export async function drainInbox(env: Env, user: string): Promise<void> {
  for (let pass = 0; pass < 10; pass++) {
    const { results } = await env.DB.prepare('SELECT workout_id FROM inbox WHERE user_id = ? ORDER BY arrived LIMIT 20').bind(user).all<{ workout_id: string }>();
    if (!results.length) break;
    for (const { workout_id } of results) {
      try {
        await keep(env, user, one(await call<Workout | Workout[]>(env, user, 'GET', `/v1/workouts/${encodeURIComponent(workout_id)}`)));
      } catch (e) {
        if (!(e instanceof HevyError && e.status === 404)) throw e; // stays in the inbox for the next try
      }
      await env.DB.prepare('DELETE FROM inbox WHERE user_id = ? AND workout_id = ?').bind(user, workout_id).run();
    }
  }
}

type Event = { type: 'updated'; workout: Workout } | { type: 'deleted'; id: string; deleted_at?: string };
const OVERLAP = 10 * 60_000;

/** Whatever the webhook missed: edits, deletions, lost deliveries. */
export async function catchUp(env: Env, user: string): Promise<void> {
  const a = await env.DB.prepare('SELECT events_since FROM account WHERE user_id = ?').bind(user).first<{ events_since: string }>();
  if (!a) return;
  const began = env.now();
  const events = await pages<Event>(env, user, `/v1/workouts/events?since=${encodeURIComponent(a.events_since)}`, 'events', 10);
  // Newest first in the reply; apply oldest first.
  for (const e of events.reverse()) {
    if (e.type === 'updated') await keep(env, user, e.workout);
    else await env.DB.prepare('DELETE FROM workout WHERE user_id = ? AND workout_id = ?').bind(user, e.id).run();
  }
  await env.DB.prepare('UPDATE account SET events_since = ?, events_at = ? WHERE user_id = ?').bind(new Date(began - OVERLAP).toISOString(), began, user).run();
}

/** Stored workouts with the week and day their routine stood for when the workout began. */
export async function finished(env: Env, user: string, planId: string): Promise<Finished[]> {
  const { results } = await env.DB.prepare(`SELECT w.body, s.week, s.day FROM workout w JOIN span s ON s.user_id = w.user_id AND s.routine_id = w.routine_id
    WHERE w.user_id = ?1 AND s.plan_id = ?2 AND s.since = COALESCE(
      (SELECT MAX(since) FROM span WHERE user_id = ?1 AND routine_id = w.routine_id AND since <= w.started),
      (SELECT MIN(since) FROM span WHERE user_id = ?1 AND routine_id = w.routine_id))
    ORDER BY w.started`).bind(user, planId).all<{ body: string; week: number; day: number }>();
  return Promise.all(results.map(async (r) => ({ week: r.week, day: r.day, workout: JSON.parse(await unseal(env.TOKEN_KEY, r.body, user)) as Workout })));
}

export async function disconnect(env: Env, user: string): Promise<void> {
  await env.DB.batch(['inbox', 'workout', 'span', 'slot', 'session', 'account'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user)));
}

/** A new plan takes over the routines of the old one, so a free account does not run out of places. Old workouts stay with the old plan. */
export async function takeOver(env: Env, user: string, planId: string): Promise<void> {
  const mine = await env.DB.prepare('SELECT 1 AS yes FROM slot WHERE user_id = ? AND plan_id = ? LIMIT 1').bind(user, planId).first();
  if (mine) return;
  // The latest plan only: an older one may have left rows behind.
  const last = await currentPlan(env, user);
  if (last) await env.DB.prepare('UPDATE slot SET plan_id = ? WHERE user_id = ? AND plan_id = ?').bind(planId, user, last.planId).run();
}

export const currentPlan = (env: Env, user: string) =>
  env.DB.prepare('SELECT plan_id AS planId, week FROM span WHERE user_id = ? ORDER BY since DESC, week DESC LIMIT 1').bind(user).first<{ planId: string; week: number }>();
