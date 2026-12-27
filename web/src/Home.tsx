import { useEffect, useMemo, useRef, useState } from 'react';
import { openBook } from '../../src/core/book.ts';
import { fill } from '../../src/core/fill.ts';
import type { Book, Write } from '../../src/core/grid.ts';
import type { Template } from '../../src/core/match.ts';
import { analyze, type Answers } from '../../src/core/plan.ts';
import { madeUpWeek } from './api.ts';
import { SAMPLES } from './App.tsx';
import { Sheet } from './Sheet.tsx';

type Open = (name: string, bytes: Uint8Array) => Promise<void>;

export function Drop({ openFile, small = false }: { openFile: Open; small?: boolean }) {
  const [over, setOver] = useState(false), input = useRef<HTMLInputElement>(null);
  const take = (f: File | undefined) => { if (f) void f.arrayBuffer().then((b) => openFile(f.name, new Uint8Array(b))); };
  return (
    <div className={`drop${over ? ' over' : ''}${small ? ' small' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}>
      <button className={small ? 'plain' : 'main'} onClick={() => input.current?.click()}>{small ? 'Open another file' : 'Open your coach\'s file'}</button>
      {!small && <p>.xlsx or .csv, or drop it here. It stays in this browser.</p>}
      <input ref={input} type="file" accept=".xlsx,.xlsm,.csv,.tsv,.txt" hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = ''; }} aria-label="Coach's file" />
    </div>
  );
}

interface Props { openFile: Open; startDemo: () => void; startSample: () => void; connected: boolean; catalog: Template[] }
export function Home({ openFile, startDemo, startSample, connected, catalog }: Props) {
  return (
    <>
      <div className="hero">
        <div className="pitch">
          <h1>Your coach's sheet, with your real sets in it.</h1>
          <p className="lead">Put a week of the plan into Hevy, train, then download the same spreadsheet with your weights, reps and RPE in the cells your coach left empty.</p>
          <Drop openFile={openFile} />
          {connected
            ? <p className="or">No file from a coach? <button className="link" onClick={startSample}>Try the one-day sample with your Hevy</button> or <button className="link" onClick={startDemo}>see the demo</button>.</p>
            : <p className="or">No file at hand, or no Hevy? <button className="link" onClick={startDemo}>Walk through the demo</button>, no account needed.</p>}
        </div>
        <Before catalog={catalog} />
      </div>
      <section className="how">
        <h2>What it does with the file</h2>
        <ol>
          <li><h3>Reads the plan</h3><p>Weeks, days, sets, rep ranges, loads, rest and notes, each with the cell it came from. Where the sheet can be read two ways, you get a question.</p></li>
          <li><h3>Writes one week into Hevy</h3><p>One routine per training day. Next week the same routines move on, so a 12-week plan still fits the four routines of a free account.</p></li>
          <li><h3>Fills the same file</h3><p>Only empty cells change. Formulas, colours and widths stay as your coach made them. Skipped, swapped and extra work is listed next to it.</p></li>
        </ol>
      </section>
    </>
  );
}

/** Not a picture: the sample file, read and filled by the same code as yours. */
function Before({ catalog }: { catalog: Template[] }) {
  const [book, setBook] = useState<Book | null>(null), [after, setAfter] = useState(true);
  useEffect(() => { void fetch(`/${SAMPLES.demo}`).then((r) => r.arrayBuffer()).then((b) => setBook(openBook(new Uint8Array(b), SAMPLES.demo))).catch(() => {}); }, []);
  const writes = useMemo<Write[]>(() => {
    if (!book) return [];
    const answers: Answers = { unit: 'kg' };
    let a = analyze(book, answers, catalog);
    for (const q of a.questions) if (q.kind === 'exercise') answers[q.id] = q.options[0]?.id ?? 'skip';
    a = analyze(book, answers, catalog);
    return a.plan ? fill(book, a.plan, madeUpWeek(a.plan, 1, catalog)).writes : [];
  }, [book, catalog]);
  return (
    <figure className="before">
      <div className="flip" role="group" aria-label="Sample sheet">
        <button aria-pressed={!after} onClick={() => setAfter(false)}>As the coach sent it</button>
        <button aria-pressed={after} onClick={() => setAfter(true)}>After the week</button>
      </div>
      {book ? <Sheet grid={book.sheets[0]!} writes={after ? writes : []} rows={[1, 17]} hide={[5, 6, 7]} label="Sample sheet, week 1" /> : <div className="sheet empty" />}
      <figcaption>Made-up sample, three columns hidden. <span className="ink">Blue pen</span> is what the tool wrote.</figcaption>
    </figure>
  );
}
