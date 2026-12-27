/** Builds raw .xlsx packages and drives the core: read -> answer -> routines -> made-up workouts -> fill. */
import { strToU8, zipSync } from 'fflate';
import { openBook } from '../../src/core/book.ts';
import { fill, type Finished, type Filled } from '../../src/core/fill.ts';
import { cellAt, colName, ref } from '../../src/core/grid.ts';
import { matchExercise } from '../../src/core/match.ts';
import { analyze, type Answers, type Plan, type Question } from '../../src/core/plan.ts';
import { buildRoutine } from '../../src/core/routine.ts';
import { templates } from '../standin/hevy.ts';

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export type C = null | string | number | { raw: string } | { f: string; v?: number | string; fa?: string; s?: number } | { v: number | string; s: number } | { s: number };
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
/** styles: 0 general, 1 d-mmm, 2 0" kg", 3 0" lb", 4 0%, 5 locked yellow, 6 d-mmm */
export const STYLES = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="170" formatCode="0.0&quot; kg&quot;"/><numFmt numFmtId="171" formatCode="0.0&quot; lb&quot;"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="16" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="170" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="171" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/></cellXfs></styleSheet>`;
export function cell(r: number, c: number, x: C): string {
  if (x === null) return '';
  const at = `r="${ref(r, c)}"`;
  if (typeof x === 'string') return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(x)}</t></is></c>`;
  if (typeof x === 'number') return `<c ${at}><v>${x}</v></c>`;
  if ('raw' in x) return x.raw.replaceAll('@@', ref(r, c));
  if ('f' in x) return `<c ${at}${x.s ? ` s="${x.s}"` : ''}${typeof x.v === 'string' ? ' t="str"' : ''}><f${x.fa ? ' ' + x.fa : ''}>${esc(x.f)}</f>${x.v === undefined ? '' : `<v>${esc(String(x.v))}</v>`}</c>`;
  if ('v' in x) return typeof x.v === 'string' ? `<c ${at} s="${x.s}" t="inlineStr"><is><t>${esc(x.v)}</t></is></c>` : `<c ${at} s="${x.s}"><v>${x.v}</v></c>`;
  return `<c ${at} s="${x.s}"/>`;
}
export interface S { name?: string; state?: string; rows?: C[][]; rowAttrs?: Record<number, string>; cols?: string; before?: string; after?: string; dim?: string; xml?: string; data?: string }
export function sheetXml(s: S): string {
  if (s.xml) return s.xml;
  const rows = s.rows ?? [];
  const w = rows.reduce((a, r) => Math.max(a, r.length), 1);
  const data = s.data ?? rows.map((r, i) => (r.length ? `<row r="${i + 1}"${s.rowAttrs?.[i + 1] ? ' ' + s.rowAttrs[i + 1] : ''}>${r.map((x, k) => cell(i + 1, k + 1, x)).join('')}</row>` : '')).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="${s.dim ?? `A1:${colName(w)}${rows.length || 1}`}"/>${s.before ?? ''}${s.cols ? `<cols>${s.cols}</cols>` : ''}<sheetData>${data}</sheetData>${s.after ?? ''}</worksheet>`;
}
export function parts(sheets: S[], o: { sst?: string; wbPr?: string; extra?: string } = {}): Record<string, Uint8Array> {
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006';
  const f: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${o.sst ? '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' : ''}</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${NS}" xmlns:r="${R}">${o.wbPr ?? ''}<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name ?? `Sheet${i + 1}`)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${o.extra ?? ''}</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${P}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId900" Type="${R}/styles" Target="styles.xml"/>${o.sst ? `<Relationship Id="rId901" Type="${R}/sharedStrings" Target="sharedStrings.xml"/>` : ''}</Relationships>`,
    'xl/styles.xml': STYLES,
    ...(o.sst ? { 'xl/sharedStrings.xml': `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${NS}">${o.sst}</sst>` } : {}),
  };
  sheets.forEach((s, i) => { f[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s); });
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, strToU8(v)]));
}
export const pack = (p: Record<string, Uint8Array>, level: 0 | 6 = 6) => zipSync(p, { level });
export const wb = (sheets: S[], o: Parameters<typeof parts>[1] = {}) => pack(parts(sheets, o));

export function answer(q: Question): string {
  return q.kind === 'unit' ? 'kg' : q.kind === 'max' ? q.suggestion ?? '100 kg' : q.kind === 'exercise' ? matchExercise(q.name, templates).options[0]?.id ?? 'skip'
    : q.kind === 'column' ? q.options[0]!.value : q.kind === 'sheet' ? q.options[0]! : q.suggestions[0] ?? (q.role === 'sets' || q.role === 'count' ? '3' : q.role === 'reps' ? '8' : q.role === 'load' ? '50 kg' : '3x8');
}
export interface Run { asked: string[]; notices: string[]; plan: Plan | null; filled: Filled | null; out: Uint8Array | null; error: string | null; ms: number; short: string[]; routines: unknown[] }
/** Every set done exactly as planned, or 50 kg x 5 where nothing is planned; RPE 8. */
export function workouts(plan: Plan, weeks = 1): Finished[] {
  return plan.weeks.slice(0, weeks).flatMap((w) => w.days.map((d, i) => ({ week: w.number, day: i, workout: { id: `w${w.number}-${i}`, routine_id: 'r', title: 't', start_time: `2027-01-0${w.number % 9 + 1}T${String(i % 24).padStart(2, '0')}:00:00Z`, updated_at: '2027-01-01T10:00:00Z',
    exercises: d.exercises.filter((e) => e.template && e.sets.length).map((e) => ({ title: e.name, exercise_template_id: e.template!.id, sets: e.sets.map((s) => ({ type: 'normal', weight_kg: s.kg ?? 50, reps: s.seconds !== null ? null : s.reps ?? s.range?.[1] ?? 5, distance_meters: null, duration_seconds: s.seconds, rpe: 8 })) })) } })));
}
export const show = (p: Plan) => p.weeks.map((w) => `W${w.number}: ` + w.days.map((d) => `${d.label} [` + d.exercises.map((e) => `${e.name} ` + e.sets.map((s) => (s.range?.join('-') ?? (s.seconds !== null ? `${s.seconds}s` : s.reps ?? '')) + (s.open ? '+' : '') + (s.kg === null ? '' : `@${s.kg}`)).join(' ') + (e.note ? ` {${e.note}}` : '')).join('; ') + ']').join(' '));
export function drive(bytes: Uint8Array, name = 'plan.xlsx', answers: Answers = {}, reply = answer): Run {
  const r: Run = { asked: [], notices: [], plan: null, filled: null, out: null, error: null, ms: 0, short: [], routines: [] }, t0 = performance.now(), all = { ...answers };
  try {
    const book = openBook(bytes, name);
    for (let i = 0; i < 30 && !r.plan; i++) {
      const a = analyze(book, all, templates);
      r.plan = a.plan; r.notices = a.notices;
      if (!a.questions.length) break;
      for (const q of a.questions) { r.asked.push(`${q.id} "${q.text}"`); all[q.id] = reply(q); }
    }
    if (r.plan) {
      r.short = show(r.plan);
      r.routines = r.plan.weeks[0]!.days.map((d, k) => buildRoutine(d, r.plan!.weeks[0]!.number, `t${k}`));
      r.filled = fill(book, r.plan, workouts(r.plan));
      r.out = book.write(r.filled.writes);
    }
  } catch (e) { r.error = `${(e as Error).constructor.name}: ${(e as Error).message}`; }
  r.ms = Math.round(performance.now() - t0);
  return r;
}
export const cells = (r: Run) => Object.fromEntries((r.filled?.writes ?? []).map((w) => [`${w.sheet}!${ref(w.row, w.col)}`, w.value]));
/** Reads the written file again and gives one cell back. */
export function back(bytes: Uint8Array, row: number, col: number, sheet = 0): string | number | null {
  const c = cellAt(openBook(bytes, 'again.xlsx').sheets[sheet]!, row, col);
  return c ? (c.text || c.num) : null;
}
