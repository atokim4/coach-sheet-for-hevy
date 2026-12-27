/** What the reader needs from a file, whether it was .xlsx or .csv. Rows and columns count from 1. */
export interface Cell {
  row: number;
  col: number;
  /** Text as a person would roughly see it. Dates give '' here and fill `date`. */
  text: string;
  num: number | null;
  date: { month: number; day: number; year: number } | null;
  /** Minutes for h:mm cells, seconds for mm:ss cells, turned into seconds. */
  seconds: number | null;
  formula: boolean;
  /** The file holds a formula here but not what it came to. */
  unsolved?: boolean;
  /** A formula over a range, such as a SUM below the table. */
  total?: boolean;
  /** Unit written inside the number format, e.g. 0.0" kg". */
  unit: Unit | null;
}
export type Unit = 'kg' | 'lb';
export interface Range { r1: number; c1: number; r2: number; c2: number }
export interface Grid {
  name: string;
  hidden: boolean;
  cells: Map<string, Cell>;
  merges: Range[];
  maxRow: number;
  maxCol: number;
  hiddenCols: Set<number>;
  hiddenRows: Set<number>;
  /** Units that empty cells will show by their number format. */
  emptyUnits: Map<string, Unit>;
}
/** The last column a sheet can have, XFD. */
export const LAST_COL = 16384;
export interface Write { sheet: string; row: number; col: number; value: string | number; header?: boolean }
export interface Book {
  kind: 'xlsx' | 'csv';
  sheets: Grid[];
  /** Returns a new file. Refuses to touch a cell that already holds something. */
  write(writes: Write[]): Uint8Array;
}
export class FileProblem extends Error {}

export const key = (row: number, col: number) => `${row},${col}`;

export function colName(col: number): string {
  let s = '';
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function colNumber(name: string): number {
  let n = 0;
  for (const ch of name) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}
export const ref = (row: number, col: number) => colName(col) + row;

export const newGrid = (name: string, hidden = false): Grid => ({ name, hidden, cells: new Map(), merges: [], maxRow: 0, maxCol: 0, hiddenCols: new Set(), hiddenRows: new Set(), emptyUnits: new Map() });
export function cellAt(g: Grid, row: number, col: number): Cell | undefined {
  return g.cells.get(key(row, col));
}
export function mergeAt(g: Grid, row: number, col: number): Range | undefined {
  return g.merges.find((m) => row >= m.r1 && row <= m.r2 && col >= m.c1 && col <= m.c2);
}
export function isBlank(c: Cell | undefined): boolean {
  return !c || (c.text === '' && c.num === null && !c.date && !c.formula);
}
