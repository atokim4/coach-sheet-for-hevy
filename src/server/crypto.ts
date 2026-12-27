const text = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function verifySignature(raw: Uint8Array<ArrayBuffer>, header: string | null, secret: string): Promise<boolean> {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header ?? '');
  if (!m) return false;
  const k = await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', k, Uint8Array.from(m[1]!.match(/../g)!, (h) => parseInt(h, 16)), raw);
}

export const digest = async (s: string) => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(s))));

const aes = (key: string) => crypto.subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['encrypt', 'decrypt']);

/** `owner` is bound in, so a sealed value copied to another row does not open there. */
export async function seal(key: string, value: string, owner: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(owner) }, await aes(key), text.encode(value));
  return `${b64(iv)}.${b64(new Uint8Array(out))}`;
}
export async function unseal(key: string, sealed: string, owner: string): Promise<string> {
  const [iv, body] = sealed.split('.');
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv!), additionalData: text.encode(owner) }, await aes(key), unb64(body!));
  return new TextDecoder().decode(out);
}
