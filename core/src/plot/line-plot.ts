// Copyright (c) 2026 Philipp Orlov

// Lines over a numeric axis on a 2D canvas: linear, logarithmic, time and duration axes, zoom, smoothed lines over their
// faint originals, reference lines and a crosshair. Framework-free: a component owns the canvas and the pointer.

import { hexWithAlpha, PlotColors } from './colors';
import { AxisKind, axisTicks } from './scale';
import { nearestIndex, quantile } from './series';

export interface PlotSeries {
  key: string;
  label: string;
  color: string;
  /** Ascending. */
  x: readonly number[];
  y: readonly number[];
  /** Drawn faintly behind the line: the values before smoothing. */
  raw?: readonly number[];
  dashed?: boolean;
  /** Shade the area under the line. */
  fill?: boolean;
  /** Behind the others, thin: one of many lines that only give the context. */
  faint?: boolean;
}

export interface ReferenceLine {
  axis: 'x' | 'y';
  value: number;
  label: string;
}

export interface PlotOptions {
  width: number;
  height: number;
  series: readonly PlotSeries[];
  colors: PlotColors;
  xKind?: AxisKind;
  yKind?: 'number' | 'log';
  xLabel?: string;
  /** Fixed ranges; the data decides without them. */
  xRange?: readonly [number, number] | null;
  yRange?: readonly [number, number] | null;
  /** The value range leaves out the outer 2.5 % of the values. */
  ignoreOutliers?: boolean;
  /** A line from (0, 0) to (1, 1): a random classifier in an ROC plot, perfect calibration. */
  diagonal?: boolean;
  references?: readonly ReferenceLine[];
  /** The position of the crosshair, in data. */
  hoverX?: number | null;
  /** The part that a drag selects, in data. */
  selection?: readonly [number, number] | null;
  font?: string;
}

export interface PlotLayout {
  left: number;
  top: number;
  width: number;
  height: number;
  xRange: [number, number];
  yRange: [number, number];
  toX(value: number): number;
  toY(value: number): number;
  fromX(pixel: number): number;
}

export const PLOT_FONT = '11px Roboto, system-ui, sans-serif';

const TOP = 8;
const RIGHT = 12;

function widen(low: number, high: number, log: boolean): [number, number] {
  if (low < high) return [low, high];
  if (log) return [low / 2, high * 2];
  const pad = Math.abs(low) > 0 ? Math.abs(low) * 0.1 : 1;
  return [low - pad, high + pad];
}

export function xRangeOf(options: PlotOptions): [number, number] {
  if (options.xRange) return [options.xRange[0], options.xRange[1]];
  const log = options.xKind === 'log';
  let low = Infinity;
  let high = -Infinity;
  for (const s of options.series) {
    if (!s.x.length) continue;
    low = Math.min(low, log ? (s.x.find(x => x > 0) ?? Infinity) : s.x[0]);
    high = Math.max(high, s.x[s.x.length - 1]);
  }
  return low <= high ? widen(low, high, log) : [0, 1];
}

export function yRangeOf(options: PlotOptions, xRange: readonly [number, number]): [number, number] {
  if (options.yRange) return [options.yRange[0], options.yRange[1]];
  const log = options.yKind === 'log';
  const values: number[] = [];
  for (const s of options.series) {
    for (const ys of s.raw ? [s.y, s.raw] : [s.y]) {
      for (let i = 0; i < s.x.length; i++) {
        if (s.x[i] >= xRange[0] && s.x[i] <= xRange[1] && Number.isFinite(ys[i]) && (!log || ys[i] > 0)) values.push(ys[i]);
      }
    }
  }
  if (!values.length) return log ? [0.1, 1] : [0, 1];
  values.sort((a, b) => a - b);
  const cut = options.ignoreOutliers && values.length > 20 ? 0.025 : 0;
  const [low, high] = widen(quantile(values, cut), quantile(values, 1 - cut), log);
  if (log) return [low / (high / low) ** 0.05, high * (high / low) ** 0.05];
  const pad = (high - low) * 0.06;
  // no room below zero for values that are never negative
  return [low >= 0 && low - pad < 0 ? 0 : low - pad, high + pad];
}

export function plotLayout(context: CanvasRenderingContext2D, options: PlotOptions): PlotLayout {
  context.font = options.font ?? PLOT_FONT;
  const xRange = xRangeOf(options);
  const yRange = yRangeOf(options, xRange);
  const bottom = options.xLabel ? 34 : 20;
  const height = Math.max(1, options.height - TOP - bottom);
  const ticks = axisTicks(options.yKind ?? 'number', yRange[0], yRange[1], Math.max(2, Math.floor(height / 42)));
  const left = Math.ceil(Math.max(18, ...ticks.map(t => context.measureText(t.text).width))) + 10;
  const width = Math.max(1, options.width - left - RIGHT);
  const forward = (log: boolean, v: number): number => (log ? Math.log10(Math.max(v, 1e-300)) : v);
  const xLog = options.xKind === 'log';
  const yLog = options.yKind === 'log';
  const [x0, x1] = xRange.map(v => forward(xLog, v));
  const [y0, y1] = yRange.map(v => forward(yLog, v));
  return {
    left,
    top: TOP,
    width,
    height,
    xRange,
    yRange,
    toX: v => left + ((forward(xLog, v) - x0) / (x1 - x0)) * width,
    toY: v => TOP + height - ((forward(yLog, v) - y0) / (y1 - y0)) * height,
    fromX: pixel => {
      const v = x0 + ((pixel - left) / width) * (x1 - x0);
      return xLog ? 10 ** v : v;
    },
  };
}

function strokeValues(context: CanvasRenderingContext2D, layout: PlotLayout, xs: readonly number[], ys: readonly number[], log: boolean): void {
  // Only what is in view, and one point on each side of it. Many points on one pixel column become their extremes.
  let first = 0;
  let last = xs.length - 1;
  while (first < last && xs[first + 1] < layout.xRange[0]) first++;
  while (last > first && xs[last - 1] > layout.xRange[1]) last--;
  const valid = (i: number): boolean => Number.isFinite(ys[i]) && (!log || ys[i] > 0);
  const dense = last - first > layout.width * 3;
  context.beginPath();
  let open = false;
  for (let i = first; i <= last; i++) {
    if (!valid(i)) {
      open = false;
      continue;
    }
    const x = layout.toX(xs[i]);
    if (dense) {
      const column = Math.floor(x);
      let low = ys[i];
      let high = ys[i];
      while (i < last && valid(i + 1) && Math.floor(layout.toX(xs[i + 1])) === column) {
        i++;
        low = Math.min(low, ys[i]);
        high = Math.max(high, ys[i]);
      }
      if (open) context.lineTo(x, layout.toY(low));
      else context.moveTo(x, layout.toY(low));
      context.lineTo(x, layout.toY(high));
      context.lineTo(x, layout.toY(ys[i]));
    } else if (open) context.lineTo(x, layout.toY(ys[i]));
    else context.moveTo(x, layout.toY(ys[i]));
    open = true;
  }
  context.stroke();
}

/** Draws the plot into `context`, which is scaled to CSS pixels. */
export function drawPlot(context: CanvasRenderingContext2D, options: PlotOptions): PlotLayout {
  const { colors } = options;
  const layout = plotLayout(context, options);
  const { left, top, width, height } = layout;
  const right = left + width;
  const bottom = top + height;
  const yLog = options.yKind === 'log';
  context.clearRect(0, 0, options.width, options.height);
  context.lineWidth = 1;

  context.textBaseline = 'middle';
  context.textAlign = 'right';
  for (const tick of axisTicks(options.yKind ?? 'number', layout.yRange[0], layout.yRange[1], Math.max(2, Math.floor(height / 42)))) {
    const y = Math.round(layout.toY(tick.value)) + 0.5;
    context.strokeStyle = colors.grid;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.fillStyle = colors.muted;
    context.fillText(tick.text, left - 6, y);
  }
  context.strokeStyle = colors.axis;
  context.beginPath();
  context.moveTo(left, Math.round(bottom) + 0.5);
  context.lineTo(right, Math.round(bottom) + 0.5);
  context.stroke();
  context.textBaseline = 'top';
  context.fillStyle = colors.muted;
  let free = -Infinity; // where the last text ended
  for (const tick of axisTicks(options.xKind ?? 'number', layout.xRange[0], layout.xRange[1], Math.max(2, Math.floor(width / 80)))) {
    const half = context.measureText(tick.text).width / 2;
    const x = Math.min(Math.max(layout.toX(tick.value), left + half - 8), options.width - half - 2);
    if (x - half < free + 8) continue;
    free = x + half;
    context.textAlign = 'center';
    context.fillText(tick.text, x, bottom + 6);
  }
  if (options.xLabel) context.fillText(options.xLabel, left + width / 2, bottom + 20);

  context.save();
  context.beginPath();
  context.rect(left, top - 2, width + 2, height + 3);
  context.clip();
  if (options.selection) {
    const a = layout.toX(options.selection[0]);
    const b = layout.toX(options.selection[1]);
    context.fillStyle = hexWithAlpha(colors.series[0], 0.12);
    context.fillRect(Math.min(a, b), top, Math.abs(b - a), height);
  }
  if (options.diagonal) {
    context.setLineDash([6, 4]);
    context.strokeStyle = colors.axis;
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(layout.toX(0), layout.toY(0));
    context.lineTo(layout.toX(1), layout.toY(1));
    context.stroke();
    context.setLineDash([]);
  }
  context.lineJoin = 'round';
  context.lineCap = 'round';
  const back = options.series.filter(s => s.faint);
  const faintness = Math.max(0.12, 0.35 * Math.min(1, 12 / Math.max(1, back.length))); // many lines must not become a block
  for (const s of [...back, ...options.series.filter(o => !o.faint)]) {
    if (s.raw) {
      context.strokeStyle = hexWithAlpha(s.color, 0.28);
      context.lineWidth = 1;
      strokeValues(context, layout, s.x, s.raw, yLog);
    }
    if (s.fill && s.x.length > 1) {
      context.fillStyle = hexWithAlpha(s.color, 0.1);
      context.beginPath();
      context.moveTo(layout.toX(s.x[0]), bottom);
      s.x.forEach((x, i) => Number.isFinite(s.y[i]) && context.lineTo(layout.toX(x), layout.toY(s.y[i])));
      context.lineTo(layout.toX(s.x[s.x.length - 1]), bottom);
      context.fill();
    }
    context.strokeStyle = s.faint ? hexWithAlpha(s.color, faintness) : s.color;
    context.lineWidth = s.faint ? 1 : 2;
    context.setLineDash(s.dashed ? [6, 5] : []);
    strokeValues(context, layout, s.x, s.y, yLog);
    context.setLineDash([]);
    if (s.x.length === 1 && Number.isFinite(s.y[0])) dot(context, layout.toX(s.x[0]), layout.toY(s.y[0]), s.color, colors.surface);
  }
  for (const line of options.references ?? []) {
    context.setLineDash([6, 4]);
    context.strokeStyle = colors.muted;
    context.lineWidth = 1.5;
    context.beginPath();
    context.fillStyle = colors.muted;
    if (line.axis === 'y') {
      const y = layout.toY(line.value);
      context.moveTo(left, y);
      context.lineTo(right, y);
      context.textAlign = 'right';
      context.textBaseline = 'bottom';
      context.fillText(line.label, right - 2, y - 3);
    } else {
      const x = layout.toX(line.value);
      context.moveTo(x, top);
      context.lineTo(x, bottom);
      const fits = x + 6 + context.measureText(line.label).width < right;
      context.textAlign = fits ? 'left' : 'right';
      context.textBaseline = 'top';
      context.fillText(line.label, x + (fits ? 5 : -5), top + 1);
    }
    context.stroke();
    context.setLineDash([]);
  }
  if (options.hoverX !== null && options.hoverX !== undefined) {
    const x = layout.toX(options.hoverX);
    context.strokeStyle = colors.muted;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(Math.round(x) + 0.5, top);
    context.lineTo(Math.round(x) + 0.5, bottom);
    context.stroke();
    for (const s of options.series) {
      const i = s.faint ? -1 : nearestIndex(s.x, options.hoverX);
      if (i >= 0 && Number.isFinite(s.y[i]) && (!yLog || s.y[i] > 0)) dot(context, layout.toX(s.x[i]), layout.toY(s.y[i]), s.color, colors.surface);
    }
  }
  context.restore();
  return layout;
}

function dot(context: CanvasRenderingContext2D, x: number, y: number, color: string, ring: string): void {
  context.beginPath();
  context.arc(x, y, 4, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = ring;
  context.stroke();
}

/** The position where a crosshair at `x` snaps to: the nearest x of any series that is not faint. */
export function snapX(series: readonly PlotSeries[], x: number): number | null {
  let best: number | null = null;
  for (const s of series) {
    const i = s.faint ? -1 : nearestIndex(s.x, x);
    if (i >= 0 && (best === null || Math.abs(s.x[i] - x) < Math.abs(best - x))) best = s.x[i];
  }
  return best;
}
