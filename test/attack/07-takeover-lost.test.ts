import { expect, it } from 'vitest';
import { A, B, C, site, week } from './kit.ts';
it('plan B declined, plan C chosen: the four routines are still known as ours', async () => {
  const s = site(); await s.signIn(); await s.push(week(1, 4, A));
  s.edit([...s.mine().keys()][0]!, { title: 'changed' });
  await s.push(week(1, 4, B));
  const c = await s.push(week(1, 4, C));
  expect(c.state).toBe('edited');
});
