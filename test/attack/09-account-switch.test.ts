import { expect, it } from 'vitest';
import { site, week } from './kit.ts';
it('tab opened as Ann, other tab connects Bob: Ann\'s tab does not write into Bob\'s Hevy', async () => {
  const s = site(), bob = s.hevy.addUser(); await s.signIn();
  const shown = await (await s.go('GET', '/api/session')).json() as { me: string };
  await s.signIn(bob);
  s.as(shown.me);
  expect((await s.push(week(1, 3))).status).toBe(409);
  expect(s.hevy.users.get(bob)!.routines.size).toBe(0);
});
it('the replaced session is ended on the server', async () => {
  const s = site(), bob = s.hevy.addUser(); await s.signIn(); const old = s.jar.get('__Host-session')!;
  await s.signIn(bob); const b = s.browser(); b.jar.set('__Host-session', old);
  const r = await (await b.go('GET', '/api/session')).json() as any;
  expect(r.connected).toBe(false);
});
