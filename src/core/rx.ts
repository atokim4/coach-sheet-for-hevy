/** Reads what coaches type into set, rep, load and rest cells. Returns null for anything it is not sure about. */
import type { Unit } from './grid.ts';

export interface Reps {
  reps: number | null;
  range: [number, number] | null;
  seconds: number | null;
  meters: number | null;
  /** "5+" or AMRAP: the number, if any, is a floor. */
  open: boolean;
}
export type Load =
  | { kind: 'weight'; value: number; unit: Unit | null }
  | { kind: 'percent'; value: number }
  | { kind: 'none' };
export interface Scheme { sets: { reps: Reps; load: Load | null }[] }

export function clean(text: string): string {
  return text.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[×✕✖]/g, 'x').replace(/[“”″]/g, '"').replace(/[’′]/g, "'").replace(/\s+/g, ' ').trim();
}

const REPS_NONE: Reps = { reps: null, range: null, seconds: null, meters: null, open: false };
const SIDE = String.raw`(?:\s*(?:e/s|p/s|e/l|p/l)|\s*(?:/|per|each|ea\.?|e|p)\s*(?:side|leg|arm|way|s)?\.?)`;

export function parseReps(input: string): Reps | null {
  const t = clean(input).toLowerCase().replace(/^\((.*)\)$/, '$1').replace(/\s*\b(?:repetitions|reps?)\b\.?/g, '').trim();
  if (/^(?:amrap|max(?:imum)?|failure|to failure|as many as possible)$/.test(t)) return { ...REPS_NONE, open: true };
  let m = new RegExp(`^(\\d{1,3})${SIDE}?$`).exec(t) ?? /^(\d{1,3})\s*\/\s*\1$/.exec(t); // 8/8 = eight left, eight right
  if (m) return whole(Number(m[1])) ? { ...REPS_NONE, reps: Number(m[1]) } : null;
  m = /^(\d{1,3})\s*\+$/.exec(t) ?? /^(\d{1,3})\s*\+?\s*\(?amrap\)?$/.exec(t);
  if (m) return { ...REPS_NONE, reps: Number(m[1]), open: true };
  m = new RegExp(`^(\\d{1,3})\\s*(?:-|to)\\s*(\\d{1,3})${SIDE}?$`).exec(t);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a < b && whole(a) && whole(b) ? { ...REPS_NONE, range: [a, b] } : null;
  }
  m = new RegExp(`^(\\d{1,3})\\s*(?:s|secs?|seconds?|"|''|sec\\.?)(?:\\s*(?:hold|on))?${SIDE}?$`).exec(t);
  if (m) return { ...REPS_NONE, seconds: Number(m[1]) };
  m = new RegExp(`^(\\d{1,2}(?:\\.5)?)\\s*(?:min|mins|minutes?)${SIDE}?$`).exec(t);
  if (m) return { ...REPS_NONE, seconds: Number(m[1]) * 60 };
  m = new RegExp(`^(\\d{1,2}):([0-5]\\d)(?:\\s*(?:min|mins|minutes?))?${SIDE}?$`).exec(t);
  if (m) return { ...REPS_NONE, seconds: Number(m[1]) * 60 + Number(m[2]) };
  m = new RegExp(`^(\\d{2,4})\\s*(m|meters?|metres?)${SIDE}?$`).exec(t);
  if (m) return { ...REPS_NONE, meters: Number(m[1]) };
  return null;
}
const whole = (n: number) => n >= 1 && n <= 100;

/** "8/10/24" may be a day in 2024. */
export function likeDate(input: string): boolean {
  const m = /^(\d{1,2})([/-])(\d{1,2})\2(\d{2})$/.exec(clean(input).replace(/\s/g, ''));
  if (!m) return false;
  const [a, b, year] = [Number(m[1]), Number(m[3]), Number(m[4])];
  return year >= 20 && year <= 35 && Math.min(a, b) <= 12 && Math.max(a, b) <= 31;
}

/** "12, 10, 8" or "12/10/8" or "12-10-8": one entry per set. */
export function parseRepList(input: string): Reps[] | null {
  const t = clean(input).toLowerCase().replace(/\s*\breps?\b/g, '');
  const parts = t.includes(',') ? t.split(',') : /^\d+\+?(?:\s*\/\s*\d+\+?)+$/.test(t) ? t.split('/') : /^\d+(?:\s*-\s*\d+){2,}\+?$/.test(t) ? t.split('-') : null;
  if (!parts || parts.length < 2 || parts.length > 12 || likeDate(t)) return null;
  const list = parts.map(parseReps);
  return list.every((r): r is Reps => r !== null) ? list : null;
}

const NUM = String.raw`\d{1,4}(?:[.,]\d{1,3})?`;
const toNum = (s: string) => Number(s.replace(',', '.'));
const unitOf = (s: string | undefined): Unit | null => (!s ? null : /^k/.test(s) ? 'kg' : 'lb');

/** 'text' means: understood as words, not as a number. It is kept in the note and no weight is written. */
export function parseLoad(input: string): Load | 'text' | null {
  const t = clean(input).toLowerCase().replace(/^@\s*/, '');
  if (t === '' || t === '-') return { kind: 'none' };
  if (/\d,\d{3}(?!\d)/.test(t)) return null; // 1,025: a thousand, or one and a bit?
  let m = new RegExp(`^(${NUM})\\s*(kgs?|kilos?|lbs?|pounds|#)?$`).exec(t);
  if (m) return { kind: 'weight', value: toNum(m[1]!), unit: unitOf(m[2]) };
  m = new RegExp(`^(${NUM})\\s*%(?:\\s*(?:of\\s*)?(?:1\\s*rm|tm|max|training max|e1rm))?$`).exec(t);
  if (m) return { kind: 'percent', value: toNum(m[1]!) };
  if (/^(?:bw|body\s?-?weight)$/.test(t)) return 'text';
  if (/^(?:rpe|rir)\s*\d|\d\s*rir$/.test(t)) return 'text';
  // Ranges have no single number to write.
  if (new RegExp(`^${NUM}\\s*(?:%|kgs?|lbs?)?\\s*(?:-|to)\\s*${NUM}\\s*(?:%|kgs?|lbs?)?(?:\\s*(?:1rm|tm))?$`).test(t)) return 'text';
  if (/\b(?:same|again|ditto|repeat|as (?:before|last|above|week)|last (?:week|time|session)|previous)\b|^["']+$/.test(t)) return null; // a weight, but not written here
  if (!/\d/.test(t)) return 'text';
  return null;
}

/** "100, 105, 110": one load per set. */
export function parseLoadList(input: string): Load[] | null {
  const t = clean(input);
  const parts = /[/;]/.test(t) ? t.split(/[/;]/) : /,\s/.test(t) || (t.match(/,/g)?.length ?? 0) > 1 ? t.split(',') : null;
  if (!parts || parts.length < 2) return null;
  const list = parts.map((p) => parseLoad(p));
  if (!list.every((l): l is Load => l !== null && l !== 'text' && l.kind !== 'none')) return null;
  const unit = list.map((l) => (l.kind === 'weight' ? l.unit : null)).findLast((u) => u);
  const percent = list.at(-1)!.kind === 'percent';
  return list.map((l) => (l.kind === 'weight' ? (percent ? { kind: 'percent', value: l.value } : { ...l, unit: l.unit ?? unit ?? null }) : l));
}

export function parseCount(input: string): number | null {
  const m = /^(\d{1,2})(?:\s*(?:x|sets?))?$/.exec(clean(input).toLowerCase());
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 20 ? n : null;
}

/** Seconds. A range keeps its shorter end; the full text goes into the note. */
export function parseRest(input: string, header: string): number | null {
  const t = clean(input).toLowerCase().replace(/\brest\b|:$/g, '').replace(/(\d),(\d)/g, '$1.$2').trim();
  let m = /^(\d{1,2}):([0-5]\d)(?:\s*(?:min|mins|minutes?))?$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(\d+(?:\.\d+)?)(?:\s*(?:-|to)\s*\d+(?:\.\d+)?)?\s*(s|secs?|seconds?|"|''|m|mins?|minutes?|')?\.?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? (/sec/i.test(header) ? 's' : /min/i.test(header) ? 'm' : n >= 20 ? 's' : n <= 10 ? 'm' : null);
  if (!unit) return null;
  const s = /^(?:s|"|'')/.test(unit) ? n : n * 60;
  return s <= 3600 ? Math.round(s) : null;
}

/** "3x8-10 @ RPE 8", "5 x 5 @ 80%", "1x5, 3x8", "3 sets of 12". */
export function parseScheme(input: string): Scheme | null {
  let t = clean(input).toLowerCase();
  const tail = String.raw`(?=$|[\s,;)])`;
  const drop = (re: RegExp) => { t = t.replace(re, ' ').replace(/\s+/g, ' ').trim(); };
  drop(new RegExp(String.raw`[(,]?\s*@?\s*(?:rpe|rir)\s*\d+(?:\.\d)?(?:\s*-\s*\d+(?:\.\d)?)?\s*\)?${tail}`, 'g'));
  drop(new RegExp(String.raw`[(,]?\s*@?\s*\d(?:\s*-\s*\d)?\s*rir\s*\)?${tail}`, 'g'));
  drop(new RegExp(String.raw`[(,]?\s*(?:@\s*)?tempo\s*[\dx]{3,4}\s*\)?${tail}`, 'g'));
  drop(/[(,;]?\s*(?:rest\s*)?\d+(?:-\d+)?\s*(?:s|sec|min)\s*rest\s*\)?$/);
  drop(/[(,;]?\s*rest\s*\d+(?:-\d+)?\s*(?:s|sec|secs|seconds|min|mins|minutes)\s*\)?$/);
  // "@8" or "@7.5" on its own is an effort score by convention; it carries no weight either way.
  drop(/\s*@\s*(?:[5-9](?:\.5)?|10)\s*$/);
  drop(/[(,]?\s*@?\s*\b(?:bw|body\s?-?weight|easy|light|moderate|heavy|slow|controlled)\b\s*\)?$/);
  // "5/3/1+", "12, 10, 8": three or more numbers can only be one per set.
  const each = parseRepList(t);
  if (each && each.length >= 3) return { sets: each.map((reps) => ({ reps, load: null })) };
  const out: Scheme['sets'] = [], groups: Scheme['sets'][] = [];
  for (const part of splitGroups(t)) {
    const one = parseGroup(part);
    if (!one) return null;
    out.push(...one);
    groups.push(one);
  }
  // "2x10, 1x10+ 120kg" is one weight for all; "3x8, 1x5 100kg" could be either, so it is asked.
  if (groups.length > 1 && groups.at(-1)!.every((s) => s.load) && groups.slice(0, -1).every((g) => g.every((s) => !s.load))) {
    const last = groups.at(-1)![0]!;
    if (out.some((s) => s.reps.reps !== last.reps.reps)) return null;
    for (const s of out) s.load = last.load;
  }
  return out.length && out.length <= 30 ? { sets: out } : null;
}

function splitGroups(t: string): string[] {
  const groups = t.split(/\s*(?:[,;+&]|\bthen\b)\s*(?=\d+\s*(?:x|sets?)\s*(?:of\s*)?\d)/);
  return groups.map((g) => g.trim()).filter(Boolean);
}

function parseGroup(t: string): Scheme['sets'] | null {
  let load: Load | Load[] | null = null;
  const at = /^(.*?)\s*(?:@|\bat\b)\s*(.+)$/.exec(t);
  if (at) {
    const l = parseLoadList(at[2]!) ?? parseLoad(at[2]!);
    if (l === null) return null;
    load = l === 'text' ? null : l;
    // A bare small number after @ would already have been read as effort.
    t = at[1]!;
  }
  const m = /^(\d{1,2})\s*(?:x|sets?\s*(?:x|of)?)\s*(.+)$/.exec(t);
  if (!m) return null;
  const count = parseCount(m[1]!);
  if (!count) return null;
  let rest = m[2]!;
  if (load === null) {
    // "3x5 100kg", "3x5 80%", "3x5x100kg": only with a unit; a bare third number is asked about.
    const l = new RegExp(`^(.+?)\\s*(?:x\\s*|,\\s*|\\s|\\()(${NUM}\\s*(?:kgs?|lbs?|%(?:\\s*(?:1rm|tm))?))\\)?$`).exec(rest);
    if (l) { const v = parseLoad(l[2]!); if (v === null || v === 'text') return null; load = v; rest = l[1]!; }
  }
  const list = parseRepList(rest);
  const fits = list?.length === count;
  const single = fits ? null : parseReps(rest);
  if (!fits && !single) return null;
  if (Array.isArray(load) && load.length !== count) return null;
  return Array.from({ length: count }, (_, i) => ({ reps: fits ? list![i]! : single!, load: Array.isArray(load) ? load[i]! : load }));
}
