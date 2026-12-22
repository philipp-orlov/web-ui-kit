// Copyright (c) 2026 Philipp Orlov

// Tables with merged cells. An edit lays the table out as a full grid, where a merged cell stands in every place it covers,
// changes the grid, and reads the spans back from it.

import { Table, TableCell, TableRow, paragraph } from './model';

export interface TableGrid {
  /** matrix[row][column]; the same object in every place a merged cell covers. */
  matrix: TableCell[][];
  /** The cells of the table's rows as the matrix holds them: cells[row][index of the cell in the row]. */
  cells: TableCell[][];
}

/** Rows and columns, both ends included. */
export interface CellRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export const emptyCell = (): TableCell => ({ blocks: [paragraph([], 'Normal', { format: { spaceAfter: 0, lineHeight: 1 } })] });

export function createTable(rows: number, columns: number, width: number): Table {
  return {
    type: 'table',
    columns: Array.from({ length: columns }, () => width / columns),
    rows: Array.from({ length: rows }, () => ({ cells: Array.from({ length: columns }, emptyCell) })),
    border: '#808080',
  };
}

export function tableGrid(table: Table): TableGrid {
  const width = table.columns.length;
  const matrix: TableCell[][] = table.rows.map(() => new Array<TableCell>(width));
  const cells = table.rows.map((row, r) => {
    let c = 0;
    return row.cells.map(({ colSpan = 1, rowSpan = 1, ...cell }) => {
      while (matrix[r][c]) c++;
      for (let i = r; i < Math.min(r + rowSpan, matrix.length); i++) for (let j = c; j < Math.min(c + colSpan, width); j++) matrix[i][j] = cell;
      return cell;
    });
  });
  for (const line of matrix) for (let c = 0; c < width; c++) line[c] ??= emptyCell();
  return { matrix, cells };
}

/** The table a grid describes; `rows` says what else is known of each row. */
export function fromGrid(table: Table, matrix: TableCell[][], columns = table.columns, rows: Omit<TableRow, 'cells'>[] = table.rows): Table {
  const seen = new Set<TableCell>();
  return {
    ...table,
    columns,
    rows: matrix.map((line, r) => ({
      ...rows[r],
      cells: line.flatMap((cell, c) => {
        if (seen.has(cell)) return [];
        seen.add(cell);
        let colSpan = 1;
        while (line[c + colSpan] === cell) colSpan++;
        let rowSpan = 1;
        while (matrix[r + rowSpan]?.[c] === cell) rowSpan++;
        return [{ ...cell, ...(colSpan > 1 && { colSpan }), ...(rowSpan > 1 && { rowSpan }) }];
      }),
    })),
  };
}

/** The smallest rectangle of whole cells around some cells. */
export function rectAround(matrix: TableCell[][], cells: TableCell[]): CellRect {
  const inside = new Set(cells);
  const rect = { top: Infinity, left: Infinity, bottom: -1, right: -1 };
  for (let grown = true; grown; ) {
    grown = false;
    matrix.forEach((line, r) =>
      line.forEach((cell, c) => {
        const covered = r >= rect.top && r <= rect.bottom && c >= rect.left && c <= rect.right;
        if (covered) inside.add(cell);
        if (!inside.has(cell) || covered) return;
        rect.top = Math.min(rect.top, r);
        rect.left = Math.min(rect.left, c);
        rect.bottom = Math.max(rect.bottom, r);
        rect.right = Math.max(rect.right, c);
        grown = true;
      }),
    );
  }
  return rect;
}

export function insertRow(table: Table, at: number): Table {
  const { matrix } = tableGrid(table);
  const rows = [...table.rows.slice(0, at), {}, ...table.rows.slice(at)];
  const line = table.columns.map((_, c) => (at > 0 && matrix[at]?.[c] === matrix[at - 1][c] ? matrix[at - 1][c] : emptyCell()));
  return fromGrid(table, [...matrix.slice(0, at), line, ...matrix.slice(at)], table.columns, rows);
}

/** The table keeps its width: the other columns make room. */
export function insertColumn(table: Table, at: number): Table {
  const matrix = tableGrid(table).matrix.map(line => [...line.slice(0, at), at > 0 && line[at] === line[at - 1] ? line[at] : emptyCell(), ...line.slice(at)]);
  const share = table.columns.length / (table.columns.length + 1);
  const total = table.columns.reduce((a, b) => a + b, 0);
  const narrowed = table.columns.map(w => w * share);
  return fromGrid(table, matrix, [...narrowed.slice(0, at), total * (1 - share), ...narrowed.slice(at)]);
}

/** Null when no row is left. */
export function deleteRows(table: Table, from: number, to: number): Table | null {
  const keep = (_: unknown, r: number): boolean => r < from || r > to;
  const matrix = tableGrid(table).matrix.filter(keep);
  return matrix.length > 0 ? fromGrid(table, matrix, table.columns, table.rows.filter(keep)) : null;
}

export function deleteColumns(table: Table, from: number, to: number): Table | null {
  const keep = (_: unknown, c: number): boolean => c < from || c > to;
  const columns = table.columns.filter(keep);
  return columns.length > 0 ? fromGrid(table, tableGrid(table).matrix.map(line => line.filter(keep)), columns) : null;
}

export function mergeCells(table: Table, rect: CellRect): Table {
  const { matrix } = tableGrid(table);
  const merged = new Set(matrix.slice(rect.top, rect.bottom + 1).flatMap(line => line.slice(rect.left, rect.right + 1)));
  const first = matrix[rect.top][rect.left];
  const filled = [...merged].flatMap(cell => cell.blocks.filter(p => p.content.length > 0));
  const cell = { ...first, blocks: filled.length > 0 ? filled : first.blocks };
  return fromGrid(table, matrix.map(line => line.map(c => (merged.has(c) ? cell : c))));
}

/** Gives every place of the merged cells in `rect` a cell again; the text stays in the first. */
export function splitCells(table: Table, rect: CellRect): Table {
  const seen = new Set<TableCell>();
  const matrix = tableGrid(table).matrix.map((line, r) =>
    line.map((cell, c) => {
      if (r < rect.top || r > rect.bottom || c < rect.left || c > rect.right || !seen.has(cell)) {
        seen.add(cell);
        return cell;
      }
      return { ...emptyCell(), ...(cell.shading && { shading: cell.shading }) };
    }),
  );
  return fromGrid(table, matrix);
}

/** The columns of `rect` share their width evenly; all columns do when it holds only one. */
export function evenColumns(table: Table, { left, right }: CellRect): Table {
  const inside = (c: number): boolean => left === right || (c >= left && c <= right);
  const chosen = table.columns.filter((_, c) => inside(c));
  const width = chosen.reduce((a, b) => a + b, 0) / chosen.length;
  return { ...table, columns: table.columns.map((w, c) => (inside(c) ? width : w)) };
}

/** Only the cells of `rect`, as a table of its own. */
export function sliceTable(table: Table, rect: CellRect): Table {
  const matrix = tableGrid(table).matrix.slice(rect.top, rect.bottom + 1).map(line => line.slice(rect.left, rect.right + 1));
  return fromGrid(table, matrix, table.columns.slice(rect.left, rect.right + 1), table.rows.slice(rect.top, rect.bottom + 1));
}
