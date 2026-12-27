/** File + answers + exercise list -> the plan, and what still has to be asked. Pure: run it again after each answer. */
import { cellAt, colName, isBlank, key, LAST_COL, mergeAt, ref, type Book, type Cell, type Grid, type Unit } from './grid.ts';
import { findLayout, MOST_ROWS, splitNameAndScheme, textOf, through, type Col, type Layout, type Segment, type Title } from './layout.ts';
import { matchExercise, tokens, type Template } from './match.ts';
import { WEEK_LABEL, headerText, headerUnit, saysDone, weeksOf, dayOf, type Kind } from './names.ts';
import { clean, likeDate, parseCount, parseLoad, parseLoadList, parseRepList, parseReps, parseRest, parseScheme, type Load, type Reps } from './rx.ts';

export type Answers = Record<string, string>;
export type Question =
  | { id: string; kind: 'unit'; text: string; suggestion: Unit | null }
  | { id: string; kind: 'sheet'; text: string; options: string[] }
  | { id: string; kind: 'column'; text: string; sheet: string; header: string; options: { value: string; label: string }[] }
  | { id: string; kind: 'cell'; text: string; sheet: string; ref: string; role: string; found: string; exercise: string; suggestions: string[] }
  | { id: string; kind: 'exercise'; text: string; name: string; options: { id: string; title: string }[] }
  | { id: string; kind: 'max'; text: string; name: string; suggestion: string | null };

export interface PlanSet { reps: number | null; range: [number, number] | null; seconds: number | null; meters: number | null; open: boolean; kg: number | null }
export interface Did { both?: number; load?: number; reps?: number; sets?: number; rpe?: number }
export interface Slot { row: number; from: number; count: number; did: Did; perSet: { set: number; did: Did }[]; block: number | null;
  /** The unit this row is planned in, and the units single result columns ask for. */
  unit?: Unit; units?: Record<number, Unit>;
  /** Result columns that are part of a merged cell here. */
  lost?: { col: number; what: keyof Did; set: number | null }[] }
export interface PlanExercise {
  sheet: string; name: string; nameRef: string; week: number;
  /** null = left out on purpose; the routine note says so. */
  template: Template | null;
  sets: PlanSet[]; rest: number | null; superset: string | null; note: string;
  sources: Record<string, string>; slots: Slot[];
}
export interface PlanDay { label: string; exercises: PlanExercise[] }
export interface PlanWeek { number: number; days: PlanDay[] }
export interface Block { sheet: string; col: number; headerRow: number; title: string }
export interface Plan { unit: Unit; weeks: PlanWeek[]; blocks: Block[] }
export interface Analysis { plan: Plan | null; questions: Question[]; notices: string[] }

export const LB = 0.45359237;
const COLUMN_CHOICES = [
  { value: 'didLoad', label: 'The weight I used goes here' }, { value: 'didReps', label: 'The reps I did go here' }, { value: 'did', label: 'Weight and reps I did go here' },
  { value: 'didRpe', label: 'My RPE goes here' }, { value: 'load', label: 'Weight the coach wants' }, { value: 'reps', label: 'Reps the coach wants' },
  { value: 'sets', label: 'Sets the coach wants' }, { value: 'rest', label: 'Rest between sets' }, { value: 'rpe', label: 'Effort (RPE or RIR) the coach wants' }, { value: 'percent', label: 'Percent of my max' }, { value: 'notes', label: 'Notes' }, { value: 'ignore', label: 'Leave this column alone' },
];

interface Draft { ex: PlanExercise; dayKey: string; dayLabel: string; loads: (Load | null)[]; seg: Segment; col: number }

export function analyze(book: Book, answers: Answers, catalog: Template[]): Analysis {
  const questions = new Map<string, Question>();
  const notices: string[] = [];
  const ask: Ask = (q, again) => {
    const a = answers[q.id];
    if (a === undefined || again) { if (!questions.has(q.id)) questions.set(q.id, q); return null; }
    return a;
  };
  const done = (plan: Plan | null): Analysis => ({ plan: questions.size ? null : plan, questions: [...questions.values()], notices });

  let found = book.sheets.filter((g) => !g.hidden).map((g) => ({ g, layout: findLayout(g) })).filter((x) => x.layout.segments.length);
  for (const g of book.sheets) if (g.hidden && findLayout(g).segments.length) notices.push(`The hidden sheet "${g.name}" was not read.`);
  if (!found.length) { notices.push('No training table was found in this file.'); return done(null); }
  for (const { g } of found) if (g.maxRow > MOST_ROWS && [...g.cells.values()].filter((c) => c.row > MOST_ROWS).length > 5) notices.push(`${g.name}: only the first ${MOST_ROWS} rows were read.`);
  const named = (x: { g: Grid }) => weeksOf(x.g.name) !== null || dayOf(x.g.name) !== null;
  if (found.length > 1 && !found.every(named)) {
    const options = found.map((x) => x.g.name);
    const a = ask({ id: 'sheet', kind: 'sheet', text: 'Several sheets hold training tables. Which one is your current program?', options });
    if (a === null) return done(null);
    found = found.filter((x) => x.g.name === a);
    if (!found.length) return done(null);
  }

  for (const { g, layout } of found) {
    leaveHidden(g, layout, notices);
    if (layout.segments.some((s) => s.cols.some((c) => c.role && unsolvedBelow(g, s, c.col)))) notices.push(`${g.name}: this file was saved without the results of some formulas. Open it in your spreadsheet program and save it once, then it needs fewer questions.`);
    settleColumns(g, layout, ask);
    if (layout.old) notices.push(`${g.name}: everything from row ${layout.old.row} on ("${layout.old.text}") was not read.`);
  }
  // What a column means decides what its cells mean, so those questions come first.
  if (questions.size) return done(null);

  const drafts: Draft[] = [];
  for (const { g, layout } of found) for (const seg of layout.segments) readSegment(g, layout, seg, ask, drafts, notices, (name) => matchExercise(name, catalog).sure !== null);
  if (!drafts.length) { notices.push('The tables hold no exercises.'); return done(null); }

  for (const { g } of found) {
    const rows = new Map(drafts.filter((d) => d.ex.sheet === g.name).flatMap((d) => d.ex.slots.filter((s) => g.hiddenRows.has(s.row)).map((s) => [s.row, d.ex.name] as const)));
    if (rows.size) notices.push(`${g.name}: ${rows.size === 1 ? 'one hidden row was' : `${rows.size} hidden rows were`} read too: ${[...new Set(rows.values())].slice(0, 4).join(', ')}${new Set(rows.values()).size > 4 ? ' and more' : ''}.`);
  }

  const unit = settleUnit(found, drafts, ask);
  settleExercises(drafts, catalog, ask, notices);
  settleLoads(found, drafts, unit, ask);
  if (questions.size) return done(null);

  const blocks = placeBlocks(found.map((x) => x.g), drafts);
  const weeks = new Map<number, Map<string, PlanDay>>();
  for (const d of drafts) {
    if (!weeks.has(d.ex.week)) weeks.set(d.ex.week, new Map());
    const days = weeks.get(d.ex.week)!;
    if (!days.has(d.dayKey)) days.set(d.dayKey, { label: d.dayLabel || `Day ${days.size + 1}`, exercises: [] });
    days.get(d.dayKey)!.exercises.push(d.ex);
  }
  for (const days of weeks.values()) for (const day of days.values()) {
    const count = new Map<string, number>();
    for (const e of day.exercises) if (e.superset) count.set(e.superset, (count.get(e.superset) ?? 0) + 1);
    for (const e of day.exercises) if (e.superset && count.get(e.superset)! < 2) e.superset = null;
  }
  return done({ unit: unit!, blocks, weeks: [...weeks].sort((a, b) => a[0] - b[0]).map(([number, days]) => ({ number, days: [...days.values()] })) });
}

/** `again`: the answer given before could not be read. */
type Ask = (q: Question, again?: boolean) => string | null;

const unsolvedBelow = (g: Grid, s: Segment, col: number) => { for (let r = s.headerRow + 1; r <= s.endRow; r++) if (cellAt(g, r, col)?.unsolved) return true; return false; };

/** Two columns for the same thing, one of them hidden: the coach means the one that shows. */
function leaveHidden(g: Grid, layout: Layout, notices: string[]): void {
  for (const s of layout.segments) s.cols = s.cols.filter((c) => {
    const twin = c.role && g.hiddenCols.has(c.col) && s.cols.some((o) => o !== c && !g.hiddenCols.has(o.col) && o.role?.kind === c.role!.kind && o.week === c.week && o.set === c.set);
    if (twin) { const n = `${g.name}: the hidden column ${colName(c.col)} ("${c.header}") was not read.`; if (!notices.includes(n)) notices.push(n); }
    return !twin;
  });
}

/** Nothing there, or a formula that came to nothing. */
const saysNothing = (c: Cell | undefined) => isBlank(c) || (c!.formula && !c!.unsolved && c!.text === '' && c!.num === null && !c!.date && c!.seconds === null);

function bodyCells(g: Grid, layout: Layout, cols: Col[]): Cell[] {
  const out: Cell[] = [];
  for (const s of layout.segments) for (const c of s.cols) {
    if (!cols.includes(c)) continue;
    for (let r = s.headerRow + 1; r <= s.endRow; r++) {
      const cell = layout.groupRows.has(r) ? undefined : cellAt(g, r, c.col);
      if (cell && !isBlank(cell)) out.push(cell);
    }
  }
  return out;
}

/** Decides what the unclear columns are for: from their content if that settles it, otherwise by asking once per header. */
function settleColumns(g: Grid, layout: Layout, ask: Ask): void {
  const segs = layout.segments;
  const all = segs.flatMap((s) => s.cols);
  // "Actual kg" with "Actual reps" beside it holds the weight alone, not "100x5".
  const weightAlone = () => {
    for (const s of segs) for (const c of s.cols) {
      if (c.role?.kind === 'did' && c.role.unit && s.cols.some((o) => o.role?.kind === 'didReps' && o.set === c.set && o.week === c.week)) c.role = { ...c.role, kind: 'didLoad' };
    }
  };
  weightAlone();
  // "Set" heads both a count ("4") and a running number (1, 2, 3 under one exercise). The values tell.
  for (const s of segs) for (const c of s.cols) if (c.role?.kind === 'setno' && headerText(c.header) === 'set' && !runs(g, layout, s, c)) c.role = { kind: 'sets' };
  const initialKinds = new Set(all.map((c) => c.role?.kind).filter((k): k is Kind => k !== undefined));
  const has = (...k: Kind[]) => k.some((x) => initialKinds.has(x));
  const didAnything = all.some((c) => c.role && /^did/.test(c.role.kind) && bodyCells(g, layout, [c]).filter((x) => !x.formula).length === 0);
  const planned = all.some((c) => c.set === null && c.role && ['sets', 'reps', 'scheme'].includes(c.role.kind));
  const byHeader = new Map<string, Col[]>();
  // The same word twice in one table ("Weight ... Weight") is two columns with two meanings.
  for (const s of segs) {
    const seen = new Map<string, number>();
    for (const c of s.cols) {
      const own = `${headerText(c.header)}|${c.set}|${c.week}`, n = seen.get(own) ?? 0;
      seen.set(own, n + 1);
      const k = `${headerText(c.header)}${c.set === null ? '' : '|set'}${n ? `|${n + 1}` : ''}`;
      byHeader.set(k, [...(byHeader.get(k) ?? []), c]);
    }
  }

  const rowsFor = (cols: Col[]) => segs.reduce((n, s) => n + s.cols.filter((c) => cols.includes(c)).length * nameRows(g, layout, s), 0);
  for (const [headerKey, cols] of byHeader) {
    const header = headerText(cols[0]!.header);
    const cells = bodyCells(g, layout, cols).filter((c) => !c.total && !SUMMARY.test(c.text));
    const again = /\|([2-9])$/.exec(headerKey)?.[1];
    const set = (kind: Kind, percent = false) => { for (const c of cols) c.role = { ...(c.role ?? {}), kind, ...(percent ? { percent: true } : {}) } as Col['role']; };
    const question = (text: string, values: string[]) => {
      const a = ask({ id: `col:${header}${again ? `#${again}` : ''}${cells.length ? '' : ':empty'}`, kind: 'column', text, sheet: g.name, header: cols[0]!.header, options: COLUMN_CHOICES.filter((o) => values.includes(o.value)) });
      if (a === 'percent') set('load', true); else if (a) set(a as Kind);
    };
    const kind = cols[0]!.role?.kind ?? null;
    const week = cols.some((c) => c.week !== null), perSet = cols.some((c) => c.set !== null);
    const name = `"${cols[0]!.header}"`;

    const asDid = ({ load: 'didLoad', reps: 'didReps', rpe: 'didRpe', scheme: 'did' } as Partial<Record<Kind, Kind>>)[kind as Kind];
    if ((perSet || again) && asDid && !cells.length && planned) set(asDid);
    else if (kind === 'rpe' && !cells.length && didAnything) set('didRpe');
    else if (kind === 'did' && week && !perSet && cells.length && WEEK_LABEL.test(header)) {
      // Decided per family: "Week 1" filled and "Week 2" empty is a running log.
      const schemes = cells.filter((c) => parseScheme(c.text)).length;
      if (schemes >= cells.length * 0.6) set('scheme');
      else question(`What do the numbers under ${name} mean?`, ['load', 'reps', 'percent', 'did', 'didLoad', 'didReps', 'ignore']);
    } else if (/^did/.test(kind ?? '') && perSet && cells.length && !planned) {
      if (kind === 'did') set('scheme'); else if (kind === 'didReps') set('reps'); else if (kind === 'didLoad') set('load');
    } else if (kind === 'load' && !cells.length && planned && !has('didLoad', 'did')) {
      question(`The column ${name} is empty. What is it for?`, ['didLoad', 'did', 'ignore']);
    } else if (kind === 'load' && planned && !has('didLoad', 'did') && cells.length < rowsFor(cols) / 4 && !cells.some((c) => c.formula)) {
      question(`The column ${name} is nearly empty. What is it for?`, ['didLoad', 'did', 'load', 'ignore']);
    } else if (kind === 'reps' && !cells.length && !perSet && !has('didReps', 'did') && all.some((c) => !cols.includes(c) && c.role && ['scheme', 'reps', 'setno', 'sets'].includes(c.role.kind) && bodyCells(g, layout, [c]).length)) {
      question(`The column ${name} is empty. What is it for?`, ['didReps', 'did', 'ignore']);
    } else if (kind === 'rpe' && !cells.length && !didAnything && planned) {
      question(`The column ${name} is empty. What is it for?`, ['didRpe', 'ignore']);
    } else if (kind === 'load' && /^(?:target )?intensity$/.test(header) && cells.some((c) => c.num !== null && !c.text.includes('%') && !c.unit)) {
      question(`What are the numbers under ${name}?`, ['load', 'percent', 'rpe']);
    } else if (kind === null && header && cols.some((c) => segs.some((s) => s.cols.includes(c) && c.col > s.exCol))) {
      const rowsHere = rowsFor(cols);
      const numbers = cells.filter((c) => c.num !== null || c.date || c.seconds !== null || parseScheme(c.text) || parseReps(c.text) || typeof (parseLoad(c.text) ?? 'text') !== 'string').length;
      if (!cells.length || (cells.length < rowsHere / 3 && (cells.every((c) => c.num !== null || c.date || /\d/.test(c.text)) || saysDone(header)))) {
        question(`The column ${name} is ${cells.length ? 'nearly ' : ''}empty. Do your results go there?`, ['did', 'didLoad', 'didReps', 'didRpe', 'notes', 'ignore']);
      } else if (numbers > cells.length / 2) {
        question(`What do the numbers under ${name} mean?`, ['load', 'reps', 'percent', 'sets', 'rest', 'rpe', 'notes', 'ignore']);
      }
    }
  }
  weightAlone();
}

/** True when the numbers count up from 1 inside each exercise. */
function runs(g: Grid, layout: Layout, s: Segment, c: Col): boolean {
  let name = '', last = 0;
  for (let r = s.headerRow + 1; r <= s.endRow; r++) {
    const own = textOf(cellAt(g, r, s.exCol)).toLowerCase(), cell = cellAt(g, r, c.col);
    if (isBlank(cell) || cell!.total || layout.titles.some((t) => t.row === r)) continue;
    const n = Number(textOf(cell));
    if (!Number.isInteger(n)) { if (own) name = own; continue; }
    const same = !own || own === name;
    if (n !== 1 && !(same && n === last + 1)) return false;
    if (own) name = own;
    last = n;
  }
  return true;
}

function nameRows(g: Grid, layout: Layout, s: Segment): number {
  let n = 0;
  for (let r = s.headerRow + 1; r <= s.endRow; r++) if (!isBlank(cellAt(g, r, s.exCol)) && !layout.titles.some((t) => t.row === r)) n++;
  return n;
}

function governing(titles: Title[], row: number, col: number, pick: (t: Title) => boolean): Title | null {
  let best: Title | null = null;
  for (const t of titles) {
    if (!pick(t) || t.row > row || t.col > col) continue;
    if (!best || t.row > best.row || (t.row === best.row && t.col > best.col)) best = t;
  }
  return best;
}

/** "Day total", "Average kg" beside a formula. */
const SUMMARY = /\b(?:totals?|sum|average|avg)\b/i;

const SECTION = /^(?:warm-?\s?up|cool-?\s?down|accessor(?:y|ies)(?: work)?|main (?:lifts?|work)|conditioning|finisher|core|superset(?: [a-h\d])?|giant set|circuit|strength|hypertrophy|mobility|activation|assistance(?: work)?|primary|secondary|compound(?:s| lifts?)?|isolation|rest day|off|rest)\b/i;

function readSegment(g: Grid, layout: Layout, seg: Segment, ask: Ask, drafts: Draft[], notices: string[], known: (name: string) => boolean): void {
  const planCols = seg.cols.filter((c) => c.role && ['sets', 'reps', 'scheme', 'load', 'rpe', 'rest', 'setno'].includes(c.role.kind));
  const weekCol = seg.cols.find((c) => c.role?.kind === 'week'), dayCol = seg.cols.find((c) => c.role?.kind === 'day');
  const setno = seg.cols.find((c) => c.role?.kind === 'setno');
  const groups = [...new Set(seg.cols.map((c) => c.week).filter((w): w is number => w !== null))].sort((a, b) => a - b);
  const sheetWeeks = weeksOf(g.name), sheetDay = dayOf(g.name);
  const isTitle = (row: number) => layout.titles.some((t) => t.row === row && t.col >= seg.c1 && t.col <= seg.exCol);

  interface Row { row: number; name: string; weekText: string; dayText: string }
  const starts: { first: Row; rows: number[] }[] = [];
  let weekText = '', dayText = '';
  for (let r = seg.headerRow + 1; r <= seg.endRow; r++) {
    const onlyWeek = layout.titles.some((t) => t.row === r && t.weeks && !t.day && t.col >= seg.c1 && t.col <= seg.exCol);
    if (weekCol) weekText = textOf(cellAt(g, r, weekCol.col)) || weekText;
    if (onlyWeek) dayText = '';
    else if (dayCol) {
      const c = cellAt(g, r, dayCol.col);
      dayText = (c?.date ? `${c.date.year}-${String(c.date.month).padStart(2, '0')}-${String(c.date.day).padStart(2, '0')}` : textOf(c)) || dayText;
    }
    if (isTitle(r) || layout.groupRows.has(r) || layout.maxTables.some((m) => m.labelCol === seg.exCol && r >= m.r1 && r <= m.r2)) continue;
    const name = textOf(cellAt(g, r, seg.exCol));
    const filled = planCols.some((c) => { const x = cellAt(g, r, c.col); return !saysNothing(x) && !x!.total; });
    if (cellAt(g, r, seg.exCol)?.unsolved) {
      if (filled) notices.push(`${g.name}, row ${r}: the exercise name is a formula without a saved result, so the row was not used.`);
      continue;
    }
    if (name) {
      const rest = seg.cols.filter((c) => c.col > seg.exCol).map((c) => cellAt(g, r, c.col)).filter((c) => !isBlank(c));
      if (rest.length && rest.every((c) => c!.total)) continue; // "Sets logged today | =COUNTA(...)"
      if (/^(?:total|totals|volume|total volume|avg|average|sum|tonnage|notes?:|week (?:total|volume))\b/i.test(name)) continue;
      if (!filled && !(seg.combined && splitNameAndScheme(name)) && !planCols.some((c) => { const m = mergeAt(g, r, c.col); return m && m.r1 < r && !isBlank(cellAt(g, m.r1, m.c1)); })) {
        const wide = mergeAt(g, r, seg.exCol);
        if ((wide && wide.c2 > wide.c1) || SECTION.test(name)) continue;
        if (name.length > 45 || /\?$|_{3}|[:.]$/.test(name) || ((/^\d/.test(name) || name.split(/\s+/).length >= 5) && !known(name))) { notices.push(`${g.name}!${ref(r, seg.exCol)} was read as a remark: "${name.slice(0, 60)}"`); continue; }
      }
      const last = starts.at(-1);
      const n = setno && Number(textOf(cellAt(g, r, setno.col)).replace(/\D/g, ''));
      if (setno && last && n && n > 1 && clean(last.first.name).toLowerCase() === name.toLowerCase()) last.rows.push(r);
      else starts.push({ first: { row: r, name, weekText, dayText }, rows: [r] });
    } else if (seg.cols.some((c) => cellAt(g, r, c.col)?.total) || seg.cols.map((c) => cellAt(g, r, c.col)).every((c) => isBlank(c) || c!.total || SUMMARY.test(c!.text))) continue;
    else if (filled && starts.length && starts.at(-1)!.rows.at(-1)! >= r - 1) starts.at(-1)!.rows.push(r);
    else if (filled) notices.push(`${g.name}, row ${r}: there are numbers but no exercise name, so the row was not used.`);
  }

  for (const s of starts) {
    const r = s.first.row;
    const dayTitle = governing(layout.titles, r, seg.exCol, (t) => t.day !== null);
    const weekTitle = governing(layout.titles, r, seg.exCol, (t) => t.weeks !== null);
    const fromCol = weekCol ? weekNumbers(s.first.weekText) : dayCol ? weeksOf(s.first.dayText) : null;
    const weeks = groups.length ? groups : fromCol ?? weekTitle?.weeks ?? sheetWeeks ?? [1];
    const dayLabel = dayCol && s.first.dayText ? (/^\d+$/.test(s.first.dayText) ? `Day ${s.first.dayText}` : s.first.dayText) : dayTitle?.day ?? sheetDay ?? '';
    const dayKey = dayCol && s.first.dayText ? `c:${dayLabel}` : dayTitle ? `t:${g.name}:${dayTitle.row}:${dayTitle.col}` : `s:${sheetDay ? g.name : `${g.name}:${seg.headerRow}:${seg.exCol}`}`;
    weeks.forEach((week, i) => {
      const cols = seg.cols.filter((c) => c.week === null || c.week === week);
      const d = readExercise(g, seg, cols, s.first.name, s.rows, week, ask);
      if (!d) return;
      // One printed block that stands for several weeks has room for one week of results.
      if (i > 0 && !groups.length) for (const slot of d.ex.slots) { slot.did = {}; slot.perSet = []; }
      drafts.push({ ...d, dayKey, dayLabel: dayLabel.slice(0, 80), seg, col: seg.exCol });
    });
  }
}
function weekNumbers(text: string): number[] | null {
  const m = /^(\d{1,2})(?:\s*-\s*(\d{1,2}))?$/.exec(text);
  if (!m) return weeksOf(text);
  const a = Number(m[1]), b = Number(m[2] ?? m[1]);
  return b >= a && b - a < 16 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : null;
}

const canWrite = (g: Grid, row: number, col: number) => { const m = mergeAt(g, row, col); return !m || (m.r1 === row && m.c1 === col); };

function readExercise(g: Grid, seg: Segment, cols: Col[], rawName: string, rows: number[], week: number, ask: Ask): Omit<Draft, 'dayKey' | 'dayLabel' | 'seg' | 'col'> | null {
  let name = rawName, schemeInName: string | null = null;
  if (seg.combined) {
    const parts = splitNameAndScheme(rawName);
    if (parts) { name = parts.name; schemeInName = parts.scheme; }
  }
  const of = (kind: Kind) => cols.filter((c) => c.role?.kind === kind);
  const orderCol = of('order')[0];
  let superset: string | null = null;
  const order = orderCol ? textOf(through(g, rows[0]!, orderCol.col)) : '';
  const prefix = /^([A-H]\d?|\d{1,2})\s*[.):]\s*(?=\S)|^([A-H]\d)\s*[-\s]\s*(?=[A-Za-z])/.exec(name);
  const mark = /^([A-H])\d?[.)]?$/i.exec(order) ? order : prefix?.[1] ?? prefix?.[2] ?? '';
  if (/^[A-H]\d?[.)]?$/i.test(mark)) superset = mark[0]!.toUpperCase();
  if (prefix) name = name.slice(prefix[0].length);

  const notes: string[] = [];
  const sources: Record<string, string> = {};
  const sets: PlanSet[] = [], slots: Slot[] = [];
  const loads: (Load | null)[] = [];
  const nameRef = ref(rows[0]!, seg.exCol);
  let skipped = false;

  /** The cell's text, or the lifter's own wording for it once asked. null = still open. An empty answer means: leave it out. */
  const settle = (row: number, col: number, role: string, found: string, suggestions: string[], reads: (a: string) => boolean): string | null => {
    const text = `What does "${found}" mean for ${name}?`;
    const q: Question = { id: `cell:${g.name}!${ref(row, col)}`, kind: 'cell', text, sheet: g.name, ref: ref(row, col), role, found, exercise: name, suggestions };
    const a = ask(q);
    return a === null || clean(a) === '' || reads(a) ? a : ask({ ...q, text: `"${a}" could not be read here. ${text}` }, true);
  };
  /** What stood there before the spreadsheet program made a date of it: 8-10, 3x5 or 22.5. */
  const dateHint = (c: Cell | undefined, role: 'reps' | 'scheme' | 'load' | 'sets'): string[] => {
    if (!c?.date) return likeDate(textOf(c)) && role !== 'load' ? [clean(c!.text).split(/\s*[/-]\s*/).join(', ')] : [];
    const { day, month } = c.date, low = Math.min(day, month), high = Math.max(day, month);
    if (role === 'sets') return [...new Set([`${low}`, `${high}`])];
    if (role === 'load') return [...new Set([`${day}.${month}`, `${month}.${day}`])];
    if (role === 'scheme') return [...new Set([`${low}x${high}`, `${high}x${low}`])];
    return [low === high ? `${low}` : `${low}-${high}`];
  };
  const readsLoad = (a: string) => parseLoad(a) !== null, readsScheme = (a: string) => parseScheme(a) !== null;
  const shown = (c: Cell | undefined) => (c?.date ? `${c.date.day}/${c.date.month}/${c.date.year}` : textOf(c) || (c?.formula ? '(formula without a result)' : ''));

  const perSetPlan = cols.filter((c) => c.set !== null && c.role && ['reps', 'load', 'scheme'].includes(c.role.kind));
  const oneSetPerRow = rows.length > 1 || of('setno').length > 0;

  for (const row of rows) {
    const from = sets.length;
    const at = (kind: Kind) => { const c = of(kind).filter((x) => x.set === null).find((x) => !saysNothing(through(g, row, x.col))); return c ? { c, cell: through(g, row, c.col)! } : null; };
    const add = (reps: Reps, load: Load | null) => { sets.push({ ...reps, kg: null }); loads.push(load); };
    let open = false;

    const readLoad = (count: number): (Load | null)[] | null => {
      // Next to a percentage, a worked-out weight is the clearer instruction.
      const isPercent = (c: Col) => (c.role as { percent?: boolean }).percent || /%|percent/.test(headerText(c.header));
      const some = of('load').filter((x) => x.set === null).map((c) => ({ c, cell: through(g, row, c.col)! })).filter((x) => !saysNothing(x.cell));
      const usable = some.filter((x) => !x.cell.unsolved);
      const l = usable.find((x) => !isPercent(x.c)) ?? usable[0] ?? some[0];
      const other = usable.find((x) => x !== l);
      if (l && other) notes.push(`${isPercent(other.c) && other.cell.num !== null && other.cell.num <= 1.5 ? `${round(other.cell.num * 100, 1)}%` : shown(other.cell)}${isPercent(other.c) ? ' of max' : ''}`);
      if (!l) return Array(count).fill(null);
      const src = ref(row, l.c.col);
      sources['load'] ??= src;
      let text = shown(l.cell);
      const percent = isPercent(l.c);
      for (let tries = 0; tries < 2; tries++) {
        const bare = l.cell.num !== null && !l.cell.text.includes('%') && !l.cell.date && tries === 0;
        const unclear = tries === 0 && l.cell.num !== null && !l.cell.text.includes('%') && ((percent && l.cell.num > 1.5 && l.cell.num <= 20) || (/\b(?:rpe|rir|effort)\b/.test(headerText(l.c.header)) && l.cell.num >= 5 && l.cell.num <= 10));
        if (bare && percent && !unclear) { const v = l.cell.num!; return Array(count).fill({ kind: 'percent', value: v <= 1.5 ? v * 100 : v }); }
        const list = unclear ? null : parseLoadList(text);
        if (list && list.length === count) return list.map((x) => (percent && x.kind === 'weight' ? { kind: 'percent', value: x.value } : x));
        const one = unclear || list || ((l.cell.date || l.cell.unsolved) && tries === 0) ? null : parseLoad(text);
        if (one === 'text') { notes.push(/^\s*(?:rpe|rir|bw|body)/i.test(text) ? text : `Load: ${text}`); return Array(count).fill(null); }
        if (one) {
          if (one.kind === 'weight') return Array(count).fill(percent && !one.unit ? { kind: 'percent', value: one.value } : { ...one, unit: one.unit ?? l.cell.unit ?? l.c.role?.unit ?? null });
          return Array(count).fill(one.kind === 'none' ? null : one);
        }
        const a = settle(row, l.c.col, 'load', text, l.cell.date ? dateHint(l.cell, 'load') : /\d,\d{3}(?!\d)/.test(text) ? [text.replace(/,(?=\d{3})/g, ''), text.replace(',', '.')] : [], (x) => { const many = parseLoadList(x); return many ? many.length === count : readsLoad(x); });
        if (a === null) return null;
        if (clean(a) === '') { notes.push(`Load: ${text}`); return Array(count).fill(null); }
        text = a;
      }
      return Array(count).fill(null);
    };

    const scheme = schemeInName !== null ? { text: schemeInName, col: seg.exCol, cell: undefined as Cell | undefined } : (() => { const s = at('scheme'); return s ? { text: shown(s.cell), col: s.c.col, cell: s.cell as Cell | undefined } : null; })();
    const repsAt = at('reps'), setsAt = at('sets');

    if (perSetPlan.length && !scheme && !repsAt) {
      const numbers = [...new Set(perSetPlan.map((c) => c.set!))].sort((a, b) => a - b);
      for (const n of numbers) {
        const cell = (kind: Kind) => { const c = perSetPlan.find((x) => x.set === n && x.role!.kind === kind); return c && !isBlank(cellAt(g, row, c.col)) ? { c, cell: cellAt(g, row, c.col)! } : null; };
        const s = cell('scheme'), rp = cell('reps'), ld = cell('load');
        if (!s && !rp && !ld) continue;
        const main = s ?? rp ?? ld!;
        const read = (t: string): { reps: Reps; load: Load | null } | null => {
          const m = /^(.+?)\s*@\s*(.+)$/.exec(clean(t)) ?? /^(.+?)\s*x\s*(\d+(?:\.\d+)?\s*(?:kgs?|lbs?))$/i.exec(clean(t));
          const w = /^(\d+(?:\.\d+)?\s*(?:kgs?|lbs?))\s*x\s*(.+)$/i.exec(clean(t));
          const [rt, lt] = w ? [w[2]!, w[1]!] : m ? [m[1]!, m[2]!] : [t, ''];
          const reps = parseReps(rt), load = parseLoad(lt);
          return reps && load && load !== 'text' ? { reps, load: load.kind === 'none' ? null : load } : null;
        };
        let got = rp || s ? read(shown(main.cell)) : { reps: { reps: null, range: null, seconds: null, meters: null, open: false }, load: null };
        if (main.cell.date) got = null;
        if (!got) {
          const a = settle(row, main.c.col, 'reps', shown(main.cell), dateHint(main.cell, 'reps'), (x) => read(x) !== null);
          if (a === null) { open = true; continue; }
          got = clean(a) ? read(a) : null;
          if (!got) { notes.push(`${main.c.header}: ${shown(main.cell)}`); continue; }
        }
        if (ld && ld.cell !== main.cell || (ld && !rp && !s)) {
          const l = parseLoad(shown(ld!.cell));
          if (l && l !== 'text') got.load = l.kind === 'weight' ? { ...l, unit: l.unit ?? ld!.cell.unit ?? ld!.c.role?.unit ?? null } : l.kind === 'none' ? null : l;
          else if (l === 'text') notes.push(`Set ${n}: ${shown(ld!.cell)}`);
          else { const a = settle(row, ld!.c.col, 'load', shown(ld!.cell), dateHint(ld!.cell, 'load'), readsLoad); if (a === null) { open = true; continue; } const v = parseLoad(a); got.load = v && v !== 'text' && v.kind !== 'none' ? v : null; }
        }
        sources['sets'] ??= ref(row, main.c.col);
        add(got.reps, got.load);
      }
    } else if (scheme) {
      sources['scheme'] ??= ref(row, scheme.col);
      let text = scheme.text, resolved = false;
      for (let tries = 0; tries < 2 && !resolved; tries++) {
        let parsed = scheme.cell?.date && tries === 0 ? null : parseScheme(text);
        if (!parsed && setsAt && !(scheme.cell?.date && tries === 0)) {
          const n = parseCount(textOf(setsAt.cell)), rep = parseReps(text);
          if (n && rep) parsed = { sets: Array.from({ length: n }, () => ({ reps: rep, load: null })) };
        }
        if (parsed) {
          const own = parsed.sets.every((s) => s.load === null) ? readLoad(parsed.sets.length) : [];
          if (own === null) { open = true; break; }
          parsed.sets.forEach((s, i) => add(s.reps, s.load ?? own[i] ?? null));
          if (loses(text)) notes.push(text);
          resolved = true;
          break;
        }
        const a = settle(row, scheme.col, 'scheme', shown(scheme.cell) || text, dateHint(scheme.cell, setsAt ? 'reps' : 'scheme'), (x) => readsScheme(x) || Boolean(setsAt && parseCount(textOf(setsAt.cell)) && parseReps(x)));
        if (a === null) { open = true; break; }
        if (clean(a) === '') { notes.push(text); resolved = true; break; }
        text = a;
      }
      if (!resolved && !open) notes.push(scheme.text);
    } else {
      let count: number | null = null;
      let list: Reps[] | null = null;
      if (oneSetPerRow && !(rows.length === 1 && setsAt)) count = setsAt && !of('setno').length ? parseCount(textOf(setsAt.cell)) ?? null : 1;
      if (oneSetPerRow && count === null && !setsAt) count = 1;
      if (count === null && setsAt) {
        sources['sets'] ??= ref(row, setsAt.c.col);
        count = setsAt.cell.date ? null : parseCount(textOf(setsAt.cell));
        if (count === null) {
          const a = settle(row, setsAt.c.col, 'sets', shown(setsAt.cell), setsAt.cell.date ? dateHint(setsAt.cell, 'sets') : (shown(setsAt.cell).match(/\d+/g) ?? []), (x) => parseCount(x) !== null);
          if (a === null) open = true; else { count = parseCount(a); notes.push(`Sets: ${shown(setsAt.cell)}`); }
        }
      }
      if (repsAt) {
        sources['reps'] ??= ref(row, repsAt.c.col);
        let text = shown(repsAt.cell), got: Reps | null = null;
        for (let tries = 0; tries < 2; tries++) {
          const usable = !(repsAt.cell.date && tries === 0);
          list = usable ? parseRepList(text) : null;
          if (list && (count === null || count === list.length)) { if (count === null && setsAt) break; count = list.length; break; }
          list = null;
          got = usable ? parseReps(text) : null;
          if (got) break;
          // "3x10" typed into the reps column
          const s = usable ? parseScheme(text) : null;
          if (s && (count === null || count === s.sets.length)) { list = s.sets.map((x) => x.reps); count = list.length; break; }
          const a = settle(row, repsAt.c.col, 'reps', shown(repsAt.cell), dateHint(repsAt.cell, 'reps'), (x) => { const many = parseRepList(x) ?? parseScheme(x)?.sets; return Boolean(many && (count === null || many.length === count)) || parseReps(x) !== null; });
          if (a === null) { open = true; break; }
          if (clean(a) === '') { notes.push(`Reps: ${text}`); got = { reps: null, range: null, seconds: null, meters: null, open: false }; break; }
          text = a;
        }
        if (!open && (list || got)) {
          if (count === null && !setsAt) {
            const a = settle(row, repsAt.c.col, 'count', text, [], (x) => readsScheme(x) || parseCount(x) !== null);
            const s = a === null ? null : parseScheme(a);
            if (a === null) open = true;
            else if (s) { list = s.sets.map((x) => x.reps); count = list.length; }
            else count = parseCount(a);
          }
          if (!open && count) {
            const own = readLoad(count);
            if (own === null) open = true;
            else for (let i = 0; i < count; i++) add(list ? list[i]! : got!, own[i] ?? null);
            if (loses(text)) notes.push(`Reps: ${text}`);
          }
        }
      } else if (count !== null && !open) {
        const a = settle(row, seg.exCol, 'scheme', `${count} sets, no reps given`, [], readsScheme);
        if (a === null) open = true;
        else {
          const s = parseScheme(a), own = s ? readLoad(s.sets.length) : [];
          if (s && own) s.sets.forEach((x, i) => add(x.reps, x.load ?? own[i] ?? null));
        }
      } else if (!open && count === null) {
        const a = settle(row, seg.exCol, 'scheme', name, [], readsScheme);
        if (a === null) open = true;
        else {
          const s = parseScheme(a);
          if (s) s.sets.forEach((x) => add(x.reps, x.load)); else skipped = true;
        }
      }
    }
    if (open) continue;

    const rpe = at('rpe');
    if (rpe) {
      const t = textOf(rpe.cell);
      const label = /rir/i.test(rpe.c.header) && !/rpe/i.test(rpe.c.header) ? 'RIR' : 'RPE';
      const day = rpe.cell.date;
      const line = /[a-z]/i.test(t) ? t : day ? `${label} ${Math.max(day.day, day.month) <= 10 ? `${Math.min(day.day, day.month)}-${Math.max(day.day, day.month)}` : shown(rpe.cell)}` : `${label} ${t}`;
      if (line) notes.push(rows.length > 1 && sets.length > from ? `Set ${from + 1}: ${line}` : line);
    }
    const slot: Slot = { row, from, count: sets.length - from, did: {}, perSet: [], block: null };
    for (const c of cols) {
      const target = ({ did: 'both', didLoad: 'load', didReps: 'reps', didSets: 'sets', didRpe: 'rpe' } as Partial<Record<Kind, keyof Did>>)[c.role?.kind as Kind];
      if (!target) continue;
      if (!canWrite(g, row, c.col)) { (slot.lost ??= []).push({ col: c.col, what: target, set: c.set }); continue; }
      const u = g.emptyUnits.get(key(row, c.col)) ?? c.role!.unit ?? headerUnit(c.header);
      if (u) (slot.units ??= {})[c.col] = u;
      if (c.set === null) slot.did[target] ??= c.col;
      else {
        let p = slot.perSet.find((x) => x.set === c.set);
        if (!p) slot.perSet.push((p = { set: c.set, did: {} }));
        p.did[target] ??= c.col;
      }
    }
    const planned = new Set(loads.slice(from).map((l) => (l?.kind === 'weight' ? l.unit : null)).filter((u) => u !== null));
    if (planned.size === 1) slot.unit = [...planned][0]!;
    slots.push(slot);
  }

  const first = rows[0]!;
  let rest: number | null = null;
  const restCol = of('rest').find((c) => !isBlank(through(g, first, c.col)));
  if (restCol) {
    const cell = through(g, first, restCol.col)!;
    rest = cell.seconds ?? (cell.date ? null : parseRest(textOf(cell), restCol.header));
    sources['rest'] = ref(first, restCol.col);
    if (rest === null || /-|to/.test(textOf(cell))) notes.push(`Rest ${shown(cell)}${/[a-z'"]/i.test(textOf(cell)) ? '' : headerText(restCol.header).replace(/^.*\((.*)\).*$/, ' $1').replace(/^rest.*/, '')}`);
  }
  for (const c of cols) {
    const cell = through(g, first, c.col);
    if (isBlank(cell)) continue;
    const t = shown(cell);
    if (c.role?.kind === 'tempo') notes.push(`Tempo ${t}`);
    else if (c.role?.kind === 'notes') {
      notes.push(t);
      sources['notes'] = ref(first, c.col);
      // "use 60 kg" in the notes and no weight anywhere else: a weight, or a remark about one?
      if (sets.length && !loads.some(Boolean) && !of('load').some((x) => !isBlank(through(g, first, x.col))) && /\d\s*(?:kgs?|kilos?|lbs?|pounds)\b/i.test(t)) {
        const a = settle(first, c.col, 'load', t, [/\d+(?:[.,]\d+)?\s*(?:kgs?|kilos?|lbs?|pounds)\b/i.exec(t)![0]], readsLoad);
        const l = a ? parseLoad(a) : null;
        if (l && l !== 'text' && l.kind !== 'none') for (let i = 0; i < loads.length; i++) loads[i] = l;
      }
    }
    else if (c.role?.kind === 'warmup') notes.push(`${c.header}: ${t}`);
    else if (c.role === null && c.col > seg.exCol && !cell!.formula) notes.push(`${c.header}: ${t}`);
  }
  const ex: PlanExercise = { sheet: g.name, name, nameRef, week, template: null, sets, rest, superset, note: [...new Set(notes)].join('. '), sources, slots };
  void skipped;
  return { ex, loads };
}

/** True when the numbers written to Hevy say less than the coach's text did. */
function loses(text: string): boolean {
  const t = clean(text).toLowerCase().replace(/@?\s*\d+(?:[.,]\d+)?\s*(?:%|kgs?\b|lbs?\b)/g, '');
  return /[a-z%@+]/.test(t.replace(/\breps?\b|\bsets?\b|\bof\b|x|\bkgs?\b|\blbs?\b|\bsecs?\b|\d\s*s\b/g, ''));
}

function settleUnit(found: { g: Grid; layout: Layout }[], drafts: Draft[], ask: Ask): Unit | null {
  const seen = new Set<Unit>(), marked = new Set<Unit>();
  let bare = false;
  for (const d of drafts) for (const l of d.loads) if (l?.kind === 'weight') { if (l.unit) marked.add(l.unit); else bare = true; }
  for (const { g, layout } of found) {
    for (const s of layout.segments) for (const c of s.cols) { const u = c.role?.unit ?? headerUnit(c.header); if (u) seen.add(u); }
    for (const c of g.cells.values()) {
      const m = /\b(?:weights?|loads?|units?|numbers)\b[^.]{0,25}\b(kgs?|kilos?|kilograms?|lbs?|pounds)\b/i.exec(c.text);
      if (m) seen.add(/^k/i.test(m[1]!) ? 'kg' : 'lb');
    }
  }
  // A single "20 lb" says nothing about the bare numbers around it.
  if (seen.size || !bare) for (const u of marked) seen.add(u);
  if (seen.size === 1) return [...seen][0]!;
  const a = ask({ id: 'unit', kind: 'unit', text: 'Are the weights in this sheet in kg or lb?', suggestion: null });
  return a === 'kg' || a === 'lb' ? a : null;
}

function settleExercises(drafts: Draft[], catalog: Template[], ask: Ask, notices: string[]): void {
  for (const d of drafts) {
    const norm = clean(d.ex.name).toLowerCase();
    const m = matchExercise(d.ex.name, catalog);
    let t = m.sure;
    // A planned weight on an exercise that cannot hold one: probably its loaded twin is meant.
    if (t && ['bodyweight_reps', 'reps_only', 'duration', 'distance_duration'].includes(t.type) && d.loads.some((l) => l && l.kind !== 'none')) t = null;
    if (!t) {
      const a = ask({ id: `ex:${norm}`, kind: 'exercise', text: `Which exercise in Hevy is "${d.ex.name}"?`, name: d.ex.name, options: m.options.map(({ id, title }) => ({ id, title })) });
      if (a === null || a === 'skip') continue;
      t = catalog.find((x) => x.id === a) ?? null;
      if (!t) { notices.push(`The exercise chosen for "${d.ex.name}" is no longer in your Hevy list.`); continue; }
    }
    d.ex.template = t;
    if (!clean(t.title).toLowerCase().startsWith(norm)) d.ex.note = [`Coach: ${d.ex.name}`, d.ex.note].filter(Boolean).join('. ');
  }
}

function settleLoads(found: { g: Grid; layout: Layout }[], drafts: Draft[], unit: Unit | null, ask: Ask): void {
  const maxes = found.flatMap(({ g, layout }) => findMaxes(g, layout));
  for (const d of drafts) {
    const percents = new Set<number>();
    d.loads.forEach((l, i) => {
      const set = d.ex.sets[i];
      if (!l || !set) return;
      if (l.kind === 'weight') {
        const u = l.unit ?? unit;
        if (u) set.kg = round(u === 'kg' ? l.value : l.value * LB, 4);
      } else if (l.kind === 'percent') {
        percents.add(l.value);
        const words = new Set(tokens(d.ex.name));
        const hint = maxes.find((m) => tokens(m.label).some((w) => words.has(w) && !['press', 'barbell'].includes(w)));
        const a = ask({ id: `max:${clean(d.ex.name).toLowerCase()}`, kind: 'max', text: `The coach writes percentages for ${d.ex.name}. What max should they be taken from?`, name: d.ex.name, suggestion: hint ? `${hint.value}${unit ? ` ${unit}` : ''}` : null });
        const m = a === null ? null : /^(\d+(?:\.\d+)?)\s*(kg|lb)?$/.exec(a.trim());
        const u = (m?.[2] as Unit | undefined) ?? unit;
        if (m && u) {
          const step = u === 'kg' ? 2.5 : 5;
          const raw = Math.round((Number(m[1]) * l.value) / 100 / step + 1e-9) * step;
          set.kg = round(u === 'kg' ? raw : raw * LB, 4);
        }
      }
    });
    if (percents.size) d.ex.note = [d.ex.note, `${[...percents].map((p) => `${round(p, 2)}%`).join(', ')} of max`].filter(Boolean).join('. ');
  }
}
export const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

function findMaxes(g: Grid, layout: Layout): { label: string; value: number }[] {
  const out: { label: string; value: number }[] = [];
  const isMax = (t: string) => /1\s*rm|\bmax(?:es)?\b|\btm\b/i.test(t);
  for (const c of g.cells.values()) {
    if (c.num === null || c.num < 20 || c.num > 1200) continue;
    if (!layout.maxTables.some((m) => m.labelCol === c.col - 1 && c.row > m.r1 && c.row <= m.r2) && layout.segments.some((s) => c.row >= s.headerRow && c.row <= s.endRow && c.col >= s.exCol && c.col <= (s.cols.at(-1)?.col ?? s.c2))) continue;
    const left = textOf(cellAt(g, c.row, c.col - 1));
    let above = '';
    for (let r = c.row - 1; r >= Math.max(1, c.row - 8) && !above; r--) above = cellAt(g, r, c.col)?.num === null ? textOf(cellAt(g, r, c.col)) : '';
    if (left && (isMax(left) || isMax(above))) out.push({ label: left, value: c.num });
    else if (above && isMax(above)) out.push({ label: above, value: c.num });
  }
  return out;
}

/** Rows without a place for results get a new column to the right of everything in the sheet. */
function placeBlocks(grids: Grid[], drafts: Draft[]): Block[] {
  const blocks: Block[] = [];
  for (const g of grids) {
    const mine = drafts.filter((d) => d.ex.sheet === g.name && d.ex.slots.some((s) => !hasPlace(s)));
    const segCols = [...new Set(mine.map((d) => d.col))].sort((a, b) => a - b);
    const weeks = [...new Set(mine.map((d) => d.ex.week))].sort((a, b) => a - b);
    const manyWeeks = new Set(drafts.map((d) => d.ex.week)).size > 1;
    if (!mine.length) continue;
    const from = Math.min(...mine.map((d) => d.seg.headerRow)), to = Math.max(...mine.flatMap((d) => d.ex.slots.map((s) => s.row)));
    // A title merged over the whole sheet, or a stray cell in its last column, leaves no room to the right.
    let base = Math.max(g.maxCol, ...g.merges.filter((m) => m.r2 >= from && m.r1 <= to).map((m) => m.c2)) + 2;
    if (base + weeks.length * segCols.length > LAST_COL) base = Math.max(...mine.map((d) => Math.max(d.col, ...d.seg.cols.map((c) => c.col).filter((c) => c < LAST_COL / 2)))) + 2;
    const keys: string[] = [];
    // Weeks stacked below each other share a column; weeks that share rows get one each.
    const rowsOf = (w: number, c: number) => new Set(mine.filter((d) => d.ex.week === w && d.col === c).flatMap((d) => d.ex.slots.map((s) => s.row)));
    const lanes: { rows: Set<number>; key: string }[] = [];
    for (const w of weeks) for (const c of segCols) {
      const rows = rowsOf(w, c);
      if (!rows.size) continue;
      let lane = lanes.findIndex((l) => [...rows].every((r) => !l.rows.has(r)));
      if (lane < 0) { lanes.push({ rows: new Set(), key: '' }); lane = lanes.length - 1; }
      for (const r of rows) lanes[lane]!.rows.add(r);
      keys.push(`${w}|${c}|${lane}`);
      const headerRows = new Set<number>();
      for (const d of mine.filter((x) => x.ex.week === w && x.col === c)) {
        for (const s of d.ex.slots) if (!hasPlace(s)) s.block = base + lane;
        headerRows.add(d.seg.headerRow);
      }
      for (const headerRow of headerRows) if (headerRow >= 1) blocks.push({ sheet: g.name, col: base + lane, headerRow, title: manyWeeks ? `Done, week ${w}` : 'Done' });
    }
  }
  return blocks;
}
export const hasPlace = (s: Slot) => Object.keys(s.did).length > 0 || s.perSet.some((p) => Object.keys(p.did).length > 0);
export const place = (sheet: string, row: number, col: number) => `${sheet}!${colName(col)}${row}`;
