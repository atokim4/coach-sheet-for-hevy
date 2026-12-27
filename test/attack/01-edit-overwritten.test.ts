import { expect, it } from 'vitest';
import { site, sets, week, B, A } from './kit.ts';
const kg = (r: any) => r.exercises[0].sets[0].weight_kg;
it('same week sent again: an exercise edit made in Hevy is announced before it is replaced', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = [...s.mine().keys()][0]!;
  s.edit(id, { exercises: sets(77) });
  const w = week(1); w.days[0]!.exercises[0]!.sets[0]!.weight_kg = 65; // the coach's corrected file
  const r = await s.push(w);
  expect([r.state, kg(s.mine().get(id))]).toEqual(['edited', 77]);
});
it('an edited copy of a routine, original deleted: the copy is not silently taken over', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const [id, old] = [...s.mine()][0]!;
  s.mine().delete(id); s.mine().set('my-copy', { ...old, id: 'my-copy' } as any); s.edit('my-copy', { title: 'MY OWN DAY', exercises: sets(77) });
  await s.push(week(2));
  expect(s.mine().get('my-copy')!.title).toBe('MY OWN DAY');
});
it('new plan tried, "edited" shown and declined, back to the old plan: still asked', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = [...s.mine().keys()][0]!;
  s.edit(id, { exercises: sets(77) });
  const first = await s.push(week(1, 1, B)), second = await s.push(week(2, 1, A));
  expect([first.state, second.state, kg(s.mine().get(id))]).toEqual(['edited', 'edited', 77]);
});
