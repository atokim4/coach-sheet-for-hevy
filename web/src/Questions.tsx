import { useState } from 'react';
import type { Template } from '../../src/core/match.ts';
import type { Question } from '../../src/core/plan.ts';

const EXAMPLE: Record<string, string> = { load: 'for example 60 kg', reps: 'for example 8-10', sets: 'for example 3', count: 'for example 3', scheme: 'for example 3x8', rest: 'for example 90 s' };

export function Ask({ q, left, catalog, answer }: { q: Question; left: number; catalog: Template[]; answer: (id: string, value: string) => void }) {
  return (
    <section className="ask" aria-live="polite" aria-label="Question about the sheet">
      <p className="left">{left === 1 ? 'One thing to clear up' : `${left} things to clear up`}</p>
      <h2>{q.text}</h2>
      <Choices key={q.id} q={q} catalog={catalog} pick={(v) => answer(q.id, v)} />
    </section>
  );
}

function Choices({ q, catalog, pick }: { q: Question; catalog: Template[]; pick: (v: string) => void }) {
  if (q.kind === 'unit') return <div className="picks two"><button onClick={() => pick('kg')}>Kilograms (kg)</button><button onClick={() => pick('lb')}>Pounds (lb)</button></div>;
  if (q.kind === 'sheet') return <div className="picks">{q.options.map((o) => <button key={o} onClick={() => pick(o)}>{o}</button>)}</div>;
  if (q.kind === 'column') return <div className="picks">{q.options.map((o) => <button key={o.value} onClick={() => pick(o.value)}>{o.label}</button>)}</div>;
  if (q.kind === 'exercise') return <Exercise q={q} catalog={catalog} pick={pick} />;
  if (q.kind === 'max') return <Typed label="Your max" hint="for example 140 kg" start={q.suggestion ?? ''} pattern={/^\d+([.,]\d+)?\s*(kg|lb)?$/} wrong="Write a number, with kg or lb if you like." pick={(v) => pick(v.replace(',', '.'))} suggestions={[]} />;
  return (
    <>
      <p className="hint">Cell {q.ref} in “{q.sheet}”, marked in the sheet.</p>
      <Typed label="Write it plainly" hint={EXAMPLE[q.role] ?? ''} start="" pattern={/\S/} wrong="Write what the coach means, or leave it out." pick={pick} suggestions={q.suggestions} />
      <button className="quiet" onClick={() => pick('')}>It means nothing, leave it out</button>
    </>
  );
}

function Typed({ label, hint, start, pattern, wrong, suggestions, pick }: { label: string; hint: string; start: string; pattern: RegExp; wrong: string; suggestions: string[]; pick: (v: string) => void }) {
  const [text, setText] = useState(start), [bad, setBad] = useState(false);
  return (
    <>
      {suggestions.length > 0 && <div className="picks">{suggestions.map((s) => <button key={s} onClick={() => pick(s)}>{s}</button>)}</div>}
      <form className="typed" onSubmit={(e) => { e.preventDefault(); const t = text.trim(); if (pattern.test(t)) pick(t); else setBad(true); }}>
        <label>{label}<input value={text} placeholder={hint} aria-invalid={bad} aria-describedby={bad ? 'typed-bad' : undefined} onChange={(e) => { setText(e.target.value); setBad(false); }} /></label>
        <button className="main">Use this</button>
        {bad && <p id="typed-bad" className="bad" role="alert">{wrong}</p>}
      </form>
    </>
  );
}

function Exercise({ q, catalog, pick }: { q: Extract<Question, { kind: 'exercise' }>; catalog: Template[]; pick: (v: string) => void }) {
  const [text, setText] = useState('');
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const list = words.length ? catalog.filter((t) => words.every((w) => t.title.toLowerCase().includes(w))).slice(0, 12) : q.options.slice(0, 5);
  return (
    <>
      <label className="find">Search the exercise list<input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="for example row" /></label>
      <div className="picks">{list.map((o) => <button key={o.id} onClick={() => pick(o.id)}>{o.title}</button>)}</div>
      {!list.length && <p className="hint">Nothing in the list has these words.</p>}
      <button className="quiet" onClick={() => pick('skip')}>None of these, leave it out of the routine</button>
    </>
  );
}

type ExerciseQuestion = Extract<Question, { kind: 'exercise' }>;
/** Several names at once: the best guess is filled in, and nothing counts until the lifter has looked and confirmed. */
export function AskNames({ list, catalog, answer }: { list: ExerciseQuestion[]; catalog: Template[]; answer: (all: Record<string, string>) => void }) {
  const [own, setOwn] = useState<Record<string, string>>({});
  const value = (q: ExerciseQuestion) => own[q.id] ?? q.options[0]?.id ?? '';
  const open = list.filter((q) => !value(q)).length;
  return (
    <section className="ask" aria-label="Exercise names">
      <h2>Are these the right exercises?</h2>
      <p>Your coach's name first, my best guess in Hevy below it. Change what is wrong.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (!open) answer(Object.fromEntries(list.map((q) => [q.id, value(q)]))); }}>
        <ul className="names">{list.map((q) => (
          <li key={q.id}><label>{q.name}
            <select value={value(q)} required onChange={(e) => setOwn({ ...own, [q.id]: e.target.value })}>
              {!q.options.length && <option value="">Choose one</option>}
              {q.options.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
              <option value="skip">Leave it out of the routine</option>
              <optgroup label="All exercises">{catalog.filter((t) => !q.options.some((o) => o.id === t.id)).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</optgroup>
            </select></label></li>))}
        </ul>
        <button className="main">Yes, use these {list.length}</button>
      </form>
    </section>
  );
}
