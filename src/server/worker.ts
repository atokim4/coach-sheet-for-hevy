import { handle } from './app.ts';
import type { Database, Env } from './hevy.ts';
import schema from './schema.sql';

interface Bindings { DB: Database; CLIENT_ID?: string; CLIENT_SECRET?: string; TOKEN_KEY?: string; PICK_USERS?: string; ASSETS: { fetch(r: Request): Promise<Response> } }

const statements = schema.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
let ready: Promise<unknown> | null = null;

export default {
  async fetch(req: Request, b: Bindings, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/api/') && !path.startsWith('/oauth/')) return b.ASSETS.fetch(req);
    if (!b.DB || !b.CLIENT_ID || !b.CLIENT_SECRET || !b.TOKEN_KEY) {
      if (path === '/api/session') return Response.json({ connected: false, closed: true });
      return Response.json({ error: 'closed', message: 'Connecting to Hevy is not switched on yet. The demo works.' }, { status: 503 });
    }
    ready ??= b.DB.batch(statements.map((s) => b.DB.prepare(s))).catch((e) => { ready = null; throw e; });
    try { await ready; } catch { return Response.json({ error: 'storage', message: 'The storage is not answering. Please try again in a minute.' }, { status: 503 }); }
    const env: Env = {
      DB: b.DB, CLIENT_ID: b.CLIENT_ID, CLIENT_SECRET: b.CLIENT_SECRET, TOKEN_KEY: b.TOKEN_KEY, PICK_USERS: b.PICK_USERS,
      fetch: (u, i) => fetch(u, i), now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    return handle(req, env, (p) => ctx.waitUntil(p));
  },
};
