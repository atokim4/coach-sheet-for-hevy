/** Matches a coach's exercise name to the lifter's exercise list. Sure or not sure; "probably" becomes a question. */
import { clean } from './rx.ts';

export interface Template { id: string; title: string; type: string; is_custom?: boolean }

const WORDS: Record<string, string> = {
  db: 'dumbbell', dbs: 'dumbbell', dumbbells: 'dumbbell', dumbell: 'dumbbell', dumbells: 'dumbbell', bb: 'barbell', barbells: 'barbell', kb: 'kettlebell', kettlebells: 'kettlebell',
  bw: 'bodyweight', presses: 'press', rows: 'row', curls: 'curl', squats: 'squat', deadlifts: 'deadlift', lunges: 'lunge', raises: 'raise', extensions: 'extension', dips: 'dip',
  pullups: 'pullup', pullup: 'pullup', chinups: 'chinup', pushups: 'pushup', situps: 'situp', flyes: 'fly', flys: 'fly', flies: 'fly', shrugs: 'shrug', thrusts: 'thrust', planks: 'plank',
  crunches: 'crunch', ups: 'up', pulls: 'pull', pulldowns: 'pulldown', pushdowns: 'pushdown', kickbacks: 'kickback', bridges: 'bridge', swings: 'swing', carries: 'carry', walks: 'walk',
  rdl: 'romanian deadlift', rdls: 'romanian deadlift', ohp: 'overhead press', sldl: 'stiff leg deadlift', bss: 'bulgarian split squat', cgbp: 'close grip bench press', ghr: 'glute ham raise',
  skipping: 'jump rope', paused: 'pause', chins: 'chinup', chinup: 'chinup', skullcrusher: 'skullcrusher', adductor: 'hip adduction', adductors: 'hip adduction', abductor: 'hip abduction', abductors: 'hip abduction',
  bar: 'barbell', stiff: 'stiff', legged: 'leg', tricep: 'triceps', bicep: 'biceps', cables: 'cable', machines: 'machine', ez: 'ez', smith: 'smith', w: '', with: '', the: '', a: '', on: '', and: '', of: '',
};
/** Names every lifter reads the same way, although Hevy adds the equipment. */
const SAME: Record<string, string> = {
  'back squat': 'squat barbell', 'barbell back squat': 'squat barbell', 'conventional deadlift': 'deadlift barbell', 'barbell bench': 'bench press barbell', 'barbell row': 'bent over row barbell',
  'barbell conventional deadlift': 'deadlift barbell', 'flat barbell bench press': 'bench press barbell', 'flat dumbbell bench press': 'bench press dumbbell',
  'incline dumbbell press': 'incline bench press dumbbell', 'incline barbell press': 'incline bench press barbell', 'barbell overhead press': 'overhead press barbell',
};
const EQUIPMENT = ['barbell', 'dumbbell', 'cable', 'machine', 'kettlebell', 'smith', 'band', 'plate', 'suspension', 'bodyweight', 'weighted', 'assisted', 'ez', 'trap'];

export function tokens(name: string): string[] {
  const t = clean(name).toLowerCase().replace(/\b(pull|chin|push|sit|step)[\s-]?(ups?)\b/g, (_, a) => (a === 'step' ? 'step up' : `${a}up`)).replace(/\bskull[\s-]?crushers?\b/g, 'skullcrusher').replace(/\bez[\s-]?bar\b/g, 'ez').replace(/\btrap[\s-]?bar\b/g, 'trap').replace(/[^a-z0-9]+/g, ' ');
  return t.split(' ').flatMap((w) => (WORDS[w] ?? w).split(' ')).filter(Boolean).map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));
}
const known = new WeakMap<Template, { words: Set<string>; signature: string }>();
const wordsOf = (t: Template) => {
  let k = known.get(t);
  if (!k) { const w = tokens(t.title); known.set(t, (k = { words: new Set(w), signature: signature(w) })); }
  return k;
};
const signature = (words: string[]) => [...new Set(words)].sort().join(' ');

const ALIASES = new Map(Object.entries(SAME).map(([k, v]) => [signature(tokens(k)), tokens(v)]));

export interface Match { sure: Template | null; options: Template[] }

export function matchExercise(name: string, catalog: Template[]): Match {
  const mine = tokens(name);
  const reading = signature(mine), alias = ALIASES.get(reading);
  const want = alias ? signature(alias) : reading;
  const exact = catalog.filter((t) => wordsOf(t).signature === want);
  const own = exact.filter((t) => t.is_custom);
  // Two templates that read the same (often a custom copy) are a question, not a coin toss.
  const sure = exact.length === 1 ? exact[0]! : own.length === 1 && exact.length === 2 && clean(own[0]!.title).toLowerCase() === clean(name).toLowerCase() ? own[0]! : null;

  const target = new Set(alias ?? mine);
  const scored = catalog.map((t) => {
    const theirs = wordsOf(t).words;
    let common = 0, missing = 0, extra = 0;
    for (const w of target) theirs.has(w) ? (common += EQUIPMENT.includes(w) ? 0.7 : 1) : (missing += EQUIPMENT.includes(w) ? 0.8 : 1);
    for (const w of theirs) if (!target.has(w)) extra += EQUIPMENT.includes(w) ? (w === 'barbell' ? 0.15 : 0.25) : 0.6;
    return { t, score: common - 0.55 * missing - 0.4 * extra, common };
  }).filter((x) => x.common >= 0.7).sort((a, b) => b.score - a.score || a.t.title.length - b.t.title.length || a.t.title.localeCompare(b.t.title));
  return { sure, options: scored.slice(0, 8).map((x) => x.t) };
}
