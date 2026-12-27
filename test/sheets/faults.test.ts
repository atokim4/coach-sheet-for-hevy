/** Files built to be misread. Every case here was read or written wrongly once. */
import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { analyze } from '../../src/core/plan.ts';
import { openBook } from '../../src/core/book.ts';
import { templates } from '../standin/hevy.ts';
import { inputs } from './inputs.ts';
import { answer, back, cells, drive, wb, type C } from './kit.ts';

const H = ['Exercise', 'Sets', 'Reps', 'Load (kg)', 'Actual load', 'Actual reps'];
const run = (name: string) => drive(inputs[name]!(), name);
const first = (r: ReturnType<typeof drive>) => r.plan!.weeks[0]!.days[0]!.exercises[0]!;
const askedAt = (r: ReturnType<typeof drive>, at: string) => r.asked.some((q) => q.startsWith(`cell:${at}`));

it('results go into an lb column in lb, whatever the plan is written in', () => {
  expect(cells(run('22-plan-kg-actual-lb.xlsx'))['Sheet1!E2']).toBe(220.5);
});
it('a kg table and an lb table on one sheet each get their own unit', () => {
  const got = cells(run('21-mixed-two-tables.xlsx'));
  expect(got['Sheet1!E3']).toBe(100);
  expect(got['Sheet1!E8']).toBe(135);
});
it('a row planned in lb gets its results in lb', () => {
  const got = cells(run('23-mixed-formats.xlsx'));
  expect([got['Sheet1!E2'], got['Sheet1!E3']]).toEqual([100, 225]);
});
it('an empty cell that will show "lb" gets lb', () => {
  const r = drive(wb([{ rows: [H, ['Squat', 3, 5, 100, { s: 3 }], ['Deadlift', 3, 5, 120]] }]));
  expect(cells(r)['Sheet1!E2']).toBe(220.5);
});
it('one cell marked lb does not turn all bare numbers into lb without a question', () => {
  expect(run('20-mixed-one-marked.xlsx').asked.some((q) => q.startsWith('unit'))).toBe(true);
});
it('a row whose name is a formula without a result is told, not added to the exercise above', () => {
  const r = run('12-name-uncached.xlsx');
  expect(first(r).sets.map((s) => `${s.reps}@${s.kg}`)).toEqual(['5@100', '5@100', '5@100']);
  expect(r.notices.join()).toMatch(/row 3/);
});
it('8/10/24 under Reps is asked about, and a list can be the answer', () => {
  const r = run('19-reps-shortdate.csv');
  expect(r.asked.filter((q) => q.startsWith('cell:'))).toHaveLength(2);
  expect(first(r).sets.map((s) => s.reps)).toEqual([8, 10, 24]);
});
it('1,025 lb is not 1.025 lb, and 100,105 is not 100.105', () => {
  const r = run('47-thousands.csv');
  expect(askedAt(r, '47-thousands.csv!D2') || r.asked.some((q) => q.includes('!D2'))).toBe(true);
  expect(first(r).sets[0]!.kg).toBeCloseTo(464.93, 1);
});
it('a filled ISO date cell is not overwritten', () => {
  const r = run('18-iso-date.xlsx');
  expect(cells(r)['Sheet1!E2']).toBeUndefined();
  expect(r.filled!.differences.some((d) => d.kind === 'occupied')).toBe(true);
});
it('no cell is written past the last column a sheet can have', () => {
  const r = run('27-title-merged-xfd.xlsx');
  expect(r.filled!.writes.length).toBeGreaterThan(0);
  expect(Math.max(...r.filled!.writes.map((w) => w.col))).toBeLessThan(20);
  // A stray value at the far end of the header row is a column like any other: asked about, and here left alone.
  const s = drive(inputs['26-stray-xfd.xlsx']!(), 'a.xlsx', {}, (q) => (q.kind === 'column' ? 'ignore' : answer(q)));
  expect(s.asked.some((q) => q.startsWith('col:'))).toBe(true);
  expect(Math.max(...s.filled!.writes.map((w) => w.col))).toBeLessThan(20);
});
it('rows without a number take their place from their cells', () => {
  const r = run('31-row-no-r-gap.xlsx');
  expect([back(r.out!, 3, 5), back(r.out!, 4, 5), back(r.out!, 4, 1)]).toEqual(['Actual load', '100', 'Squat']);
});
it('a hidden load column does not beat the visible one', () => {
  const r = run('02-hidden-col.xlsx');
  expect(first(r).sets[0]!.kg).toBe(100);
  expect(r.notices.join()).toMatch(/hidden/);
});
it('an exercise in a hidden row is mentioned', () => {
  expect(run('01-hidden-row.xlsx').notices.join()).toMatch(/hidden.*Overhead Press/);
});
it('a load formula without a result is asked about; one that gives nothing is not', () => {
  expect(askedAt(run('11-load-uncached.xlsx'), 'Sheet1!D2')).toBe(true);
  const r = drive(wb([{ rows: [H, ['Squat', 3, 5, { f: 'IF(1,"","x")', v: '' }], ['Deadlift', 3, 5, 120]] }]));
  expect(r.asked.filter((q) => q.startsWith('cell:'))).toEqual([]);
  expect(first(r).note).toBe('');
});
it('cells inside an array formula are neither empty nor free', () => {
  expect(askedAt(run('10-array-uncached.xlsx'), 'Sheet1!D3')).toBe(true);
  const r = run('51-array-results.xlsx');
  expect(cells(r)['Sheet1!E3']).toBeUndefined();
});
it('what does not fit into a merged result cell is told', () => {
  const told = run('04-merged-results.xlsx').filled!.differences.map((d) => `${d.exercise}: ${d.detail}`).join('\n');
  expect(told).toMatch(/Squat: .*5/);
  expect(told).toMatch(/Bench Press \(Barbell\): .*70/);
});
it('the first answer offered for a date is one the app can read', () => {
  const r = run('16-reps-dates.xlsx');
  expect(first(r).sets).toHaveLength(3);
  expect(first(r).sets[0]!.range).toEqual([8, 10]);
});
it('an answer the app cannot read is asked again, not dropped', () => {
  const book = openBook(inputs['16-reps-dates.xlsx']!(), 'a.xlsx');
  const a = analyze(book, { 'cell:Sheet1!C2': '10-8' }, templates);
  expect(a.questions.find((q) => q.id === 'cell:Sheet1!C2')?.text).toMatch(/10-8/);
});
it('a number written into an empty date or percent cell still reads as that number', () => {
  const rows: C[][] = [['Exercise', 'Set #', 'Reps', 'Load (kg)', 'Actual load', 'Actual reps'], ['Squat', 1, 8, 100, null, { s: 1 }], ['Squat', 2, 8, 100, { s: 4 }, null], ['Deadlift', 1, 5, 120], ['Deadlift', 2, 5, 120]];
  const r = drive(wb([{ rows }]));
  expect([back(r.out!, 2, 6), back(r.out!, 3, 5)]).toEqual(['8', '100']);
  const styles = new TextDecoder().decode(unzipSync(r.out!)['xl/styles.xml']!);
  expect(styles).toContain('<cellXfs count="8">');
});
it('a sheet whose checksum is wrong is refused', () => {
  expect(run('37-flipped-byte.xlsx').error).toMatch(/^FileProblem/);
});
it('a sheet that breaks off is refused, not read halfway', () => {
  expect(run('35-truncated-xml.xlsx').error).toMatch(/^FileProblem/);
});
it('a plan with 50,000 rows of other data on a second sheet takes seconds, not a minute', () => {
  const r = drive(wb([{ rows: [H, ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 100]] }, { name: 'Raw', rows: Array.from({ length: 50000 }, (_, i): C[] => [i, 'note text ' + i, 3.5, 4.5, 5.5]) }]));
  expect(r.error).toBeNull();
  expect(r.ms).toBeLessThan(5000);
}, 90_000);
it('a second sheet with 150,000 rows does not crash the reader', () => {
  const r = drive(wb([{ rows: [H, ['Squat', 3, 5, 100], ['Deadlift', 3, 5, 100]] }, { name: 'Raw', rows: Array.from({ length: 150000 }, (_, i): C[] => [i]) }]));
  expect(r.error).toBeNull();
}, 90_000);
it('broken XML gives a plain message', () => {
  expect(run('33-bad-charref.xlsx').error).toMatch(/^FileProblem/);
  expect(run('40-orphan-close.xlsx').error).toMatch(/^(?:null|FileProblem)/);
});
it('a sheet part in ISO-8859-1 or with a byte order mark keeps its text', () => {
  const r = run('49-latin1-part.xlsx');
  expect(back(r.out!, 5, 1)).toBe('Développé couché');
  expect(new TextDecoder('utf-8', { fatal: true }).decode(unzipSync(r.out!)['xl/worksheets/sheet1.xml']!)).toContain('encoding="UTF-8"');
  expect(unzipSync(run('48-bom-part.xlsx').out!)['xl/worksheets/sheet1.xml']![0]).toBe(0xef);
});
it('an RPE of 8-9 that became a date is kept', () => {
  const r = drive(wb([{ rows: [['Exercise', 'Sets', 'Reps', 'Load (kg)', 'RPE'], ['Squat', 3, 5, 100, { v: 45543, s: 1 }], ['Deadlift', 3, 5, 120, 8]] }]));
  expect(first(r).note).toContain('RPE 8-9');
});
it('a part with its own entity definitions is refused; comments are not read', () => {
  expect(run('32-entities.xlsx').error).toMatch(/^FileProblem/);
  const r = run('34-comment-cdata.xlsx');
  expect(r.short.join()).toContain('Deadlift 5@120');
});
