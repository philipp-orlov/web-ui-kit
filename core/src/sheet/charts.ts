// Copyright (c) 2026 Philipp Orlov

// The charts of a sheet: which cells hold the names and the numbers, and the picture as SVG.

import { ChartData, ChartKind, PALETTE, drawChart } from '../charts/chart';
import { FontFace } from '../export/primitives';
import { pageToSvg } from '../export/svg';
import { calculatorOf, styleAt } from './calc';
import { Range, SheetChart, Workbook, usedRange } from './model';
import { isDateFormat } from './numfmt';

const FONT = 'system-ui, sans-serif';

/** Where the parts of a chart are; each series is one row or one column of numbers. */
export interface ChartLayout {
  categories?: Range;
  series: { name?: Range; values: Range }[];
}

export function chartLayout(book: Workbook, sheet: number, { range }: Pick<SheetChart, 'range'>): ChartLayout {
  const calculator = calculatorOf(book);
  const at = book.sheets[sheet];
  const bottom = Math.min(range.bottom, Math.max(usedRange(at)?.bottom ?? 0, range.top));
  const { top, left, right } = range;
  const isName = (r: number, c: number): boolean => typeof calculator.value(sheet, r, c) === 'string' || isDateFormat(styleAt(at, r, c)?.format);
  const some = (n: number, test: (i: number) => boolean): boolean => Array.from({ length: Math.max(n, 0) }, (_, i) => i).some(test);
  const empty = calculator.value(sheet, top, left) === null;
  const across = right > left;
  const down = bottom > top;
  // names above numbers, and numbers such as years beside an empty corner
  let titles = down && some(right - left + (across ? 0 : 1), i => isName(top, right - i));
  const labels = across && (some(bottom - top + (down ? 0 : 1), i => isName(bottom - i, left)) || (empty && titles));
  if (!titles && labels && down && empty) titles = true;
  const first = { row: top + (titles ? 1 : 0), column: left + (labels ? 1 : 0) };
  const cell = (r: number, c: number): Range => ({ top: r, bottom: r, left: c, right: c });
  // the longer side holds the categories
  if (bottom - first.row >= right - first.column) {
    return {
      categories: labels ? { top: first.row, bottom, left, right: left } : undefined,
      series: Array.from({ length: right - first.column + 1 }, (_, i) => ({ name: titles ? cell(top, first.column + i) : undefined, values: { top: first.row, bottom, left: first.column + i, right: first.column + i } })),
    };
  }
  return {
    categories: titles ? { top, bottom: top, left: first.column, right } : undefined,
    series: Array.from({ length: bottom - first.row + 1 }, (_, i) => ({ name: labels ? cell(first.row + i, left) : undefined, values: { top: first.row + i, bottom: first.row + i, left: first.column, right } })),
  };
}

const cellsOf = (r: Range): [number, number][] => Array.from({ length: (r.bottom - r.top + 1) * (r.right - r.left + 1) }, (_, i) => [r.top + Math.floor(i / (r.right - r.left + 1)), r.left + (i % (r.right - r.left + 1))]);

export function chartData(book: Workbook, sheet: number, chart: SheetChart): ChartData {
  const calculator = calculatorOf(book);
  const { categories, series } = chartLayout(book, sheet, chart);
  const hidden = calculator.filtered(sheet);
  const shown = (r: Range): [number, number][] => cellsOf(r).filter(([row]) => !hidden.has(row) || r.top === r.bottom);
  return {
    categories: categories ? shown(categories).map(([r, c]) => calculator.text(sheet, r, c)) : shown(series[0].values).map((_, i) => String(i + 1)),
    series: series.map(({ name, values }, i) => ({
      label: name ? calculator.text(sheet, name.top, name.left) : `Series ${i + 1}`,
      color: PALETTE[i % PALETTE.length],
      values: shown(values).map(([r, c]) => {
        const v = calculator.value(sheet, r, c);
        return typeof v === 'number' ? v : null;
      }),
    })),
  };
}

let context: CanvasRenderingContext2D | null = null;

/** The width of a text in pixels; a font is one of CSS. Without a canvas it is a guess. */
export function textWidth(text: string, font: string): number {
  context ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!context) return text.length * parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '14') * 0.55;
  context.font = font;
  return context.measureText(text).width;
}

const KINDS: Record<SheetChart['kind'], ChartKind> = { column: 'bar', bar: 'bar', line: 'line', area: 'area', pie: 'pie', donut: 'pie' };

export function chartSvg(book: Workbook, sheet: number, chart: SheetChart): string {
  const { kind, width, height, title, stacked, labels } = chart;
  const data = chartData(book, sheet, chart);
  const measure = { width: (text: string, face: FontFace, size: number) => textWidth(text, `${face === 'bold' ? '700 ' : ''}${size}px ${FONT}`) };
  const prims = drawChart({ kind: KINDS[kind], stacked, labels, horizontal: kind === 'bar', donut: kind === 'donut' }, data, { x: 0, y: 0, w: width, h: height }, { title, legend: data.series.length > 1 || KINDS[kind] === 'pie' }, measure);
  return pageToSvg({ width, height, prims }, FONT);
}
