/** Asks for the results the way the page does: look until nothing is new, then every helping. */
export async function results<T = { week: number; day: number; workout: any }>(go: (path: string) => Promise<Response>, plan: string): Promise<{ status: number; finished: T[]; steps: number; body: any }> {
  const all: T[] = [];
  let from = '';
  for (let steps = 1; steps < 100; steps++) {
    const r = await go(`/api/sync?plan=${plan}${from}`), body = await r.json() as any;
    if (!r.ok) return { status: r.status, finished: all, steps, body };
    all.push(...body.finished);
    if (body.again) continue;
    if (body.next === undefined) return { status: r.status, finished: all, steps, body };
    from = `&from=${body.next}`;
  }
  throw new Error('no end');
}
