import { useCallback, useEffect, useMemo, useState } from 'react';
import { openBook } from '../../src/core/book.ts';
import { findLayout } from '../../src/core/layout.ts';
import type { Book } from '../../src/core/grid.ts';
import type { Template } from '../../src/core/match.ts';
import * as api from './api.ts';
import builtIn from './catalog.json';
import { Home } from './Home.tsx';
import { load, newId, save, wipe, type Work } from './store.ts';
import { Desk } from './Desk.tsx';

export const SAMPLES = { demo: 'sample-three-days.xlsx', live: 'sample-one-day.xlsx' };
const RETURNED: Record<string, string> = {
  declined: 'You said no on Hevy\'s page, so nothing was connected.',
  expired: 'That sign-in took too long or came from another tab. Please try again.',
  failed: 'Hevy did not finish the sign-in. Please try again.',
};
/** Same headings, same coach: the answers of last time are offered again. */
const layoutOf = (book: Book) => JSON.stringify([...new Set(book.sheets.flatMap((g) => findLayout(g).segments.flatMap((s) => s.cols.map((c) => c.header.trim().toLowerCase()))))].sort());
const lasting = (id: string) => id === 'unit' || id.startsWith('col:') || id.startsWith('ex:');

export function App() {
  const [work, setWork] = useState<Work | null>(null);
  const [demo, setDemo] = useState<Work | null>(null);
  const [session, setSession] = useState<api.Session | null>(null);
  const [catalog, setCatalog] = useState<Template[] | null>(null);
  const [say, setSay] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const look = useCallback(async () => {
    try { setSession(await api.session()); } catch (e) { setSession({ connected: false }); if ((e as api.ApiError).code !== 'offline') setSay((e as Error).message); }
  }, []);
  useEffect(() => {
    const back = new URLSearchParams(location.search).get('hevy');
    if (back) { history.replaceState(null, '', '/'); if (RETURNED[back]) setSay(RETURNED[back]); }
    void look();
    load<Work>('work').then((w) => { if (w) setWork(w); }).catch(() => setSay('This browser does not let the page keep your file. It works, but a reload starts over.')).finally(() => setReady(true));
  }, [look]);

  const live = Boolean(session?.connected && !session.broken);
  useEffect(() => {
    if (!live) { setCatalog(null); return; }
    let on = true;
    api.templates().then((t) => { if (on) setCatalog(t); }).catch((e) => { if (on) setSay(`Your Hevy exercise list could not be loaded. ${(e as Error).message}`); });
    return () => { on = false; };
  }, [live]);

  const change = useCallback((w: Work | null) => {
    setWork(w);
    save('work', w).catch(() => {});
  }, []);
  const openFile = useCallback(async (name: string, bytes: Uint8Array, sample = false) => {
    setSay(null);
    try {
      const book = openBook(bytes, name);
      if (work && work.bytes.length === bytes.length && work.bytes.every((b, i) => b === bytes[i])) return;
      const known = (await load<Record<string, Record<string, string>>>('coaches').catch(() => undefined))?.[layoutOf(book)] ?? {};
      change({ id: newId(), name, bytes, answers: sample ? {} : known, sample, fresh: false });
    } catch (e) { setSay(e instanceof Error && e.constructor.name !== 'TypeError' ? e.message : 'This file could not be read.'); }
  }, [work, change]);
  const fetchSample = async (file: string) => {
    const r = await fetch(`/${file}`);
    if (!r.ok) throw new Error('The sample could not be loaded. Please try again.');
    return new Uint8Array(await r.arrayBuffer());
  };
  const startDemo = async () => {
    setSay(null);
    try { setDemo({ id: 'demo', name: SAMPLES.demo, bytes: await fetchSample(SAMPLES.demo), answers: {}, sample: true, fresh: true }); scrollTo(0, 0); } catch (e) { setSay((e as Error).message); }
  };
  const startSample = async () => { try { await openFile(SAMPLES.live, await fetchSample(SAMPLES.live), true); } catch (e) { setSay((e as Error).message); } };

  const remember = useCallback(async (w: Work) => {
    if (w.sample) return;
    const all = (await load<Record<string, Record<string, string>>>('coaches').catch(() => undefined)) ?? {};
    all[layoutOf(openBook(w.bytes, w.name))] = Object.fromEntries(Object.entries(w.answers).filter(([k]) => lasting(k)));
    await save('coaches', all).catch(() => {});
  }, []);
  const leave = async () => {
    try { await api.disconnect(); await wipe().catch(() => {}); setWork(null); setSession({ connected: false }); setSay('Disconnected. Everything we stored about you is deleted, and the file is gone from this browser. Routines already written stay in Hevy until you remove them there.'); }
    catch (e) { setSay(`Not deleted yet. ${(e as Error).message}`); }
  };

  const shown = demo ?? work;
  return (
    <>
      <header className="top">
        <a className="mark" href="/" onClick={(e) => { if (demo) { e.preventDefault(); setDemo(null); } }}>Coach Sheet <span>for Hevy</span></a>
        {demo ? <button className="quiet" onClick={() => setDemo(null)}>Leave the demo</button> : session?.connected && <Account name={session.username ?? ''} leave={leave} />}
      </header>
      {say && <div className="say" role="status"><p>{say}</p><button className="quiet" onClick={() => setSay(null)}>Close</button></div>}
      <main>
        {!ready ? null : shown
          ? <Desk key={shown.id + shown.name + (demo ? 'd' : '')} work={shown} demo={Boolean(demo)} session={session} catalog={demo || !live ? (builtIn as Template[]) : catalog}
              change={demo ? (w) => setDemo(w) : change} remember={remember} refresh={look} openFile={openFile} startSample={startSample} />
          : <Home openFile={openFile} startDemo={startDemo} startSample={startSample} connected={live} catalog={builtIn as Template[]} />}
      </main>
      <footer>
        <p><strong>Independent companion tool.</strong> Not made, sponsored or endorsed by Hevy.</p>
        <p><a href="/privacy">Privacy</a> <a href="https://github.com/atokim4/coach-sheet-for-hevy">Source code</a></p>
      </footer>
    </>
  );
}

function Account({ name, leave }: { name: string; leave: () => Promise<void> }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  if (!sure) return <p className="account"><span>Connected as {name || 'your account'}</span><button className="quiet" onClick={() => setSure(true)}>Disconnect and delete</button></p>;
  return (
    <p className="account"><span>Delete your data here and the file in this browser?</span>
      <button className="danger" disabled={busy} onClick={() => { setBusy(true); void leave().finally(() => { setBusy(false); setSure(false); }); }}>{busy ? 'Deleting…' : 'Yes, delete'}</button>
      <button className="quiet" onClick={() => setSure(false)}>Keep</button></p>
  );
}

export const useBook = (w: Work) => useMemo(() => openBook(w.bytes, w.name), [w.bytes, w.name]);
