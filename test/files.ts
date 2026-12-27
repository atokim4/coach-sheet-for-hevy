/** node test/files.ts <folder with sheets> <folder for pictures>: every file through the page, each question answered with its first choice. No file may end in a dead end. */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './site.ts';
const [dir, out] = [process.argv[2]!, process.argv[3]!];
mkdirSync(out, { recursive: true });
const site = await serve(8795);
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'], executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });
let bad = 0;
const seen = new Set<string>();
for (const f of readdirSync(dir).filter((x) => /\.(xlsx|csv)$/.test(x))) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } }), page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const kinds: string[] = [];
  let end = 'too many questions';
  try {
    await page.goto(site.url);
    await page.locator('input[type=file]').setInputFiles(join(dir, f));
    for (let i = 0; i < 80; i++) {
      await page.locator('.ask h2, .steps, .panel h2').first().waitFor();
      if (await page.locator('.steps').count()) { end = `${await page.locator('.days section').count()} days read`; break; }
      if (!(await page.locator('.ask').count())) { end = await page.locator('.panel h2').innerText(); bad++; break; }
      const text = await page.locator('.ask h2').innerText(), kind = /max should/.test(text) ? 'max' : /What does/.test(text) ? 'cell' : /right exercises/.test(text) ? 'names' : /Which exercise/.test(text) ? 'exercise' : /kg or lb/.test(text) ? 'unit' : 'column';
      kinds.push(kind);
      if (!seen.has(kind)) { seen.add(kind); await page.waitForTimeout(500); await page.screenshot({ path: join(out, `ask-${kind}.png`) }); }
      if (kind === 'names') await page.locator('.ask .main').click();
      else if (kind === 'max') { await page.locator('.typed input').fill('140'); await page.locator('.typed button').click(); }
      else if (kind === 'cell' && !(await page.locator('.ask .picks button').count())) await page.locator('.ask .quiet').click();
      else await page.locator('.ask .picks button').first().click();
    }
  } catch (e) { end = (e as Error).message.split('\n')[0]!; bad++; }
  if (errors.length) { bad++; end += ` ERRORS ${errors.join('; ')}`; }
  console.log(`${f}: ${end}; asked ${kinds.join(', ') || 'nothing'}`);
  await ctx.close();
}
writeFileSync(join(out, 'done'), '');
await browser.close(); await site.stop();
process.exit(bad ? 1 : 0);
