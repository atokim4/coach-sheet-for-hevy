/** node test/walk.ts [folder for pictures] [phone|desktop]: the built site in Chrome, from the first page to an empty database. */
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { openBook } from '../src/core/book.ts';
import { cellAt } from '../src/core/grid.ts';
import { serve } from './site.ts';

const shots = process.argv[2] ?? '/tmp/coach-walk', phone = process.argv[3] === 'phone';
mkdirSync(shots, { recursive: true });
const site = await serve(phone ? 8794 : 8793), { hevy } = site;
const user = hevy.addUser();
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'], executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });
const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, acceptDownloads: true });
ctx.setDefaultTimeout(8000);
const page = await ctx.newPage();
const problems: string[] = [];
let expected = /^$/;
page.on('console', (m) => { if (m.type() === 'error' && !expected.test(m.text())) problems.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`page: ${e.message}`));

const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
async function look(name: string, full = false) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shots}/${phone ? 'phone' : 'desktop'}-${name}.png`, fullPage: full });
  await page.evaluate(axe);
  const bad = await page.evaluate(() => (window as never as { axe: { run(d: Document, o: object): Promise<{ violations: { id: string; nodes: { target: string[]; failureSummary: string }[] }[] }> } }).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }).then((r) => r.violations.map((v) => `${v.id} ${v.nodes[0]!.target} ${v.nodes[0]!.failureSummary.slice(0, 160)}`)));
  for (const b of bad) problems.push(`${name}: ${b}`);
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${name}: scrolls sideways`);
}
const is = (what: string, ok: boolean) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${what}`); if (!ok) problems.push(what); };
const step = async (what: string, work: () => Promise<void>) => { try { await work(); is(what, true); } catch (e) { await page.screenshot({ path: `${shots}/fail.png` }); is(`${what}: ${(e as Error).message.split('\n').slice(0, 3).join(' | ')}`, false); throw e; } };
const press = (name: string | RegExp, p: Page = page) => p.getByRole('button', { name }).first().click();
const save = async () => { const [d] = await Promise.all([page.waitForEvent('download'), press(/^Download/)]); return { name: d.suggestedFilename(), bytes: new Uint8Array(readFileSync((await d.path())!)) }; };
const at = (bytes: Uint8Array, sheet: string, row: number, col: number) => { const c = cellAt(openBook(bytes, 'x.xlsx').sheets.find((s) => s.name === sheet)!, row, col); return c?.num ?? c?.text ?? ''; };
const rows = async (table: string) => ((await (await site.mf.getD1Database('DB')).prepare(`SELECT count(*) n FROM ${table}`).first()) as { n: number }).n;
const answerAll = async () => { await press('Kilograms (kg)'); await press('Chest Supported Incline Row (Dumbbell)'); };

try {
  await step('the front page shows a filled sheet', async () => { await page.goto(site.url); await page.locator('.sheet .pen').first().waitFor(); await look('home', true); });
  await step('the demo asks, sends and fills', async () => {
    await press('Walk through the demo');
    await page.getByRole('heading', { name: /kg or lb/ }).waitFor(); await look('question');
    await answerAll();
    await page.getByRole('heading', { name: 'Day 1 - Squat' }).waitFor(); await look('read');
    await press(/^Go on/); await press(/^Write week 1/);
    await press('See the results come back'); await press(/^Train week 1/);
    await page.getByRole('heading', { name: /cells filled/ }).waitFor(); await look('demo-results');
    const f = await save();
    is(`demo file: ${f.name}, H6 = ${at(f.bytes, 'Week 1', 6, 8)}, I6 = ${at(f.bytes, 'Week 1', 6, 9)}`, f.name === 'sample-three-days - filled.xlsx' && at(f.bytes, 'Week 1', 6, 8) === 100 && at(f.bytes, 'Week 1', 6, 9) === '5, 5, 5, 4');
    is('the demo called no server', hevy.calls.length === 0);
    await press('Leave the demo');
  });
  const mine = 'web/public/sample-three-days.xlsx';
  await step('an own file, kept over a reload', async () => {
    await page.locator('input[type=file]').setInputFiles({ name: 'Block 3.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync(mine) });
    await answerAll(); await page.getByRole('heading', { name: 'Day 1 - Squat' }).waitFor();
    await page.reload(); await page.getByRole('heading', { name: 'Day 1 - Squat' }).waitFor();
  });
  const authorize = (answer: (state: string) => string) => { site.consent.answer = answer; };
  const connect = async () => { await page.getByRole('checkbox').check(); await press('Go to Hevy and connect'); };
  await step('says no, says yes, and the state is checked', async () => {
    await press(/^Go on/); await page.getByRole('heading', { name: 'Connect your Hevy' }).waitFor(); await look('connect');
    authorize((s) => `error=access_denied&state=${s}`); await connect(); await page.getByText('You said no').waitFor();
    await press('Send to Hevy');
    authorize(() => `code=${hevy.code(user)}&state=forged`); await connect(); await page.getByText('That sign-in took too long').waitFor();
    is('nothing stored after a forged state', (await rows('account')) === 0);
    await press('Send to Hevy');
    authorize((s) => `code=${hevy.code(user)}&state=${s}`); await connect(); await page.getByText('Connected as made_up').waitFor();
  });
  const r = hevy.users.get(user)!.routines;
  await step('no room: told before anything is written', async () => {
    for (const id of ['a', 'b']) r.set(id, { id, title: `own ${id}`, updated_at: new Date().toISOString() });
    await press('Send to Hevy'); await press(/^Write week 1/); await page.getByText('Your Hevy has 2 routines').waitFor(); await look('no-room');
    is('nothing written', r.size === 2);
    r.delete('a'); await press('Check again'); await page.getByRole('heading', { name: 'Week 1 is in Hevy' }).waitFor();
    is('three routines, own one untouched', r.size === 4 && r.has('b'));
  });
  const routine = (title: string) => [...r.values()].find((x) => x.title === title)! as never as { id: string; notes: string; exercises: { exercise_template_id: string; sets: { weight_kg: number | null; reps: number | null }[] }[] };
  const train = (title: string, reps: number) => { const x = routine(title); return hevy.save(user, { routine_id: x.id, title, start_time: new Date().toISOString(), exercises: x.exercises.map((e) => ({ title: 'x', exercise_template_id: e.exercise_template_id, sets: e.sets.map((s) => ({ type: 'normal', weight_kg: s.weight_kg, reps, distance_meters: null, duration_seconds: null, rpe: 8 })) })) }); };
  const hook = async (id: string, signature?: string) => { const h = hevy.hook(user, id); return (await fetch(`${site.url}/api/hevy-webhook`, { method: 'POST', headers: { 'hevy-signature': signature ?? h.signature }, body: h.raw })).status; };
  let file: Uint8Array;
  await step('two workouts, one webhook lost, one sent twice', async () => {
    const a = train('Day 1 - Squat', 5); train('Day 2 - Bench', 6);
    is('webhook 200, twice, and 401 for a wrong signature', (await hook(a)) === 200 && (await hook(a)) === 200 && (await hook(a, 'sha256=' + '0'.repeat(64))) === 401);
    await press('Go to results'); await page.getByRole('heading', { name: /2 workouts, \d+ cells filled/ }).waitFor(); await look('results');
    file = (await save()).bytes;
    is('squat and bench filled, deadlift empty', at(file, 'Week 1', 6, 8) === 100 && at(file, 'Week 1', 13, 9) === '6, 6, 6, 6' && at(file, 'Week 1', 20, 8) === '');
    is('workouts are not readable in the database', !JSON.stringify((await (await site.mf.getD1Database('DB')).prepare('SELECT body FROM workout').all()).results).includes('weight_kg'));
  });
  await step('week 2 moves the same routines; an edit in Hevy is not overwritten silently', async () => {
    await press('Send to Hevy'); await page.getByRole('group', { name: 'Week', exact: true }).getByRole('button', { name: 'Week 2' }).click();
    const x = r.get(routine('Day 3 - Deadlift').id)!; r.set(x.id, { ...x, title: 'my own title', updated_at: new Date(Date.now() + 1000).toISOString() });
    await press(/^Write week 2/); await page.getByText('Nothing was written yet').waitFor();
    is('week 1 still there', routine('Day 1 - Squat').notes.startsWith('Week 1'));
    await press(/^Replace with week 2/); await page.getByRole('heading', { name: 'Week 2 is in Hevy' }).waitFor();
    is('same four routines, new loads', r.size === 4 && routine('Day 1 - Squat').notes.startsWith('Week 2') && routine('Day 1 - Squat').exercises[0]!.sets[0]!.weight_kg === 105);
  });
  await step('the filled file comes back as a newer version of the same plan', async () => {
    await page.locator('input[type=file]').setInputFiles({ name: 'Block 3 - filled.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(file) });
    await page.getByRole('heading', { name: /same plan/ }).waitFor(); await look('same-plan');
    await press(/^Same plan/);
    await page.getByRole('heading', { name: 'Day 1 - Squat' }).waitFor(); // answers of last time
    train('Day 1 - Squat', 4); await press('Results'); await page.getByRole('heading', { name: /cells filled/ }).waitFor();
    const f = (await save()).bytes;
    is('week 2 filled next to week 1', at(f, 'Week 2', 6, 8) === 105 && at(f, 'Week 1', 6, 8) === 100);
  });
  await step('a new plan takes the routines over', async () => {
    await page.locator('input[type=file]').setInputFiles('web/public/sample-one-day.xlsx');
    await press(/^A new plan/); await press(/^Go on/); await press(/^Write week 1/); await page.getByRole('heading', { name: 'Week 1 is in Hevy' }).waitFor();
    is('still four routines', r.size === 4);
    await press('Go to results'); await page.getByRole('heading', { name: 'No finished workouts yet' }).waitFor();
  });
  await step('other websites can not write', async () => {
    const cookie = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
    const go = (h: Record<string, string>) => fetch(`${site.url}/api/disconnect`, { method: 'POST', headers: { cookie, ...h }, body: '{}' });
    is('403 without and with a foreign origin', (await go({ 'content-type': 'application/json' })).status === 403 && (await go({ 'content-type': 'application/json', origin: 'https://evil.example' })).status === 403);
    is('still connected', (await rows('account')) === 1);
  });
  await step('Hevy ends the connection', async () => {
    expected = /401/;
    hevy.access.clear(); hevy.refresh.clear(); await press('Look for new workouts'); await page.getByRole('heading', { name: 'Hevy ended the connection' }).waitFor(); await look('ended');
    await connect(); await page.getByText('Connected as made_up').waitFor(); expected = /^$/;
    is('one account, not two', (await rows('account')) === 1);
  });
  await step('disconnect empties everything', async () => {
    await press('Disconnect and delete'); await press('Yes, delete'); await page.getByText('Everything we stored about you is deleted').waitFor();
    let left = 0; for (const t of ['account', 'session', 'slot', 'span', 'workout', 'inbox']) left += await rows(t);
    is(`rows left: ${left}`, left === 0);
    await page.reload(); await page.getByRole('heading', { level: 1, name: /real sets/ }).waitFor();
  });
  await step('privacy page', async () => { await page.goto(`${site.url}/privacy`); await page.getByRole('heading', { name: 'Privacy' }).waitFor(); await look('privacy'); });
} catch { /* reported above */ }
// The stand-in counts the deliberate "refresh with a dead token" of the ended connection.
const complaints = hevy.problems.filter((p) => p !== 'a refresh token was used twice');
if (complaints.length) problems.push(...complaints.map((c) => `Hevy: ${c}`));
await browser.close(); await site.stop();
console.log(problems.length ? `\n${problems.length} problems\n${problems.join('\n')}` : '\nno problems');
process.exit(problems.length ? 1 : 0);
