// Copyright (c) 2026 Philipp Orlov

// A matrix as colored cells with row and column names: a confusion matrix, or a value for every item over time.

import { inkOn, PlotColors, rampColor } from './colors';
import { PLOT_FONT } from './line-plot';

export interface MatrixOptions {
  width: number;
  height: number;
  rows: readonly string[];
  columns: readonly string[];
  /** Row after row; NaN is an empty cell. */
  values: ArrayLike<number>;
  /** The value of the strongest color. */
  max: number;
  colors: PlotColors;
  /** The text of a cell, written where it fits; '' for none. */
  text?: (value: number, row: number, column: number) => string;
  rowTitle?: string;
  columnTitle?: string;
  /** The cell under the pointer. */
  hover?: { row: number; column: number } | null;
  font?: string;
}

export interface MatrixLayout {
  left: number;
  top: number;
  cellWidth: number;
  cellHeight: number;
  rows: number;
  columns: number;
}

const LABEL_LIMIT = 130;

function cut(context: CanvasRenderingContext2D, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  let s = text;
  while (s.length > 1 && context.measureText(`${s}…`).width > width) s = s.slice(0, -1);
  return `${s}…`;
}

export function matrixLayout(context: CanvasRenderingContext2D, options: MatrixOptions): MatrixLayout {
  context.font = options.font ?? PLOT_FONT;
  const widest = (labels: readonly string[]): number => Math.min(LABEL_LIMIT, Math.max(8, ...labels.map(l => context.measureText(l).width)));
  const left = Math.ceil(widest(options.rows)) + 10 + (options.rowTitle ? 18 : 0);
  const names = widest(options.columns);
  const cellWidth = Math.max(0.5, (options.width - left - 6) / Math.max(1, options.columns.length));
  const slanted = names + 6 > cellWidth;
  const bottom = Math.ceil(slanted ? names : 14) + 10 + (options.columnTitle ? 18 : 0);
  const cellHeight = Math.max(0.5, (options.height - 4 - bottom) / Math.max(1, options.rows.length));
  return { left, top: 4, cellWidth, cellHeight, rows: options.rows.length, columns: options.columns.length };
}

/** The cell at a position of the canvas, or null. */
export function matrixCellAt(layout: MatrixLayout, x: number, y: number): { row: number; column: number } | null {
  const column = Math.floor((x - layout.left) / layout.cellWidth);
  const row = Math.floor((y - layout.top) / layout.cellHeight);
  return row >= 0 && column >= 0 && row < layout.rows && column < layout.columns ? { row, column } : null;
}

export function drawMatrix(context: CanvasRenderingContext2D, options: MatrixOptions): MatrixLayout {
  const { colors, rows, columns, values } = options;
  const layout = matrixLayout(context, options);
  const { left, top, cellWidth, cellHeight } = layout;
  context.clearRect(0, 0, options.width, options.height);
  const gap = Math.min(cellWidth, cellHeight) >= 14 ? 2 : Math.min(cellWidth, cellHeight) >= 6 ? 1 : 0;
  const bottom = top + cellHeight * rows.length;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < columns.length; c++) {
      const value = values[r * columns.length + c];
      const x = left + c * cellWidth;
      const y = top + r * cellHeight;
      const color = Number.isFinite(value) ? rampColor(colors.ramp, options.max > 0 ? value / options.max : 0) : colors.surface;
      context.fillStyle = color;
      // cells without a gap overlap a little: no seams between them
      context.fillRect(x, y, gap ? cellWidth - gap : cellWidth + 0.5, gap ? cellHeight - gap : cellHeight + 0.5);
      const text = options.text && cellHeight >= 14 && Number.isFinite(value) ? options.text(value, r, c) : '';
      if (text && context.measureText(text).width + 6 <= cellWidth) {
        context.fillStyle = inkOn(color);
        context.fillText(text, x + (cellWidth - gap) / 2, y + (cellHeight - gap) / 2 + 0.5);
      }
    }
  }
  if (options.hover) {
    const { row, column } = options.hover;
    context.strokeStyle = colors.text;
    context.lineWidth = 2;
    context.strokeRect(left + column * cellWidth, top + row * cellHeight, Math.max(2, cellWidth - gap), Math.max(2, cellHeight - gap));
  }

  // names: as many as fit, and always the one of the cell under the pointer
  const titleSpace = options.rowTitle ? 18 : 0;
  context.textAlign = 'right';
  const rowStep = Math.max(1, Math.ceil(13 / cellHeight));
  for (let r = 0; r < rows.length; r++) {
    const hovered = options.hover?.row === r;
    if ((r % rowStep || (options.hover && rowStep > 1 && Math.abs(options.hover.row - r) < rowStep)) && !hovered) continue;
    context.fillStyle = hovered ? colors.text : colors.muted;
    context.fillText(cut(context, rows[r], left - 10 - titleSpace), left - 6, top + (r + 0.5) * cellHeight);
  }
  const widest = Math.max(0, ...columns.map(c => context.measureText(c).width));
  const slanted = Math.min(widest, LABEL_LIMIT) + 6 > cellWidth;
  const columnStep = slanted ? Math.max(1, Math.ceil(13 / cellWidth)) : 1;
  for (let c = 0; c < columns.length; c++) {
    const hovered = options.hover?.column === c;
    if ((c % columnStep || (options.hover && columnStep > 1 && Math.abs(options.hover.column - c) < columnStep)) && !hovered) continue;
    context.fillStyle = hovered ? colors.text : colors.muted;
    const x = left + (c + 0.5) * cellWidth;
    if (slanted) {
      context.save();
      context.translate(x, bottom + 6);
      context.rotate(-Math.PI / 2);
      context.textAlign = 'right';
      context.fillText(cut(context, columns[c], LABEL_LIMIT), 0, 0);
      context.restore();
    } else {
      context.textAlign = 'center';
      context.fillText(columns[c], x, bottom + 11);
    }
  }
  context.fillStyle = colors.muted;
  context.textAlign = 'center';
  if (options.columnTitle) context.fillText(options.columnTitle, left + (cellWidth * columns.length) / 2, options.height - 8);
  if (options.rowTitle) {
    context.save();
    context.translate(8, top + (cellHeight * rows.length) / 2);
    context.rotate(-Math.PI / 2);
    context.fillText(options.rowTitle, 0, 0);
    context.restore();
  }
  return layout;
}
