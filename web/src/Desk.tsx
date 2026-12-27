/** One file on the desk: read it, send a week, get the results back in. */
import { useEffect, useMemo, useState } from 'react';
import { fill, type Finished } from '../../src/core/fill.ts';
import type { Template } from '../../src/core/match.ts';
import { analyze, type Answers, type Plan, type PlanDay, type PlanSet } from '../../src/core/plan.ts';
import { buildRoutine, lost } from '../../src/core/routine.ts';
import { inUnit } from '../../src/core/fill.ts';
import * as api from './api.ts';
import { useBook } from './App.tsx';
import { Drop } from './Home.tsx';
import { FreeWorkout } from './FreeWorkout.tsx';
import { Ask, AskNames } from './Questions.tsx';
import { Sheet } from './Sheet.tsx';
import type { Work } from './store.ts';

const FREE = 4;
type Step = 'read' | 'send' | 'results';
interface Props {
  work: Work; demo: boolean; session: api.Session | null; catalog: Template[] | null;
  change: (w: Work | null) => void; remember: (w: Work) => Promise<void>; refresh: () => Promise<void>;
  openFile: (name: string, bytes: Uint8Array) => Promise<void>; startSample: () => void;
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function Desk(p: Props) {
  const { work, demo, session, catalog } = p;
  const book = useBook(work);
  const [step, setStep] = useState<Step>('read');
  const [tab, setTab] = useState<string | null>(null);
  const [week, setWeek] = useState<number | null>(null);
  const [demoWeek, setDemoWeek] = useState<number | null>(null);
  const [done, setDone] = useState<Finished[]>([]);
  const [asked, setAsked] = useState<Set<string>>(new Set());

  // An exercise chosen from another list (before connecting) is asked again if this list does not have it.
  const answers = useMemo(() => {
    const ids = new Set(catalog?.map((t) => t.id));
    return Object.fromEntries(Object.entries(work.answers).filter(([k, v]) => !k.startsWith('ex:') || v === 'skip' || ids.has(v))) as Answers;
  }, [work.answers, catalog]);
  const analysis = useMemo(() => (catalog ? analyze(book, answers, catalog) : null), [book, answers, catalog]);
  const plan = analysis?.plan ?? null, question = analysis?.questions[0] ?? null;
  const names = analysis?.questions.filter((q) => q.kind === 'exercise') ?? [];
  const filled = useMemo(() => (plan ? fill(book, plan, done) : null), [book, plan, done]);

  const theirs = session?.connected && session.plan ? session.plan : null;
  const mustChoose = !demo && theirs !== null && theirs.planId !== work.id && !work.fresh;
  const sent = demo ? demoWeek : theirs?.planId === work.id ? theirs.week : null;
  const now = plan ? (plan.weeks.find((w) => w.number === (week ?? sent)) ?? plan.weeks[0]!) : null;

  useEffect(() => { if (plan && !demo) void p.remember(work); }, [plan !== null, work.answers]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (question && 'sheet' in question) setTab(question.sheet);
    else if (now?.days[0]?.exercises[0]) setTab(now.days[0].exercises[0].sheet);
  }, [question?.id, now?.number, step]); // eslint-disable-line react-hooks/exhaustive-deps

  const answer = (all: Answers) => {
    setAsked((a) => new Set([...a, ...Object.keys(all)]));
    p.change({ ...work, answers: { ...answers, ...all } });
  };
  const forget = (id: string) => { const rest = { ...answers }; delete rest[id]; setStep('read'); p.change({ ...work, answers: rest }); };
  const visible = book.sheets.filter((g) => !g.hidden);
  const grid = visible.find((g) => g.name === tab) ?? visible[0]!;
  const steps: [Step, string, boolean][] = [['read', 'Read', true], ['send', 'Send to Hevy', plan !== null], ['results', 'Results', plan !== null]];

  return (
    <div className="desk">
      <div className="paper">
        <div className="file">
          <h1>{work.name}</h1>
          {demo ? <p className="tag">Demo. Made-up plan and workouts, nothing goes to Hevy.</p>
            : <p className="tools">{work.sample && <span className="tag">Sample</span>}<Drop openFile={p.openFile} small /><button className="quiet" onClick={() => p.change(null)}>Remove this file</button></p>}
        </div>
        {visible.length > 1 && <div className="tabs" role="group" aria-label="Sheets in this file">{visible.map((g) => <button key={g.name} aria-pressed={g === grid} onClick={() => setTab(g.name)}>{g.name}</button>)}</div>}
        <Sheet grid={grid} writes={filled?.writes ?? []} marked={question?.kind === 'cell' && question.sheet === grid.name ? question.ref : null} label={`Sheet ${grid.name}`} />
      </div>

      <div className="panel">
        {mustChoose ? <SamePlan same={() => p.change({ ...work, id: theirs!.planId })} other={() => p.change({ ...work, fresh: true })} />
          : !catalog ? <p className="wait" role="status">Loading your Hevy exercise list…</p>
          : question?.kind === 'exercise' && names.length > 1 ? <AskNames key={names.map((q) => q.id).join()} list={names} catalog={catalog} answer={answer} />
          : question ? <Ask q={question} left={analysis!.questions.length} catalog={catalog} answer={(id, value) => answer({ [id]: value })} />
          : !plan ? <Unread notices={analysis!.notices} openFile={p.openFile} />
          : <>
              <nav className="steps" aria-label="Steps">{steps.map(([id, text, on]) => <button key={id} disabled={!on} aria-current={step === id ? 'step' : undefined} onClick={() => setStep(id)}>{text}</button>)}</nav>
              {step !== 'results' && <Weeks plan={plan} at={now!.number} sent={sent} half={Boolean(!demo && theirs?.half)} pick={setWeek} />}
              {step === 'read' && <>
                <ReadBack plan={plan} days={now!.days} notices={analysis!.notices} />
                {!demo && !session?.connected && <p className="hint">Names were checked against a short built-in list. Your own Hevy list, custom exercises included, is used once you connect.</p>}
                <button className="main" onClick={() => setStep('send')}>Go on to week {now!.number} in Hevy</button>
              </>}
              {step === 'send' && <Send {...p} plan={plan} week={now!.number} sent={sent} sentInDemo={(n) => { setDemoWeek(n); setWeek(null); }} next={() => setStep('results')} />}
              {step === 'results' && <ResultsView {...p} plan={plan} sent={sent} done={done} setDone={setDone} filled={filled!} book={book} go={() => setStep('send')} />}
            </>}
        {!mustChoose && catalog && <Answered answers={answers} asked={asked} catalog={catalog} forget={forget} />}
      </div>
    </div>
  );
}

function SamePlan({ same, other }: { same: () => void; other: () => void }) {
  return (
    <section className="ask">
      <h2>You already have a plan in Hevy. Is this file the same plan?</h2>
      <div className="picks">
        <button onClick={same}>Same plan, a newer version of the file<small>Weeks you already trained are filled into this file.</small></button>
        <button onClick={other}>A new plan<small>Your routines move on to it. Results of the old plan stay out of this file.</small></button>
      </div>
    </section>
  );
}

function Unread({ notices, openFile }: { notices: string[]; openFile: Props['openFile'] }) {
  return (
    <section>
      <h2>I can't find a training plan in here</h2>
      {notices.map((n) => <p key={n}>{n}</p>)}
      <p>It needs a table with a heading row, such as Exercise, Sets, Reps. If the plan is a picture or free text, copy it into a table first.</p>
      <Drop openFile={openFile} />
    </section>
  );
}

function Weeks({ plan, at, sent, half, pick }: { plan: Plan; at: number; sent: number | null; half: boolean; pick: (n: number) => void }) {
  if (plan.weeks.length < 2) return null;
  return <div className="weeks" role="group" aria-label="Week">{plan.weeks.map((w) => <button key={w.number} aria-pressed={w.number === at} onClick={() => pick(w.number)}>Week {w.number}{sent === w.number && <small>{half ? 'partly in Hevy' : 'in Hevy'}</small>}</button>)}</div>;
}

const time = (s: number) => (s < 60 ? `${s} s` : s % 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s / 60} min`);
export function setsText(sets: PlanSet[], unit: Plan['unit']): string {
  const one = (s: PlanSet) => (s.range ? s.range.join('-') : s.seconds !== null ? `${s.seconds} s` : s.meters !== null ? `${s.meters} m` : s.reps !== null ? `${s.reps}${s.open ? '+' : ''}` : 'as many as possible');
  const kg = (s: PlanSet) => (s.kg === null ? '' : ` at ${inUnit(s.kg, unit)} ${unit}`);
  const groups: { text: string; n: number }[] = [];
  for (const s of sets) { const text = one(s) + kg(s), last = groups.at(-1); if (last?.text === text) last.n++; else groups.push({ text, n: 1 }); }
  return groups.map((g) => `${g.n} × ${g.text}`).join(', ');
}

function ReadBack({ plan, days, notices }: { plan: Plan; days: PlanDay[]; notices: string[] }) {
  return (
    <div className="days">
      {notices.map((n) => <p key={n} className="notice">{n}</p>)}
      {days.map((d, i) => (
        <section key={i}>
          <h3>{d.label}</h3>
          <ul>{d.exercises.map((e, k) => (
            <li key={k}>
              <span className="cell">{e.nameRef}</span>
              <div><strong>{e.name}</strong>{e.superset && <span className="tag">superset {e.superset}</span>}
                <p>{e.sets.length ? setsText(e.sets, plan.unit) : 'no sets given'}{e.rest !== null && `, rest ${time(e.rest)}`}</p>
                {e.template ? e.template.title !== e.name && <p className="to">In Hevy: {e.template.title}</p> : <p className="to">Left out of the routine</p>}
                {e.note && <p className="note">{e.note}</p>}
                {lost(e).map((l) => <p key={l} className="to">Hevy has no field for {l} here, so it goes into the note.</p>)}
              </div>
            </li>))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type SendProps = Props & { plan: Plan; week: number; sent: number | null; sentInDemo: (n: number) => void; next: () => void };
function Send(p: SendProps) {
  const { plan, week, work, demo, session } = p;
  const days = plan.weeks.find((w) => w.number === week)!.days;
  const routines = days.map((d, i) => buildRoutine(d, week, `coach-sheet ${work.id}-${i + 1}`));
  const sendable = routines.every((r) => r.exercises.length);
  const [busy, setBusy] = useState(false), [res, setRes] = useState<api.Pushed | null>(null), [bad, setBad] = useState<string | null>(null);
  // A yes counts until another week is chosen; otherwise two questions would take turns for ever.
  const [yes, setYes] = useState<{ overFreeLimit?: boolean; overwriteEdits?: boolean; only?: number }>({});
  useEffect(() => { setRes(null); setBad(null); setYes({}); }, [week]);

  const push = async (more: typeof yes = {}) => {
    const may = { ...yes, ...more };
    setYes(may); setBusy(true); setBad(null);
    try {
      const list = routines.slice(0, may.only ?? routines.length);
      const r: api.Pushed = demo ? await new Promise((ok) => setTimeout(() => ok({ state: 'done', routines: list.map((_, i) => `demo-${i}`) }), 500))
        : await api.pushWeek({ planId: work.id, week, days: list, overFreeLimit: may.overFreeLimit, overwriteEdits: may.overwriteEdits });
      setRes(r);
      if (r.state === 'done') { if (demo) p.sentInDemo(week); else await p.refresh(); }
    } catch (e) {
      setBad((e as Error).message);
      if (['reconnect', 'signed out'].includes((e as api.ApiError).code)) await p.refresh();
    } finally { setBusy(false); }
  };

  if (!demo && (!session?.connected || session.broken)) return <Connect session={session} />;
  if (res?.state === 'done') return (
    <section className="good" aria-live="polite">
      <h2>Week {week} is in {demo ? 'the pretend Hevy' : 'Hevy'}</h2>
      <p>{plural(res.routines.length, 'routine')}: {routines.slice(0, res.routines.length).map((r) => r.title).join(', ')}. {demo ? 'With a real account you would now train.' : 'Start your workouts from these routines, that is how the results find their way back.'}</p>
      <button className="main" onClick={p.next}>{demo ? 'See the results come back' : 'Go to results'}</button>
    </section>
  );
  return (
    <section>
      <h2>{plural(routines.length, 'routine')} for week {week}</h2>
      <ul className="routines">{routines.map((r, i) => <li key={i}><strong>{r.title}</strong><span>{plural(r.exercises.length, 'exercise')}, {plural(r.exercises.reduce((n, e) => n + e.sets.length, 0), 'set')}</span></li>)}</ul>
      {!demo && p.sent === week && session?.plan?.half && <p className="notice">Last time only a part of week {week} was written. Press the button to finish it; finished routines are not written twice.</p>}
      {p.sent !== null && p.sent !== week && <p>The routines of week {p.sent} are rewritten for week {week}. Finished workouts stay as they are.</p>}
      {p.sent === null && routines.length <= FREE && <p>New routines need a free place. A free Hevy account holds {FREE} in all, and you hear about it before anything is written.</p>}
      {routines.length > FREE && <p className="notice">A free Hevy account holds {FREE} routines and this week has {routines.length} days. You need Hevy Pro for all of them, or send the first {FREE} days.</p>}
      {p.sent === null && !demo && <p className="hint">Apps can't delete routines in Hevy. If you want {routines.length === 1 ? 'it' : 'them'} gone later, remove {routines.length === 1 ? 'it' : 'them'} in the Hevy app.</p>}
      {!sendable && <p className="notice">A day without any exercise can't become a routine. Change an answer below so that every day has at least one.</p>}
      {res?.state === 'no room' && <Room res={res} days={routines.length} go={push} busy={busy} />}
      {res?.state === 'edited' && (
        <div className="notice" role="alert">
          <p>{res.days.map((d) => routines[d]!.title).join(', ')} changed in Hevy since the last time. Writing week {week} replaces those changes. Nothing was written yet.</p>
          <button className="main" disabled={busy} onClick={() => void push({ overwriteEdits: true })}>Replace with week {week}</button>
        </div>
      )}
      {res?.state === 'wait' && <p className="notice" role="alert">Hevy asked for a break after {res.written} of {res.total} routines. Wait five minutes and press the button again; finished ones are not written twice.</p>}
      {bad && <p className="bad" role="alert">{bad}</p>}
      {(!res || res.state === 'wait') && <button className="main" disabled={busy || !sendable} onClick={() => void push()}>{busy ? 'Writing…' : demo ? `Write week ${week} (pretend)` : `Write week ${week} into my Hevy`}</button>}
    </section>
  );
}

function Room({ res, days, go, busy }: { res: Extract<api.Pushed, { state: 'no room' }>; days: number; go: (may: { overFreeLimit?: boolean; only?: number }) => void; busy: boolean }) {
  // Routines of this plan that are there already keep their place.
  const fits = days - res.need + res.free;
  return (
    <div className="notice" role="alert">
      <p>Your Hevy has {plural(res.have, 'routine')}. This week needs {res.need} more, and a free account holds {FREE}. {res.free ? `${plural(res.free, 'place')} free.` : 'No place is free.'}</p>
      <p>Delete {plural(res.need - res.free, 'routine')} you don't need in the Hevy app, then check again.</p>
      <button className="main" disabled={busy} onClick={() => go({})}>Check again</button>
      {fits > 0 && <button className="plain" disabled={busy} onClick={() => go({ only: fits })}>Write only the first {plural(fits, 'day')}</button>}
      <button className="quiet" disabled={busy} onClick={() => go({ overFreeLimit: true })}>I have Hevy Pro, write all</button>
    </div>
  );
}

function Connect({ session }: { session: api.Session | null }) {
  const [ok, setOk] = useState(false);
  if (session?.closed) return <section><h2>Connecting to Hevy is not open yet</h2><p>You can still open your file here and look at what was read, and the demo shows the rest.</p></section>;
  return (
    <section className="connect">
      <h2>{session?.broken ? 'Hevy ended the connection' : 'Connect your Hevy'}</h2>
      {session?.broken && <p>Connect again and everything goes on where it was. Without that, your data here is deleted in about a week.</p>}
      <p>Coach Sheet for Hevy is an independent tool, not part of Hevy. On Hevy's page you will be asked to allow:</p>
      <dl>
        <dt>Read and edit routines</dt><dd>to write your training days, and to see if there is room for them</dd>
        <dt>Read workouts</dt><dd>to fill your sheet from workouts started from those routines</dd>
        <dt>Read exercises</dt><dd>to match the coach's names to your list</dd>
      </dl>
      <p>Hevy also passes on your username and the address of your profile photo. We keep the username and drop the photo address. Workouts of this plan are kept encrypted on our server (Cloudflare) until you disconnect. Nobody else sees them; your spreadsheet itself is never uploaded. <a href="/privacy">Privacy</a></p>
      <label className="tick"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I am 16 or older and agree that my workout data, which may say something about my health, is used to fill my sheet.</label>
      <button className="main" disabled={!ok} onClick={() => location.assign('/api/auth/start')}>Go to Hevy and connect</button>
    </section>
  );
}

const KIND: Record<string, string> = { skipped: 'Skipped', extra: 'Extra', changed: 'Changed', warmup: 'Warm-up', occupied: 'Cell in use', 'no room': 'No room', 'second workout': 'Done twice' };
type ResultProps = Props & { plan: Plan; sent: number | null; done: Finished[]; setDone: (f: Finished[]) => void; filled: ReturnType<typeof fill>; book: ReturnType<typeof useBook>; go: () => void };
function ResultsView(p: ResultProps) {
  const { demo, work, done, filled, book, session } = p;
  const [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), [looked, setLooked] = useState(done.length > 0);
  const connected = demo || (session?.connected && !session.broken);
  const check = async () => {
    setBusy(true); setBad(null);
    try {
      if (demo) { await new Promise((ok) => setTimeout(ok, 500)); const weeks = p.plan.weeks.filter((w) => w.number <= p.sent!); p.setDone(weeks.flatMap((w) => api.madeUpWeek(p.plan, w.number, p.catalog!))); }
      else p.setDone(await api.sync(work.id));
      setLooked(true);
    } catch (e) { setBad((e as Error).message); if (['reconnect', 'signed out'].includes((e as api.ApiError).code)) await p.refresh(); } finally { setBusy(false); }
  };
  useEffect(() => { if (!demo && connected && p.sent !== null) void check(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const download = () => {
    const at = work.name.lastIndexOf('.'), stem = at > 0 ? work.name.slice(0, at) : work.name, end = at > 0 ? work.name.slice(at) : '';
    try {
      const url = URL.createObjectURL(new Blob([book.write(filled.writes) as Uint8Array<ArrayBuffer>]));
      const a = document.createElement('a');
      a.href = url; a.download = `${stem} - filled${end}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { setBad('The file could not be written. Your original is unchanged.'); }
  };

  if (!connected) return <Connect session={session} />;
  if (p.sent === null) return <section><h2>Nothing sent yet</h2><p>Results come from workouts that were started from a routine of this plan.</p><button className="main" onClick={p.go}>Send a week first</button></section>;
  const cells = filled.writes.filter((w) => !w.header);
  return (
    <section className="results">
      <h2 aria-live="polite">{cells.length ? `${plural(done.length, 'workout')}, ${plural(cells.length, 'cell')} filled` : looked && done.length ? (filled.already ? 'Your file already has everything' : `${plural(done.length, 'workout')}, nothing to fill in`) : 'No finished workouts yet'}</h2>
      {cells.length > 0 && <>
        <p>The new entries are in blue in the sheet. Nothing your coach wrote has changed.</p>
        <button className="main" onClick={download}>Download the filled {book.kind === 'csv' ? 'file' : 'workbook'}</button>
      </>}
      {!done.length && <p>{demo ? 'In the demo, one press trains the whole week.' : 'Start a workout from one of the routines in Hevy and save it. Then look again here.'}</p>}
      {(!demo || !done.length || !done.some((d) => d.week === p.sent)) && <button className={cells.length ? 'plain' : 'main'} disabled={busy} onClick={() => void check()}>{busy ? 'Looking…' : demo ? `Train week ${p.sent} (made up)` : 'Look for new workouts'}</button>}
      {bad && <p className="bad" role="alert">{bad}</p>}
      {!demo && session?.pick && <FreeWorkout planId={work.id} plan={p.plan} done={done} again={check} />}
      {filled.differences.length > 0 && <>
        <h3>Different from the plan</h3>
        <p className="hint">Only listed here, so add what matters to your message to the coach.</p>
        <ul className="diffs">{filled.differences.map((d, i) => <li key={i}><span className={`tag ${d.kind.replace(' ', '-')}`}>{KIND[d.kind]}</span><div><strong>{d.exercise || d.day}</strong><p>{d.detail}</p><p className="to">Week {d.week}, {d.day}</p></div></li>)}</ul>
      </>}
    </section>
  );
}

const said = (id: string, v: string, catalog: Template[]) => (id.startsWith('ex:') ? (v === 'skip' ? 'left out' : catalog.find((t) => t.id === v)?.title ?? v) : v || 'left out');
const about = (id: string) => (id === 'unit' ? 'Unit' : id === 'sheet' ? 'Sheet' : id.replace(/^(ex|max|cell|col):/, '').replace(/:empty$|#\d$/g, ''));
const WORDS: Partial<Record<string, string>> = { didLoad: 'weight I used', didReps: 'reps I did', did: 'weight and reps I did', didRpe: 'my RPE', load: 'planned weight', reps: 'planned reps', sets: 'planned sets', rest: 'rest', rpe: 'planned effort', percent: 'percent of max', notes: 'notes', ignore: 'left alone' };
function Answered({ answers, asked, catalog, forget }: { answers: Answers; asked: Set<string>; catalog: Template[]; forget: (id: string) => void }) {
  const list = Object.entries(answers);
  if (!list.length) return null;
  const old = list.some(([id]) => !asked.has(id));
  return (
    <details className="answered">
      <summary>{plural(list.length, 'answer')} used{old ? ', some from an earlier visit' : ''}</summary>
      <ul>{list.map(([id, v]) => <li key={id}><span>{about(id)}: <strong>{id.startsWith('col:') ? WORDS[v] ?? v : said(id, v, catalog)}</strong></span><button className="quiet" onClick={() => forget(id)} aria-label={`Change ${about(id)}`}>Change</button></li>)}</ul>
    </details>
  );
}
