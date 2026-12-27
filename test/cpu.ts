/** CPU time of the built worker in Cloudflare's runtime on this machine, per request. An estimate for the 10 ms limit, not a measurement on Cloudflare: the local database runs in the same process and is counted too. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { serve } from './site.ts';
import { tagOf } from '../src/server/sync.ts';
import { templates } from './standin/hevy.ts';

const site = await serve(8941, true, { PICK_USERS: '*' }), { hevy, mf, consent, url } = site;
const pid = execFileSync('pgrep', ['-P', String(process.pid), 'workerd'], { encoding: 'utf8' }).trim().split('\n')[0]!;
const used = () => { const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' '); return (Number(f[11]) + Number(f[12])) * 10; };
const post = (path: string, body: unknown, cookie: string) => fetch(url + path, { method: 'POST', headers: { origin: url, 'content-type': 'application/json', cookie, 'x-account': me }, body: JSON.stringify(body) });
const jarOf = (r: Response) => r.headers.getSetCookie().filter((c) => !/Max-Age=0/.test(c)).map((c) => c.split(';')[0]).join('; ');
async function signIn(user: string) {
  let state = '';
  consent.answer = (s) => { state = s; return `code=${hevy.code(user)}&state=${s}`; };
  const a = await fetch(`${url}/api/auth/start`, { redirect: 'manual' });
  void state;
  const b = await fetch(a.headers.get('location')!, { redirect: 'manual', headers: { cookie: jarOf(a) } });
  if (!b.headers.get('location')?.endsWith('connected')) throw new Error(`sign-in: ${b.headers.get('location')}`);
  return jarOf(b);
}
let me = '';
const PLAN = 'abcdef123456';
const week = (n: number) => ({ planId: PLAN, week: n, days: [0, 1, 2, 3].map((d) => ({ title: `Day ${d + 1}`, notes: `Week ${n}\n[${tagOf(PLAN, d)}]`, exercises: Array.from({ length: 8 }, (_, i) => ({ exercise_template_id: templates[i]!.id, superset_id: null, rest_seconds: 90, pinned_notes: [{ content: 'RPE 8, slow on the way down' }], sets: Array.from({ length: 5 }, () => ({ type: 'normal', weight_kg: 60 + n, reps: 5, distance_meters: null, duration_seconds: null, rep_range: null })) })) })) });
const settle = () => new Promise((r) => setTimeout(r, 400));
async function measure(name: string, n: number, one: (i: number) => Promise<unknown>) {
  for (let i = 0; i < 5; i++) await one(-1 - i);
  await settle();
  const from = used();
  for (let i = 0; i < n; i++) await one(i);
  await settle();
  console.log(`${name.padEnd(58)} ${((used() - from) / n).toFixed(1)} ms`);
}
const ok = async (r: Response) => { const t = await r.text(); if (!r.ok) throw new Error(`${r.status} ${t.slice(0, 200)}`); return t; };
const fresh = () => { hevy.windows.clear(); };

const user = hevy.addUser(), cookie = await signIn(user);
me = ((await (await fetch(`${url}/api/session`, { headers: { cookie } })).json()) as { me: string }).me;
await measure('nothing: unknown address, no database', 300, () => fetch(`${url}/api/nothing`).then((r) => r.text()));
await measure('session (3 small queries)', 200, () => fetch(`${url}/api/session`, { headers: { cookie } }).then(ok));
await measure('sign-in: start and return together', 100, () => { fresh(); return signIn(user); });
await measure('exercise list (452 templates, 5 pages)', 60, () => { fresh(); return fetch(`${url}/api/templates`, { headers: { cookie } }).then(ok); });
let n = 0;
await measure('send a week: 4 days, 8 exercises, 5 sets', 60, async () => { fresh(); const t = await ok(await post('/api/push-week', week((n++ % 100) + 1), cookie)); if (!t.includes('done')) throw new Error(t); });
const routine = [...hevy.users.get(user)!.routines.keys()][0]!;
const train = () => hevy.save(user, { routine_id: routine, title: 't', start_time: new Date(hevy.now).toISOString(), exercises: Array.from({ length: 8 }, (_, i) => ({ title: templates[i]!.title, exercise_template_id: templates[i]!.id, sets: Array.from({ length: 5 }, () => ({ type: 'normal', weight_kg: 60, reps: 5, distance_meters: null, duration_seconds: null, rpe: 8 })) })) });
const hook = async (id: string) => { const h = hevy.hook(user, id); await ok(await fetch(`${url}/api/hevy-webhook`, { method: 'POST', headers: { 'hevy-signature': h.signature }, body: h.raw })); };
await measure('webhook, fetch and store one workout', 60, async () => { fresh(); await hook(train()); });
await measure('results, first step: look for new workouts', 30, async () => { fresh(); await ok(await post(`/api/sync?plan=${PLAN}`, {}, cookie)); });
await measure('results, second step: one helping of 30', 30, async () => { await ok(await post(`/api/sync?plan=${PLAN}&from=0`, {}, cookie)); });
for (let i = 0; i < 10; i++) hevy.save(user, { routine_id: null, title: 'free', start_time: new Date(hevy.now + i).toISOString(), exercises: hevy.users.get(user)!.workouts.values().next().value!.exercises });
await measure('list of the latest 10 workouts without our routine', 30, async () => { fresh(); await ok(await post(`/api/workouts?plan=${PLAN}`, {}, cookie)); });
const one = hevy.save(user, { routine_id: null, title: 'free', start_time: new Date(hevy.now).toISOString(), exercises: hevy.users.get(user)!.workouts.values().next().value!.exercises });
await measure('take one in and out again (2 requests)', 30, async () => { fresh(); await ok(await post('/api/pick', { workoutId: one, planId: PLAN, week: 1, day: 0 }, cookie)); await ok(await post('/api/unpick', { workoutId: one }, cookie)); });
void mf;
await site.stop();
