// Copyright (c) 2026 Philipp Orlov

// How a cell is drawn, for the grid and for printing.

import { CellError, Calculator, Result, styleAt } from './calc';
import { textWidth, chartSvg } from './charts';
import { Cell, CellStyle, DEFAULT_SIZE, Range, ROW_HEIGHT, COLUMN_WIDTH, Sheet, Workbook, cellName, mergeAt, overlaps, placeOf, usedRange, union } from './model';
import { general } from './numfmt';

/** The room at both sides of a text, in pixels at 100%. */
export const PADDING = 4;
const FAMILY = 'Calibri, Carlito, "Helvetica Neue", Arial, sans-serif';

export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const fontPixels = (style: CellStyle | undefined, zoom = 1): number => Math.round(((style?.size ?? DEFAULT_SIZE) * 4 * zoom * 100) / 3) / 100;
/** The font as in CSS. */
export const fontOf = (style: CellStyle | undefined, zoom = 1): string => `${style?.italic ? 'italic ' : ''}${style?.bold ? '700 ' : ''}${fontPixels(style, zoom)}px ${style?.font ? `"${style.font.replace(/["\\;{}<>]/g, '')}", ${FAMILY}` : FAMILY}`;

const widths = new Map<string, number>();
export function measure(text: string, font: string): number {
  const key = font + '\n' + text;
  let width = widths.get(key);
  if (width === undefined) {
    if (widths.size > 20000) widths.clear();
    widths.set(key, (width = textWidth(text, font)));
  }
  return width;
}

export const alignOf = (value: Result, style: CellStyle | undefined): 'left' | 'center' | 'right' => style?.align ?? (value instanceof CellError || typeof value === 'boolean' ? 'center' : typeof value === 'number' ? 'right' : 'left');

/** A number that fits into its column: with fewer digits when it has no format, else as ####. */
export function fitNumber(value: number, text: string, style: CellStyle | undefined, room: number, font: string): string {
  if (measure(text, font) <= room) return text;
  if (!style?.format) {
    for (let digits = 10; digits > 0; digits--) {
      const shorter = general(Number(value.toPrecision(digits)));
      if (Number(shorter) !== 0 && Math.trunc(Number(shorter)) === Math.trunc(value) && measure(shorter, font) <= room) return shorter;
    }
  }
  return '#'.repeat(Math.max(Math.floor(room / measure('#', font)), 1));
}

const VALIGN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };
const JUSTIFY = { left: 'flex-start', center: 'center', right: 'flex-end' };

/** The CSS of a cell's text, without its place and its fill. */
export function cellCss(value: Result, style: CellStyle | undefined, color: string | undefined, zoom = 1): string {
  const align = alignOf(value, style);
  const lines = [style?.underline && 'underline', style?.strike && 'line-through'].filter(Boolean).join(' ');
  const b = style?.borders;
  const border = b ? (['top', 'right', 'bottom', 'left'] as const).filter(s => b[s]).map(s => `;border-${s}:1px solid ${b[s]}`).join('') : '';
  return `font:${fontOf(style, zoom)};line-height:1.22;padding:${zoom}px ${PADDING * zoom}px;align-items:${VALIGN[style?.valign ?? 'bottom']};justify-content:${JUSTIFY[align]};text-align:${align}${color ?? style?.color ? `;color:${color ?? style?.color}` : ''}${lines ? `;text-decoration:${lines}` : ''}${border}`;
}

/** How many lines a text takes in a width, by words. */
export function lineCount(text: string, room: number, font: string): number {
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    lines++;
    let width = 0;
    for (const word of paragraph.match(/\S+\s*|\s+/g) ?? []) {
      const w = measure(word.trimEnd(), font);
      if (width > 0 && width + w > room) {
        lines++;
        width = 0;
      }
      for (width += w; width > room && room > 0; width -= room) lines++; // a word longer than a line
      width += measure(word, font) - w;
    }
  }
  return lines;
}

/** The heights of the rows that follow from large text and from text that wraps. */
export function naturalHeights(calculator: Calculator, sheet: number): Map<number, number> {
  const at = calculator.book.sheets[sheet];
  const out = new Map<number, number>();
  const normal = at.rowHeight ?? ROW_HEIGHT;
  for (const name in at.cells) {
    const cell: Cell = at.cells[name];
    const style = cell.style ?? (at.columnStyles && styleAt(at, placeOf(name).row, placeOf(name).column));
    if (!style || (!style.wrap && (style.size ?? 0) <= DEFAULT_SIZE)) continue;
    const { row, column } = placeOf(name);
    if (at.heights?.[row] !== undefined) continue;
    const merge = mergeAt(at, row, column);
    if (merge && merge.top !== merge.bottom) continue;
    let lines = 1;
    if (style.wrap && (cell.value !== undefined || cell.formula !== undefined)) {
      let room = -2 * PADDING;
      for (let c = column; c <= (merge?.right ?? column); c++) room += at.widths?.[c] ?? at.columnWidth ?? COLUMN_WIDTH;
      if (room > 0) lines = lineCount(calculator.text(sheet, row, column), room, fontOf(style));
    }
    const height = Math.ceil(lines * fontPixels(style) * 1.22 + 4);
    if (height > Math.max(out.get(row) ?? 0, normal)) out.set(row, height);
  }
  return out;
}

export const widthOf = (sheet: Sheet, column: number): number => sheet.widths?.[column] ?? sheet.columnWidth ?? COLUMN_WIDTH;

/** What is left of a sheet's range when rows and columns without anything in sight at the end are left out. */
function printRange(book: Workbook, sheet: number): Range | null {
  const at = book.sheets[sheet];
  let range = usedRange(at);
  for (const c of at.charts ?? []) {
    // the last column and row that a chart reaches
    let [column, row, x, y] = [0, 0, c.x + c.width, c.y + c.height];
    while (x > widthOf(at, column)) x -= widthOf(at, column++);
    while (y > (at.heights?.[row] ?? at.rowHeight ?? ROW_HEIGHT)) y -= at.heights?.[row++] ?? at.rowHeight ?? ROW_HEIGHT;
    const end = { top: 0, left: 0, bottom: row, right: column };
    range = range ? union(range, end) : end;
  }
  for (const m of at.merges ?? []) if (range && overlaps(range, m)) range = union(range, m);
  return range && { ...range, top: 0, left: 0 };
}

/** A sheet as a page of HTML, to print. */
export function sheetHtml(calculator: Calculator, sheet: number): string {
  const { book } = calculator;
  const at = book.sheets[sheet];
  const range = printRange(book, sheet);
  if (!range) return '';
  const hidden = calculator.filtered(sheet);
  const natural = naturalHeights(calculator, sheet);
  const columns = Array.from({ length: range.right + 1 }, (_, c) => c).filter(c => widthOf(at, c) > 0);
  const height = (r: number): number => (hidden.has(r) ? 0 : at.heights?.[r] ?? natural.get(r) ?? at.rowHeight ?? ROW_HEIGHT);
  const rows: string[] = [];
  for (let r = 0; r <= range.bottom; r++) {
    if (!height(r)) continue;
    const cells = columns.map(c => {
      const merge = mergeAt(at, r, c);
      if (merge && (merge.top !== r || merge.left !== c)) return '';
      const style = styleAt(at, r, c);
      const value = calculator.value(sheet, r, c);
      const { text, color } = calculator.shown(sheet, r, c);
      const size = merge ? ` colspan="${columns.filter(i => i >= merge.left && i <= merge.right).length}" rowspan="${Array.from({ length: merge.bottom - r + 1 }, (_, i) => r + i).filter(height).length}"` : '';
      const empty = at.cells[cellName(r, c + 1)]?.value === undefined && at.cells[cellName(r, c + 1)]?.formula === undefined;
      const flow = style?.wrap ? 'white-space:pre-wrap' : typeof value === 'string' && empty ? 'white-space:pre;overflow:visible' : 'white-space:pre;overflow:hidden';
      const room = widthOf(at, c) - 2 * PADDING;
      const fitted = typeof value === 'number' && !merge ? fitNumber(value, text, style, room, fontOf(style)) : text;
      // both sides of a line name the same color, for the browser draws only one of them
      const line = (own: string | undefined, beside: string | undefined): string | undefined => own ?? beside ?? (at.hideGridlines || style?.fill ? undefined : '#e3e3e3');
      const borders = {
        top: line(style?.borders?.top, r ? styleAt(at, r - 1, c)?.borders?.bottom : undefined),
        right: line(style?.borders?.right, styleAt(at, r, (merge?.right ?? c) + 1)?.borders?.left),
        bottom: line(style?.borders?.bottom, styleAt(at, (merge?.bottom ?? r) + 1, c)?.borders?.top),
        left: line(style?.borders?.left, c ? styleAt(at, r, c - 1)?.borders?.right : undefined),
      };
      return `<td${size} style="${escapeHtml(cellCss(value, { ...style, borders }, color))};vertical-align:${style?.valign ?? 'bottom'};${flow}${style?.fill ? `;background:${style.fill}` : ''}">${escapeHtml(fitted)}</td>`;
    });
    rows.push(`<tr style="height:${height(r)}px">${cells.join('')}</tr>`);
  }
  const width = columns.reduce((sum, c) => sum + widthOf(at, c), 0);
  const charts = (at.charts ?? []).map(c => `<div style="position:absolute;left:${c.x}px;top:${c.y}px;width:${c.width}px;height:${c.height}px">${chartSvg(book, sheet, c)}</div>`).join('');
  // a wide sheet lies down, and shrinks until it fits
  const wide = width > 700;
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(at.name)}</title><style>@page{margin:1cm;size:${wide ? 'landscape' : 'portrait'}}body{margin:0;zoom:${Math.min(1, (wide ? 1000 : 700) / width).toFixed(3)};-webkit-print-color-adjust:exact;print-color-adjust:exact}main{position:relative;width:${width}px}table{border-collapse:collapse;table-layout:fixed;width:${width}px}tr{break-inside:avoid}td{box-sizing:border-box}</style>` +
    `<main><table><colgroup>${columns.map(c => `<col style="width:${widthOf(at, c)}px">`).join('')}</colgroup>${rows.join('')}</table>${charts}</main>`;
}
