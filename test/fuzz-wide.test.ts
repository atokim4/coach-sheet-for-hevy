/** Random wide sheets: week groups to the right, days side by side, one column per set. Same rule: ask, never be quietly wrong. */
import { expect, it } from 'vitest';
import { openBook } from '../src/core/book.ts';
import { fill } from '../src/core/fill.ts';
import { ref } from '../src/core/grid.ts';
import { analyze, type Answers } from '../src/core/plan.ts';
import { templates } from './standin/hevy.ts';

const COUNT = Number(process.env['COUNT'] ?? 1000), FROM = Number(process.env['FROM'] ?? 1);
const NAMES = templates.filter((t) => t.type === 'weight_reps').map((t) => t.title).slice(0, 60);
const V = {
  ex: ['Exercise', 'Movement', 'Lift', 'Exercises'], sets: ['Sets', 'Set', 'Rounds', 'Target sets'], reps: ['Reps', 'Target reps', 'Rep range'], load: ['Kg', 'Load', 'Weight', 'Target kg', 'Weight (kg)'],
  rpe: ['RPE', 'Target RPE', 'RIR'], rest: ['Rest', 'Rest (s)', 'Pause'], did: ['Actual', 'Done', 'Result', 'Log', 'You did'], didLoad: ['Kg used', 'Actual kg', 'Used'], didReps: ['Reps done', 'Actual reps', 'Got'],
};
function make(seed: number) {
  let s = (seed * 2654435761) >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const pick = <T>(l: readonly T[]) => l[Math.floor(rnd() * l.length)]!, int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const kind = pick(['weeks', 'side', 'sets', 'weekcells'] as const), did = pick(['none', 'one', 'two'] as const);
  const h = Object.fromEntries(Object.entries(V).map(([k, l]) => [k, pick(l)])) as Record<keyof typeof V, string>;
  const grid = new Map<string, string>(); let maxCol = 0, row = 1;
  const put = (r: number, c: number, v: string) => { if (v) grid.set(`${r},${c}`, v); maxCol = Math.max(maxCol, c); };
  const truth: { week: number; day: number; name: string; sets: string[]; kg: number | null; row: number }[] = [], want: string[] = [];
  const names = (n: number) => { const l = new Set<string>(); while (l.size < n) l.add(pick(NAMES)); return [...l]; };
  const shape = () => { const n = int(2, 5), b = int(3, 12); return pick([() => ({ n, text: `${b}`, one: `${b}` }), () => ({ n, text: `${b}-${b + 2}`, one: `${b}-${b + 2}` }), () => ({ n, text: `${b}+`, one: `${b}+` })])(); };
  const kilo = () => 20 + 2.5 * int(0, 60);
  const dayName = pick([(i: number) => `Day ${i + 1}`, (i: number) => `Session ${'ABC'[i]}`, (i: number) => ['Tuesday', 'Thursday', 'Saturday'][i]!]);
  if (rnd() < 0.6) { put(row, 1, pick(['Autumn block', 'Garage plan', 'My program'])); row += int(1, 2); }
  if (rnd() < 0.3) { put(row, 1, 'All weights in kg'); row += 1; }
  const planCols = ['sets', 'reps', 'load', ...(rnd() < 0.4 ? ['rpe'] : [])] as (keyof typeof V)[];
  const didCols = (did === 'one' ? ['did'] : did === 'two' ? ['didLoad', 'didReps'] : []) as (keyof typeof V)[];
  const cell = (r: number, c0: number, cols: (keyof typeof V)[], q: ReturnType<typeof shape>, kg: number | null) => cols.forEach((k, i) => put(r, c0 + i, k === 'sets' ? `${q.n}` : k === 'reps' ? q.text : k === 'load' ? (kg === null ? '' : `${kg}`) : k === 'rpe' ? `${int(6, 9)}` : ''));
  const expectDid = (r: number, c0: number, cols: (keyof typeof V)[]) => cols.forEach((k, i) => { if (k === 'did') want.push(`${ref(r, c0 + i)}=50x6`); if (k === 'didLoad') want.push(`${ref(r, c0 + i)}=50`); if (k === 'didReps') want.push(`${ref(r, c0 + i)}=6`); });

  if (kind === 'weeks') {
    const weeks = int(2, 4), rest = rnd() < 0.4, cols = [...planCols, ...didCols], c0 = rest ? 3 : 2, oneLine = rnd() < 0.5;
    const group = pick(['Week', 'WEEK', 'Wk']);
    for (let w = 0; w < weeks; w++) put(row, c0 + w * cols.length, `${group} ${w + 1}`);
    const top = oneLine ? row : row + 1;
    put(top, 1, h.ex); if (rest) put(top, 2, h.rest);
    for (let w = 0; w < weeks; w++) cols.forEach((k, i) => put(row + 1, c0 + w * cols.length + i, h[k]));
    row += 2;
    for (let d = 0, days = int(1, 3); d < days; d++) {
      put(row++, 1, dayName(d));
      for (const name of names(int(2, 4))) {
        put(row, 1, name); if (rest) put(row, 2, '90');
        for (let w = 0; w < weeks; w++) { const q = shape(), kg = rnd() < 0.9 ? kilo() : null; cell(row, c0 + w * cols.length, cols, q, kg); truth.push({ week: w + 1, day: d, name, sets: Array(q.n).fill(q.one), kg, row }); if (w === 0 && d === 0) expectDid(row, c0, cols); }
        row++;
      }
      if (rnd() < 0.3) row++;
    }
  } else if (kind === 'side') {
    const weeks = int(1, 2), days = int(2, 3), cols = [...planCols, ...didCols], gap = int(0, 1), wide = cols.length + 1 + gap;
    for (let w = 1; w <= weeks; w++) {
      put(row++, 1, `Week ${w}`);
      for (let d = 0; d < days; d++) { put(row, 1 + d * wide, dayName(d)); put(row + 1, 1 + d * wide, h.ex); cols.forEach((k, i) => put(row + 1, 2 + d * wide + i, h[k])); }
      let most = 0;
      for (let d = 0; d < days; d++) { const list = names(int(2, 5)); most = Math.max(most, list.length); list.forEach((name, i) => { const q = shape(), kg = rnd() < 0.9 ? kilo() : null, r = row + 2 + i; put(r, 1 + d * wide, name); cell(r, 2 + d * wide, cols, q, kg); truth.push({ week: w, day: d, name, sets: Array(q.n).fill(q.one), kg, row: r }); if (w === 1 && d === 0) expectDid(r, 2, cols); }); }
      row += 2 + most + int(1, 2);
    }
  } else if (kind === 'sets') {
    const room = 5, two = did === 'two';
    for (let d = 0, days = int(1, 3); d < days; d++) {
      put(row++, 1, dayName(d)); put(row, 1, h.ex); planCols.forEach((k, i) => put(row, 2 + i, h[k]));
      const c0 = 2 + planCols.length, sub = pick([['kg', 'reps'], ['weight', 'reps']]);
      for (let n = 0; n < room; n++) if (two) { put(row, c0 + 2 * n, `Set ${n + 1} ${sub[0]}`); put(row, c0 + 2 * n + 1, `Set ${n + 1} ${sub[1]}`); } else put(row, c0 + n, `Set ${n + 1}`);
      row++;
      for (const name of names(int(2, 4))) { const q = shape(), kg = rnd() < 0.9 ? kilo() : null; put(row, 1, name); cell(row, 2, planCols, q, kg); truth.push({ week: 1, day: d, name, sets: Array(q.n).fill(q.one), kg, row }); if (d === 0) { if (two) want.push(`${ref(row, c0)}=50`, `${ref(row, c0 + 1)}=6`); else want.push(`${ref(row, c0)}=50x6`); } row++; }
      row++;
    }
  } else {
    const weeks = int(2, 4);
    for (let d = 0, days = int(1, 3); d < days; d++) {
      put(row, 1, rnd() < 0.5 ? h.ex : dayName(d)); if (grid.get(`${row},1`) === h.ex) { grid.delete(`${row},1`); put(row, 1, dayName(d)); row++; put(row, 1, h.ex); }
      for (let w = 0; w < weeks; w++) put(row, 2 + w, `Week ${w + 1}`);
      row++;
      for (const name of names(int(2, 4))) { put(row, 1, name); for (let w = 0; w < weeks; w++) { const q = shape(), kg = rnd() < 0.7 ? kilo() : null; put(row, 2 + w, `${q.n}x${q.text}${kg === null ? '' : ` @ ${kg}kg`}`); truth.push({ week: w + 1, day: d, name, sets: Array(q.n).fill(q.one), kg, row }); } row++; }
      row++;
    }
  }
  const text = Array.from({ length: row }, (_, r) => Array.from({ length: maxCol }, (_, c) => grid.get(`${r + 1},${c + 1}`) ?? '').join(',')).join('\n') + '\n';
  truth.sort((a, b) => a.week - b.week || a.day - b.day);
  return { text, truth, want, kind, h };
}

it('reads random wide sheets without one silent mistake', { timeout: 120_000 }, () => {
  if (process.env['SHOW']) { const m = make(Number(process.env['SHOW'])); console.log(m.text); return; }
  const faults: string[] = [], asked: Record<string, number> = {};
  for (let seed = FROM; seed < FROM + COUNT; seed++) {
    const { text, truth, want, kind, h } = make(seed);
    const book = openBook(new TextEncoder().encode(text), 'plan.csv'), answers: Answers = {};
    const fault = (m: string) => faults.push(`#${seed} ${kind} ${m}`);
    let a = analyze(book, answers, templates);
    for (let i = 0; i < 20 && a.questions.length; i++) {
      for (const q of a.questions) {
        asked[q.kind] = (asked[q.kind] ?? 0) + 1;
        if (q.kind === 'column') { const k = (Object.keys(h) as (keyof typeof h)[]).find((x) => h[x] === q.header); answers[q.id] = k ?? 'ignore'; if (!k || !['did', 'didLoad', 'didReps'].includes(k)) fault(`had to ask about ${q.header}`); }
        else if (q.kind === 'unit') answers[q.id] = 'kg';
        else if (q.kind === 'exercise') { const t = templates.find((x) => x.title === q.name); if (!t) fault(`"${q.name}" taken for an exercise`); answers[q.id] = t?.id ?? 'skip'; }
        else { fault(`asked ${q.kind} ${q.text}`); answers[q.id] = ''; }
      }
      a = analyze(book, answers, templates);
    }
    if (!a.plan) { fault(`no plan ${a.notices[0]}`); continue; }
    const got = a.plan.weeks.flatMap((w) => w.days.flatMap((d, i) => d.exercises.map((e) => ({ week: w.number, day: i, name: e.name, sets: e.sets.map((s) => (s.range ? s.range.join('-') : s.reps ?? '') + (s.open ? '+' : '')), kg: e.sets[0]?.kg ?? null, row: e.slots[0]!.row }))));
    if (JSON.stringify(got) !== JSON.stringify(truth)) { const i = truth.findIndex((t, k) => JSON.stringify(t) !== JSON.stringify(got[k])); fault(`${JSON.stringify(got[i])} instead of ${JSON.stringify(truth[i])}`); continue; }
    if (!want.length) continue;
    const first = a.plan.weeks[0]!.days[0]!;
    const f = fill(book, a.plan, [{ week: 1, day: 0, workout: { id: 'w', routine_id: 'r', title: 't', start_time: '2027-01-01T10:00:00Z', updated_at: '', exercises: first.exercises.map((e) => ({ title: e.name, exercise_template_id: e.template!.id, sets: [{ type: 'normal', weight_kg: 50, reps: 6, distance_meters: null, duration_seconds: null, rpe: null }] })) } }]);
    const wrote = f.writes.map((w) => `${ref(w.row, w.col)}=${w.value}`);
    if ([...want].sort().join() !== [...wrote].sort().join()) fault(`wrote ${wrote.slice(0, 2)} for ${want.slice(0, 2)} (${h.did} | ${h.didLoad} | ${h.didReps})`);
  }
  const groups = new Map<string, string[]>();
  for (const f of faults) { const k = f.replace(/^#\d+ /, '').replace(/[\d.]+/g, 'n').slice(0, 45); groups.set(k, [...(groups.get(k) ?? []), f]); }
  if (faults.length) console.log(faults.length, 'faults', JSON.stringify(asked), '\n' + [...groups.values()].sort((x, y) => y.length - x.length).slice(0, 20).map((l) => `${l.length}x ${l[0]!.slice(0, 330)}`).join('\n'));
  expect(faults).toHaveLength(0);
});
