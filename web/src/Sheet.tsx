/** The coach's file as a grid. Black print is the coach's, blue pen is what gets filled in. */
import { memo, useEffect, useMemo, useRef } from 'react';
import { cellAt, colName, isBlank, key, mergeAt, ref, type Cell, type Grid, type Write } from '../../src/core/grid.ts';
import { findLayout } from '../../src/core/layout.ts';

const MAX_ROWS = 400, MAX_COLS = 60;
const shown = (c: Cell | undefined) => (!c ? '' : c.date ? `${c.date.day}/${c.date.month}/${c.date.year}` : c.text || (c.num !== null ? String(c.num) : ''));

interface Props { grid: Grid; writes: Write[]; marked?: string | null; rows?: [number, number]; hide?: number[]; label: string }
export const Sheet = memo(function Sheet({ grid, writes, marked = null, rows, hide, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const pen = useMemo(() => new Map(writes.filter((w) => w.sheet === grid.name).map((w) => [key(w.row, w.col), w])), [writes, grid]);
  const { heads, stick } = useMemo(() => {
    const segs = findLayout(grid).segments;
    return { heads: new Set(segs.map((s) => s.headerRow)), stick: segs.length > 0 && segs.every((s) => s.exCol === 1) };
  }, [grid]);
  /** The only thing in its row: a title or remark that may run over the empty cells beside it, as in Excel. */
  const alone = useMemo(() => { const n = new Map<number, number>(); for (const c of grid.cells.values()) if (!isBlank(c)) n.set(c.row, (n.get(c.row) ?? 0) + 1); return new Set([...n].filter(([, k]) => k === 1).map(([r]) => r)); }, [grid]);
  const lastCol = Math.min(MAX_COLS, Math.max(grid.maxCol, ...[...pen.values()].map((w) => w.col)));
  const from = rows?.[0] ?? 1, to = Math.min(rows?.[1] ?? grid.maxRow, from + MAX_ROWS - 1);
  const cols = Array.from({ length: lastCol }, (_, i) => i + 1).filter((c) => !hide?.includes(c));
  const widths = useMemo(() => cols.map((c) => {
    let most = 4;
    for (let r = from; r <= to; r++) {
      const m = mergeAt(grid, r, c);
      if ((!m || m.c1 === m.c2) && !alone.has(r)) most = Math.max(most, shown(cellAt(grid, r, c)).length, String(pen.get(key(r, c))?.value ?? '').length + 1);
    }
    // Short entries are mostly digits and capitals, which are wider than running text.
    const n = Math.min(26, most);
    return Math.min(n, 8) * 0.6 + Math.max(0, n - 8) * 0.34 + (hide ? 0.8 : 1.05);
  }), [grid, pen, lastCol, from, to, alone]); // eslint-disable-line react-hooks/exhaustive-deps

  // On a phone the exercise names must leave room for the numbers.
  const narrow = stick && matchMedia('(max-width: 40rem)').matches;
  const width = (w: number, i: number) => (narrow && cols[i] === 1 ? Math.min(w, 8.5) : w);

  useEffect(() => {
    if (!marked || !box.current) return;
    const cell = box.current.querySelector<HTMLElement>('.marked');
    if (!cell) return;
    // Scrolls the sheet, not the page: the question stays where the reader is.
    const b = box.current;
    b.scrollTo({ top: cell.offsetTop - b.clientHeight / 2, left: Math.max(0, cell.offsetLeft - b.clientWidth / 2), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [marked, grid]);

  // New entries are often far to the right: bring the first one into view.
  const inked = pen.size > 0;
  useEffect(() => {
    const b = box.current, cell = inked ? b?.querySelector<HTMLElement>('td.pen') : null;
    if (!b || !cell) return;
    // Right after the names that stay in place, or further left if everything fits.
    const names = b.querySelector<HTMLElement>('.stick .first:not(.over)'), covered = names ? names.offsetWidth + 42 : 42;
    const end = Math.max(...[...b.querySelectorAll<HTMLElement>('td.pen')].map((c) => c.offsetLeft + c.offsetWidth));
    const most = cell.offsetLeft - covered, least = Math.min(most, end - b.clientWidth);
    // Stop where a column begins, so that no sliver of one looks out beside the names. That may need a little room on the right.
    const starts = [...b.querySelectorAll<HTMLElement>('thead th')].slice(names ? 1 : 0).map((c) => c.offsetLeft - covered);
    const left = least <= 0 ? 0 : Math.min(most, ...starts.filter((x) => x >= least));
    b.style.paddingRight = '';
    b.style.paddingRight = `${Math.max(0, Math.ceil(left - (b.scrollWidth - b.clientWidth)))}px`;
    b.scrollTo({ left });
  }, [inked, grid]);

  return (
    <div className="sheet" ref={box} tabIndex={0} role="region" aria-label={label}>
      <table className={stick ? 'stick' : undefined} style={{ width: `${widths.reduce((n, w, i) => n + width(w, i), 2.6)}rem` }}>
        <colgroup><col className="gutter" />{widths.map((w, i) => <col key={i} style={{ width: `${width(w, i)}rem` }} />)}</colgroup>
        <thead><tr><td />{cols.map((c) => <th key={c} scope="col">{colName(c)}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).map((r) => (
            <tr key={r} className={heads.has(r) ? 'head' : undefined}>
              <th scope="row">{r}</th>
              {cols.map((c) => {
                const m = mergeAt(grid, r, c);
                if (m && (Math.max(m.r1, from) !== r || m.c1 !== c)) return null;
                const cell = cellAt(grid, m?.r1 ?? r, c), w = pen.get(key(r, c));
                const cls = [m && m.c2 > m.c1 ? 'title' : '', w && isBlank(cell) ? 'pen' : '', alone.has(r) && !m ? 'over' : '', c === 1 && !m ? 'first' : '', typeof (w?.value ?? cell?.num) === 'number' ? 'num' : '', marked === ref(r, c) ? 'marked' : ''].filter(Boolean).join(' ');
                return <td key={c} className={cls || undefined} colSpan={m ? cols.filter((x) => x >= m.c1 && x <= m.c2).length : undefined} rowSpan={m ? Math.min(m.r2, to) - r + 1 : undefined}>{w ? String(w.value) : (m && m.c2 > m.c1) || alone.has(r) ? <span>{shown(cell)}</span> : shown(cell)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows && grid.maxRow > MAX_ROWS && <p className="cut">Only the first {MAX_ROWS} rows are drawn here. The rows below are read and filled too, down to row 5,000.</p>}
    </div>
  );
});
