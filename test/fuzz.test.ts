/** Random sheets with a known plan. The reader may ask as much as it likes; it may not be quietly wrong. */
import { expect, it } from 'vitest';
import { openBook } from '../src/core/book.ts';
import { fill } from '../src/core/fill.ts';
import { ref } from '../src/core/grid.ts';
import { analyze, type Answers } from '../src/core/plan.ts';
import { templates } from './standin/hevy.ts';

const COUNT = Number(process.env['COUNT'] ?? 1000);
const NAMES = templates.filter((t) => t.type === 'weight_reps').map((t) => t.title).slice(0, 60);
const WORDS = {
  ex: ['Exercise', 'Movement', 'Lift', 'Exercise name', 'Exercises', 'Main lifts', 'Drill', 'The lifts'],
  sets: ['Sets', 'Set count', '# of sets', 'Working sets', 'No. of sets', 'Target sets', 'SETS', 'Rounds'],
  reps: ['Reps', 'Rep range', 'Target reps', 'Repetitions', 'Reps per set', 'Rep goal', 'Planned reps'],
  load: ['Load (kg)', 'Weight (kg)', 'Target kg', 'Kg', 'Planned weight (kg)', 'Working weight kg', 'Coach kg', 'KG planned'],
  rest: ['Rest (s)', 'Rest (sec)', 'Pause (sec)', 'Break (s)', 'Rest seconds', 'Recovery (s)'],
  didLoad: ['Actual kg', 'Kg used', 'Used (kg)', 'Weight used (kg)', 'My kg', 'Kg lifted', 'Your weight (kg)', 'Done kg', 'Kg you used', 'Zeug 1'],
  didReps: ['Actual reps', 'Reps done', 'Reps got', 'My reps', 'Reps completed', 'Your reps', 'Reps hit', 'Zeug 2'],
  did: ['Actual', 'Results', 'Log', 'Your log', 'Done', 'What you did', 'Weight x reps', 'How it went', 'Result (kg x reps)'],
  notes: ['Notes', 'Coach notes', 'Cues', 'Remarks', 'Why', 'Tips', 'Form cues'],
};
const DAYS: ((i: number) => string)[] = [(i) => `Day ${i + 1}`, (i) => `Session ${'ABCD'[i]}`, (i) => ['Monday', 'Wednesday', 'Friday', 'Saturday'][i]!, (i) => ['Upper body', 'Lower body', 'Push day', 'Pull day'][i]!, (i) => `Workout ${i + 1}: ${['heavy', 'light', 'volume', 'speed'][i]}`, (i) => `DAY ${i + 1} - ${['squat focus', 'bench focus', 'pull', 'arms'][i]}`];

export function make(seed: number) {
  let s = seed * 2654435761 >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const pick = <T>(l: readonly T[]) => l[Math.floor(rnd() * l.length)]!;
  const place = pick(['title', 'column', 'columns', 'header'] as const), weeks = 1 + Math.floor(rnd() * 3), days = 1 + Math.floor(rnd() * 3), day = pick(DAYS);
  const did = pick(['none', 'one', 'two'] as const), hasRest = rnd() < 0.6, hasNotes = rnd() < 0.5, compact = rnd() < 0.25, order = rnd() < 0.2, again = place === 'header' || rnd() < 0.5;
  const head = { ex: pick(WORDS.ex), sets: pick(WORDS.sets), reps: pick(WORDS.reps), scheme: pick(['Sets x Reps', 'Prescription', 'Sets & reps', 'Sets/Reps', 'Target sets x reps']), load: pick(WORDS.load), rest: pick(WORDS.rest), didLoad: pick(WORDS.didLoad), didReps: pick(WORDS.didReps), did: pick(WORDS.did), notes: pick(WORDS.notes) };
  const cols: string[] = [];
  if (place === 'column' || place === 'columns') cols.push('week', 'day');
  if (order) cols.push('order');
  cols.push('ex', ...(compact ? ['scheme'] : ['sets', 'reps']), 'load');
  if (hasRest) cols.push('rest');
  const after = [...(did === 'one' ? ['did'] : did === 'two' ? ['didLoad', 'didReps'] : []), ...(hasNotes ? ['notes'] : [])];
  if (rnd() < 0.3) after.reverse();
  if (did === 'two' && after.indexOf('didReps') < after.indexOf('didLoad') && rnd() < 0.5) after.reverse();
  cols.push(...after);
  const title = (k: string, d: number) => k === 'ex' && place === 'header' ? day(d) : k === 'week' ? 'Week' : k === 'day' ? 'Day' : k === 'order' ? '#' : head[k as keyof typeof head];
  const rows: string[][] = [];
  if (rnd() < 0.5) rows.push([pick(['Training plan', 'Strength block, spring', 'Base phase'])], ...(rnd() < 0.5 ? [[pick(['Leave two reps in the tank.', 'Send me a video of your top sets', 'All weights in kg'])]] : []), []);
  const truth: { week: number; day: number; name: string; sets: string[]; kg: number | null; rest: number | null; row: number }[] = [];
  let wroteHeader = false;
  for (let w = 1; w <= weeks; w++) {
    if (place === 'title' || place === 'header') rows.push([`${pick(['Week', 'WEEK'])} ${w}`]);
    for (let d = 0; d < days; d++) {
      if (place === 'title') rows.push([day(d)]);
      if (again && place !== 'column' && place !== 'columns' || !wroteHeader) { rows.push(cols.map((k) => title(k, d))); wroteHeader = true; }
      const n = 2 + Math.floor(rnd() * 4), used = new Set<string>();
      for (let i = 0; i < n; i++) {
        let name = pick(NAMES); while (used.has(name)) name = pick(NAMES); used.add(name);
        const count = 2 + Math.floor(rnd() * 4), base = 3 + Math.floor(rnd() * 10);
        const [text, sets] = pick([() => [`${base}`, Array(count).fill(`${base}`)], () => [`${base}-${base + 2}`, Array(count).fill(`${base}-${base + 2}`)], () => [Array.from({ length: count }, (_, j) => base + count - j).join('/'), Array.from({ length: count }, (_, j) => `${base + count - j}`)], () => ['AMRAP', Array(count).fill('+')], () => [`${base}+`, Array(count).fill(`${base}+`)]] as (() => [string, string[]])[])();
        const kg = rnd() < 0.85 ? 20 + 2.5 * Math.floor(rnd() * 60) : null, rest = hasRest && rnd() < 0.85 ? 30 * (1 + Math.floor(rnd() * 8)) : null;
        const line: Record<string, string> = { week: place === 'columns' && (d || i) ? '' : `${w}`, day: place === 'columns' && i ? '' : day(d), order: `${i + 1}`, ex: name, sets: `${count}`, reps: text, scheme: `${count}x${text}`, load: kg === null ? pick(['', 'BW', '-']) : `${kg}`, rest: rest === null ? '' : `${rest}`, notes: rnd() < 0.3 ? pick(['slow down', 'elbows in', 'belt']) : '' };
        rows.push(cols.map((k) => line[k] ?? ''));
        truth.push({ week: w, day: d, name, sets, kg, rest, row: rows.length });
      }
      if (rnd() < 0.3 && place === 'title') rows.push([]);
      else if (rnd() < 0.2 && place === 'title') rows.push(cols.map((k) => (k === 'ex' ? 'Total sets' : k === 'sets' ? '9' : '')), []);
    }
  }
  const text = rows.map((r) => cols.map((_, i) => r[i] ?? '').map((v) => (/[",]/.test(v) ? `"${v}"` : v)).join(',')).join('\n') + '\n';
  return { text, truth, cols, head, place, did };
}

it('reads random sheets without one silent mistake', { timeout: 120_000 }, () => {
  if (process.env['SHOW']) { console.log(make(Number(process.env['SHOW'])).text); return; }
  const faults: string[] = [], asked: Record<string, number> = {};
  const from = Number(process.env['FROM'] ?? 1);
  for (let seed = from; seed < from + COUNT; seed++) {
    const { text, truth, cols, head, place, did } = make(seed);
    const book = openBook(new TextEncoder().encode(text), 'plan.csv');
    const fault = (m: string) => faults.push(`#${seed} ${place} ${m}`);
    const answers: Answers = {};
    let a = analyze(book, answers, templates);
    for (let i = 0; i < 20 && a.questions.length; i++) {
      for (const q of a.questions) {
        asked[q.kind] = (asked[q.kind] ?? 0) + 1;
        if (q.kind === 'column') { const k = cols.find((c) => head[c as keyof typeof head] === q.header)!; answers[q.id] = ['did', 'didLoad', 'didReps', 'load', 'reps', 'rest', 'notes'].includes(k) ? k : 'ignore'; if (['sets', 'reps'].includes(k) || (k === 'load' && truth.some((t) => t.kg !== null))) fault(`had to ask about ${q.header}`); }
        else if (q.kind === 'unit') answers[q.id] = 'kg';
        else if (q.kind === 'exercise') { const t = templates.find((x) => x.title === q.name); if (!t) fault(`"${q.name}" taken for an exercise`); answers[q.id] = t?.id ?? 'skip'; }
        else { fault(`asked ${q.kind} ${q.text}`); answers[q.id] = ''; }
      }
      a = analyze(book, answers, templates);
    }
    if (!a.plan) { fault('no plan'); continue; }
    const got = a.plan.weeks.flatMap((w) => w.days.flatMap((d, i) => d.exercises.map((e) => ({ week: w.number, day: i, name: e.name, sets: e.sets.map((s) => (s.range ? s.range.join('-') : s.reps ?? '') + (s.open ? '+' : '')), kg: e.sets[0]?.kg ?? null, rest: e.rest, row: e.slots[0]!.row }))));
    if (JSON.stringify(got) !== JSON.stringify(truth)) { const i = truth.findIndex((t, k) => JSON.stringify(t) !== JSON.stringify(got[k])); fault(`${JSON.stringify(got[i])} instead of ${JSON.stringify(truth[i])}`); continue; }
    if (did === 'none') continue;
    const first = a.plan.weeks[0]!.days[0]!;
    const f = fill(book, a.plan, [{ week: 1, day: 0, workout: { id: 'w', routine_id: 'r', title: 't', start_time: '2027-01-01T10:00:00Z', updated_at: '', exercises: first.exercises.map((e) => ({ title: e.name, exercise_template_id: e.template!.id, sets: [{ type: 'normal', weight_kg: 50, reps: 6, distance_meters: null, duration_seconds: null, rpe: null }] })) } }]);
    const at = (k: string) => cols.indexOf(k) + 1;
    const want = truth.filter((t) => t.week === 1 && t.day === 0).flatMap((t) => (did === 'one' ? [`${ref(t.row, at('did'))}=50x6`] : [`${ref(t.row, at('didLoad'))}=50`, `${ref(t.row, at('didReps'))}=6`]));
    const wrote = f.writes.map((w) => `${ref(w.row, w.col)}=${w.value}`);
    if ([...want].sort().join() !== [...wrote].sort().join()) fault(`wrote ${wrote[0]} for ${want[0]} (${did === 'one' ? head.did : `${head.didLoad} | ${head.didReps}`})`);
  }
  const groups = new Map<string, string[]>();
  for (const f of faults) { const k = f.replace(/^#\d+ /, '').replace(/[\d.]+/g, 'n').slice(0, 60); groups.set(k, [...(groups.get(k) ?? []), f]); }
  if (faults.length) console.log(faults.length, 'faults', JSON.stringify(asked), '\n' + [...groups.values()].sort((x, y) => y.length - x.length).slice(0, 25).map((l) => `${l.length}x ${l[0]!.slice(0, 420)}`).join('\n'));
  expect(faults).toHaveLength(0);
});
