/** Finds the training tables in a sheet: header rows, side-by-side blocks, week columns, day titles. */
import { cellAt, isBlank, mergeAt, type Cell, type Grid } from './grid.ts';
import { dayOf, DID_OF, groupSide, headerText, roleOf, weeksOf, type Kind, type Role } from './names.ts';
import { clean, parseReps, parseScheme } from './rx.ts';

export interface Col { col: number; role: Role | null; header: string; week: number | null; set: number | null }
export interface Segment { sheet: string; headerRow: number; exCol: number; c1: number; c2: number; endRow: number; cols: Col[]; combined: boolean }
export interface Title { row: number; col: number; weeks: number[] | null; day: string | null; text: string }
export interface MaxTable { r1: number; r2: number; labelCol: number }
export interface Layout { segments: Segment[]; titles: Title[]; groupRows: Set<number>; maxTables: MaxTable[]; old: { row: number; text: string } | null }

const COUNTS: Kind[] = ['sets', 'reps', 'scheme', 'setno'];
const CORE: Kind[] = [...COUNTS, 'load', 'rpe', 'rest', 'did', 'didLoad', 'didReps', 'didSets', 'didRpe'];

export const textOf = (c: Cell | undefined): string => {
  if (!c) return '';
  if (c.text) return clean(c.text);
  if (c.seconds !== null) return `${Math.floor(c.seconds / 60)}:${String(c.seconds % 60).padStart(2, '0')}`;
  return '';
};

/** A cell's content, looking through merged areas to their first cell. */
export function through(g: Grid, row: number, col: number): Cell | undefined {
  const own = cellAt(g, row, col);
  if (own) return own;
  const m = mergeAt(g, row, col);
  return m ? cellAt(g, m.r1, m.c1) : undefined;
}

/** Nobody writes a program this long; behind it comes other data, and searching that takes minutes. */
export const MOST_ROWS = 5000;
const known = new WeakMap<Grid, Layout>();
/** The caller may change what it gets, so everyone gets a copy. */
export function findLayout(g: Grid): Layout {
  let l = known.get(g);
  if (!l) {
    const short = g.maxRow <= MOST_ROWS ? g : { ...g, cells: new Map([...g.cells].filter(([, c]) => c.row <= MOST_ROWS)), maxRow: MOST_ROWS };
    known.set(g, (l = search(short)));
  }
  return structuredClone(l);
}

function search(g: Grid): Layout {
  const rows = new Map<number, Cell[]>();
  for (const c of g.cells.values()) rows.set(c.row, [...(rows.get(c.row) ?? []), c]);
  for (const list of rows.values()) list.sort((a, b) => a.col - b.col);

  /** What stands below decides when the header's words are new: "How much", "The work" over cells like 3x8. */
  const overSchemes = (c: Cell) => {
    if (parseScheme(c.text) || parseReps(c.text) || !/[a-z]{2}/i.test(c.text) || roleOf(c.text)) return false;
    const above = cellAt(g, c.row - 1, c.col);
    if (above && (parseScheme(above.text) || /\d\s*x/i.test(clean(above.text)))) return false;
    const lead = [1, 2, 3].find((d) => !isBlank(cellAt(g, c.row + d, c.col))) ?? 1; // a day title or an empty line may come first
    const run = [0, 1, 2, 3].map((d) => cellAt(g, c.row + lead + d, c.col)), stop = run.findIndex((x) => isBlank(x));
    const below = stop < 0 ? run : run.slice(0, stop);
    const like = below.map((x) => /^\d{1,2}\s*(?:-\s*\d\s*)?(?:x|sets?\b)\s*(?:of\s*)?(?:\d|amrap|max)/i.test(clean(x!.text)));
    return like.filter(Boolean).length >= 2 && ((like[0] && like[1]) || like.filter(Boolean).length >= below.length - 1);
  };
  const numbersSets = (row: number) => [1, 2].every((n) => (rows.get(row) ?? []).some((x) => { const r = roleOf(x.text); return r?.loose && r.set === n; }));
  const ownRole = (c: Cell): Role | null => { const r = roleOf(c.text); return r?.loose && !numbersSets(c.row) ? null : r; };
  const schemeWords = new Set<string>();
  const roleAt = (c: Cell): Role | null => ownRole(c) ?? (overSchemes(c) || schemeWords.has(headerText(c.text)) ? { kind: 'scheme' } : null);
  /** "Back squat 5x5 100kg": the sets stand in the name. */
  const namesWithSets = (col: number, row: number) => {
    const below = Array.from({ length: 8 }, (_, i) => cellAt(g, row + 1 + i, col)).filter((x) => !isBlank(x));
    return below.length >= 2 && below.filter((x) => splitNameAndScheme(x!.text)).length >= below.length / 2;
  };
  const rolesIn = (row: number) => (rows.get(row) ?? []).filter((c) => c.num === null && c.text).map((c) => ({ c, role: roleAt(c) })).filter((x) => x.role);
  const looksLikeHeader = (row: number) => {
    const found = rolesIn(row);
    if (!found.length || (rows.get(row) ?? []).filter((c) => c.num !== null).length > 1) return false;
    if (found.some((x) => /^did/.test(x.role!.kind) || ['notes', 'rest'].includes(x.role!.kind)) && (rows.get(row) ?? []).some((c) => !splitNameAndScheme(c.text) && !/^did/.test(roleOf(c.text)?.kind ?? '') && namesWithSets(c.col, row))) return true;
    const kinds = new Set(found.map((x) => x.role!.kind).filter((k) => CORE.includes(k)));
    const grouped = found.some((x) => x.role!.week || x.role!.set);
    const counts = COUNTS.some((k) => kinds.has(k)) || grouped;
    if (found.some((x) => overSchemes(x.c) && Array.from({ length: x.c.col - 1 }, (_, i) => i + 1).some((col) => mostlyWords(g, col, row)))) return true;
    return found.some((x) => x.role!.kind === 'exercise') ? counts : counts && kinds.size >= 2;
  };

  /** "Day 1 | Week 1 | Week 2 | Week 3" or "Bench day | Set 1 | Set 2": the numbered columns are the only clue. */
  const numberedOnly = (row: number) => {
    const found = rolesIn(row).filter((x) => x.role!.week || x.role!.set);
    if (found.length < 2 || rolesIn(row).some((x) => !x.role!.week && !x.role!.set && !/^(?:did|notes|rest|order)/.test(x.role!.kind)) || [1, 2, 3].some((d) => looksLikeHeader(row + d))) return false;
    const first = found[0]!.c.col;
    return Array.from({ length: first - 1 }, (_, i) => first - 1 - i).some((col) => mostlyWords(g, col, row));
  };

  const segments: Segment[] = [];
  const headerCells = new Set<string>();
  const groupCells = new Set<string>();
  const words = (row: number) => (rows.get(row) ?? []).filter((c) => c.num === null && c.text).map((c) => `${c.col}:${clean(c.text).toLowerCase()}`).join('|');
  const sure = [...rows.keys()].filter((r) => looksLikeHeader(r) || numberedOnly(r));
  for (const r of sure) for (const c of rows.get(r)!) if (overSchemes(c)) schemeWords.add(headerText(c.text));
  // The same words again further down head the next table, whatever stands below them.
  const again = new Set(sure.map(words).filter((w) => w.split('|').length >= 3));
  const candidates = [...rows.keys()].filter((r) => sure.includes(r) || again.has(words(r))).sort((a, b) => a - b);
  const hasExercise = (row: number) => rolesIn(row).some((x) => x.role!.kind === 'exercise');
  const headers: { top: number; row: number }[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const r = candidates[i]!;
    const below = candidates.includes(r + 1);
    if (below && hasExercise(r) && !hasExercise(r + 1)) { headers.push({ top: r, row: r + 1 }); i++; }
    else if (below && !hasExercise(r)) continue; // a row of group labels
    else headers.push({ top: r, row: r });
  }
  // "Exercise | Week 1 | Week 2" with a second header line that alone does not look like one.
  for (const h of headers) {
    if (h.top !== h.row) continue;
    const next = rolesIn(h.row + 1);
    const cells = (rows.get(h.row + 1) ?? []).length;
    if (next.length >= 2 && next.length === cells && !hasExercise(h.row + 1) && rolesIn(h.row).some((x) => x.role!.week || x.role!.set || groupSide(x.c.text))) h.row += 1;
  }

  // The upper line of a two-line header names the columns the lower line leaves empty.
  for (const h of headers) {
    if (h.top !== h.row || hasExercise(h.row) || headers.some((o) => o !== h && o.row === h.row - 1)) continue;
    const over = (rows.get(h.row - 1) ?? []).filter((c) => c.text && c.num === null && isBlank(cellAt(g, h.row, c.col)) && !(mergeAt(g, c.row, c.col) && mergeAt(g, c.row, c.col)!.c2 > c.col));
    const joined = over.filter((c) => { const m = mergeAt(g, c.row, c.col); return m && m.r2 >= h.row && m.c1 === m.c2; });
    if (joined.length || (over.length >= 2 && over.some((c) => roleAt(c)))) h.top = h.row - 1;
  }

  for (const h of headers) {
    const cols = new Map<number, Col>();
    const add = (c: Cell) => {
      if (!c.text) return;
      const prior = cols.get(c.col);
      const role = roleAt(c);
      cols.set(c.col, { col: c.col, role: role ?? prior?.role ?? null, header: clean(c.text), week: role?.week ?? null, set: role?.set ?? null });
      headerCells.add(`${c.row},${c.col}`);
    };
    for (const c of rows.get(h.top) ?? []) add(c);
    if (h.row !== h.top) {
      for (const col of [...cols.keys()]) if (!['exercise', 'order', 'notes', 'day', 'week'].includes(cols.get(col)!.role?.kind ?? '') && isBlank(cellAt(g, h.row, col)) === false) cols.delete(col);
      for (const c of rows.get(h.row) ?? []) add(c);
    }
    const ordered = [...cols.values()].sort((a, b) => a.col - b.col);

    let ex = ordered.filter((c) => c.role?.kind === 'exercise').map((c) => c.col);
    if (!ex.length) {
      // "Day 1 | Sets | Reps | Load": the exercise column is headed by the day's title, or by nothing.
      ordered.forEach((c, i) => {
        if (!c.role && namesWithSets(c.col, h.row)) { ex.push(c.col); return; }
        const next = ordered[i + 1];
        if (!c.role && next?.role && (COUNTS.includes(next.role.kind) || next.role.week || next.role.set) && mostlyWords(g, c.col, h.row)) ex.push(c.col);
      });
      if (!ex.length) {
        const first = ordered.find((c) => c.role && CORE.includes(c.role.kind));
        for (let col = (first?.col ?? 1) - 1; col >= 1; col--) if (!cols.get(col)?.role && mostlyWords(g, col, h.row)) { ex = [col]; break; }
      }
    }
    if (!ex.length) continue;

    const starts = ex.map((e, i) => {
      let s = e;
      const floor = i ? ex[i - 1]! : 0;
      while (s - 1 > floor && ['order', 'week', 'day', 'setno'].includes(cols.get(s - 1)?.role?.kind ?? '')) s--;
      return i === 0 ? Math.min(s, ordered[0]!.col) : s;
    });
    ex.forEach((exCol, i) => {
      const c1 = starts[i]!, c2 = i + 1 < ex.length ? starts[i + 1]! - 1 : Math.max(g.maxCol, ordered.at(-1)!.col);
      const mine = ordered.filter((c) => c.col >= c1 && c.col <= c2 && c.col !== exCol).map((c) => ({ ...c }));
      // "Code" over W1D1, W1D2: a day column whatever its header says.
      if (!mine.some((c) => c.role?.kind === 'day')) for (const c of mine) {
        if ((c.role && c.role.kind !== 'order') || c.col > exCol) continue;
        const below = [...g.cells.values()].filter((x) => x.col === c.col && x.row > h.row && x.row <= h.row + 40 && x.text);
        if (below.length && below.filter((x) => dayOf(x.text)).length >= below.length * 0.6) c.role = { kind: 'day' };
      }
      for (const row of [h.top, h.top - 1, h.top - 2]) {
        if (row < 1 || (row !== h.top && headers.some((o) => row >= o.top && row <= o.row))) break;
        const line = rows.get(row) ?? [];
        line.forEach((c, k) => {
          if (row === h.row || !c.text || c.col < c1 || c.col > c2) return;
          const m = mergeAt(g, c.row, c.col);
          const to = m && m.c2 > m.c1 ? m.c2 : (line[k + 1]?.col ?? c2 + 1) - 1;
          if (c.col <= exCol && to >= exCol) return; // covers the whole block: that is a title
          const side = groupSide(c.text), weeks = weeksOf(c.text);
          const set = /^set ?#?(\d{1,2})$/.exec(headerText(c.text));
          if (!side && !weeks && !set) return;
          groupCells.add(`${c.row},${c.col}`);
          for (const col of mine) {
            if (col.col < c.col || col.col > to) continue;
            if (weeks?.length === 1 && col.week === null) col.week = weeks[0]!;
            if (set && col.set === null) col.set = Number(set[1]);
            if (side === 'did' && col.role) {
              const to = DID_OF[col.role.kind];
              if (to) col.role = { ...col.role, kind: to };
            }
          }
        });
      }
      // A1, A2, B in a column without a header, left of the names.
      for (let col = exCol - 1; col >= 1 && !cols.has(col); col--) {
        const marks = [...g.cells.values()].filter((x) => x.col === col && x.row > h.row && x.row <= h.row + 40 && x.text && !dayOf(x.text) && !weeksOf(x.text));
        if (marks.length >= 2 && marks.filter((x) => /^[A-H]\d?[.)]?$/i.test(clean(x.text))).length >= marks.length * 0.6) { mine.unshift({ col, role: { kind: 'order' }, header: '', week: null, set: null }); break; }
      }
      // "WK 1 | LOG | WK 2 | LOG": the unnumbered column belongs to the week on its left, if every week has the same.
      const weekAt = mine.flatMap((c, k) => (c.role?.week ? [k] : []));
      const width = (weekAt[1] ?? 0) - (weekAt[0] ?? 0);
      if (weekAt.length >= 2 && width > 1 && weekAt.every((k, n) => k === weekAt[0]! + n * width)) weekAt.forEach((k) => {
        mine.slice(k + 1, k + width).forEach((c, j) => {
          const sameAsFirst = headerText(c.header) !== '' && headerText(c.header) === headerText(mine[weekAt[0]! + 1 + j]?.header ?? '');
          if (c.week === null && ((c.role && c.role.kind !== 'notes') || sameAsFirst)) c.week = mine[k]!.week;
        });
      });
      const counted = mine.some((c) => c.role && (COUNTS.includes(c.role.kind) || c.week !== null || c.set !== null));
      const combined = !mine.some((c) => c.role && COUNTS.includes(c.role.kind)) && namesWithSets(exCol, h.row);
      if (ex.length > 1 && !counted && !combined) return; // "Lift | 1RM" beside the program
      segments.push({ sheet: g.name, headerRow: h.row, exCol, c1, c2, endRow: g.maxRow, cols: mine, combined });
    });
  }
  for (const s of segments) {
    const next = headers.filter((h) => h.top > s.headerRow && segments.some((o) => o.headerRow === h.row && o.c1 <= s.c2 && o.c2 >= s.c1)).map((h) => h.top);
    if (next.length) s.endRow = Math.min(...next) - 1;
  }
  if (!segments.length) segments.push(...withoutHeaders(g, rows));

  let old: Layout['old'] = null;
  for (const c of g.cells.values()) if (/\b(?:old|previous|finished|last)\s+(?:block|program(?:me)?|cycle|phase|plan)\b|\bdo not use\b|\barchived?\b/i.test(c.text) && c.text.length < 80 && segments.some((s) => s.headerRow < c.row) && segments.some((s) => s.headerRow > c.row) && (!old || c.row < old.row)) old = { row: c.row, text: clean(c.text) };
  if (old) { const end = old.row; segments.splice(0, segments.length, ...segments.filter((s) => s.headerRow < end)); for (const s of segments) s.endRow = Math.min(s.endRow, end - 1); }

  const titles: Title[] = [];
  for (const c of g.cells.values()) {
    if (c.num !== null || !c.text || groupCells.has(`${c.row},${c.col}`)) continue;
    const seg = segments.find((s) => c.row > s.headerRow && c.row <= s.endRow && c.col >= s.c1 && c.col <= s.c2);
    if (seg) {
      if (c.col > seg.exCol) continue;
      const own = seg.cols.find((x) => x.col === c.col)?.role?.kind;
      if ((own === 'week' || own === 'day') && !isBlank(through(g, c.row, seg.exCol)) && (mergeAt(g, c.row, c.col)?.c2 ?? 0) < seg.exCol) continue;
      if (seg.cols.some((x) => x.col !== c.col && x.col > seg.exCol && x.role?.kind !== 'notes' && !isBlank(cellAt(g, c.row, x.col)))) continue;
    } else if (headerCells.has(`${c.row},${c.col}`) && roleOf(c.text)) continue;
    const text = clean(c.text);
    const weeks = weeksOf(text.replace(/\b(?:in|on|from|until|till|after|by|for|of|last|next|every|per)\s+(?:weeks?|wks?)(?:\s*#?\d{1,2})?\b/gi, ''));
    const day = dayOf(text);
    if (weeks || day) titles.push({ row: c.row, col: c.col, weeks, day, text });
  }
  const maxTables: MaxTable[] = [];
  for (const c of g.cells.values()) {
    if (c.num !== null || c.text.length > 40 || c.text.includes('%') || !/\b(?:1\s?-?rm|max(?:es|imum)?|tm)\b/i.test(c.text) || headerCells.has(`${c.row},${c.col}`)) continue;
    let r = c.row + 1;
    while ((cellAt(g, r, c.col)?.num ?? 0) >= 20 && textOf(cellAt(g, r, c.col - 1))) r++;
    if (r > c.row + 1) maxTables.push({ r1: c.row, r2: r - 1, labelCol: c.col - 1 });
  }
  for (const c of g.cells.values()) {
    if (!/^(?:best lifts?|current (?:lifts?|best)|(?:personal )?(?:records?|bests?)|prs?|pbs?|max(?:es)?|max table|strength numbers)$/i.test(clean(c.text))) continue;
    let r = c.row + 1;
    while ((cellAt(g, r, c.col + 1)?.num ?? 0) >= 20 && textOf(cellAt(g, r, c.col))) r++;
    if (r > c.row + 1) maxTables.push({ r1: c.row, r2: r - 1, labelCol: c.col });
  }
  return { segments, titles, maxTables, old, groupRows: new Set([...groupCells].map((k) => Number(k.split(',')[0]))) };
}

function mostlyWords(g: Grid, col: number, headerRow: number): boolean {
  let words = 0, other = 0;
  for (let r = headerRow + 1; r <= Math.min(g.maxRow, headerRow + 12); r++) {
    const c = cellAt(g, r, col);
    if (c) /[a-z]{3}/i.test(c.text) && !parseScheme(c.text) && !parseReps(c.text) ? words++ : other++;
  }
  return words > other;
}

/** Plain lists: "Back Squat | 5x5 @ 80%" or "Back Squat 5x5 @ 80%" without any header row. */
function withoutHeaders(g: Grid, rows: Map<number, Cell[]>): Segment[] {
  const schemeCols = new Map<number, number>(), combinedCols = new Map<number, number>();
  for (const c of g.cells.values()) {
    if (!c.text) continue;
    if (parseScheme(c.text)) schemeCols.set(c.col, (schemeCols.get(c.col) ?? 0) + 1);
    else if (splitNameAndScheme(c.text)) combinedCols.set(c.col, (combinedCols.get(c.col) ?? 0) + 1);
  }
  let top = Infinity;
  for (const r of rows.keys()) top = Math.min(top, r - 1);
  const make = (exCol: number, cols: Col[], combined: boolean, c2: number): Segment => ({ sheet: g.name, headerRow: top, exCol, c1: exCol, c2, endRow: g.maxRow, cols, combined });
  const out: Segment[] = [];
  const good = [...schemeCols].filter(([, n]) => n >= 3).map(([c]) => c).sort((a, b) => a - b);
  for (const col of good) {
    let ex = col - 1;
    while (ex >= 1 && !mostlyWords(g, ex, top)) ex--;
    if (ex >= 1 && !out.some((s) => s.exCol === ex)) out.push(make(ex, [{ col, role: { kind: 'scheme' }, header: '', week: null, set: null }], false, col));
  }
  if (!out.length) for (const [col, n] of [...combinedCols].sort((a, b) => a[0] - b[0])) if (n >= 3) out.push(make(col, [], true, col));
  return out;
}

export function splitNameAndScheme(text: string): { name: string; scheme: string } | null {
  const t = clean(text);
  const m = /^(.*?[a-z)]{2,})\s*[:\-–,]?\s+(\d{1,2}\s*(?:x|sets?\b).*)$/i.exec(t);
  return m && parseScheme(m[2]!) ? { name: m[1]!.trim(), scheme: m[2]! } : null;
}
