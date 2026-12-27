import type { DoneSet, Finished } from '../../src/core/fill.ts';
import type { Template } from '../../src/core/match.ts';
import type { Plan, PlanSet } from '../../src/core/plan.ts';
import type { RoutineBody } from '../../src/core/routine.ts';
import type { Free, Pushed } from '../../src/server/sync.ts';

export type { Free, Pushed };
export interface Session { connected: boolean; closed?: boolean; me?: string; username?: string; broken?: boolean; plan?: { planId: string; week: number; half?: true } | null; pick?: true }
export interface PushBody { planId: string; week: number; days: RoutineBody[]; overFreeLimit?: boolean; overwriteEdits?: boolean }
export class ApiError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

/** Whose page this is. The server refuses to act when the browser has been connected to someone else since. */
let me = '';

async function ask<T>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-account': me }, body: JSON.stringify(body) }); }
  catch { throw new ApiError('offline', 'No connection. Your file and answers are safe in this browser; try again when you are online.'); }
  const b = await r.json().catch(() => null) as (T & { error?: string; message?: string }) | null;
  if (!r.ok || b === null) throw new ApiError(b?.error ?? 'server', b?.message ?? 'Something went wrong on our side. Please try again.');
  return b;
}
export async function session(): Promise<Session> {
  const s = await ask<Session>('/api/session');
  if (me && s.me && s.me !== me) throw new ApiError('account', 'This browser is now connected to another Hevy account. Reload the page and look before you go on.');
  me = s.me ?? '';
  return s;
}
export const templates = () => ask<Template[]>('/api/templates');
export const pushWeek = (b: PushBody) => ask<Pushed>('/api/push-week', b);
/** The server first looks for new workouts, then hands the results over in helpings. */
export async function sync(planId: string): Promise<Finished[]> {
  const all = new Map<string, Finished>();
  let from = '';
  for (let i = 0; i < 200; i++) {
    const r = await ask<{ finished: Finished[]; next?: number; again?: true }>(`/api/sync?plan=${planId}${from}`, {});
    for (const f of r.finished) all.set(f.workout.id, f);
    if (r.again) continue;
    if (r.next === undefined) return [...all.values()];
    from = `&from=${r.next}`;
  }
  throw new ApiError('too many', 'There are more workouts than this page can load. Please try again.');
}
/** Workouts that were not started from one of our routines. Only where the server offers it (`session.pick`). */
export const freeWorkouts = async (planId: string) => (await ask<{ workouts: Free[] }>(`/api/workouts?plan=${planId}`, {})).workouts;
export const pick = (b: { workoutId: string; planId: string; week: number; day: number }) => ask<{ state: string }>('/api/pick', b);
export const unpick = (workoutId: string) => ask<{ gone: true }>('/api/unpick', { workoutId });
export const disconnect = () => ask<{ gone: true }>('/api/disconnect', {});

/** The demo's training week. Follows the plan the way people do: mostly. */
export function madeUpWeek(plan: Plan, week: number, catalog: Template[]): Finished[] {
  const days = plan.weeks.find((w) => w.number === week)?.days ?? [];
  const did = (s: PlanSet, i: number, n: number, k: number): DoneSet => {
    const reps = s.range ? s.range[1] - (i === n - 1 ? 1 : 0) : s.reps ?? (s.open ? 9 - i : null);
    return { type: 'normal', weight_kg: s.kg, reps: s.seconds !== null ? null : reps, duration_seconds: s.seconds, distance_meters: s.meters, rpe: s.seconds !== null ? null : Math.min(10, 7 + (k % 2) + (i === n - 1 ? 1 : 0)) };
  };
  return days.map((day, d) => {
    const list = day.exercises.filter((e) => e.template && e.sets.length);
    const exercises = list.map((e, k) => ({ title: e.template!.title, exercise_template_id: e.template!.id, sets: e.sets.map((s, i) => did(s, i, e.sets.length, k)) }));
    if (d === 0 && exercises[0]) {
      const first = exercises[0].sets[0]!;
      if (first.weight_kg) exercises[0].sets.unshift({ ...first, type: 'warmup', weight_kg: Math.round(first.weight_kg / 5) * 2.5, rpe: null });
      const last = exercises[0].sets.at(-1)!;
      if (last.reps) last.reps -= 1;
    }
    if (d === 1 && exercises.length > 2) {
      exercises.pop();
      const more = catalog.find((t) => t.title === 'Lateral Raise (Dumbbell)');
      if (more) exercises.push({ title: more.title, exercise_template_id: more.id, sets: [15, 15, 12].map((reps) => ({ type: 'normal', weight_kg: 8, reps, duration_seconds: null, distance_meters: null, rpe: 8 })) });
    }
    const at = new Date(Date.UTC(2027, 0, 4 + (week - 1) * 7 + d * 2, 17)).toISOString();
    return { week, day: d, workout: { id: `demo-${week}-${d}`, routine_id: 'demo', title: day.label, start_time: at, updated_at: at, exercises } };
  });
}
