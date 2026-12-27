/** node test/walk-free.ts [folder for pictures] [phone|desktop]: with PICK_USERS on, a workout without our routine goes into the file and out again. */
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { openBook } from '../src/core/book.ts';
import { cellAt } from '../src/core/grid.ts';
import { serve } from './site.ts';

const shots = process.argv[2] ?? '/tmp/coach-walk', phone = process.argv[3] === 'phone';
mkdirSync(shots, { recursive: true });
const site = await serve(phone ? 8796 : 8795, true, { PICK_USERS: '*' }), { hevy } = site, user = hevy.addUser();
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'], executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });
const page = await (await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, acceptDownloads: true })).newPage();
page.setDefaultTimeout(8000);
const problems: string[] = [], axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`page: ${e.message}`));
const is = (what: string, ok: boolean) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${what}`); if (!ok) problems.push(what); };
const press = (name: string | RegExp) => page.getByRole('button', { name }).first().click();
async function look(name: string) {
  await page.waitForTimeout(600);
  await page.locator('.free').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/${phone ? 'phone' : 'desktop'}-free-${name}.png`, fullPage: phone });
  await page.evaluate(axe);
  const bad = await page.evaluate(() => (window as never as { axe: { run(d: Document, o: object): Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } }).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }).then((r) => r.violations.map((v) => `${v.id} ${v.nodes[0]!.target}`)));
  problems.push(...bad.map((b) => `${name}: ${b}`));
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${name}: scrolls sideways`);
}
const actual = async () => {
  const [d] = await Promise.all([page.waitForEvent('download'), press(/^Download/)]);
  return cellAt(openBook(new Uint8Array(readFileSync((await d.path())!)), 'x.xlsx').sheets[0]!, 3, 5)?.text ?? '';
};
try {
  site.consent.answer = (s) => `code=${hevy.code(user)}&state=${s}`;
  await page.goto(site.url);
  await page.locator('input[type=file]').setInputFiles('test/plank-sheet.xlsx');
  await press('Kilograms (kg)'); await press(/^Go on/); await page.getByRole('checkbox').check(); await press('Go to Hevy and connect');
  await page.getByText('Connected as made_up').waitFor();
  await press('Send to Hevy'); await press(/^Write week 1/); await press('Go to results');
  await page.getByRole('heading', { name: 'No finished workouts yet' }).waitFor();
  const plank = [...hevy.users.get(user)!.routines.values()][0] as never as { exercises: { exercise_template_id: string }[] };
  const save = (title: string, id: string) => hevy.save(user, { title, start_time: new Date().toISOString(), exercises: [{ title: id === 'x' ? 'Rowing' : 'Plank', exercise_template_id: id, sets: [{ duration_seconds: 10 }] }] } as never);
  await press(/^Did you train without/); await page.getByText('None of your latest 10').waitFor(); await press('Close'); is('nothing to take in is said', true);
  save('Lunch break', 'x'); save('Living room', plank.exercises[0]!.exercise_template_id);
  await press(/^Did you train without/); await page.getByText('Which workout belongs').waitFor();
  is('no workout and no day is chosen beforehand', (await page.getByRole('radio', { checked: true }).count()) === 0 && (await page.getByRole('combobox').inputValue()) === '');
  await press('Take it in'); is('nothing goes without a choice', await page.getByText('Which workout belongs').isVisible());
  await look('list');
  await page.getByRole('radio', { name: /Living room/ }).check(); await page.getByRole('combobox').selectOption({ label: 'Day 1 - Plank' }); await press('Take it in');
  await page.getByRole('heading', { name: '1 workout, 1 cell filled' }).waitFor(); await look('taken');
  const cell = await actual(); is(`E3 = ${cell}`, cell === '10s');
  // A workout without one planned exercise fills nothing and must not claim that the file is complete.
  await press(/^Take it out/); await page.getByRole('heading', { name: 'No finished workouts yet' }).waitFor();
  await press(/^Did you train without/); await page.getByRole('radio', { name: /Lunch break/ }).check(); await page.getByRole('combobox').selectOption({ label: 'Day 1 - Plank' }); await press('Take it in');
  await page.getByRole('heading', { name: '1 workout, nothing to fill in' }).waitFor(); is('the unplanned exercise is listed', await page.locator('.diffs').getByText('Rowing').isVisible());
  await press(/^Take it out/); await page.getByRole('heading', { name: 'No finished workouts yet' }).waitFor(); is('taken out again', true);
} catch (e) { problems.push((e as Error).message.split('\n').slice(0, 3).join(' | ')); await page.screenshot({ path: `${shots}/fail-free.png` }); }
problems.push(...hevy.problems);
await browser.close(); await site.stop();
console.log(problems.length ? problems.join('\n') : 'no problems');
process.exit(problems.length ? 1 : 0);
