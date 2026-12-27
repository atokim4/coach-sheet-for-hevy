/** For a workout that was not started from the routine: the lifter picks it and says which day it was. Nothing is guessed. */
import { useState } from 'react';
import type { Finished } from '../../src/core/fill.ts';
import type { Plan } from '../../src/core/plan.ts';
import * as api from './api.ts';

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function FreeWorkout({ planId, plan, done, again }: { planId: string; plan: Plan; done: Finished[]; again: () => Promise<void> }) {
  const [list, setList] = useState<api.Free[] | null>(null);
  const [chosen, setChosen] = useState(''), [day, setDay] = useState('');
  const [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => { setBusy(true); setBad(null); try { await work(); } catch (e) { setBad((e as Error).message); } finally { setBusy(false); } };
  const close = () => { setList(null); setChosen(''); setDay(''); setBad(null); };

  const look = () => run(async () => setList(await api.freeWorkouts(planId)));
  const take = () => run(async () => {
    const [week, at] = day.split('/').map(Number);
    await api.pick({ workoutId: chosen, planId, week: week!, day: at! });
    close(); await again();
  });
  const back = (id: string) => run(async () => { await api.unpick(id); await again(); });

  const mine = done.filter((f) => f.picked), taken = new Set(done.map((f) => `${f.week}/${f.day}`));
  const label = (week: number, d: number) => plan.weeks.find((w) => w.number === week)?.days[d]?.label ?? 'a day this file does not have';
  return (
    <div className="free">
      {mine.length > 0 && <>
        <h3>Taken in by you</h3>
        <ul>{mine.map((f) => (
          <li key={f.workout.id}><span><strong>{when(f.workout.start_time)}</strong> as week {f.week}, {label(f.week, f.day)}</span>
            <button className="quiet" disabled={busy} onClick={() => void back(f.workout.id)} aria-label={`Take it out, the workout of ${when(f.workout.start_time)}`}>Take it out</button></li>))}
        </ul>
      </>}
      {!list && <button className="link" disabled={busy} onClick={() => void look()}>{busy ? 'One moment…' : 'Did you train without starting the routine?'}</button>}
      {list && !list.length && <p role="status">None of your latest 10 workouts in Hevy is left to take in. <button className="link" onClick={close}>Close</button></p>}
      {list && list.length > 0 && (
        <form onSubmit={(e) => { e.preventDefault(); void take(); }}>
          <fieldset>
            <legend>Which workout belongs to this plan?</legend>
            {list.map((w) => (
              <label key={w.id} className="tick"><input type="radio" name="workout" required checked={chosen === w.id} onChange={() => setChosen(w.id)} />
                <span><strong>{when(w.start_time)}{w.title && `, ${w.title}`}</strong><small>{w.exercises.join(', ') || 'no exercises'}</small></span></label>))}
          </fieldset>
          <label>Which day of the plan was it?
            <select required value={day} onChange={(e) => setDay(e.target.value)}>
              <option value="">Choose a day</option>
              {plan.weeks.map((w) => <optgroup key={w.number} label={`Week ${w.number}`}>{w.days.map((d, i) => <option key={i} value={`${w.number}/${i}`}>{d.label}{taken.has(`${w.number}/${i}`) ? ' (has a workout already)' : ''}</option>)}</optgroup>)}
            </select></label>
          <p className="hint">Its sets go into empty cells of that day. Exercises the coach did not plan are only listed.</p>
          <button className="main" disabled={busy}>{busy ? 'Taking it in…' : 'Take it in'}</button> <button type="button" className="quiet" onClick={close}>Never mind</button>
        </form>
      )}
      {bad && <p className="bad" role="alert">{bad}</p>}
    </div>
  );
}
