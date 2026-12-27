import { expect, it } from 'vitest';
import { sweep } from '../../src/server/app.ts';
import { DAY, site, week } from './kit.ts';
it('401 invalid_client (our secret is wrong) does not end and erase a healthy connection', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = [...s.mine().keys()][0]!; s.train(id, 61); await s.sync();
  const right = s.env.CLIENT_SECRET; s.env.CLIENT_SECRET = 'mistyped-or-rotated';
  s.hevy.now += 2 * 3_600_000; await s.go('GET', '/api/templates');
  s.env.CLIENT_SECRET = right; // repaired within the hour
  const again = await s.go('GET', '/api/templates');
  s.hevy.now += 8 * DAY; await sweep(s.env);
  expect([again.status, s.count('workout')]).toEqual([200, 1]);
});
