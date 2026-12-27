// One worker file next to the static pages: Cloudflare Pages takes the folder as an uploaded zip.
import { writeFileSync } from 'node:fs';
import { build } from 'esbuild';
const out = await build({ entryPoints: ['src/server/worker.ts'], outfile: 'dist/_worker.js', bundle: true, format: 'esm', target: 'es2023', minify: true, loader: { '.sql': 'text' }, legalComments: 'none', metafile: true });
// Everything else is a static file and never starts the worker.
writeFileSync('dist/_routes.json', JSON.stringify({ version: 1, include: ['/api/*', '/oauth/*'], exclude: [] }) + '\n');
if (Object.keys(out.metafile.inputs).some((f) => f.startsWith('test/'))) throw new Error('test code in the build');
console.log(`dist/_worker.js ${Math.round(Object.values(out.metafile.outputs)[0].bytes / 1024)} KB`);
