import { FileProblem, key, type Book, type Cell, type Grid } from './grid.ts';

interface Field { raw: string; text: string }
interface Line { fields: Field[]; eol: string }

function split(source: string, delimiter: string): Line[] {
  const lines: Line[] = [];
  let i = 0;
  while (i < source.length) {
    const line: Line = { fields: [], eol: '' };
    for (;;) {
      const start = i;
      let text = '';
      if (source[i] === '"') {
        i++;
        while (i < source.length) {
          if (source[i] !== '"') text += source[i++];
          else if (source[i + 1] === '"') { text += '"'; i += 2; }
          else { i++; break; }
        }
      }
      while (i < source.length && source[i] !== delimiter && source[i] !== '\n' && source[i] !== '\r') text += source[i++];
      line.fields.push({ raw: source.slice(start, i), text });
      if (source[i] === delimiter) { i++; continue; }
      break;
    }
    if (source[i] === '\r') line.eol += source[i++];
    if (source[i] === '\n') line.eol += source[i++];
    lines.push(line);
  }
  return lines;
}

function decode(bytes: Uint8Array): { text: string; encode: (s: string) => Uint8Array } {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  if (utf16) {
    return {
      text: new TextDecoder('utf-16le', { ignoreBOM: true }).decode(bytes),
      encode: (s) => {
        const out = new Uint8Array(s.length * 2);
        for (let i = 0; i < s.length; i++) { out[i * 2] = s.charCodeAt(i) & 255; out[i * 2 + 1] = s.charCodeAt(i) >> 8; }
        return out;
      },
    };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), encode: (s) => new TextEncoder().encode(s) };
  } catch {
    // Not UTF-8: read byte for byte, so that what we don't change goes back out as the same bytes.
    let text = '';
    for (const b of bytes) text += String.fromCharCode(b);
    return { text, encode: (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 255) };
  }
}

export function openCsv(bytes: Uint8Array, name: string): Book {
  if (!bytes.length) throw new FileProblem('This file is empty.');
  if (bytes.subarray(0, 4000).includes(0) && !(bytes[0] === 0xff && bytes[1] === 0xfe)) throw new FileProblem('This is not a text file. Use .xlsx or .csv.');
  const { text, encode } = decode(bytes);
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = text.slice(bom.length);
  const widest = (d: string) => split(body.slice(0, 20000), d).filter((l) => l.fields.length > 2).length;
  const delimiter = [',', ';', '\t'].map((d) => [d, widest(d)] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const lines = split(body, delimiter);

  const grid: Grid = { name, hidden: false, cells: new Map(), merges: [], maxRow: lines.length, maxCol: 0 };
  lines.forEach((line, r) => line.fields.forEach((f, c) => {
    const t = f.text.trim();
    if (t === '') return;
    const decimal = delimiter === ';' ? t.replace(',', '.') : t;
    const cell: Cell = { row: r + 1, col: c + 1, text: t, num: /^-?\d+(\.\d+)?$/.test(decimal) ? Number(decimal) : null, date: null, seconds: null, formula: false, unit: null };
    grid.cells.set(key(r + 1, c + 1), cell);
    grid.maxCol = Math.max(grid.maxCol, c + 1);
  }));

  return {
    kind: 'csv',
    sheets: [grid],
    write(writes) {
      const out = lines.map((l) => ({ eol: l.eol, raw: l.fields.map((f) => f.raw) }));
      for (const w of writes) {
        const line = out[w.row - 1];
        if (!line) throw new Error(`No line ${w.row}`);
        if (grid.cells.has(key(w.row, w.col))) throw new Error(`Line ${w.row}, column ${w.col} already holds something`);
        while (line.raw.length < w.col) line.raw.push('');
        const s = typeof w.value === 'number' && delimiter === ';' ? String(w.value).replace('.', ',') : String(w.value);
        line.raw[w.col - 1] = s.includes(delimiter) || /["\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
      }
      return encode(bom + out.map((l) => l.raw.join(delimiter) + l.eol).join(''));
    },
  };
}
