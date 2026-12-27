import type { Unit } from './grid.ts';
import { clean } from './rx.ts';

export type Kind = 'exercise' | 'order' | 'week' | 'day' | 'setno' | 'sets' | 'reps' | 'scheme' | 'load' | 'rpe' | 'rest' | 'tempo' | 'notes' | 'warmup' | 'ignore'
  | 'did' | 'didLoad' | 'didReps' | 'didSets' | 'didRpe';
export interface Role { kind: Kind; unit?: Unit; set?: number; week?: number; /** "1 kg": a set's column only if the row numbers its sets. */ loose?: boolean }

const PLAIN: [RegExp, Kind][] = [
  [/^(?:exercises?|exercise name|movements?|lifts?|drills?|main lifts?|accessor(?:y|ies)(?: work)?|exercise selection|exercise\/movement)$/, 'exercise'],
  [/^(?:#|no|nr|order|id|code|superset|ss|pair|pairing|letter|seq|sequence|ex #|exercise #|exercise order)$/, 'order'],
  [/^(?:week|wk|week #|week no|week number)$/, 'week'],
  [/^(?:day|weekday|day of (?:the )?week|session|workout|training day|day #|day name|workout day|workout name)$/, 'day'],
  [/^set(?: ?#| no| number| nr)?$/, 'setno'],
  [/^(?:(?:working |work |total |target |planned )?sets|# ?(?:of )?sets|no of sets|number of sets|set count)$/, 'sets'],
  [/^(?:(?:target |planned |goal |prescribed )?(?:reps?|repetitions|rep range|rep target|rep goal|reps?\/time|reps?\/secs?|reps? or time|reps?\/duration|rep scheme)|reps? target|reps? range)$/, 'reps'],
  [/^(?:sets? ?(?:x|\/|&|and|\*) ?reps?(?: ?(?:@|x|\/) ?(?:load|weight|intensity|rpe|%))?|prescription|prescribed|scheme|rep\/set scheme|set\/rep scheme|sets and reps scheme|programming|protocol)$/, 'scheme'],
  [/^(?:(?:target |planned |prescribed |working |goal |suggested )?(?:loads?|weights?|intensity|resistance)|(?:load|weight|intensity) target|%|% ?(?:of )?(?:1rm|tm|max|rm)|percent(?:age)?(?: of 1rm)?|1rm %|intensity %|kgs?|kilos?|lbs?|pounds|weight\/load|load\/weight)$/, 'load'],
  [/^(?:(?:target |goal |planned )?(?:rpe|rir)(?: target)?|effort|rpe\/rir|rir\/rpe)$/, 'rpe'],
  [/^(?:rest(?: period| time| interval| between sets)?|rest\/set|recovery)$/, 'rest'],
  [/^(?:tempo|cadence)$/, 'tempo'],
  [/^(?:notes?|comments?|cues?|coach(?:'?s|ing)? (?:notes?|comments?|cues?)|instructions?|form cues?|details|remarks)$/, 'notes'],
  [/^(?:warm-?\s?ups?(?: sets?)?|ramp-?\s?up sets?)$/, 'warmup'],
  [/^(?:video|link|demo|video link|url|e?1rm|est\.? 1rm|estimated 1rm|volume|tonnage|total volume|total reps|last (?:week|time|session)|previous|muscle(?: group)?|target muscle|equipment|category|type|pattern|substitution(?:s| option \d)?|alternatives?|sub|swap|date|duration|pr)$/, 'ignore'],
];
const DID = /^(?:actual|logged|achieved|completed|performed|your|client|athlete|lifter|used|lifted|my|recorded)\b[\s:]*|[\s:]*\(?\b(?:actual|logged|achieved|completed|performed|used|lifted|done|recorded)\)?$/;
const DID_ALONE = /^(?:actuals?|actual sets? ?(?:x|\/|&) ?reps?|results?|log|logged|performed|what you did|your (?:numbers|log|results?)|athlete log|client log|lifter log|training log|actual (?:results?|performance)|(?:weight|load|kgs?|lbs?) ?x ?reps|weight ?(?:\/|&|and) ?reps)$/;

export const headerText = (text: string) => clean(text).toLowerCase().replace(/[:*?.]+$/g, '').replace(/\s+/g, ' ').trim();

export function headerUnit(text: string): Unit | undefined {
  const t = headerText(text);
  const kg = /\b(?:kgs?|kilos?|kilograms?)\b/.test(t), lb = /\b(?:lbs?|pounds)\b/.test(t);
  return kg === lb ? undefined : kg ? 'kg' : 'lb';
}

function plain(t: string): Kind | null {
  for (const [re, kind] of PLAIN) if (re.test(t)) return kind;
  return null;
}

/** "Week 4", "Wk 4 (deload)": a week's name and nothing about what stands in the column. */
export const WEEK_LABEL = /^(?:week|wk|w) ?#?(\d{1,2})(?:\s*[-:|,/]?\s*\(?(?:deload|easy|light|heavy|test(?:ing)?|peak|recovery|intro|taper|build|max|off|volume|intensity)(?: week)?\)?)?$/;

export function roleOf(text: string): Role | null {
  const full = headerText(text);
  if (!full || full.length > 40) return null;
  const unit = headerUnit(text);
  const bare = full.replace(/\s*[([](?:in )?(?:kgs?|lbs?|kilos?|pounds|sec(?:ond)?s?|min(?:ute)?s?|s|m|%|rpe|rir|hh?:mm|mm:ss)[)\]]\s*/g, ' ').replace(/\s*(?:,|\/|-)?\s*\b(?:in )?(?:kgs?|lbs?)$/, (m, at: number) => (at === 0 ? m : '')).trim();
  const withUnit = (kind: Kind): Role => (unit ? { kind, unit } : { kind });
  const set = /^set ?#?(\d{1,2})$/.exec(bare);
  if (set) return { ...withUnit('did'), set: Number(set[1]) };
  const flipped = /^(weight|load|reps?|rpe|kgs?|lbs?)\s*#?([1-9])$/.exec(full);
  const setSub = /^(?:set|s) ?(\d{1,2})[\s:\-/]*(weight|load|reps?|rpe|kgs?|lbs?)$/.exec(full) ?? /^([1-9])[\s:\-/]*(weight|load|reps?|rpe|kgs?|lbs?)$/.exec(full) ?? (flipped && [full, flipped[2]!, flipped[1]!]);
  if (setSub) return { ...withUnit(/^r(?:ep)/.test(setSub[2]!) ? 'didReps' : setSub[2] === 'rpe' ? 'didRpe' : 'didLoad'), set: Number(setSub[1]), ...(/^s/.test(full) ? {} : { loose: true }) };
  if (/^s[1-9]$/.test(full)) return { kind: 'did', set: Number(full[1]) };
  const label = WEEK_LABEL.exec(full);
  if (label) return { kind: 'did', week: Number(label[1]) };
  const numbered = /^(week|wk|w|set|s) ?#?(\d{1,2})\s*[-:|,/]?\s*(?=\D)(\S.*)$/.exec(full) ?? (() => { const m = /^(.*\S)\s*[-:(,]?\s*\b(week|wk|w|set) ?#?(\d{1,2})\)?$/.exec(full); return m && [m[0], m[2]!, m[3]!, m[1]!.replace(/[\s\-:(,]+$/, '')]; })();
  if (numbered) {
    const [, what, n, other] = numbered as [string, string, string, string];
    const sub = other.replace(/^\((.*)\)$|^\[(.*)\]$/, '$1$2').replace(/^in\s+/, '').trim();
    const side = groupSide(sub), inner: Role | null = side ? { kind: side === 'plan' ? 'scheme' : 'did' } : roleOf(sub);
    if (!inner || inner.week || inner.set || ['exercise', 'week', 'day', 'order', 'setno', 'sets'].includes(inner.kind) && what!.startsWith('s')) return null;
    if (what!.startsWith('w')) return { ...withUnit(inner.kind), ...inner, week: Number(n) };
    return { ...withUnit(inner.kind), ...inner, kind: byWords(sub, unit !== undefined) && !/\b(?:target|goal|plan|planned)\b/.test(sub) ? DID_OF[inner.kind] ?? inner.kind : inner.kind, set: Number(n) };
  }
  if (DID_ALONE.test(bare)) return withUnit('did');
  if (DID.test(bare)) {
    const rest = plain(bare.replace(DID, '').trim());
    if (rest === 'load') return withUnit('didLoad');
    if (rest === 'reps') return withUnit('didReps');
    if (rest === 'sets') return withUnit('didSets');
    if (rest === 'rpe') return withUnit('didRpe');
    if (rest === 'scheme') return withUnit('did');
    if (rest === 'notes' || rest === 'ignore') return { kind: 'ignore' };
  } else {
    const kind = plain(bare) ?? plain(full);
    const exact = kind === 'ignore' ? byWords(full, unit !== undefined) : null; // "Goal kg" is more than "Goal"
    if (kind) return withUnit(exact ?? kind);
  }
  const kind = byWords(full, unit !== undefined);
  return kind ? withUnit(kind) : null; // "Done", "Completed" alone could be a tick box
}

/** The same column once it belongs to the lifter's side. */
export const DID_OF: Partial<Record<Kind, Kind>> = { load: 'didLoad', reps: 'didReps', sets: 'didSets', rpe: 'didRpe', scheme: 'did', notes: 'ignore', rest: 'ignore' };

const list = (s: string) => new Set(s.split(' '));
const PLANNED = list('target targets planned plan prescribed programmed goal suggested coach recommended aim todo');
const DOING = list('actual actually logged achieved completed performed used lifted done did got hit real my your you i recorded result results made moved athlete client lifter');
const FILLER = list('in per of the to for and a x by with number no nr amount how many each total between after');
const UNITS = list('kg kgs kilo kilos kilograms lb lbs pounds s sec secs second seconds min mins minute minutes mm ss');
const METRIC: [Set<string>, string][] = [
  [list('set sets series rounds round'), 'sets'], [list('rep reps repetitions repetition'), 'reps'], [list('load loads weight weights resistance % percent percentage 1rm'), 'load'],
  [list('rpe rir effort'), 'rpe'], [list('rest pause break recovery breather interval'), 'rest'], [list('tempo cadence'), 'tempo'],
  [list('note notes comment comments cue cues remark remarks instruction instructions details why tip tips hint hints technique reminder reminders feedback thoughts coaching info'), 'notes'],
  [list('exercise exercises movement movements move moves lift lifts drill drills'), 'exercise'],
];
export const saysDone = (header: string) => header.split(/[^a-z]+/).some((w) => DOING.has(w));
const TIMED = list('time duration distance');

/** Any wording made only of words we know: "Target kg", "Reps you got", "% / effort". One unknown word and it is left to a question. */
function byWords(full: string, unit: boolean): Kind | null {
  const words = full.replace(/\b(?:per|each|every|between|\/)\s?sets?\b/g, ' ').replace(/%/g, ' % ').replace(/[^a-z0-9% ]+/g, ' ').split(' ').filter(Boolean);
  let plan = false, did = false;
  const found = new Set<string>(), timed = words.some((w) => TIMED.has(w));
  for (const w of words) {
    if (PLANNED.has(w)) plan = true;
    else if (DOING.has(w)) did = true;
    else if (FILLER.has(w) || UNITS.has(w) || TIMED.has(w)) continue;
    else { const m = METRIC.find(([set]) => set.has(w)); if (!m) return null; found.add(m[1]); }
  }
  if (plan && did) return null;
  if (!found.size) return unit && !timed && (plan || did) ? (did ? 'didLoad' : 'load') : null;
  if (unit && found.has('reps') && (plan || did)) found.add('load'); // "Result (kg x reps)"
  if (timed && !found.has('reps') && !found.has('rest')) return null;
  const only = (...k: string[]) => found.size === k.length && k.every((x) => found.has(x));
  if (only('notes') || only('exercise', 'notes')) return did ? 'ignore' : 'notes';
  if (only('exercise')) return did ? null : 'exercise';
  if (only('sets')) return did ? 'didSets' : 'sets';
  if (only('reps')) return did ? 'didReps' : 'reps';
  if (only('load') || only('load', 'rpe')) return did ? 'didLoad' : 'load';
  if (only('rpe')) return did ? 'didRpe' : 'rpe';
  if (only('rest')) return did ? 'ignore' : 'rest';
  if (only('tempo')) return did ? 'ignore' : 'tempo';
  if (only('sets', 'reps') || only('sets', 'reps', 'load')) return did ? 'did' : 'scheme';
  if (only('reps', 'load')) return did ? 'did' : null;
  return null;
}

export function groupSide(text: string): 'plan' | 'did' | null {
  const t = headerText(text);
  if (/^(?:prescribed|prescription|target|targets|plan|planned|programmed|program|coach|goal)$/.test(t)) return 'plan';
  if (/^(?:actuals?|actual (?:results?|performance)|logged|log|results?|performed|completed|athlete|client|lifter|your (?:log|results?|numbers)|what you did|done|recorded|achieved|training log|athlete log|client log)$/.test(t)) return 'did';
  return null;
}

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** "Week 3", "Wk3", "W3D1", "Weeks 1-4". */
export function weeksOf(text: string): number[] | null {
  const t = clean(text).replace(/\b(week|wk)\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i, (_, w, n) => `${w} ${NUMBER_WORDS.indexOf(n.toLowerCase()) + 1}`);
  if (t.length > 80) return null;
  const range = /(?:^|[^a-z])(?:weeks|week|wks|wk)\s*#?(\d{1,2})\s*(?:-|to|&|and)\s*(?:week\s*)?(\d{1,2})\b(?!\s*(?:x|sets|days))/i.exec(t);
  if (range) {
    const a = Number(range[1]), b = Number(range[2]);
    if (a < b && b - a < 16) return Array.from({ length: b - a + 1 }, (_, i) => a + i);
  }
  const one = /(?:^|[\s(|,:\-/])(?:week|wk)\s*\.?#?(\d{1,2})\b/i.exec(t) ?? /^W(\d{1,2})(?=\s*[-/|:]?\s*D\d|\s|$|:)/i.exec(t);
  const n = one ? Number(one[1]) : 0;
  return n >= 1 && n <= 53 ? [n] : null;
}

const WEEKDAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?';
const CORE_SPLIT = '(?:push|pull|legs|upper|lower|full[ -]?body)';
const SPLIT = String.raw`(?:push|pull|legs?|upper|lower|full[ -]?body|squat|bench|deadlift|press|torso|limbs|arms|chest|back|shoulders|glutes?|hypertrophy|strength|power|volume|intensity|recovery|heavy|light|speed|dynamic effort|max effort)`;

/** A title of a training day, or null. `loose` is for cells that stand alone, outside any exercise column. */
export function dayOf(text: string): string | null {
  const t = clean(text).replace(/[:.]+$/, '');
  if (!t || t.length > 70) return null;
  const rest = t.replace(/^(?:[A-Za-z ]{0,20}\b)?(?:week|wk)\s*#?\d{1,2}(?:\s*-\s*\d{1,2})?\s*[-:,|/·(]*\s*/i, '').replace(/^W\d{1,2}\s*[-/|:]?\s*(?=D\d|[A-Z])/i, '').replace(/\s*[,|(-]\s*(?:week|wk)\s*#?\d{1,2}\)?$/i, '').trim().replace(/^([^(]*)\)$/, '$1');
  if (!rest) return null;
  if (new RegExp(`^(?:day|session|workout|training day|training)\\s*#?(?:\\d{1,2}|[A-H]|one|two|three|four|five|six|seven)(?=$|[^\\w])`, 'i').test(rest)) return rest;
  if (/^D\d(?=$|[^\w])/i.test(rest)) return rest;
  if (new RegExp(`^${WEEKDAY}(?=$|[^\\w])`, 'i').test(rest)) return rest;
  if (new RegExp(`^${SPLIT}(?:\\s*(?:/|&|\\+|and|,)\\s*${SPLIT})*(?:[ -]?body)?(?:\\s*(?:day|workout|session|focus))?\\s*#?(?:[A-D1-4])?$`, 'i').test(rest)) {
    // "Squat", "Bench", "Press" alone are exercises; with "day" they are titles.
    return /^(?:squat|bench|deadlift|press|chest|back|shoulders|arms|glutes?|power|volume|intensity|speed|heavy|light|recovery|strength)$/i.test(rest) ? null : rest;
  }
  if (new RegExp(`^${CORE_SPLIT}(?:[ -]?body)?(?:\\s+(?:day|workout|session|focus|pairs?|supersets?|split|block|routine|work|lifts?|strength|hypertrophy|power|volume|intensity|speed|heavy|light|recovery|dynamic|max(?: effort)?|endurance|conditioning))*(?:\\s*#?[A-D1-4])?(?:\\s+[-–—]\\s+\\S.*|\\s*[:|]\\s*\\S.*|\\s*\\((?!(?:barbell|dumbbell|machine|cable|band|smith|kettlebell|plate|weighted|assisted|bodyweight|suspension|ez)\\b)[^)]+\\))?$`, 'i').test(rest)) return rest;
  return null;
}
