import { expect, it } from 'vitest';
import { site, week } from './kit.ts';
it('PUT done, answer lost, workout trained, week sent again: the workout belongs to week 2', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = [...s.mine().keys()][0]!;
  s.hevy.now += 7 * 86_400_000;
  s.loseAnswer('PUT');
  await s.push(week(2));
  s.hevy.now += 60_000; s.train(id, 62); // Hevy shows week 2, so week 2 is trained
  s.hevy.now += 3_600_000; await s.push(week(2));
  const got = (await s.sync()).body.map((f: any) => [f.week, f.workout.exercises[0].sets[0].weight_kg]);
  expect(got).toEqual([[2, 62]]);
});
it('POST done, answer lost, workout trained and looked for, week sent again: the workout is found', async () => {
  const s = site(); await s.signIn(); s.loseAnswer('POST');
  await s.push(week(1));
  const id = [...s.mine().keys()][0]!;
  s.hevy.now += 60_000; s.train(id, 61);
  s.hevy.now += 3_600_000; expect((await s.sync()).body).toHaveLength(1);
  await s.push(week(1));
  s.hevy.now += 60_000; const after = (await s.sync()).body.length;
  expect(after).toBe(1);
});
