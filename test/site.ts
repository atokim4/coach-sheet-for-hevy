/** The built site on this machine: static files with the rules of _headers, the built worker in Cloudflare's own runtime, a stand-in for Hevy. */
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { FakeHevy } from './standin/hevy.ts';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };
function headersFor(rules: string, path: string): Record<string, string> {
  const out: Record<string, string> = {};
  let on = false;
  for (const line of rules.split('\n').filter((l) => l.trim())) {
    if (!/^\s/.test(line)) { on = line.endsWith('*') ? path.startsWith(line.slice(0, -1)) : path === line; continue; }
    const i = line.indexOf(':');
    if (on) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return out;
}

export async function serve(port: number, secrets = true, more: Record<string, string> = {}) {
  const hevy = new FakeHevy();
  let ahead = 0;
  Object.defineProperty(hevy, 'now', { get: () => Date.now() + ahead, set: (v: number) => { ahead = v - Date.now(); } });
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: readFileSync('dist/_worker.js', 'utf8'), compatibilityDate: '2026-12-01', d1Databases: { DB: 'coach' },
    bindings: secrets ? { CLIENT_ID: 'app', CLIENT_SECRET: hevy.secret, TOKEN_KEY: Buffer.alloc(32, 9).toString('base64'), ...more } : {},
    outboundService: (async (r: Request) => {
      const body = r.method === 'GET' ? undefined : await r.text();
      const form = r.headers.get('content-type')?.includes('urlencoded');
      const a = await hevy.fetch(r.url, { method: r.method, headers: Object.fromEntries(r.headers), body: form ? new URLSearchParams(body) : body });
      return new Response(await a.text() || null, { status: a.status });
    }) as never,
  } as never));
  await mf.ready;
  /** What the person does on Hevy's page: gets the state, returns the query Hevy sends back. */
  const consent = { answer: (_state: string): string => '' };
  const rules = readFileSync('dist/_headers', 'utf8');
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, `http://localhost:${port}`);
    if (/^\/(api|oauth)\//.test(url.pathname)) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const r = await mf.dispatchFetch(url.href, { method: req.method, headers: req.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined, redirect: 'manual' } as never);
      const head: Record<string, string | string[]> = Object.fromEntries(r.headers as never);
      const set = (r.headers as unknown as Headers).getSetCookie();
      if (set.length) head['set-cookie'] = set;
      // Hevy's own page is played here; the browser never leaves this machine.
      const to = r.headers.get('location');
      if (to?.startsWith('https://hevy.com/oauth/authorize?')) {
        const q = new URL(to).searchParams;
        if (q.get('client_id') !== 'app') hevy.problems.push('wrong client id');
        head['location'] = `${q.get('redirect_uri')}?${consent.answer(q.get('state')!)}`;
      }
      res.writeHead(r.status, head).end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    const path = normalize(url.pathname).replace(/\/$/, '/index.html');
    const found = [path, `${path}.html`].map((p) => join('dist', p)).find((p) => existsSync(p) && extname(p) && !/_worker|_headers|_routes/.test(p));
    res.writeHead(found ? 200 : 404, { 'content-type': TYPES[extname(found ?? '.html')] ?? 'application/octet-stream', ...headersFor(rules, url.pathname) }).end(readFileSync(found ?? 'dist/404.html'));
  });
  await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));
  return { hevy, mf, consent, url: `http://localhost:${port}`, stop: async () => { server.closeAllConnections(); server.close(); await mf.dispose(); } };
}
