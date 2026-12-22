// Copyright (c) 2026 Philipp Orlov

// The workbook a spreadsheet edits, as plain immutable data: every edit makes a new workbook that shares the parts it did not
// touch. It can be kept as JSON. Rows and columns count from 0; cells are listed under their names ('B3'). Sizes are in pixels
// at 100%, font sizes in points, colors are '#rrggbb'.

import { columnName } from '../export/xlsx';

export type Scalar = number | string | boolean;

export interface Borders {
  /** The color of the line at each side. */
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
}

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  fill?: string;
  font?: string;
  size?: number;
  /** Without it, numbers stand at the right, text at the left, true and false in the middle. */
  align?: 'left' | 'center' | 'right';
  /** The bottom without it. */
  valign?: 'top' | 'middle';
  wrap?: boolean;
  borders?: Borders;
  /** An Excel number format: '#,##0.00', '0%', 'yyyy-mm-dd'. */
  format?: string;
}

export interface Cell {
  /** A date is a number: the days since the end of 1899, as in Excel. Beside a formula: the last result, for one that cannot be worked out here. */
  value?: Scalar;
  /** Without the equals sign. */
  formula?: string;
  style?: CellStyle;
}

export interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export type SheetChartKind = 'column' | 'bar' | 'line' | 'area' | 'pie' | 'donut';

export interface SheetChart {
  id: string;
  kind: SheetChartKind;
  /** The numbers of this sheet, with the names in the first row and column when those hold text. */
  range: Range;
  title?: string;
  stacked?: boolean;
  /** Writes the values on the marks. */
  labels?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Filter {
  /** The first row holds the titles. */
  range: Range;
  /** By column: the texts that are shown. A column that is not listed shows all. */
  shown: Record<number, string[]>;
}

export interface Sheet {
  name: string;
  cells: Record<string, Cell>;
  /** The columns and rows with a size of their own; 0 hides one. */
  widths?: Record<number, number>;
  heights?: Record<number, number>;
  /** The size of the others, where it is not the normal one. */
  columnWidth?: number;
  rowHeight?: number;
  /** How the cells of a column look that have no style of their own, the empty ones too. */
  columnStyles?: Record<number, CellStyle>;
  merges?: Range[];
  /** The rows and columns that stay in sight. */
  frozen?: { rows: number; columns: number };
  filter?: Filter;
  charts?: SheetChart[];
  hideGridlines?: boolean;
}

export interface Workbook {
  sheets: Sheet[];
}

export const COLUMN_WIDTH = 90;
export const ROW_HEIGHT = 22;
export const DEFAULT_FONT = 'Calibri';
export const DEFAULT_SIZE = 11;
/** Excel's limits. */
export const MAX_ROWS = 1048576;
export const MAX_COLUMNS = 16384;

export const cellName = (row: number, column: number): string => columnName(column) + (row + 1);

/** 0 for A, 26 for AA. */
export function columnIndex(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

/** 'B3' as a row and a column. The names in a sheet are always well-formed. */
export function placeOf(name: string): { row: number; column: number } {
  let i = 0;
  while (name.charCodeAt(i) > 64) i++;
  return { row: +name.slice(i) - 1, column: columnIndex(name.slice(0, i)) };
}

export const rangeName = (r: Range): string => (r.top === r.bottom && r.left === r.right ? cellName(r.top, r.left) : `${cellName(r.top, r.left)}:${cellName(r.bottom, r.right)}`);

/** 'B3', 'B3:C5', or null for anything else. */
export function parseRange(name: string): Range | null {
  const m = /^\s*\$?([a-z]{1,3})\$?(\d{1,7})(?::\$?([a-z]{1,3})\$?(\d{1,7}))?\s*$/i.exec(name);
  if (!m) return null;
  const [a, b] = [columnIndex(m[1]), m[3] ? columnIndex(m[3]) : columnIndex(m[1])];
  const [r, s] = [+m[2] - 1, m[4] ? +m[4] - 1 : +m[2] - 1];
  const range = { top: Math.min(r, s), left: Math.min(a, b), bottom: Math.max(r, s), right: Math.max(a, b) };
  return range.top >= 0 && range.bottom < MAX_ROWS && range.right < MAX_COLUMNS ? range : null;
}

export const contains = (r: Range, row: number, column: number): boolean => row >= r.top && row <= r.bottom && column >= r.left && column <= r.right;
export const overlaps = (a: Range, b: Range): boolean => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;
export const union = (a: Range, b: Range): Range => ({ top: Math.min(a.top, b.top), left: Math.min(a.left, b.left), bottom: Math.max(a.bottom, b.bottom), right: Math.max(a.right, b.right) });

const used = new WeakMap<Sheet['cells'], Range | null>();

/** The smallest range with all the cells that hold something, or null for an empty sheet. */
export function usedRange({ cells }: Sheet): Range | null {
  let range = used.get(cells);
  if (range !== undefined) return range;
  range = null;
  for (const name in cells) {
    const { row, column } = placeOf(name);
    if (!range) range = { top: row, left: column, bottom: row, right: column };
    else {
      if (row < range.top) range.top = row;
      if (row > range.bottom) range.bottom = row;
      if (column < range.left) range.left = column;
      if (column > range.right) range.right = column;
    }
  }
  used.set(cells, range);
  return range;
}

/** How many rows and columns are shown: what is used, and room to go on. */
export function extent(sheet: Sheet): { rows: number; columns: number } {
  const range = usedRange(sheet);
  return { rows: Math.min(Math.max(1000, (range?.bottom ?? 0) + 201), MAX_ROWS), columns: Math.min(Math.max(52, (range?.right ?? 0) + 11), MAX_COLUMNS) };
}

/** The merged range over a cell. */
export const mergeAt = (sheet: Sheet, row: number, column: number): Range | undefined => sheet.merges?.find(m => contains(m, row, column));

/** A workbook from rows of values, for building one in code; text that starts with '=' is a formula. */
export function createSheet(name = 'Sheet 1', rows: (Scalar | null)[][] = [], rest: Partial<Omit<Sheet, 'name' | 'cells'>> = {}): Sheet {
  const cells: Record<string, Cell> = {};
  rows.forEach((row, r) => row.forEach((value, c) => {
    if (value !== null) cells[cellName(r, c)] = typeof value === 'string' && value.startsWith('=') ? { formula: value.slice(1) } : { value };
  }));
  return { name, cells, ...rest };
}

export const createWorkbook = (sheets: Sheet[] = [createSheet()]): Workbook => ({ sheets });
