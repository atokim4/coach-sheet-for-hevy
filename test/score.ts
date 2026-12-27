/** Plays one lifter per sheet: answers the questions from the key, sends the week to the stand-in, trains, fills the file, compares. */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openBook } from '../src/core/book.ts';
import { fill, type DoneSet } from '../src/core/fill.ts';
import { ref } from '../src/core/grid.ts';
import { analyze, type Answers, type Analysis, type Plan, type Question } from '../src/core/plan.ts';
import { buildRoutine } from '../src/core/routine.ts';
import { catchUp, drainInbox, finished, pushWeek, tagOf, webhook } from '../src/server/sync.ts';
import { connect } from '../src/server/hevy.ts';
import { FakeHevy, templates } from './standin/hevy.ts';

interface KeySet { reps: number | null; range: [number, number] | null; seconds: number | null; meters: number | null; open: boolean; kg: number | null }
interface KeyExercise { name: string; row: number; sheet: string; sets: KeySet[]; rest: number | null; superset: string | null }
interface Key {
  unit: string; sheet?: string; columns?: Record<string, string>; cells?: Record<string, string>; exercises: Record<string, string | null>; maxes?: Record<string, string>;
  weeks: { number: number; days: { title: string; exercises: KeyExercise[] }[] }[];
  workouts: { id: string; week: number; day: number; start: string; exercises: { title: string; sets: Partial<DoneSet>[] }[] }[];
  expected?: Record<string, string | number>; expectedNew?: Record<string, string | number | (string | number)[]>; differences?: { week: number; day: number; kind: string; exercise: string }[];
}
const low = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const lookup = <T>(o: Record<string, T> | undefined, k: string): T | undefined => Object.entries(o ?? {}).find(([x]) => low(x).replace(/[:*?.]+$/, '') === low(k).replace(/[:*?.]+$/, ''))?.[1];
const canon = (s: KeySet) => `${s.range ? s.range.join('-') : s.seconds !== null ? `${s.seconds}s` : s.meters !== null ? `${s.meters}m` : s.reps !== null ? `${s.reps}${s.open ? '+' : ''}` : 'amrap'}`;

export interface Result { file: string; wrong: string[]; missing: string[]; unexpected: string[]; questions: Record<string, number>; complete: boolean }

export async function score(dir: string, name: string, outDir: string | null): Promise<Result> {
  const file = readdirSync(dir).find((f) => f.startsWith(name + '.') && !f.endsWith('.json'))!;
  const bytes = new Uint8Array(readFileSync(join(dir, file)));
  const key: Key = JSON.parse(readFileSync(join(dir, `${name}.key.json`), 'utf8'));
  const wrong: string[] = [], missing: string[] = [], unexpected: string[] = [], kinds: Record<string, number> = {};
  const result = (): Result => ({ file, wrong, missing, unexpected, questions: kinds, complete: !wrong.length && !missing.length && unexpected.length <= 3 });

  const book = openBook(bytes, file);
  const answers: Answers = {};
  const rowOf = (sheet: string, r: string) => {
    const row = Number(/\d+$/.exec(r)![0]);
    return key.weeks.flatMap((w) => w.days.flatMap((d) => d.exercises)).filter((e) => e.sheet === sheet && row >= e.row && row < e.row + 12).sort((a, b) => b.row - a.row)[0];
  };
  const reply = (q: Question): string => {
    kinds[q.kind] = (kinds[q.kind] ?? 0) + 1;
    if (q.kind === 'unit') return key.unit;
    if (q.kind === 'sheet') { if (!key.sheet) unexpected.push('asked for the sheet'); return key.sheet ?? q.options[0]!; }
    if (q.kind === 'max') { const m = lookup(key.maxes, q.name); if (!m) wrong.push(`asked for a max of "${q.name}"`); return m ?? '100 kg'; }
    if (q.kind === 'exercise') {
      const t = lookup(key.exercises, q.name);
      if (t === undefined) { wrong.push(`"${q.name}" was taken for an exercise`); return 'skip'; }
      if (t === null) return 'skip';
      if (!q.options.some((o) => o.title === t)) unexpected.push(`"${t}" is not among the choices for "${q.name}"`);
      return templates.find((x) => x.title === t)!.id;
    }
    if (q.kind === 'column') {
      const c = lookup(key.columns, q.header);
      if (c === undefined) { unexpected.push(`column "${q.header}"`); return 'ignore'; }
      if (!q.options.some((o) => o.value === c)) unexpected.push(`"${c}" is no choice for column "${q.header}"`);
      return c;
    }
    const given = lookup(key.cells, `${q.sheet}!${q.ref}`);
    if (given !== undefined) return given;
    unexpected.push(`cell ${q.sheet}!${q.ref} "${q.found}" (${q.role})`);
    const e = rowOf(q.sheet, q.ref);
    if (!e || !e.sets.length) return '';
    const n = e.sets.length, reps = e.sets.map(canon), same = new Set(reps).size === 1;
    if (q.role === 'sets' || q.role === 'count') return String(n);
    if (q.role === 'reps') return same ? reps[0]! : reps.join(', ');
    if (q.role === 'load') return e.sets[0]!.kg === null ? '' : `${e.sets[0]!.kg} kg`;
    return `${n}x${same ? reps[0] : reps.join(',')}`;
  };
  let a: Analysis = analyze(book, answers, templates);
  for (let i = 0; i < 40 && a.questions.length; i++) {
    for (const q of a.questions) answers[q.id] = reply(q);
    a = analyze(book, answers, templates);
  }
  if (!a.plan) { missing.push(`no plan: ${a.notices.join(' ')}`); return result(); }
  comparePlan(a.plan, key, wrong, missing);

  // Out to Hevy and back.
  const hevy = new FakeHevy();
  const user = hevy.addUser(undefined, true), env = hevy.env();
  await connect(env, hevy.code(user));
  const planId = 'p1';
  const log = [...key.workouts].sort((x, y) => x.week - y.week || x.day - y.day);
  let week = -1, routines: string[] = [];
  const times: Record<string, string> = {};
  for (const [i, w] of log.entries()) {
    const pw = a.plan.weeks.find((x) => x.number === w.week);
    if (!pw?.days[w.day]) { missing.push(`week ${w.week} day ${w.day} is not in the plan`); continue; }
    if (w.week !== week) {
      hevy.now += 86400_000;
      const r = await pushWeek(env, user, { planId, week: w.week, days: pw.days.map((d, k) => buildRoutine(d, w.week, tagOf(planId, k))) });
      if (r.state !== 'done') { missing.push(`push: ${JSON.stringify(r)}`); return result(); }
      routines = r.routines;
      week = w.week;
      const kw = key.weeks.find((x) => x.number === w.week)!;
      kw.days.forEach((d, k) => compareRoutine(hevy.users.get(user)!.routines.get(routines[k]!) as never, d.exercises, key, `week ${w.week} day ${k + 1}`, wrong));
    }
    hevy.now += 3600_000;
    times[w.id] = new Date(hevy.now).toISOString();
    const id = hevy.save(user, {
      id: w.id, routine_id: routines[w.day]!, title: 'x', start_time: times[w.id]!,
      exercises: w.exercises.map((e) => ({ title: e.title, exercise_template_id: templates.find((t) => t.title === e.title)?.id ?? 'custom', sets: e.sets.map((s) => ({ type: s.type ?? 'normal', weight_kg: s.weight_kg ?? null, reps: s.reps ?? null, distance_meters: s.distance_meters ?? null, duration_seconds: s.duration_seconds ?? null, rpe: s.rpe ?? null })) })),
    });
    // Every third delivery never arrives, every second one arrives twice.
    const h = hevy.hook(user, id);
    if (i % 3 !== 2) for (let k = 0; k <= i % 2; k++) { if ((await webhook(env, h.raw, h.signature)).status !== 200) wrong.push('webhook refused'); await drainInbox(env, user); }
  }
  await catchUp(env, user);
  await catchUp(env, user);
  if (hevy.problems.length) wrong.push(...hevy.problems.map((p) => `Hevy refused: ${p}`));

  const out = fill(book, a.plan, await finished(env, user, planId));
  const same = (x: unknown, y: unknown) => x === y || String(x) === String(y) || (x !== '' && y !== '' && Number(x) === Number(y));
  const expected = new Map(Object.entries(key.expected ?? {})), fresh = new Map(Object.entries(key.expectedNew ?? {}).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]));
  for (const w of out.writes) {
    if (w.header) continue;
    const at = `${w.sheet}!${ref(w.row, w.col)}`, line = `${w.sheet}!${w.row}`;
    const g = book.sheets.find((s) => s.name === w.sheet)!;
    if (expected.has(at)) { if (!same(w.value, expected.get(at))) wrong.push(`${at}: ${w.value} instead of ${expected.get(at)}`); expected.delete(at); }
    else if (w.col > g.maxCol && fresh.has(line)) {
      const left = fresh.get(line)!, i = left.findIndex((v) => same(w.value, v));
      if (i < 0) wrong.push(`${line} new: ${w.value} instead of ${left.join(' or ')}`);
      left.splice(Math.max(i, 0), 1);
      if (!left.length) fresh.delete(line);
    }
    else wrong.push(`${at}: ${w.value} was not expected`);
  }
  for (const [k, v] of [...expected, ...fresh]) missing.push(`${k} should hold ${String(v)}`);
  const label = (d: { week: number; kind: string; exercise: string }) => `${d.week}|${d.kind}|${low(d.exercise)}`;
  const told = new Set(out.differences.filter((d) => d.exercise).map(label));
  for (const d of key.differences ?? []) if (!told.has(label(d))) missing.push(`not told: ${label(d)}`);
  const wanted = new Set((key.differences ?? []).map(label));
  for (const d of out.differences) if (['skipped', 'extra', 'changed'].includes(d.kind) && !d.detail.startsWith('Drop sets') && !wanted.has(label(d))) wrong.push(`told but not so: ${label(d)} (${d.detail})`);

  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, file), book.write(out.writes));
    writeFileSync(join(outDir, `${name}.writes.json`), JSON.stringify(out.writes));
    writeFileSync(join(outDir, `${name}.answers.json`), JSON.stringify(answers, null, 1));
  }
  return result();
}

function setsDiffer(mine: KeySet[], want: KeySet[]): string | null {
  if (mine.length !== want.length) return `${mine.length} sets instead of ${want.length}`;
  for (let i = 0; i < want.length; i++) {
    const m = mine[i]!, w = want[i]!;
    if (canon(m) !== canon(w) || !!m.open !== !!w.open) return `set ${i + 1}: ${canon(m)} instead of ${canon(w)}`;
    if ((m.kg === null) !== (w.kg === null) || (m.kg !== null && Math.abs(m.kg - w.kg!) > 0.02)) return `set ${i + 1}: ${m.kg} kg instead of ${w.kg}`;
  }
  return null;
}

function comparePlan(plan: Plan, key: Key, wrong: string[], missing: string[]): void {
  for (const w of plan.weeks) if (!key.weeks.some((k) => k.number === w.number)) wrong.push(`week ${w.number} does not exist`);
  for (const kw of key.weeks) {
    const w = plan.weeks.find((x) => x.number === kw.number);
    if (!w) { missing.push(`week ${kw.number}`); continue; }
    if (w.days.length !== kw.days.length) (w.days.length > kw.days.length ? wrong : missing).push(`week ${kw.number}: ${w.days.length} days instead of ${kw.days.length}`);
    kw.days.forEach((kd, i) => {
      const d = w.days[i];
      if (!d) return;
      const where = `week ${kw.number} day ${i + 1}`;
      if (!low(d.label).includes(low(kd.title))) wrong.push(`${where}: called "${d.label}" instead of "${kd.title}"`);
      for (const e of d.exercises) if (!kd.exercises.some((k) => k.row === Number(/\d+$/.exec(e.nameRef)![0]) && k.sheet === e.sheet)) wrong.push(`${where}: "${e.name}" (${e.nameRef}) is not an exercise`);
      for (const k of kd.exercises) {
        const e = d.exercises.find((x) => Number(/\d+$/.exec(x.nameRef)![0]) === k.row && x.sheet === k.sheet);
        if (!e) { missing.push(`${where}: "${k.name}"`); continue; }
        if (low(e.name) !== low(k.name)) wrong.push(`${where}: "${e.name}" instead of "${k.name}"`);
        const diff = setsDiffer(e.sets, k.sets);
        if (diff) wrong.push(`${where} ${k.name}: ${diff}`);
        if ((e.rest ?? null) !== (k.rest ?? null)) wrong.push(`${where} ${k.name}: rest ${e.rest} instead of ${k.rest}`);
        if ((e.superset ?? null) !== (k.superset ?? null)) wrong.push(`${where} ${k.name}: superset ${e.superset} instead of ${k.superset}`);
        const t = lookup(key.exercises, k.name);
        if ((e.template?.title ?? null) !== (t ?? null)) wrong.push(`${where} ${k.name}: taken for ${e.template?.title}, not ${t}`);
      }
    });
  }
}

/** What really arrived at the stand-in, compared with the key once more. */
function compareRoutine(r: { exercises: { exercise_template_id: string; sets: { reps: number | null; weight_kg: number | null; rep_range: { start: number; end: number } | null; duration_seconds: number | null }[] }[] } | undefined, want: KeyExercise[], key: Key, where: string, wrong: string[]): void {
  if (!r) return;
  const list = want.filter((k) => lookup(key.exercises, k.name) && k.sets.length);
  if (r.exercises.length !== list.length) { wrong.push(`${where}: Hevy got ${r.exercises.length} exercises instead of ${list.length}`); return; }
  list.forEach((k, i) => {
    const e = r.exercises[i]!, t = templates.find((x) => x.title === lookup(key.exercises, k.name))!;
    if (e.exercise_template_id !== t.id) wrong.push(`${where}: Hevy got another exercise for ${k.name}`);
    k.sets.forEach((s, j) => {
      const g = e.sets[j];
      if (!g) { wrong.push(`${where} ${k.name}: set ${j + 1} never arrived`); return; }
      if (g.weight_kg !== null && Math.abs(g.weight_kg - (s.kg ?? -1)) > 0.02) wrong.push(`${where} ${k.name}: Hevy got ${g.weight_kg} kg`);
      if (g.reps !== null && g.reps !== s.reps) wrong.push(`${where} ${k.name}: Hevy got ${g.reps} reps`);
      if (g.rep_range && (g.rep_range.start !== s.range?.[0] || g.rep_range.end !== s.range?.[1])) wrong.push(`${where} ${k.name}: Hevy got another range`);
      if (g.duration_seconds !== null && g.duration_seconds !== s.seconds) wrong.push(`${where} ${k.name}: Hevy got ${g.duration_seconds} s`);
    });
  });
}

if (process.argv[1]?.endsWith('score.ts')) {
  const [dir, out] = process.argv.slice(2);
  const names = readdirSync(dir!).filter((f) => f.endsWith('.key.json')).map((f) => f.replace('.key.json', '')).sort();
  let complete = 0, wrongs = 0;
  for (const n of names) {
    let r: Result;
    try { r = await score(dir!, n, out ?? null); } catch (e) { r = { file: n, wrong: [], missing: [`crashed: ${(e as Error).stack?.split('\n').slice(0, 3).join(' ')}`], unexpected: [], questions: {}, complete: false }; }
    if (r.complete) complete++;
    wrongs += r.wrong.length;
    console.log(`${r.complete ? 'COMPLETE' : 'NOT     '} ${r.file}  wrong ${r.wrong.length}  missing ${r.missing.length}  unexpected questions ${r.unexpected.length}  asked ${JSON.stringify(r.questions)}`);
    for (const [t, l] of [['wrong', r.wrong], ['missing', r.missing], ['unexpected', r.unexpected]] as const) for (const x of l.slice(0, 12)) console.log(`     ${t}: ${x}`);
  }
  console.log(`\n${complete} of ${names.length} complete, ${wrongs} wrong values`);
}
