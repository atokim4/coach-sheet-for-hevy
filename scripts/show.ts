/** Prints what the reader makes of a file: node scripts/show.ts plan.xlsx [answers.json] */
import { readFileSync } from 'node:fs';
import { openBook } from '../src/core/book.ts';
import { analyze } from '../src/core/plan.ts';
import { matchExercise, type Template } from '../src/core/match.ts';

const [file, answersFile] = process.argv.slice(2);
const templates = JSON.parse(readFileSync(new URL('../test/standin/templates.json', import.meta.url), 'utf8')) as Template[];
const answers = answersFile ? JSON.parse(readFileSync(answersFile, 'utf8')) : {};
const book = openBook(new Uint8Array(readFileSync(file!)), file!.split('/').pop()!);
let a = analyze(book, answers, templates);
for (let i = 0; i < 20 && a.questions.length; i++) {
  for (const q of a.questions) {
    if (q.kind !== 'exercise') console.log(`ASK ${q.id}: ${q.text}`);
    answers[q.id] = q.kind === 'unit' ? 'kg' : q.kind === 'sheet' ? q.options[0] : q.kind === 'column' ? q.options[0]!.value : q.kind === 'max' ? (q.suggestion ?? '100 kg') : q.kind === 'exercise' ? (matchExercise(q.name, templates).options[0]?.id ?? 'skip') : (q.suggestions[0] ?? '');
  }
  a = analyze(book, answers, templates);
}
for (const n of a.notices) console.log('NOTE', n);
for (const w of a.plan?.weeks ?? []) for (const d of w.days) {
  console.log(`W${w.number} | ${d.label}`);
  for (const e of d.exercises) {
    const sets = e.sets.map((s) => `${s.range?.join('-') ?? s.reps ?? (s.seconds !== null ? s.seconds + 's' : s.meters !== null ? s.meters + 'm' : '')}${s.open ? '+' : ''}${s.kg !== null ? '@' + s.kg : ''}`);
    const did = e.slots.map((s) => s.block ? `new${s.block}` : JSON.stringify(s.did) + (s.perSet.length ? `sets${s.perSet.map((p) => Object.values(p.did).join('+'))}` : '')).join(' ');
    console.log(`   ${e.nameRef} ${e.superset ?? ''} ${e.name} -> ${e.template?.title ?? 'LEFT OUT'} [${sets.join(', ')}] rest ${e.rest} ${did} "${e.note}"`);
  }
}
