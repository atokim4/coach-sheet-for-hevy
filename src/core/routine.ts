/** One training day -> the body Hevy expects for a routine. */
import type { PlanDay, PlanExercise } from './plan.ts';

export interface RoutineSet { type: 'normal'; weight_kg: number | null; reps: number | null; distance_meters: number | null; duration_seconds: number | null; rep_range: { start: number; end: number } | null }
export interface RoutineBody {
  title: string; notes: string;
  exercises: { exercise_template_id: string; superset_id: number | null; rest_seconds: number | null; pinned_notes: { content: string }[]; sets: RoutineSet[] }[];
}

const TAKES = {
  weight: ['weight_reps', 'bodyweight_weighted', 'weight_duration', 'short_distance_weight', 'bodyweight_assisted_reps', 'bodyweight_assisted'],
  reps: ['weight_reps', 'reps_only', 'bodyweight_reps', 'bodyweight_weighted', 'bodyweight_assisted_reps', 'bodyweight_assisted'],
  seconds: ['duration', 'weight_duration', 'distance_duration'],
  meters: ['distance_duration', 'short_distance_weight'],
};

export function exerciseSets(e: PlanExercise): RoutineSet[] {
  const type = e.template!.type;
  return e.sets.map((s) => ({
    type: 'normal',
    weight_kg: TAKES.weight.includes(type) ? s.kg : null,
    reps: TAKES.reps.includes(type) ? s.reps : null,
    rep_range: TAKES.reps.includes(type) && s.range ? { start: s.range[0], end: s.range[1] } : null,
    duration_seconds: TAKES.seconds.includes(type) ? s.seconds : null,
    distance_meters: TAKES.meters.includes(type) ? s.meters : null,
  }));
}

/** What Hevy's exercise type has no field for. Said in the note, and shown to the lifter before anything is written. */
export function lost(e: PlanExercise): string[] {
  if (!e.template) return [];
  const type = e.template.type, out: string[] = [];
  if (e.sets.some((s) => s.kg !== null) && !TAKES.weight.includes(type)) out.push(`${[...new Set(e.sets.map((s) => s.kg).filter((x) => x !== null))].join('/')} kg`);
  if (e.sets.some((s) => s.reps !== null || s.range) && !TAKES.reps.includes(type)) out.push(`${e.sets.map((s) => s.range?.join('-') ?? s.reps ?? '?').join(', ')} reps`);
  if (e.sets.some((s) => s.seconds !== null) && !TAKES.seconds.includes(type)) out.push(`${e.sets.map((s) => s.seconds ?? '?').join(', ')} seconds`);
  if (e.sets.some((s) => s.meters !== null) && !TAKES.meters.includes(type)) out.push(`${e.sets.map((s) => s.meters ?? '?').join(', ')} metres`);
  return out;
}

export function buildRoutine(day: PlanDay, week: number, tag: string): RoutineBody {
  const supersets = new Map<string, number>();
  const kept = day.exercises.filter((e) => e.template && e.sets.length);
  const left = day.exercises.filter((e) => !e.template || !e.sets.length);
  const notes = [`Week ${week} from your coach's sheet.`];
  for (const e of left) notes.push(`Not in this routine: ${[e.name, e.note].filter(Boolean).join(', ')}.`);
  notes.push(`[${tag}]`);
  return {
    title: day.label.slice(0, 100),
    notes: notes.join('\n'),
    exercises: kept.map((e) => {
      if (e.superset && !supersets.has(e.superset)) supersets.set(e.superset, supersets.size);
      const note = [e.note, ...lost(e).map((l) => `${l} (no field for this in Hevy)`)].filter(Boolean).join('. ');
      return {
        exercise_template_id: e.template!.id,
        superset_id: e.superset ? supersets.get(e.superset)! : null,
        rest_seconds: e.rest,
        pinned_notes: note ? [{ content: note.slice(0, 10000) }] : [],
        sets: exerciseSets(e),
      };
    }),
  };
}
