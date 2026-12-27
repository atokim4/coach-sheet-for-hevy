import { expect, it } from 'vitest';
import { site, week } from './kit.ts';
it('one workout Hevy cannot serve does not block all others', async () => {
  const s = site(); await s.signIn(); await s.push(week(1));
  const id = [...s.mine().keys()][0]!;
  s.hevy.now += 60_000; const bad = s.train(id, 61);
  s.hevy.trouble = (_m, p) => (p === `/v1/workouts/${bad}` ? new Response(null, { status: 500 }) : undefined);
  const { handle } = await import('../../src/server/app.ts'), h = s.hevy.hook(s.user, bad), bg: Promise<unknown>[] = [];
  await handle(new Request('https://coach.example/api/hevy-webhook', { method: 'POST', headers: { 'hevy-signature': h.signature }, body: h.raw }), s.env, (p) => bg.push(p)); await Promise.all(bg);
  s.hevy.now += 60_000; s.train(id, 62);
  const seen: string[] = [];
  for (let day = 0; day < 10; day++) { s.hevy.now += 86_400_000; const r = await s.sync(); seen.push(`${r.status}:${Array.isArray(r.body) ? r.body.length : r.body.error}`); }
  expect(seen.at(-1)).toMatch(/^200:/);
});
