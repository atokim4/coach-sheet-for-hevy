import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { colName, colNumber, FileProblem, key, LAST_COL, newGrid, ref, type Book, type Cell, type Grid, type Unit, type Write } from './grid.ts';

const MAX_UNPACKED = 80 * 1024 * 1024;

interface Tag { start: number; end: number; close: boolean; self: boolean; prefix: string; name: string; attrs: string }

const TAG = /<(\/?)(?:([\w.-]+):)?([\w.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;

function* tags(xml: string, from = 0, to = xml.length): Generator<Tag> {
  const re = new RegExp(TAG.source, 'g');
  re.lastIndex = from;
  for (let m = re.exec(xml); m && m.index < to; m = re.exec(xml)) {
    yield { start: m.index, end: re.lastIndex, close: m[1] === '/', self: m[5] === '/', prefix: m[2] ? m[2] + ':' : '', name: m[3]!, attrs: m[4]! };
  }
}
function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? unescapeXml(m[1] ?? m[2] ?? '') : null;
}
function setAttr(attrs: string, name: string, value: string): string {
  const re = new RegExp(`((?:^|\\s)${name}\\s*=\\s*)(?:"[^"]*"|'[^']*')`);
  return re.test(attrs) ? attrs.replace(re, `$1"${value}"`) : `${attrs} ${name}="${value}"`;
}
function unescapeXml(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g, (_, cdata, hex, dec, named) =>
    cdata !== undefined ? cdata : hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec))
      : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[named]!);
}
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Joins the <t> runs between two offsets, leaving out phonetic hints. */
function textBetween(xml: string, from: number, to: number): string {
  let out = '', open = -1, phonetic = false;
  for (const t of tags(xml, from, to)) {
    if (t.name === 'rPh') phonetic = !t.close && !t.self;
    if (t.name !== 't' || phonetic) continue;
    if (!t.close && !t.self) open = t.end;
    else if (t.close && open >= 0) { out += unescapeXml(xml.slice(open, t.start)); open = -1; }
  }
  return out;
}

interface RawCell { row: number; col: number; start: number; end: number; attrs: string; prefix: string; hasContent: boolean }
interface RawRow { row: number; start: number; openEnd: number; end: number; self: boolean; attrs: string; prefix: string; cells: RawCell[] }
interface Part { path: string; xml: string; rows: RawRow[]; data: { start: number; end: number; self: boolean; prefix: string }; colStyles: { c1: number; c2: number; s: string }[]; grid: Grid }

interface Styles { path: string | null; xml: string; formats: NumFormat[]; xfs: string[]; count: Tag | null; end: number }

interface NumFormat { kind: 'plain' | 'percent' | 'date' | 'hm' | 'ms'; unit: Unit | null }

function classifyFormat(id: number, code: string | undefined): NumFormat {
  if (code === undefined) {
    if (id === 9 || id === 10) return { kind: 'percent', unit: null };
    if ((id >= 14 && id <= 17) || id === 22) return { kind: 'date', unit: null };
    if (id === 20 || id === 18) return { kind: 'hm', unit: null };
    if (id === 21 || id === 19 || (id >= 45 && id <= 47)) return { kind: 'ms', unit: null };
    return { kind: 'plain', unit: null };
  }
  const first = code.split(';')[0]!;
  const unit: Unit | null = /kg/i.test(first) ? 'kg' : /lbs?/i.test(first) ? 'lb' : null;
  const bare = first.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, '').toLowerCase();
  if (bare.includes('%')) return { kind: 'percent', unit };
  if (/[yd]/.test(bare) || /mmm/.test(bare)) return { kind: 'date', unit };
  if (/s/.test(bare) && /[mh]/.test(bare)) return { kind: 'ms', unit };
  if (/h/.test(bare)) return { kind: 'hm', unit };
  if (/^m+[-/. ]?m*$/.test(bare)) return { kind: 'date', unit };
  return { kind: 'plain', unit };
}

function tidy(n: number): string {
  return String(Number(n.toPrecision(12)));
}

function numberCell(n: number, f: NumFormat, date1904: boolean): Pick<Cell, 'text' | 'num' | 'date' | 'seconds'> {
  if (f.kind === 'percent') return { text: tidy(n * 100) + '%', num: n, date: null, seconds: null };
  if (f.kind === 'hm' && n < 1.0001 * 24) return { text: '', num: n, date: null, seconds: Math.round(n * 1440) };
  if (f.kind === 'ms') return { text: '', num: n, date: null, seconds: Math.round(n * 86400) };
  if (f.kind === 'date') {
    const d = new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + Math.floor(n) * 86400000);
    return { text: '', num: n, date: { month: d.getUTCMonth() + 1, day: d.getUTCDate(), year: d.getUTCFullYear() }, seconds: null };
  }
  return { text: tidy(n) + (f.unit ? ` ${f.unit}` : ''), num: n, date: null, seconds: null };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return ~c >>> 0;
}
/** The checksums a zip keeps for its parts. Our unzip library does not look at them. */
function checksums(bytes: Uint8Array): Map<string, number> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Map<string, number>();
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return out;
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= bytes.length && v.getUint32(at, true) === 0x02014b50; n--) {
    const name = v.getUint16(at + 28, true);
    out.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), v.getUint32(at + 16, true));
    at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}

const DAMAGED = 'This workbook is damaged. Open it in your spreadsheet program, save it again and try that copy.';
/** Text of one part. A part that was not UTF-8 is written back as UTF-8, and says so. */
function decode(bytes: Uint8Array): string {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
  const head = /^[^>]*?encoding\s*=\s*["']([\w.-]+)["']/.exec(String.fromCharCode(...bytes.subarray(0, 200)))?.[1];
  const name = wide ?? head ?? 'utf-8';
  if (/^utf-?8$/i.test(name)) return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  return new TextDecoder(name).decode(bytes).replace(/^([^>]*?encoding\s*=\s*["'])[\w.-]+/, '$1UTF-8');
}

export function openXlsx(bytes: Uint8Array): Book {
  try { return readBook(bytes); } catch (e) {
    if (e instanceof FileProblem) throw e;
    throw new FileProblem(DAMAGED);
  }
}

function readBook(bytes: Uint8Array): Book {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new FileProblem('This is an old .xls file or a workbook with a password. Save it as .xlsx without a password and try again.');
  }
  let files: Record<string, Uint8Array>;
  let unpacked = 0;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        unpacked += f.originalSize;
        if (unpacked > MAX_UNPACKED) throw new FileProblem('This workbook is too large to read here.');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof FileProblem) throw e;
    throw new FileProblem('This file is not a readable .xlsx workbook.');
  }
  const sums = checksums(bytes);
  const get = (path: string) => {
    const file = files[path];
    if (!file) return null;
    if (sums.has(path) && sums.get(path) !== crc32(file)) throw new FileProblem(DAMAGED);
    const xml = decode(file);
    if (/<!DOCTYPE/i.test(xml.slice(0, 2000))) throw new FileProblem('This workbook defines its own text shortcuts (a DOCTYPE), which spreadsheet programs do not write. It was not read.');
    return xml;
  };

  const workbookPath = targetOf(get('_rels/.rels') ?? '', /\/officeDocument$/, '') ?? 'xl/workbook.xml';
  const workbook = get(workbookPath);
  if (!workbook) throw new FileProblem('This .xlsx file has no workbook inside.');
  const dir = workbookPath.slice(0, workbookPath.lastIndexOf('/') + 1);
  const rels = get(`${dir}_rels/${workbookPath.slice(dir.length)}.rels`) ?? '';

  const strings: string[] = [];
  const sst = get(targetOf(rels, /\/sharedStrings$/, dir) ?? '');
  if (sst) {
    let open = -1;
    for (const t of tags(sst)) {
      if (t.name !== 'si') continue;
      if (t.self) strings.push('');
      else if (!t.close) open = t.end;
      else strings.push(textBetween(sst, open, t.start));
    }
  }
  const stylesPath = targetOf(rels, /\/styles$/, dir);
  const styles = readStyles(stylesPath, get(stylesPath ?? '') ?? '');
  const date1904 = /date1904\s*=\s*["'](1|true)["']/.test(workbook);

  const parts: Part[] = [];
  for (const t of tags(workbook)) {
    if (t.name !== 'sheet' || t.close) continue;
    const id = attr(t.attrs, '[\\w.-]+:id');
    const path = id && targetById(rels, id, dir);
    const xml = path && get(path);
    if (!path || !xml || !/<(?:[\w.-]+:)?sheetData/.test(xml)) continue; // chart sheets
    const hidden = /hidden/i.test(attr(t.attrs, 'state') ?? '');
    parts.push(readSheet(path, xml, attr(t.attrs, 'name') ?? path, hidden, strings, styles.formats, date1904));
  }
  if (!parts.length) throw new FileProblem('This workbook has no sheets with cells.');

  return {
    kind: 'xlsx',
    sheets: parts.map((p) => p.grid),
    write(writes) {
      const changed = new Map<string, Uint8Array>();
      let formulas = false;
      const plain = new Map<number, number>();
      for (const p of parts) {
        for (const c of p.grid.cells.values()) if (c.formula) { formulas = true; break; }
        const mine = writes.filter((w) => w.sheet === p.grid.name);
        if (mine.length) changed.set(p.path, strToU8(patchSheet(p, mine, styles, plain)));
      }
      if (plain.size) changed.set(styles.path!, strToU8(addStyles(styles, [...plain.keys()])));
      // Cached formula results would be stale; ask the spreadsheet program to work them out when it opens the file.
      if (formulas && changed.size) changed.set(workbookPath, strToU8(askForRecalculation(workbook)));
      const out: Zippable = {};
      for (const name of Object.keys(files)) out[name] = changed.get(name) ?? files[name]!;
      return zipSync(out, { level: 6 });
    },
  };
}

function resolvePath(target: string, dir: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const out: string[] = [];
  for (const part of (dir + target).split('/')) part === '..' ? out.pop() : part !== '.' && out.push(part);
  return out.join('/');
}
function targetOf(rels: string, type: RegExp, dir: string): string | null {
  for (const t of tags(rels)) if (t.name === 'Relationship' && type.test(attr(t.attrs, 'Type') ?? '')) return resolvePath(attr(t.attrs, 'Target') ?? '', dir);
  return null;
}
function targetById(rels: string, id: string, dir: string): string | null {
  for (const t of tags(rels)) if (t.name === 'Relationship' && attr(t.attrs, 'Id') === id) return resolvePath(attr(t.attrs, 'Target') ?? '', dir);
  return null;
}

function readStyles(path: string | null, xml: string): Styles {
  const codes = new Map<number, string>();
  const out: Styles = { path, xml, formats: [], xfs: [], count: null, end: -1 };
  let inXfs = false, open = -1;
  for (const t of tags(xml)) {
    if (t.name === 'numFmt' && !t.close) codes.set(Number(attr(t.attrs, 'numFmtId')), attr(t.attrs, 'formatCode') ?? '');
    if (t.name === 'cellXfs') { inXfs = !t.close; if (t.close) out.end = t.start; else out.count = t; }
    if (!inXfs || t.name !== 'xf') continue;
    if (!t.close) {
      const id = Number(attr(t.attrs, 'numFmtId') ?? 0);
      out.formats.push(classifyFormat(id, codes.get(id)));
      open = t.start;
    }
    if (t.close || t.self) out.xfs.push(xml.slice(open, t.end));
  }
  return out;
}
/** Copies of these cell styles that show a number as a number, with every other look kept. */
function addStyles(s: Styles, which: number[]): string {
  const more = which.map((n) => s.xfs[n]!.replace(/^(<(?:[\w.-]+:)?xf)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)/, (_, tag, attrs) => tag + setAttr(attrs, 'numFmtId', '0')));
  const c = s.count!;
  return `${s.xml.slice(0, c.start)}<${c.prefix}cellXfs${setAttr(c.attrs, 'count', String(s.xfs.length + which.length))}>${s.xml.slice(c.end, s.end)}${more.join('')}${s.xml.slice(s.end)}`;
}

/** SUM(B5:B8) or B14*C14+B15*C15: works on other rows, not on its own. MROUND(D7*$C$27,5) in row 7 does not count. */
function sumsUp(formula: string, row: number): boolean {
  const ranges = /\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+/g;
  const single = [...formula.replace(ranges, ' ').matchAll(/\$?\b[A-Z]{1,3}\$?(\d+)\b/g)].map((m) => Number(m[1]));
  if (single.includes(row)) return false;
  return ranges.test(formula) || new Set(single).size >= 2;
}

const RANGE = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/;
const area = (m: RegExpExecArray) => ({ c1: colNumber(m[1]!), r1: Number(m[2]), c2: colNumber(m[3] ?? m[1]!), r2: Number(m[4] ?? m[2]) });
const yes = (attrs: string, name: string) => /^(?:1|true)$/i.test(attr(attrs, name) ?? '');

function readSheet(path: string, xml: string, name: string, hidden: boolean, strings: string[], formats: NumFormat[], date1904: boolean): Part {
  const grid = newGrid(name, hidden);
  const rows: RawRow[] = [];
  const colStyles: Part['colStyles'] = [];
  let data: Part['data'] | null = null;
  let row: RawRow | null = null;
  let cell: RawCell | null = null;
  let value: string | null = null, valueOpen = -1, formula = false, total = false, formulaOpen = -1, shared: string | undefined;
  const sharedTotals = new Map<string, boolean>();
  const arrays: { r1: number; c1: number; r2: number; c2: number }[] = [];
  let whole = false;

  const finishCell = (c: RawCell, contentStart: number, contentEnd: number) => {
    row!.cells.push(c);
    const type = attr(c.attrs, 't') ?? 'n';
    const fmt = formats[Number(attr(c.attrs, 's') ?? 0)] ?? { kind: 'plain', unit: null };
    let text = '', num: number | null = null, date: Cell['date'] = null, seconds: number | null = null;
    if (type === 'inlineStr') text = textBetween(xml, contentStart, contentEnd);
    else if (value !== null) {
      const raw = unescapeXml(value);
      if (type === 's') text = strings[Number(raw)] ?? '';
      else if (type === 'str' || type === 'e') text = raw;
      else if (type === 'b') text = raw === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'd') {
        const d = /^(\d{4})-(\d\d)-(\d\d)/.exec(raw);
        if (d) date = { year: Number(d[1]), month: Number(d[2]), day: Number(d[3]) }; else text = raw;
      } else if (raw !== '' && Number.isFinite(Number(raw))) ({ text, num, date, seconds } = numberCell(Number(raw), fmt, date1904));
      else text = raw; // whatever it is, the cell is not empty
    }
    // Excel stores "" as a text result; a missing result is one nobody worked out.
    const unsolved = formula && !value && type !== 'str';
    if (text === '' && num === null && !date && !formula) { if (fmt.unit) grid.emptyUnits.set(key(c.row, c.col), fmt.unit); return; }
    grid.cells.set(key(c.row, c.col), { row: c.row, col: c.col, text, num, date, seconds, formula, unit: fmt.unit, ...(total ? { total } : {}), ...(unsolved ? { unsolved } : {}) });
    grid.maxRow = Math.max(grid.maxRow, c.row);
    grid.maxCol = Math.max(grid.maxCol, c.col);
  };

  let cellOpenEnd = 0;
  // Comments are blanked, not cut out, so that every position still fits the original.
  const live = xml.includes('<!--') ? xml.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length)) : xml;
  for (const t of tags(live)) {
    if (t.name === 'worksheet' && t.close) whole = true;
    if (t.name === 'col' && !t.close && !data) {
      const s = attr(t.attrs, 'style');
      const c1 = Number(attr(t.attrs, 'min')), c2 = Math.min(Number(attr(t.attrs, 'max')), LAST_COL);
      if (s) colStyles.push({ c1, c2, s });
      if (yes(t.attrs, 'hidden')) for (let c = c1; c <= c2; c++) grid.hiddenCols.add(c);
    } else if (t.name === 'sheetData') {
      if (!t.close) data = { start: t.start, end: t.end, self: t.self, prefix: t.prefix };
      else data!.end = t.end;
    } else if (t.name === 'mergeCell' && !t.close) {
      const m = RANGE.exec(attr(t.attrs, 'ref') ?? '');
      if (m) grid.merges.push(area(m));
    } else if (t.name === 'row' && data) {
      if (t.close) { if (!row) throw new FileProblem(DAMAGED); row.end = t.end; row = null; continue; }
      const n = Number(attr(t.attrs, 'r') ?? (rows.at(-1)?.row ?? 0) + 1);
      row = { row: n, start: t.start, openEnd: t.end, end: t.end, self: t.self, attrs: t.attrs, prefix: t.prefix, cells: [] };
      rows.push(row);
      if (yes(t.attrs, 'hidden')) grid.hiddenRows.add(n);
      if (t.self) row = null;
    } else if (t.name === 'c' && row) {
      if (t.close) { cell!.end = t.end; finishCell(cell!, cellOpenEnd, t.start); cell = null; continue; }
      const at = /^([A-Z]+)(\d+)$/.exec(attr(t.attrs, 'r') ?? '');
      // A row without a number stands where its first cell says.
      if (at && !row.cells.length && attr(row.attrs, 'r') === null) row.row = Number(at[2]);
      const col = at ? colNumber(at[1]!) : (row.cells.at(-1)?.col ?? 0) + 1;
      cell = { row: row.row, col, start: t.start, end: t.end, attrs: t.attrs, prefix: t.prefix, hasContent: !t.self };
      value = null; formula = false; total = false; cellOpenEnd = t.end;
      if (t.self) { finishCell(cell, t.end, t.end); cell = null; }
    } else if (cell && t.name === 'v') {
      if (!t.close && !t.self) valueOpen = t.end; else if (t.close) value = xml.slice(valueOpen, t.start);
    } else if (cell && t.name === 'f') {
      if (!t.close) {
        const range = attr(t.attrs, 't') === 'array' ? RANGE.exec(attr(t.attrs, 'ref') ?? '') : null;
        if (range) arrays.push(area(range));
        formula = true; formulaOpen = t.end; shared = attr(t.attrs, 'si') ?? undefined; total = shared !== undefined && (sharedTotals.get(shared) ?? false); }
      if (t.close) {
        const expr = unescapeXml(xml.slice(formulaOpen, t.start));
        if (expr.trim()) { total = sumsUp(expr, cell.row); if (shared !== undefined) sharedTotals.set(shared, total); }
      }
    }
  }
  if (!data || !whole) throw new FileProblem(DAMAGED);
  // Every cell of an array formula belongs to it, also the ones that look empty.
  for (const a of arrays) {
    if ((a.r2 - a.r1 + 1) * (a.c2 - a.c1 + 1) > 100_000) continue;
    for (let r = a.r1; r <= a.r2; r++) for (let c = a.c1; c <= a.c2; c++) {
      const there = grid.cells.get(key(r, c));
      if (there) there.formula = true;
      else grid.cells.set(key(r, c), { row: r, col: c, text: '', num: null, date: null, seconds: null, formula: true, unsolved: true, unit: null });
    }
    grid.maxRow = Math.max(grid.maxRow, a.r2);
    grid.maxCol = Math.max(grid.maxCol, a.c2);
  }
  return { path, xml, rows, data, colStyles, grid };
}

function cellXml(prefix: string, row: number, col: number, attrs: string, value: string | number): string {
  const a = setAttr(attrs.replace(/\s+t\s*=\s*(?:"[^"]*"|'[^']*')/, ''), 'r', ref(row, col));
  return typeof value === 'number'
    ? `<${prefix}c${a}><${prefix}v>${tidy(value)}</${prefix}v></${prefix}c>`
    : `<${prefix}c${a} t="inlineStr"><${prefix}is><${prefix}t xml:space="preserve">${escapeXml(value)}</${prefix}t></${prefix}is></${prefix}c>`;
}

function inheritedStyle(p: Part, row: RawRow | undefined, col: number): string {
  const own = row && yes(row.attrs, 'customFormat') ? attr(row.attrs, 's') : null;
  const s = own ?? p.colStyles.find((c) => col >= c.c1 && col <= c.c2)?.s;
  return s ? ` s="${s}"` : '';
}

/** New blocks borrow the look of the nearest filled cell to the left in the same row. */
function neighbourStyle(p: Part, row: RawRow | undefined, col: number): string {
  const near = row?.cells.filter((c) => c.col < col && p.grid.cells.has(key(c.row, c.col))).at(-1);
  const s = near && attr(near.attrs, 's');
  return s ? ` s="${s}"` : inheritedStyle(p, row, col);
}

function patchSheet(p: Part, writes: Write[], styles: Styles, plain: Map<number, number>): string {
  const edits: { start: number; end: number; text: string }[] = [];
  const byRow = new Map<number, Write[]>();
  const seen = new Set<string>();
  for (const w of writes) {
    const at = key(w.row, w.col);
    if (seen.has(at)) throw new Error(`Two results for cell ${ref(w.row, w.col)}`);
    seen.add(at);
    const there = p.grid.cells.get(at);
    if (there) throw new Error(`Cell ${ref(w.row, w.col)} already holds something`);
    if (w.col > LAST_COL) throw new Error('No such column');
    if (typeof w.value === 'number' && !Number.isFinite(w.value)) throw new Error('Not a number');
    byRow.set(w.row, [...(byRow.get(w.row) ?? []), w]);
  }
  const pre = p.data.prefix;
  /** A number in a cell made for dates or percentages would show as one. */
  const fit = (attrs: string, w: Write) => {
    const s = Number(attr(attrs, 's') ?? 0);
    if (typeof w.value !== 'number' || (styles.formats[s]?.kind ?? 'plain') === 'plain') return attrs;
    if (!plain.has(s)) plain.set(s, styles.xfs.length + plain.size);
    return setAttr(attrs, 's', String(plain.get(s)));
  };
  const newRows: { row: number; text: string }[] = [];
  let maxRow = 0, maxCol = 0;
  for (const [n, list] of byRow) {
    list.sort((a, b) => a.col - b.col);
    maxRow = Math.max(maxRow, n);
    maxCol = Math.max(maxCol, list.at(-1)!.col);
    const row = p.rows.find((r) => r.row === n);
    const make = (w: Write) => cellXml(pre, n, w.col, fit(w.header ? neighbourStyle(p, row, w.col) : inheritedStyle(p, row, w.col), w), w.value);
    if (!row) { newRows.push({ row: n, text: `<${pre}row r="${n}">${list.map(make).join('')}</${pre}row>` }); continue; }
    const spans = /^(\d+):(\d+)$/.exec(attr(row.attrs, 'spans') ?? '');
    let open = row.attrs;
    if (spans) open = setAttr(open, 'spans', `${Math.min(Number(spans[1]), list[0]!.col)}:${Math.max(Number(spans[2]), list.at(-1)!.col)}`);
    if (row.self) {
      edits.push({ start: row.start, end: row.openEnd, text: `<${pre}row${open}>${list.map(make).join('')}</${pre}row>` });
      continue;
    }
    if (open !== row.attrs) edits.push({ start: row.start, end: row.openEnd, text: `<${pre}row${open}>` });
    const inserts = new Map<number, string>();
    for (const w of list) {
      const cell = row.cells.find((c) => c.col === w.col);
      if (cell) { edits.push({ start: cell.start, end: cell.end, text: cellXml(cell.prefix, n, w.col, fit(cell.attrs, w), w.value) }); continue; }
      const next = row.cells.find((c) => c.col > w.col);
      const at = next ? next.start : row.cells.at(-1)?.end ?? row.openEnd;
      inserts.set(at, (inserts.get(at) ?? '') + make(w));
    }
    for (const [at, text] of inserts) edits.push({ start: at, end: at, text });
  }
  if (newRows.length) {
    newRows.sort((a, b) => a.row - b.row);
    if (p.data.self) edits.push({ start: p.data.start, end: p.data.end, text: `<${pre}sheetData>${newRows.map((r) => r.text).join('')}</${pre}sheetData>` });
    else {
      const inserts = new Map<number, string>();
      const close = p.xml.lastIndexOf('</', p.data.end - 1);
      for (const r of newRows) {
        const at = p.rows.find((x) => x.row > r.row)?.start ?? close;
        inserts.set(at, (inserts.get(at) ?? '') + r.text);
      }
      for (const [at, text] of inserts) edits.push({ start: at, end: at, text });
    }
  }
  const dim = [...tags(p.xml, 0, p.data.start)].find((t) => t.name === 'dimension');
  const box = dim && /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(attr(dim.attrs, 'ref') ?? '');
  if (dim && box) {
    const c2 = Math.max(colNumber(box[3] ?? box[1]!), maxCol), r2 = Math.max(Number(box[4] ?? box[2]), maxRow);
    const wide = `${box[1]}${box[2]}:${colName(c2)}${r2}`;
    if (c2 > colNumber(box[3] ?? box[1]!) || r2 > Number(box[4] ?? box[2])) {
      edits.push({ start: dim.start, end: dim.end, text: `<${dim.prefix}dimension${setAttr(dim.attrs, 'ref', wide)}${dim.self ? '/' : ''}>` });
    }
  }
  // A cell replaced at the very spot where another is inserted: the insert (empty range) must come first.
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let out = '', at = 0;
  for (const e of edits) { out += p.xml.slice(at, e.start) + e.text; at = e.end; }
  return out + p.xml.slice(at);
}

function askForRecalculation(workbook: string): string {
  let after = -1, prefix = '';
  for (const t of tags(workbook)) {
    if (t.name === 'calcPr' && !t.close) return workbook.slice(0, t.start) + `<${t.prefix}calcPr${setAttr(t.attrs, 'fullCalcOnLoad', '1')}${t.self ? '/' : ''}>` + workbook.slice(t.end);
    if (['sheets', 'functionGroups', 'externalReferences', 'definedNames'].includes(t.name) && (t.close || t.self)) { after = t.end; prefix = t.prefix; }
  }
  return workbook.slice(0, after) + `<${prefix}calcPr fullCalcOnLoad="1"/>` + workbook.slice(after);
}
