import { expect, it } from 'vitest';
import { asDocumented, site, week } from './kit.ts';
it('POST answer lost: no second routine, with Hevy answering only what its schema lists', async () => {
  const s = site(); asDocumented(s); await s.signIn(); s.loseAnswer('POST');
  await s.push(week(1, 2)); await s.push(week(1, 2));
  expect(s.mine().size).toBe(2);
});
it('PUT answer lost: own write is not called an edit', async () => {
  const s = site(); asDocumented(s); await s.signIn(); await s.push(week(1));
  s.hevy.now += 1000; s.loseAnswer('PUT'); await s.push(week(2));
  const r = await s.push(week(2));
  expect(r.state).toBe('done');
});
