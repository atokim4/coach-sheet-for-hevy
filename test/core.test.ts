import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { openBook } from '../src/core/book.ts';
import { fill, type DoneSet, type Workout } from '../src/core/fill.ts';
import { matchExercise } from '../src/core/match.ts';
import { analyze, type Answers, type Plan } from '../src/core/plan.ts';
import { parseLoad, parseReps, parseScheme } from '../src/core/rx.ts';
import { templates } from './standin/hevy.ts';

const csv = (rows: string[]) => openBook(new TextEncoder().encode(rows.join('\r\n') + '\r\n'), 'plan.csv');
const text = (b: Uint8Array) => new TextDecoder().decode(b);
/** Answers the way a careful person would who only ever says kg and picks the first option. */
function read(rows: string[], answers: Answers = {}): { plan: Plan; asked: string[] } {
  const asked: string[] = [], all = { ...answers };
  for (let i = 0; i < 20; i++) {
    const a = analyze(csv(rows), all, templates);
    if (a.plan) return { plan: a.plan, asked };
    for (const q of a.questions) {
      asked.push(q.id);
      all[q.id] ??= q.kind === 'unit' ? 'kg' : q.kind === 'max' ? '100 kg' : q.kind === 'exercise' ? matchExercise(q.name, templates).options[0]?.id ?? 'skip' : q.kind === 'column' ? q.options[0]!.value : q.kind === 'sheet' ? q.options[0]! : '';
    }
  }
  throw new Error('never stops asking');
}
const short = (p: Plan) => p.weeks.map((w) => `W${w.number}: ` + w.days.map((d) => `${d.label} [` + d.exercises.map((e) => `${e.name} ` + e.sets.map((s) => (s.range?.join('-') ?? s.reps ?? '') + (s.open ? '+' : '') + (s.kg === null ? '' : `@${s.kg}`)).join(' ')).join('; ') + ']').join(' '));
const set = (kg: number | null, reps: number, type = 'normal'): DoneSet => ({ type, weight_kg: kg, reps, distance_meters: null, duration_seconds: null, rpe: null });
const log = (id: string, start: string, exercises: Workout['exercises']): Workout => ({ id, routine_id: 'r', title: 't', start_time: start, updated_at: start, exercises });

describe('prescriptions', () => {
  it('reads scheme lists of three or more numbers as one entry per set', () => {
    expect(parseScheme('5/5/5+')!.sets.map((s) => [s.reps.reps, s.reps.open])).toEqual([[5, false], [5, false], [5, true]]);
    expect(parseScheme('4x6')!.sets).toHaveLength(4);
  });
  it('does not guess at words', () => {
    expect(parseLoad('last week + 2.5')).toBeNull(); // null = ask
    expect(parseLoad('same again')).toBeNull();
    expect(parseLoad('light')).toBe('text');
    expect(parseLoad('60-65kg')).toBe('text');
    expect(parseReps('some')).toBeNull();
  });
});

describe('layouts', () => {
  it('takes a day title followed by week columns as a header', () => {
    const { plan } = read(['Day 1,Week 1,Week 2,Week 3', 'Squat,4x6 @ 70kg,4x5 @ 75kg,4x4 @ 80kg', 'Deadlift,3x5 @ 90kg,3x4 @ 95kg,3x3 @ 100kg']);
    expect(short(plan)).toEqual([
      'W1: Day 1 [Squat 6@70 6@70 6@70 6@70; Deadlift 5@90 5@90 5@90]',
      'W2: Day 1 [Squat 5@75 5@75 5@75 5@75; Deadlift 4@95 4@95 4@95]',
      'W3: Day 1 [Squat 4@80 4@80 4@80 4@80; Deadlift 3@100 3@100 3@100]']);
  });
  it('spreads percentages over the sets they belong to', () => {
    const { plan, asked } = read(['Exercise,Sets x Reps,Intensity', 'Squat,5/5/5+,65%/75%/85%']);
    expect(asked).toContain('max:squat');
    expect(short(plan)[0]).toContain('Squat 5@65 5@75 5+@85');
  });
  it('fills load and reps of every set under Set 1, Set 2 without asking about the empty columns', () => {
    const rows = ['Exercise,Sets,Reps,Load (kg),Set 1 kg,Set 1 reps,Set 2 kg,Set 2 reps', 'Deadlift,2,5,100,,,,'];
    const { plan, asked } = read(rows);
    expect(asked.filter((q) => q.startsWith('col:'))).toEqual([]);
    const id = plan.weeks[0]!.days[0]!.exercises[0]!.template!.id;
    const book = csv(rows);
    const f = fill(book, plan, [{ week: 1, day: 0, workout: log('a', '2027-01-01T10:00:00Z', [{ title: 'x', exercise_template_id: id, sets: [set(100, 5), set(105, 4)] }]) }]);
    expect(text(book.write(f.writes)).split('\r\n')[1]).toBe('Deadlift,2,5,100,100,5,105,4');
  });
});

describe('found by the first sealed set', () => {
  const kinds = (header: string, cell = '') => { const { plan, asked } = read([`Exercise,Sets,Reps,${header}`, `Deadlift,3,5,${cell}`, `Squat,3,5,${cell}`]); return { e: plan.weeks[0]!.days[0]!.exercises[0]!, asked }; };
  it('understands header wording it was never given as a whole', () => {
    expect(kinds('Target kg', '100').e.sets[0]!.kg).toBe(100);
    expect(kinds('Pause (s)', '150').e.rest).toBe(150);
    expect(kinds('% / effort', '80%').e.sets[0]!.kg).toBe(80);
    expect(kinds('kg you used').e.slots[0]!.did).toEqual({ load: 4 });
    expect(kinds('Reps got').e.slots[0]!.did).toEqual({ reps: 4 });
  });
  it('asks about a column it does not understand instead of dropping it', () => {
    expect(kinds('Zorg', '80').asked).toContain('col:zorg');
    expect(kinds('Zorg').asked).toContain('col:zorg:empty');
    expect(kinds('Zorg', 'slow and tidy').e.note).toContain('slow and tidy');
  });
  it('asks when a small number under a percent or effort header could be either', () => {
    expect(kinds('Load / RPE', '8').asked).toContain('cell:plan!D2');
  });
  it('sees a week title that stands in the day column', () => {
    const { plan } = read(['WEEK 1,,,', 'Day,Lift,Sets,Reps', 'Day 1,Squat,3,5', ',Deadlift,3,5', 'WEEK 2,,,', 'Day,Lift,Sets,Reps', 'Day 1,Squat,3,4', ',Deadlift,3,4']);
    expect(short(plan)).toEqual(['W1: Day 1 [Squat 5 5 5; Deadlift 5 5 5]', 'W2: Day 1 [Squat 4 4 4; Deadlift 4 4 4]']);
  });
  it('tells the two columns apart when a header is used twice', () => {
    expect(read(['Exercise,Sets,Reps,Weight,Weight,Reps', 'Deadlift,3,5,100,,']).plan.weeks[0]!.days[0]!.exercises[0]!.slots[0]!.did).toEqual({ load: 5, reps: 6 });
  });
});

describe('found by the practice sheets of a second author', () => {
  it('finds the table by what stands below when every header word is new', () => {
    const { plan } = read(['The bare minimum,,', 'Day A,How much,Zap', 'Squat,"3x5, 185 lb",', 'Bench,"3x5, 135 lb",', '', 'Day B,How much,Zap', 'Deadlift,"1x5, 245 lb",', 'Front squat,"3x5, 135 lb",'], { unit: 'lb' });
    expect(short(plan)).toEqual(['W1: Day A [Squat 5@83.9146 5@83.9146 5@83.9146; Bench 5@61.235 5@61.235 5@61.235] Day B [Deadlift 5@111.1301; Front squat 5@61.235 5@61.235 5@61.235]']);
  });
  it('takes week numbers out of headers like "Week 1 plan"', () => {
    const { plan } = read(['Exercise + setup,Week 1 plan,Week 1 log,Week 2 plan,Week 2 log', 'Squat,3x5 @ 70kg,,3x4 @ 75kg,', 'Deadlift,3x5 @ 90kg,"90x5, 90x5",3x4 @ 95kg,']);
    expect(plan.weeks.map((w) => w.days[0]!.exercises[0]!.slots[0]!.did)).toEqual([{ both: 3 }, { both: 5 }]);
  });
  it('reads day codes in a column with any header', () => {
    const { plan } = read(['Code,Station,Work,Kg', 'W1D1,Squat,3 x 5,70', ',Deadlift,3 x 5,90', 'W1D2,Squat,2 x 5,70', 'W2D1,Squat,3 x 4,75', ',Deadlift,3 x 4,95']);
    expect(plan.weeks.map((w) => w.days.map((d) => [d.label, d.exercises.length]))).toEqual([[['W1D1', 2], ['W1D2', 1]], [['W2D1', 2]]]);
  });
  it('does not take a max table, a signature line or a question for exercises', () => {
    const { plan, asked } = read(['Exercise,Sets,Reps,Kg', 'Squat,3,5,70', 'How did it feel?,,,', 'Signature: ______,,,', '', 'Best lifts,1RM (kg),,', 'Squat,140,,', 'Deadlift,180,,']);
    expect(plan.weeks[0]!.days[0]!.exercises).toHaveLength(1);
    expect(asked.filter((q) => q.startsWith('cell:'))).toEqual([]);
  });
  it('asks which exercise is meant when the obvious one cannot hold the planned weight', () => {
    expect(read(['Exercise,Sets,Reps,Kg', 'Push Up,3,8,10', 'Squat,3,5,70']).asked).toContain('ex:push up');
    expect(read(['Exercise,Sets,Reps,Kg', 'Push Up,3,8,', 'Squat,3,5,70']).asked).not.toContain('ex:push up');
  });
});

describe('found by the third and fourth author', () => {
  const did = (rows: string[], answers: Answers = {}) => read(rows, answers).plan.weeks.map((w) => w.days[0]!.exercises[0]!.slots[0]!);
  it('gives an unnumbered log column to the week on its left', () => {
    expect(did(['DAY 1 | SQUAT,WK 1,LOG,WK 2 (deload),LOG', 'Squat,3x5 @ 70kg,,2x5 @ 60kg,', 'Deadlift,3x5 @ 90kg,,2x5 @ 80kg,']).map((s) => s.did)).toEqual([{ both: 3 }, { both: 5 }]);
  });
  it('knows S1, S2, S3 as one column per set', () => {
    expect(did(['Exercise,Sets,Reps,Kg,S1,S2,S3', 'Squat,3,5,70,,,'])[0]!.perSet.map((p) => p.did)).toEqual([{ both: 5 }, { both: 6 }, { both: 7 }]);
  });
  it('reads sets written inside the name', () => {
    const { plan } = read(['What,Notes,Week 1,Week 2', 'Squat 5x5 100kg,belt,,', 'after a 5 min break:,,,', 'Deadlift 2x5 @ 120 kg,,,']);
    expect(short(plan)[1]).toBe('W2: Day 1 [Squat 5@100 5@100 5@100 5@100 5@100; Deadlift 5@120 5@120]');
  });
  it('asks whether a weight in the notes is the weight', () => {
    const rows = ['Exercise,Sets,Reps,Notes', 'Squat,3,5,use 60 kg', 'Deadlift,3,5,slow'];
    expect(read(rows).asked).toContain('cell:plan!D2');
    expect(read(rows, { 'cell:plan!D2': '60 kg' }).plan.weeks[0]!.days[0]!.exercises[0]!.sets[0]!.kg).toBe(60);
    expect(read(rows, { 'cell:plan!D2': '' }).plan.weeks[0]!.days[0]!.exercises[0]!.sets[0]!.kg).toBeNull();
  });
  it('stops at an old block and says so', () => {
    const a = analyze(csv(['Exercise,Sets,Reps', 'Squat (Barbell),3,5', '', 'OLD BLOCK do not use,,', 'Exercise,Sets,Reps', 'Squat,9,9']), { unit: 'kg' }, templates);
    expect(a.notices.join()).toContain('from row 4');
    expect(a.plan?.weeks[0]!.days).toHaveLength(1);
  });
  it('asks when one weight ends a mixed scheme', () => {
    expect(parseScheme('2x10, 1x10+ 120kg')!.sets.map((s) => s.load)).toHaveLength(3);
    expect(parseScheme('3x8, 1x5 100kg')).toBeNull();
    expect(parseScheme('3 x 8/8')!.sets.map((s) => s.reps.reps)).toEqual([8, 8, 8]);
  });
});

describe('found by the fifth author', () => {
  it('reads A1, A2 from a column that has no header', () => {
    const { plan } = read([',Exercise,Sets,Reps', 'A1,Squat,3,5', 'A2,Deadlift,3,5', 'B,Bench press,3,5']);
    expect(plan.weeks[0]!.days[0]!.exercises.map((e) => e.superset)).toEqual(['A', 'A', null]);
  });
  it('knows "1 kg, 1 reps, 2 kg" as set columns, and "14 kg" as a weight', () => {
    const { plan } = read(['Lift,Sets,Reps,Kgs,1 kg,1 reps,2 kg,2 reps', 'Squat,2,5,60,,,,', 'Deadlift,2,5,8 kg,,,,']);
    expect(plan.weeks[0]!.days[0]!.exercises[0]!.slots[0]!.perSet.map((p) => p.did)).toEqual([{ load: 5, reps: 6 }, { load: 7, reps: 8 }]);
    expect(plan.weeks[0]!.days[0]!.exercises[1]!.sets[0]!.kg).toBe(8);
  });
  it('recognises a header it has seen above, whatever stands below, and "week two"', () => {
    const { plan } = read(['week one,,', 'what,how much,weight', 'squat,4x5,60kg', 'deadlift,3x5,90kg', 'week two,,', 'what,how much,weight', 'squat,4x5,65kg', 'deadlift,same,95kg']);
    expect(plan.weeks.map((w) => [w.number, w.days[0]!.exercises.map((e) => e.name)])).toEqual([[1, ['squat', 'deadlift']], [2, ['squat', 'deadlift']]]);
  });
  it('does not take "same as last week" for a header', () => {
    const { plan } = read(['what,how much,weight', 'romanian deadlift,3x5,80kg', 'front squat,3x5,60kg', 'squat,3-4x12,60kg', 'campus board,same as last week,', 'deadlift,4x5,90kg', 'bench press,3x5,50kg'], { 'cell:plan!B4': '3x12' });
    expect(plan.weeks[0]!.days[0]!.exercises.map((e) => e.name)).toEqual(['romanian deadlift', 'front squat', 'squat', 'campus board', 'deadlift', 'bench press']);
  });
  it('passes over "Day total" beside a formula or a number', () => {
    expect(read(['Exercise,Sets,Reps,RPE,Kg', 'Squat,3,5,8,60', ',,,Day total,']).plan.weeks[0]!.days[0]!.exercises[0]!.sets).toHaveLength(3);
  });
});

describe('filling', () => {
  const rows = ['Exercise;Sets;Reps;Load (kg);Actual kg;Actual reps;Notes', 'Deadlift;3;5;100;;;"keep; this"', 'Squat;3;5;80;77,5;;'];
  const { plan } = read(rows);
  const [dead, squat] = plan.weeks[0]!.days[0]!.exercises.map((e) => e.template!.id) as [string, string];
  const run = (...w: Workout[]) => { const book = csv(rows); const f = fill(book, plan, w.map((workout) => ({ week: 1, day: 0, workout }))); return { f, lines: text(book.write(f.writes)).split('\r\n') }; };

  it('never replaces what is already written', () => {
    const { f, lines } = run(log('a', '2027-01-01T10:00:00Z', [{ title: 'Squat', exercise_template_id: squat, sets: [set(80, 5), set(80, 5), set(80, 5)] }]));
    expect(lines[2]).toBe('Squat;3;5;80;77,5;5, 5, 5;');
    expect(f.differences.map((d) => d.kind)).toEqual(expect.arrayContaining(['occupied', 'skipped']));
  });
  it('leaves warm-ups out and says so', () => {
    const { f, lines } = run(log('a', '2027-01-01T10:00:00Z', [{ title: 'Deadlift', exercise_template_id: dead, sets: [set(60, 5, 'warmup'), set(100, 5), set(100, 5), set(100, 4)] }]));
    expect(lines[1]).toBe('Deadlift;3;5;100;100;5, 5, 4;"keep; this"');
    expect(f.differences.map((d) => d.kind)).toEqual(expect.arrayContaining(['warmup', 'changed']));
  });
  it('keeps the first of two workouts for one day and lists the other', () => {
    const one = (id: string, start: string, kg: number) => log(id, start, [{ title: 'Deadlift', exercise_template_id: dead, sets: [set(kg, 5), set(kg, 5), set(kg, 5)] }]);
    const { f, lines } = run(one('b', '2027-01-03T10:00:00Z', 120), one('a', '2027-01-01T10:00:00Z', 100));
    expect(lines[1]).toContain(';100;100;');
    expect(f.differences.some((d) => d.kind === 'second workout')).toBe(true);
  });
  it('writes what was done even when the coach gave no numbers', () => {
    const vague = ['Exercise,Sets,Reps,Actual', 'Deadlift,3,5,', 'Plank,,,'];
    const p = read(vague, { 'cell:plan!A3': '' }).plan;
    const book = csv(vague), ids = p.weeks[0]!.days[0]!.exercises.map((e) => e.template!.id);
    const f = fill(book, p, [{ week: 1, day: 0, workout: log('a', '2027-01-01T10:00:00Z', [{ title: 'Plank', exercise_template_id: ids[1]!, sets: [{ ...set(null, 0), reps: null, duration_seconds: 60 }] }]) }]);
    expect(text(book.write(f.writes)).split('\r\n')[2]).toBe('Plank,,,60s');
  });
  it('gives the same bytes back when there is nothing to write', () => {
    expect(run().lines.join('\r\n')).toBe(rows.join('\r\n') + '\r\n');
  });
});

describe('regressions from unseen open6 and adversarial audit', () => {
  it('reads "Wk 1 kg / Wk 1 done" and "Week 1 (kg)" as planned loads, never writing results into empty kg cells', () => {
    const rows = [
      'Upper pairs,,,,,,,,',
      '#,Exercise,Sets,Reps,Rest,Wk 1 kg,Wk 1 done,Wk 2 kg,Wk 2 done',
      'A1,Incline Dumbbell Press,3,10,,25,,27,',
      'A2,Box Jump,4,5,2 min,,,,',
      'Lower pairs,,,,,,,,',
      '#,Exercise,Sets,Reps,Rest,Wk 1 kg,Wk 1 done,Wk 2 kg,Wk 2 done',
      'A1,Trap Bar Deadlift,4,6,,110,,115,',
    ];
    const { plan } = read(rows);
    expect(plan.weeks[0]!.days.map((d) => d.label)).toEqual(['Upper pairs', 'Lower pairs']);
    expect(plan.weeks[0]!.days[0]!.exercises[0]!.sets[0]!.kg).toBe(25);
    expect(plan.weeks[1]!.days[0]!.exercises[0]!.sets[0]!.kg).toBe(27);
    expect(plan.weeks[0]!.days[0]!.exercises[1]!.sets[0]!.kg).toBeNull();
    expect(plan.weeks[0]!.days[0]!.exercises[1]!.slots[0]!.did).toEqual({ both: 7 });
    expect(plan.weeks[1]!.days[0]!.exercises[1]!.slots[0]!.did).toEqual({ both: 9 });

    const paren = read(['Exercise,Sets,Reps,Week 1 (kg),Week 2 (kg)', 'Squat,3,5,100,105']);
    expect(paren.plan.weeks.map((w) => w.days[0]!.exercises[0]!.sets[0]!.kg)).toEqual([100, 105]);
  });

  it('recognises split day titles with qualifiers without matching exercises like Push-up or Leg Press', () => {
    const { plan } = read([
      'Push - Chest & Triceps,,,',
      'Exercise,Sets,Reps,Kg',
      'Push-up,3,15,',
      'Lower (Quad Focus),,,',
      'Exercise,Sets,Reps,Kg',
      'Leg Press,3,10,120',
    ]);
    expect(plan.weeks[0]!.days.map((d) => [d.label, d.exercises.map((e) => e.name)])).toEqual([
      ['Push - Chest & Triceps', ['Push-up']],
      ['Lower (Quad Focus)', ['Leg Press']],
    ]);
  });

  it('keeps trailing effort cues like "3x15-20 easy" in notes without asking a cell question', () => {
    const { plan, asked } = read(['Exercise,Prescription,Actual', 'Face Pull,3x15-20 easy,']);
    expect(asked.filter((q) => q.startsWith('cell:'))).toEqual([]);
    expect(plan.weeks[0]!.days[0]!.exercises[0]!.sets[0]!.range).toEqual([15, 20]);
    expect(plan.weeks[0]!.days[0]!.exercises[0]!.note).toContain('easy');
  });

  it('applies column answers to every empty load column on replay without dropping the second one', () => {
    const rows = ['Exercise,Sets,Reps,Load W1,Load W2', 'Squat,3,5,,'];
    const { plan, asked } = read(rows, { 'col:load w1:empty': 'didLoad', 'col:load w2:empty': 'didLoad' });
    expect(asked.filter((q) => q.startsWith('col:'))).toEqual([]);
    expect(plan.weeks.map((w) => w.days[0]!.exercises[0]!.slots[0]!.did)).toEqual([{ load: 4 }, { load: 5 }]);
  });

  it('assigns periodic unnumbered "Done" columns to their week on the left', () => {
    const rows = ['Day 1,WK 1,Done,WK 2,Done', 'Squat,3x5 @ 70kg,,3x5 @ 75kg,', 'Deadlift,3x5 @ 90kg,,3x5 @ 95kg,'];
    const { plan } = read(rows, { 'col:done:empty': 'did' });
    expect(plan.weeks.map((w) => w.days[0]!.exercises[0]!.slots[0]!.did)).toEqual([{ both: 3 }, { both: 5 }]);
  });

  it('omits @RPE inside Set 1..3 cells when the row already has its own Actual RPE column', () => {
    const rows = ['Exercise,Sets,Reps,Kg,Set 1,Set 2,Actual RPE', 'Squat,2,5,100,,,'];
    const { plan } = read(rows);
    const id = plan.weeks[0]!.days[0]!.exercises[0]!.template!.id;
    const book = csv(rows);
    const f = fill(book, plan, [{ week: 1, day: 0, workout: log('a', '2027-01-01T10:00:00Z', [{ title: 'Squat', exercise_template_id: id, sets: [{ ...set(100, 5), rpe: 8 }, { ...set(100, 5), rpe: 8.5 }] }]) }]);
    expect(text(book.write(f.writes)).split('\r\n')[1]).toBe('Squat,2,5,100,100x5,100x5,"8, 8.5"');
  });

  it('recognises PHUL / powerbuilding day titles like Upper Strength, Lower Hypertrophy, Full Body Power', () => {
    const { plan } = read([
      'Upper Strength,,,',
      'Exercise,Sets,Reps,Kg',
      'Bench Press (Barbell),3,5,90',
      'Lower Hypertrophy,,,',
      'Exercise,Sets,Reps,Kg',
      'Squat (Barbell),3,10,100',
      'Full Body Power,,,',
      'Exercise,Sets,Reps,Kg',
      'Deadlift (Barbell),3,3,140',
    ]);
    expect(plan.weeks[0]!.days.map((d) => d.label)).toEqual(['Upper Strength', 'Lower Hypertrophy', 'Full Body Power']);
  });

  it('does not attach a SUM total row with a label in the order column onto the last exercise', () => {
    const bytes = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Board" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>#</t></is></c><c r="B1" t="inlineStr"><is><t>Exercise</t></is></c><c r="C1" t="inlineStr"><is><t>Sets</t></is></c><c r="D1" t="inlineStr"><is><t>Reps</t></is></c></row>
        <row r="2"><c r="A2" t="inlineStr"><is><t>A1</t></is></c><c r="B2" t="inlineStr"><is><t>Squat (Barbell)</t></is></c><c r="C2"><v>4</v></c><c r="D2"><v>5</v></c></row>
        <row r="3"><c r="B3" t="inlineStr"><is><t>Face Pull</t></is></c><c r="C3"><v>3</v></c><c r="D3"><v>15</v></c></row>
        <row r="4"><c r="A4" t="inlineStr"><is><t>Sets</t></is></c><c r="C4"><f>SUM(C2:C3)</f></c></row>
      </sheetData></worksheet>`),
    });
    const a = analyze(openBook(bytes, 'board.xlsx'), { unit: 'kg' }, templates);
    expect(a.questions).toEqual([]);
    expect(a.plan!.weeks[0]!.days[0]!.exercises.map((e) => [e.name, e.sets.length])).toEqual([['Squat (Barbell)', 4], ['Face Pull', 3]]);
  });

  it('keeps "WEEKS 1-3" even when prose later in the banner mentions "every week", and matches "Skull Crusher (bar)"', () => {
    const { plan } = read(['WEEKS 1-3 // same every week,,,', 'Exercise,Sets,Reps,Kg', 'Skull Crusher (bar),3,10,30']);
    expect(plan.weeks.map((w) => w.number)).toEqual([1, 2, 3]);
    expect(plan.weeks[0]!.days[0]!.exercises[0]!.template?.title).toBe('Skullcrusher (Barbell)');
  });
});
