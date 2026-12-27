// Takes each `user_id = ?` out of the server's SQL, one at a time, and expects test/isolation.test.ts to notice.
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'filters-'));
  for (const f of ['src', 'test', 'package.json', 'tsconfig.json', 'vitest.config.ts']) cpSync(f, join(dir, f), { recursive: true });
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
  return dir;
};
const passes = (dir) => new Promise((ok) => spawn('node_modules/.bin/vitest', ['run', 'test/isolation.test.ts', '--bail=1'], { cwd: dir, stdio: 'ignore' }).on('close', (code) => ok(code === 0)));
// These rows are picked by a random or sealed value or a moment as well, which no two accounts share.
const twice = /AND began = \?|busy_until = \?'|lease_by = \? *(AND|")|lease_by = \?"|AND tokens = \?/;
const jobs = [], lines = [];
for (const file of ['src/server/hevy.ts', 'src/server/sync.ts', 'src/server/app.ts']) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/(?:\w\.)?user_id = (?:\?\d?|w\.user_id)/g)) jobs.push({ file, text, at: m.index, was: m[0], n: jobs.length });
}
let missed = 0;
// Three copies side by side; each takes the next filter.
await Promise.all([1, 2, 3].map(async () => {
  const dir = copy();
  if (!(await passes(dir))) throw new Error('the tests must pass before anything is taken out');
  for (let j; (j = jobs.shift()); ) {
    writeFileSync(join(dir, j.file), `${j.text.slice(0, j.at)}(${j.was} OR 1)${j.text.slice(j.at + j.was.length)}`);
    const seen = !(await passes(dir));
    writeFileSync(join(dir, j.file), j.text);
    const line = j.text.slice(0, j.at).split('\n').length, sql = j.text.split('\n')[line - 1].trim(), spare = !seen && twice.test(sql);
    if (!seen && !spare) missed++;
    lines[j.n] = `${seen ? 'noticed' : spare ? 'spare  ' : 'MISSED '} ${j.file}:${line} ${sql.slice(0, 110)}`;
  }
  rmSync(dir, { recursive: true });
}));
console.log(lines.join('\n'));
console.log(missed ? `${missed} missed` : 'every filter is noticed or doubled by a second key');
process.exit(missed ? 1 : 0);
