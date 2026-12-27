import { expect, it } from 'vitest';
import { site, week } from './kit.ts';
it('one of three routines moved on: a reload does not say week 2 is in Hevy', async () => {
  const s = site(); await s.signIn(); await s.push(week(1, 3)); s.hevy.now += 1000;
  let n = 0; s.hevy.trouble = (m, _p, when) => (m === 'PUT' && when === 'before' && ++n > 1 ? new Response(null, { status: 429 }) : undefined);
  expect((await s.push(week(2, 3))).state).toBe('wait');
  const after = await (await s.go('GET', '/api/session')).json() as any;
  expect(after.plan).toMatchObject({ week: 2, half: true });
  s.hevy.trouble = null; s.hevy.now += 300_000;
  await s.push(week(2, 3));
  expect((await (await s.go('GET', '/api/session')).json() as any).plan.half).toBeUndefined();
});
