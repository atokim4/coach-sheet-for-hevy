/** Hevy API access for one account: tokens, one refresh at a time, plain errors. */
import { seal, unseal } from './crypto.ts';

export interface Statement { bind(...v: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> }
export interface Database { prepare(sql: string): Statement; batch(list: Statement[]): Promise<unknown> }
export interface Env { DB: Database; CLIENT_ID: string; CLIENT_SECRET: string; TOKEN_KEY: string; /** Hevy user IDs, comma between them, or `*`: who may take in a workout that has no routine of ours. Empty: nobody. */ PICK_USERS?: string; fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void> }

export class HevyError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
export class Reconnect extends Error {}

/** Hevy names a fault in `error`, in `message`, in both, or in plain text (a missing workout). */
async function faultOf(res: Response): Promise<{ code: string; message: string }> {
  const b = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const error = text(b?.error), message = text(b?.message);
  return { code: error || message, message: message || error || `Hevy answered ${res.status}.` };
}

export interface Tokens { access: string; refresh: string }
interface TokenReply { access_token: string; refresh_token: string; expires_in: number; user_id?: string; username?: string }

/** Longer than a token call may take, so two holders never overlap. */
const LEASE = 20_000;
/** A call that hangs longer than this is given up. */
export const CALL = 10_000;
const TOKEN_URL = 'https://hevy.com/api/token';
const API = 'https://api.hevyapp.com';

async function tokenCall(env: Env, fields: Record<string, string>): Promise<Response> {
  return env.fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ ...fields, client_id: env.CLIENT_ID, client_secret: env.CLIENT_SECRET }), signal: AbortSignal.timeout(LEASE - 5000) });
}

export async function connect(env: Env, code: string): Promise<{ userId: string; username: string }> {
  const res = await tokenCall(env, { grant_type: 'authorization_code', code });
  if (!res.ok) throw new HevyError(res.status, 'code', 'Hevy did not accept the sign-in. Please try again.');
  const t = (await res.json()) as TokenReply;
  if (!t.user_id) throw new HevyError(502, 'reply', 'Hevy sent an unexpected answer.');
  const now = env.now();
  await env.DB.prepare(`INSERT INTO account (user_id, tokens, expires_at, events_since, username, seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT(user_id) DO UPDATE SET tokens = ?2, expires_at = ?3, broken = 0, broken_at = 0, lease_until = 0, lease_by = '', username = ?5, seen_at = ?6`)
    .bind(t.user_id, await seal(env.TOKEN_KEY, JSON.stringify({ access: t.access_token, refresh: t.refresh_token }), t.user_id), now + t.expires_in * 1000, new Date(now).toISOString(), t.username ?? '', now).run();
  return { userId: t.user_id, username: t.username ?? '' };
}

interface Row { tokens: string; expires_at: number; broken: number }

/** A refresh token works once, so only the holder of the lease may spend it; the others wait for the saved result. */
async function accessToken(env: Env, userId: string, rejected?: string): Promise<string> {
  const me = crypto.randomUUID();
  for (let i = 0; i < 60; i++) {
    const row = await env.DB.prepare('SELECT tokens, expires_at, broken FROM account WHERE user_id = ?').bind(userId).first<Row>();
    if (!row || row.broken) throw new Reconnect('Please connect Hevy again.');
    const t = JSON.parse(await unseal(env.TOKEN_KEY, row.tokens, userId)) as Tokens;
    if (t.access !== rejected && row.expires_at > env.now() + 60_000) return t.access;

    const got = await env.DB.prepare('UPDATE account SET lease_until = ?, lease_by = ? WHERE user_id = ? AND lease_until < ? AND tokens = ?')
      .bind(env.now() + LEASE, me, userId, env.now(), row.tokens).run();
    if (!got.meta.changes) { await env.sleep(250); continue; }

    let res: Response;
    try {
      res = await tokenCall(env, { grant_type: 'refresh_token', refresh_token: t.refresh });
    } catch (e) {
      // No answer: the token may or may not be spent. Give the lease back; the next try finds out.
      await env.DB.prepare("UPDATE account SET lease_until = 0, lease_by = '' WHERE user_id = ? AND lease_by = ?").bind(userId, me).run();
      throw e;
    }
    if (!res.ok) {
      const { code } = await faultOf(res);
      // Only a refused token ends the connection. A refused app (a wrong or just changed client secret) is our fault and must not cost anybody their data.
      if (res.status !== 400 || /client/i.test(code)) {
        await env.DB.prepare("UPDATE account SET lease_until = 0, lease_by = '' WHERE user_id = ? AND lease_by = ?").bind(userId, me).run();
        console.error('token', res.status, /^[a-z_ ]{1,40}$/i.test(code) ? code : ''); // a code, never a key
        throw new HevyError(res.status, 'token', 'Hevy sign-in is not working right now. Nothing is lost, please try again later.');
      }
      const gone = await env.DB.prepare("UPDATE account SET broken = 1, broken_at = ?, lease_until = 0, lease_by = '' WHERE user_id = ? AND lease_by = ? AND tokens = ?").bind(env.now(), userId, me, row.tokens).run();
      if (!gone.meta.changes) continue; // someone saved newer tokens meanwhile
      throw new Reconnect('Please connect Hevy again.');
    }
    const n = (await res.json()) as TokenReply;
    const sealed = await seal(env.TOKEN_KEY, JSON.stringify({ access: n.access_token, refresh: n.refresh_token }), userId);
    // Saved before use. Compared with the old value, so a fresh sign-in meanwhile is not overwritten.
    await env.DB.prepare("UPDATE account SET tokens = ?, expires_at = ?, broken = 0, lease_until = 0, lease_by = '' WHERE user_id = ? AND tokens = ?")
      .bind(sealed, env.now() + n.expires_in * 1000, userId, row.tokens).run();
  }
  throw new HevyError(503, 'busy', 'Hevy sign-in is busy. Please try again in a moment.');
}

export async function call<T>(env: Env, userId: string, method: string, path: string, body?: unknown): Promise<T> {
  let token = await accessToken(env, userId);
  for (let i = 0; ; i++) {
    const res = await env.fetch(API + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(CALL),
    });
    if (res.ok) return (await res.json()) as T;
    if (res.status === 401 && i === 0) { token = await accessToken(env, userId, token); continue; }
    if (res.status === 401) throw new Reconnect('Please connect Hevy again.');
    if (res.status === 429) throw new HevyError(429, 'limit', 'Hevy asks for a short break. Try again in five minutes.');
    const said = await faultOf(res);
    throw new HevyError(res.status, said.code, said.message);
  }
}
