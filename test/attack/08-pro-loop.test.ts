import { expect, it } from 'vitest';
import { site, week } from './kit.ts';
it('Pro user, one edited routine and one new day: the two buttons of Desk.tsx lead to an end', async () => {
  const s = site(true); await s.signIn(); await s.push({ ...week(1, 4) });
  s.edit([...s.mine().keys()][0]!, { title: 'changed' });
  const said: string[] = []; let r = await s.push(week(2, 5));
  let yes = {}; // what the page remembers until another week is chosen
  for (let i = 0; i < 6 && r.state !== 'done'; i++) { said.push(r.state); r = await s.push({ ...week(2, 5), ...(yes = { ...yes, ...(r.state === 'no room' ? { overFreeLimit: true } : { overwriteEdits: true }) }) }); }
  said.push(r.state);
  expect(r.state).toBe('done');
});
