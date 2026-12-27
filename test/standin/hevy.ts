/** A stand-in for Hevy, written from their public OpenAPI file and documentation pages. Not Hevy itself. */
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Env } from '../../src/server/hevy.ts';
import type { Workout } from '../../src/core/fill.ts';
import type { Template } from '../../src/core/match.ts';
import { localD1 } from './d1.ts';

const here = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const api = here('./openapi.json');
export const templates: Template[] = here('./templates.json');

interface Schema { $ref?: string; type?: string; properties?: Record<string, Schema>; items?: Schema; nullable?: boolean; enum?: unknown[]; required?: string[]; minLength?: number }
export function violations(value: unknown, schema: Schema, at = 'body'): string[] {
  if (schema.$ref) return violations(value, api.components.schemas[schema.$ref.split('/').pop()!], at);
  if (value === null) return schema.nullable ? [] : [`${at}: null not allowed`];
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: ${JSON.stringify(value)} not in list`];
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((v, i) => violations(v, schema.items!, `${at}[${i}]`)) : [`${at}: not a list`];
  if (schema.type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) return [`${at}: not an object`];
    const v = value as Record<string, unknown>, p = schema.properties ?? {};
    return [
      ...Object.keys(v).filter((k) => !(k in p)).map((k) => `${at}.${k}: unknown`),
      ...(schema.required ?? []).filter((k) => !(k in v)).map((k) => `${at}.${k}: missing`),
      ...Object.keys(v).filter((k) => k in p).flatMap((k) => violations(v[k], p[k]!, `${at}.${k}`)),
    ];
  }
  if (schema.type === 'integer') return Number.isInteger(value) ? [] : [`${at}: not a whole number`];
  if (schema.type === 'number') return typeof value === 'number' && Number.isFinite(value) ? [] : [`${at}: not a number`];
  if (schema.type === 'string') return typeof value === 'string' && value.length >= (schema.minLength ?? 0) ? [] : [`${at}: not a text`];
  return [];
}

interface User { id: string; pro: boolean; routines: Map<string, Record<string, unknown> & { id: string; updated_at: string }>; workouts: Map<string, Workout>; events: { at: number; seq: number; kind: 'updated' | 'deleted'; id: string }[] }

export class FakeHevy {
  now = Date.parse('2027-01-04T06:00:00Z');
  secret = 'stand-in-secret';
  users = new Map<string, User>();
  access = new Map<string, { user: string; until: number }>();
  refresh = new Map<string, string>();
  codes = new Map<string, string>();
  windows = new Map<string, { from: number; n: number }>();
  problems: string[] = [];
  calls: string[] = [];
  /** Runs before the answer is given; may throw to play a broken connection. `after` = the work was done, the answer is lost. */
  trouble: ((method: string, path: string, moment: 'before' | 'after') => void | Response) | null = null;
  seq = 0;
  /** Hevy's document lists no `notes` in a routine's answer. True plays a Hevy that sends it all the same. */
  sendsNotes = false;
  private readable<T extends object>(r: T): T { const { notes, ...rest } = r as T & { notes?: unknown }; return this.sendsNotes ? r : (rest as T); }
  /** Routine IDs to hand out first, to play two people with the same one. */
  ids: string[] = [];

  addUser(id = randomUUID(), pro = false): string {
    this.users.set(id, { id, pro, routines: new Map(), workouts: new Map(), events: [] });
    return id;
  }
  code(user: string): string { const c = randomUUID(); this.codes.set(c, user); return c; }

  env(db = localD1()): Env & { DB: ReturnType<typeof localD1> } {
    return {
      DB: db, CLIENT_ID: 'app', CLIENT_SECRET: this.secret, TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'),
      fetch: ((url: string, init?: RequestInit) => this.fetch(String(url), init)) as typeof fetch,
      now: () => this.now, sleep: () => new Promise((r) => setImmediate(r)),
    };
  }

  private json(status: number, body: unknown) { return new Response(body === undefined ? null : JSON.stringify(body), { status }); }
  private over(name: string, max: number, ms: number): boolean {
    const w = this.windows.get(name);
    if (!w || this.now >= w.from + ms) { this.windows.set(name, { from: this.now, n: 1 }); return false; }
    return ++w.n > max;
  }
  private issue(user: string, first: boolean) {
    const a = randomUUID(), r = randomUUID();
    this.access.set(a, { user, until: this.now + 3600_000 });
    this.refresh.set(r, user);
    return this.json(200, { access_token: a, token_type: 'Bearer', expires_in: 3600, refresh_token: r, ...(first ? { user_id: user, username: 'made_up', profile_pic: null } : {}) });
  }

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(url), method = init.method ?? 'GET';
    await new Promise((r) => setImmediate(r));
    this.calls.push(`${method} ${u.pathname}`);
    const early = this.trouble?.(method, u.pathname, 'before');
    if (early) return early;
    const res = u.href.startsWith('https://hevy.com/api/token') ? this.token(init.body as URLSearchParams) : this.answer(method, u, init);
    this.trouble?.(method, u.pathname, 'after');
    return res;
  }

  private token(f: URLSearchParams): Response {
    if (f.get('client_id') !== 'app' || f.get('client_secret') !== this.secret) return this.json(401, { error: 'invalid_client' });
    if (f.get('grant_type') === 'authorization_code') {
      const user = this.codes.get(f.get('code')!);
      this.codes.delete(f.get('code')!);
      return user ? this.issue(user, true) : this.json(400, { error: 'invalid_grant' });
    }
    const user = this.refresh.get(f.get('refresh_token')!);
    if (!user) { this.problems.push('a refresh token was used twice'); return this.json(400, { error: 'invalid_grant' }); }
    this.refresh.delete(f.get('refresh_token')!);
    for (const [k, v] of this.access) if (v.user === user) this.access.delete(k);
    return this.issue(user, false);
  }

  private answer(method: string, u: URL, init: RequestInit): Response {
    if (this.over('ip', 1000, 300_000)) return new Response(null, { status: 429 });
    const token = this.access.get((new Headers(init.headers).get('authorization') ?? '').replace('Bearer ', ''));
    if (!token || token.until <= this.now) return this.json(401, { message: 'Invalid or expired token' }); // seen live on 2026-12-27: `message`, no `error`
    const user = this.users.get(token.user)!;
    const page = Number(u.searchParams.get('page') ?? 1), size = Number(u.searchParams.get('pageSize') ?? 10);
    const paged = (name: string, list: unknown[], max: number) => size > max || page < 1 ? this.json(400, { error: 'Invalid page size' })
      : this.json(200, { page, page_count: Math.max(1, Math.ceil(list.length / size)), [name]: list.slice((page - 1) * size, page * size) });
    const iso = new Date(this.now).toISOString();
    const p = u.pathname;

    if (method === 'GET' && p === '/v1/exercise_templates') return paged('exercise_templates', templates, 100);
    if (method === 'GET' && p === '/v1/routines') return paged('routines', [...user.routines.values()].map((r) => this.readable(r)), 10);
    if (method === 'POST' && p === '/v1/routines') {
      if (this.over(`post:${user.id}`, 40, 300_000)) return new Response(null, { status: 429 });
      const bad = this.check(init.body, 'PostRoutinesRequestBody');
      if (bad) return bad;
      if (!user.pro && user.routines.size >= 4) return this.json(403, { error: 'routine-limit-exceeded', message: 'Free accounts are limited to 4 routines.' });
      const id = this.ids.shift() ?? randomUUID();
      const r = { ...JSON.parse(init.body as string).routine, id, created_at: iso, updated_at: iso };
      user.routines.set(id, r);
      return this.json(201, { routine: this.readable(r) });
    }
    let m = /^\/v1\/routines\/([^/]+)$/.exec(p);
    if (m && method === 'PUT') {
      if (this.over(`put:${user.id}`, 20, 300_000)) return new Response(null, { status: 429 });
      const bad = this.check(init.body, 'PutRoutinesRequestBody');
      if (bad) return bad;
      // Seen live on 2026-12-27: PUT refuses a null range, although the document allows it and POST takes it.
      const sent = JSON.parse(init.body as string).routine as { exercises: { sets: { rep_range?: unknown }[] }[] };
      const nulls = sent.exercises.flatMap((e) => e.sets).filter((x) => x.rep_range === null).length;
      if (nulls) return this.json(400, { error: Array(nulls).fill('Expected object, received null').join('. ') });
      const old = user.routines.get(m[1]!);
      if (!old) return this.json(404, { error: 'not found' });
      const r = { ...old, ...JSON.parse(init.body as string).routine, updated_at: iso };
      user.routines.set(old.id, r);
      return this.json(200, { routine: this.readable(r) });
    }
    // Assumed newest first; the document does not say. The server sorts what it gets.
    if (method === 'GET' && p === '/v1/workouts') return paged('workouts', [...user.workouts.values()].sort((a, b) => b.start_time.localeCompare(a.start_time)), 10);
    if (method === 'GET' && p === '/v1/workouts/events') {
      const since = Date.parse(u.searchParams.get('since') ?? '1970-01-01T00:00:00Z');
      const latest = new Map<string, User['events'][number]>();
      for (const e of user.events) latest.set(e.id, e);
      const list = [...latest.values()].filter((e) => e.at >= since).sort((a, b) => b.at - a.at || b.seq - a.seq)
        .map((e) => (e.kind === 'updated' ? { type: 'updated', workout: user.workouts.get(e.id) } : { type: 'deleted', id: e.id, deleted_at: new Date(e.at).toISOString() }));
      return paged('events', list, 10);
    }
    m = /^\/v1\/workouts\/([^/]+)$/.exec(p);
    if (m && method === 'GET') { const w = user.workouts.get(m[1]!); return w ? this.json(200, w) : new Response('Workout not found', { status: 404 }); } // plain text, seen live
    this.problems.push(`unknown call ${method} ${p}`);
    return this.json(404, { error: 'not found' });
  }
  private check(body: unknown, schema: string): Response | null {
    const bad = violations(JSON.parse(body as string), { $ref: `#/${schema}` });
    this.problems.push(...bad);
    return bad.length ? this.json(400, { error: bad[0] }) : null;
  }

  save(userId: string, w: Omit<Workout, 'updated_at' | 'id'> & { id?: string }): string {
    const user = this.users.get(userId)!, id = w.id ?? randomUUID();
    user.workouts.set(id, { ...w, id, updated_at: new Date(this.now).toISOString() });
    user.events.push({ at: this.now, seq: this.seq++, kind: 'updated', id });
    return id;
  }
  remove(userId: string, id: string): void {
    const user = this.users.get(userId)!;
    user.workouts.delete(id);
    user.events.push({ at: this.now, seq: this.seq++, kind: 'deleted', id });
  }
  hook(userId: string, workoutId: string): { raw: Uint8Array<ArrayBuffer>; signature: string } {
    const raw = new TextEncoder().encode(JSON.stringify({ type: 'workout.created', workoutId, userId }));
    return { raw, signature: 'sha256=' + createHmac('sha256', this.secret).update(raw).digest('hex') };
  }
}
