/** The lifter's file and answers, kept in this browser only. */
import type { Answers } from '../../src/core/plan.ts';

export interface Work { id: string; name: string; bytes: Uint8Array; answers: Answers; sample: boolean; /** Said to be a new plan although Hevy holds an older one. */ fresh: boolean }

function open(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open('coach-sheet', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((ok, no) => {
      const t = db.transaction('kv', mode), r = work(t.objectStore('kv'));
      t.oncomplete = () => ok(r.result as T);
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally { db.close(); }
}
export const load = <T>(key: string) => run<T | undefined>('readonly', (s) => s.get(key));
export const save = (key: string, value: unknown) => run<void>('readwrite', (s) => (value === null ? s.delete(key) : s.put(value, key)));
export const wipe = () => run<void>('readwrite', (s) => s.clear());

/** Short and without meaning; it ends up in the routine's note in Hevy. */
export const newId = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
