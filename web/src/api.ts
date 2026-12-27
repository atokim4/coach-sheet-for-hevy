import type { DoneSet, Finished } from '../../src/core/fill.ts';
import type { Template } from '../../src/core/match.ts';
import type { Plan, PlanSet } from '../../src/core/plan.ts';
import type { RoutineBody } from '../../src/core/routine.ts';
import type { Pushed } from '../../src/server/sync.ts';

export type { Pushed };
export interface Session { connected: boolean; closed?: boolean; username?: string; broken?: boolean; plan?: { planId: string; week: number } | null }
export interface PushBody { planId: string; week: number; days: RoutineBody[]; overFreeLimit?: boolean; overwriteEdits?: boolean }
export class ApiError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

async function ask<T>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new ApiError('offline', 'No connection. Your file and answers are safe in this browser; try again when you are online.'); }
  const b = await r.json().catch(() => null) as (T & { error?: string; message?: string }) | null;
  if (!r.ok || b === null) throw new ApiError(b?.error ?? 'server', b?.message ?? 'Something went wrong on our side. Please try again.');
  return b;
}
export const session = () => ask<Session>('/api/session');
export const templates = () => ask<Template[]>('/api/templates');
export const pushWeek = (b: PushBody) => ask<Pushed>('/api/push-week', b);
export const sync = (planId: string) => ask<Finished[]>(`/api/sync?plan=${planId}`, {});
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
