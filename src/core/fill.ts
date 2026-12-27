/** Finished workouts -> the coach's own file. Writes into empty cells only; everything else is told, not hidden. */
import { cellAt, isBlank, mergeAt, ref, type Book, type Unit, type Write } from './grid.ts';
import { hasPlace, LB, round, type Did, type Plan, type PlanDay, type PlanExercise, type PlanSet, type Slot } from './plan.ts';

export interface DoneSet { type: string; weight_kg: number | null; reps: number | null; distance_meters: number | null; duration_seconds: number | null; rpe: number | null }
export interface Workout { id: string; routine_id: string | null; title: string; start_time: string; updated_at: string; exercises: { title: string; exercise_template_id: string; sets: DoneSet[] }[] }
export interface Finished { week: number; day: number; workout: Workout; /** Taken in by hand, not started from the routine. */ picked?: true }
export type Difference = { week: number; day: string; kind: 'skipped' | 'extra' | 'changed' | 'warmup' | 'occupied' | 'no room' | 'second workout'; exercise: string; detail: string };
export interface Filled { writes: Write[]; differences: Difference[]; already: number }

export function inUnit(kg: number, unit: Unit): number {
  if (unit === 'kg') return round(kg, 2);
  const lb = kg / LB, quarter = Math.round(lb * 4) / 4;
  return Math.abs(lb - quarter) < 0.03 ? quarter : round(lb, 1);
}

function amount(s: DoneSet): string {
  if (s.reps !== null) return String(s.reps);
  if (s.duration_seconds !== null) return `${s.duration_seconds}s`;
  if (s.distance_meters !== null) return `${s.distance_meters}m`;
  return '-';
}
const weight = (s: DoneSet, u: Unit) => (s.weight_kg === null || s.weight_kg === 0 ? null : inUnit(s.weight_kg, u));
const both = (s: DoneSet, u: Unit, rpe: boolean) => {
  const w = weight(s, u);
  return `${w === null ? '' : `${w}x`}${amount(s)}${rpe && s.rpe !== null ? ` @${s.rpe}` : ''}`;
};
const numberOrText = (list: (string | number | null)[]): string | number | null => {
  if (!list.length || list.every((x) => x === null)) return null;
  return list.length === 1 ? list[0]! : list.map((x) => x ?? '-').join(', ');
};

function valuesFor(did: Did, sets: DoneSet[], unitAt: (col: number) => Unit, ownRpe = Boolean(did.rpe)): [number, string | number | null][] {
  const out: [number, string | number | null][] = [];
  if (!sets.length) return out;
  if (did.both) out.push([did.both, sets.map((s) => both(s, unitAt(did.both!), !ownRpe)).join(', ')]);
  if (did.load) {
    const w = sets.map((s) => weight(s, unitAt(did.load!)));
    out.push([did.load, new Set(w).size === 1 ? w[0]! : numberOrText(w)]);
  }
  if (did.reps) out.push([did.reps, numberOrText(sets.map((s) => (s.reps !== null ? s.reps : amount(s))))]);
  if (did.sets) out.push([did.sets, sets.length]);
  if (did.rpe) {
    const r = sets.map((s) => s.rpe);
    out.push([did.rpe, new Set(r).size === 1 ? r[0]! : numberOrText(r)]);
  }
  return out;
}

/** Pairs planned exercises with done ones: same exercise, in order of appearance. */
export function pair(day: PlanDay, workout: Workout): { planned: PlanExercise; done: Workout['exercises'][number] | null }[] {
  const used = new Set<number>();
  return day.exercises.filter((e) => e.template).map((planned) => {
    const i = workout.exercises.findIndex((d, k) => !used.has(k) && d.exercise_template_id === planned.template!.id);
    if (i >= 0) used.add(i);
    return { planned, done: i >= 0 ? workout.exercises[i]! : null };
  });
}

export function fill(book: Book, plan: Plan, finished: Finished[]): Filled {
  const writes = new Map<string, Write>();
  const differences: Difference[] = [];
  let already = 0;
  const grid = (name: string) => book.sheets.find((s) => s.name === name)!;

  const put = (e: PlanExercise, row: number, col: number, value: string | number, tell: (kind: Difference['kind'], detail: string) => void) => {
    const there = cellAt(grid(e.sheet), row, col);
    if (!isBlank(there)) {
      const same = typeof value === 'number' ? there!.num === value : there!.text === value;
      if (same) already++;
      else tell('occupied', `${ref(row, col)} already says "${there!.formula ? 'a formula' : there!.text || there!.num}", so ${value} was not written`);
      return;
    }
    const at = `${e.sheet}!${ref(row, col)}`;
    if (writes.has(at)) { if (writes.get(at)!.value !== value) tell('occupied', `${ref(row, col)} was wanted twice, so ${value} was not written`); return; }
    writes.set(at, { sheet: e.sheet, row, col, value });
  };

  const seen = new Map<string, Finished>();
  const ordered = [...finished].sort((a, b) => a.workout.start_time.localeCompare(b.workout.start_time) || a.workout.id.localeCompare(b.workout.id));
  for (const f of ordered) {
    const day = plan.weeks.find((w) => w.number === f.week)?.days[f.day];
    if (!day) continue;
    const slotKey = `${f.week}/${f.day}`;
    if (seen.has(slotKey)) {
      differences.push({ week: f.week, day: day.label, kind: 'second workout', exercise: '', detail: `This day was logged again on ${f.workout.start_time.slice(0, 10)}. The first one is in the sheet.` });
      continue;
    }
    seen.set(slotKey, f);
    fillDay(day, f, plan.unit);
  }

  function fillDay(day: PlanDay, f: Finished, unit: Unit): void {
    const pairs = pair(day, f.workout);
    const matched = new Set(pairs.map((p) => p.done).filter(Boolean));
    for (const d of f.workout.exercises) if (!matched.has(d)) {
      differences.push({ week: f.week, day: day.label, kind: 'extra', exercise: d.title, detail: d.sets.filter((s) => s.type !== 'warmup').map((s) => both(s, unit, true)).join(', ') });
    }
    for (const e of day.exercises) if (!e.template) {
      differences.push({ week: f.week, day: day.label, kind: 'skipped', exercise: e.name, detail: 'Hevy has no such exercise, so it was not in the routine' });
    }
    for (const { planned, done } of pairs) {
      const tell = (kind: Difference['kind'], detail: string) => differences.push({ week: f.week, day: day.label, kind, exercise: planned.name, detail });
      if (!done) { tell('skipped', 'Not in the logged workout'); continue; }
      const warm = done.sets.filter((s) => s.type === 'warmup'), drops = done.sets.filter((s) => s.type === 'dropset');
      const work = done.sets.filter((s) => s.type !== 'warmup' && s.type !== 'dropset');
      if (warm.length) tell('warmup', `${warm.length} warm-up ${warm.length === 1 ? 'set' : 'sets'} left out: ${warm.map((s) => both(s, unit, false)).join(', ')}`);
      if (drops.length) tell('extra', `Drop sets: ${drops.map((s) => both(s, unit, true)).join(', ')}`);
      if (!work.length) { tell('skipped', 'No working sets logged'); continue; }
      const why = planned.sets.length ? compare(planned.sets, work, unit) : null;
      if (why) tell('changed', why);

      const slots = planned.slots;
      slots.forEach((slot, i) => {
        const last = i === slots.length - 1;
        const mine = work.slice(slot.from, last && slots.length === 1 ? undefined : slot.from + slot.count);
        fillSlot(planned, slot, mine, unit, tell);
      });
      if (slots.length > 1 && work.length > planned.sets.length) tell('no room', `${work.slice(planned.sets.length).map((s) => both(s, unit, true)).join(', ')} done on top of the plan`);
    }
  }

  function fillSlot(e: PlanExercise, slot: Slot, sets: DoneSet[], ofPlan: Unit, tell: (kind: Difference['kind'], detail: string) => void): void {
    if (!sets.length) return;
    const unit = slot.unit ?? ofPlan, unitAt = (col: number) => slot.units?.[col] ?? unit;
    if (!hasPlace(slot)) {
      if (slot.block) put(e, slot.row, slot.block, sets.map((s) => both(s, unit, true)).join(', '), tell);
      return;
    }
    for (const [col, value] of valuesFor(slot.did, sets, unitAt)) if (value !== null) put(e, slot.row, col, value, tell);
    for (const l of slot.lost ?? []) {
      const m = mergeAt(grid(e.sheet), slot.row, l.col), some = l.set === null ? sets : sets.slice(l.set - 1, l.set);
      for (const [col, value] of valuesFor({ [l.what]: l.col }, some, unitAt)) {
        // One cell merged over all sets of an exercise says it once for all of them.
        const said = m && m.c1 === col && e.slots.some((s) => s.row === m.r1) && writes.get(`${e.sheet}!${ref(m.r1, m.c1)}`)?.value === value;
        if (value !== null && !said) tell('no room', `${{ both: 'Sets', load: 'Weight', reps: 'Reps', sets: 'Number of sets', rpe: 'RPE' }[l.what]} ${value}: ${ref(slot.row, col)} is part of a merged cell`);
      }
    }
    if (!slot.perSet.length) return;
    const room = [...slot.perSet].sort((a, b) => a.set - b.set);
    sets.forEach((s, i) => {
      const p = room.find((x) => x.set === i + 1);
      if (!p) { if (!Object.keys(slot.did).some((k) => k === 'both')) tell('no room', `Set ${i + 1}: ${both(s, unit, true)}`); return; }
      for (const [col, value] of valuesFor(p.did, [s], unitAt, Boolean(slot.did.rpe || p.did.rpe))) if (value !== null) put(e, slot.row, col, typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value, tell);
    });
  }

  for (const b of plan.blocks) {
    const used = [...writes.values()].some((w) => w.sheet === b.sheet && w.col === b.col && w.row > b.headerRow);
    if (!used || !isBlank(cellAt(grid(b.sheet), b.headerRow, b.col))) continue;
    const at = `${b.sheet}!${ref(b.headerRow, b.col)}`;
    writes.set(at, { sheet: b.sheet, row: b.headerRow, col: b.col, value: writes.has(at) && writes.get(at)!.value !== b.title ? 'Done' : b.title, header: true });
  }
  return { writes: [...writes.values()], differences, already };
}

/** "set 1: 6 reps instead of 10; set 2: 6 reps ..." is one remark, not four. */
function together(list: string[], sets: number): string[] {
  const what = list.map((x) => x.replace(/^set \d+: /, ''));
  return list.length > 1 && list.length === sets && new Set(what).size === 1 ? [`all ${sets} sets: ${what[0]}`] : list;
}

function compare(plan: PlanSet[], done: DoneSet[], unit: Unit): string | null {
  const out: string[] = [];
  if (done.length !== plan.length) out.push(`${done.length} of ${plan.length} sets`);
  const n = Math.min(plan.length, done.length);
  const loads: string[] = [], reps: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = plan[i]!, d = done[i]!;
    if (p.kg !== null && Math.abs(p.kg - (d.weight_kg ?? 0)) > 0.06) loads.push(`set ${i + 1}: ${inUnit(d.weight_kg ?? 0, unit)} instead of ${inUnit(p.kg, unit)} ${unit}`);
    const r = d.reps;
    if (p.seconds !== null && d.duration_seconds !== null && d.duration_seconds !== p.seconds && !(p.open && d.duration_seconds > p.seconds)) reps.push(`set ${i + 1}: ${d.duration_seconds} s instead of ${p.seconds}`);
    if (p.meters !== null && d.distance_meters !== null && Math.abs(d.distance_meters - p.meters) > 0.5) reps.push(`set ${i + 1}: ${d.distance_meters} m instead of ${p.meters}`);
    if (r !== null && p.range && (r < p.range[0] || r > p.range[1])) reps.push(`set ${i + 1}: ${r} reps instead of ${p.range[0]}-${p.range[1]}`);
    else if (r !== null && p.reps !== null && (p.open ? r < p.reps : r !== p.reps)) reps.push(`set ${i + 1}: ${r} reps instead of ${p.reps}`);
  }
  out.push(...together(loads, done.length), ...together(reps, done.length));
  return out.length ? out.join('; ') : null;
}
