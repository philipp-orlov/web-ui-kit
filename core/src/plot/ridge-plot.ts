// Copyright (c) 2026 Philipp Orlov

// Histograms over time as rows of ridges, the oldest at the back: how the distribution of a tensor changes.

import { PlotColors, rampColor } from './colors';
import { PLOT_FONT } from './line-plot';
import { axisTicks, shortNumber } from './scale';

export interface Histogram {
  step: number;
  low: number;
  high: number;
  /** Of equal intervals from low to high. */
  counts: readonly number[];
}

export interface RidgeOptions {
  width: number;
  height: number;
  /** Ascending steps. */
  items: readonly Histogram[];
  colors: PlotColors;
  hover?: number | null;
  font?: string;
}

export interface RidgeLayout {
  left: number;
  width: number;
  range: [number, number];
  /** The baseline of every histogram. */
  bases: number[];
  /** The height of the highest ridge. */
  rise: number;
}

/** The counts of a histogram over `bins` equal intervals of [low, high], spread evenly inside each old interval. */
export function rebin(item: Histogram, low: number, high: number, bins: number): number[] {
  const out = new Array<number>(bins).fill(0);
  const width = (high - low) / bins;
  if (!(width > 0)) return out;
  const old = (item.high - item.low) / item.counts.length;
  item.counts.forEach((count, i) => {
    if (!count) return;
    const from = item.low + i * old;
    if (!(old > 0)) {
      out[Math.min(bins - 1, Math.max(0, Math.floor((from - low) / width)))] += count;
      return;
    }
    const first = Math.max(0, Math.floor((from - low) / width));
    const last = Math.min(bins - 1, Math.floor((from + old - low) / width));
    for (let b = first; b <= last; b++) {
      const part = Math.min(from + old, low + (b + 1) * width) - Math.max(from, low + b * width);
      if (part > 0) out[b] += (count * part) / old;
    }
  });
  return out;
}

/** The value below which a share (0..1) of the counts lies. */
export function histogramQuantile(item: Histogram, share: number): number {
  const total = item.counts.reduce((a, b) => a + b, 0);
  const width = (item.high - item.low) / item.counts.length;
  let seen = 0;
  for (let i = 0; i < item.counts.length; i++) {
    if (item.counts[i] && seen + item.counts[i] >= share * total) return item.low + (i + (share * total - seen) / item.counts[i]) * width;
    seen += item.counts[i];
  }
  return item.high;
}

export function drawRidges(context: CanvasRenderingContext2D, options: RidgeOptions): RidgeLayout {
  const { items, colors } = options;
  context.clearRect(0, 0, options.width, options.height);
  context.font = options.font ?? PLOT_FONT;
  const left = 6;
  const right = 44; // for the steps
  const bottom = options.height - 20;
  const width = Math.max(1, options.width - left - right);
  let low = Math.min(...items.map(i => i.low));
  let high = Math.max(...items.map(i => i.high));
  if (!items.length) [low, high] = [0, 1];
  if (!(high > low)) [low, high] = [low - 0.5, high + 0.5];
  const rise = Math.min((bottom - 8) * (items.length > 1 ? 0.4 : 0.95), 120);
  const bases = items.map((_, i) => (items.length > 1 ? 8 + rise + ((bottom - 8 - rise) * i) / (items.length - 1) : bottom));
  const bins = Math.min(96, Math.max(24, Math.round(width / 5)));
  const shapes = items.map(item => rebin(item, low, high, bins));
  const most = Math.max(1e-12, ...shapes.map((s, i) => Math.max(...s) / Math.max(1, items[i].counts.reduce((a, b) => a + b, 0))));
  const toX = (v: number): number => left + ((v - low) / (high - low)) * width;

  for (const tick of axisTicks('number', low, high, Math.max(2, Math.floor(width / 70)))) {
    const x = Math.round(toX(tick.value)) + 0.5;
    context.strokeStyle = colors.grid;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x, 8);
    context.lineTo(x, bottom);
    context.stroke();
    context.fillStyle = colors.muted;
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.fillText(tick.text, Math.max(x, left + 8), bottom + 6);
  }
  context.textBaseline = 'alphabetic';
  context.textAlign = 'left';
  let free = -Infinity;
  shapes.forEach((shape, i) => {
    const total = Math.max(1, items[i].counts.reduce((a, b) => a + b, 0));
    const hovered = options.hover === i;
    context.beginPath();
    context.moveTo(left, bases[i]);
    shape.forEach((count, b) => context.lineTo(left + ((b + 0.5) / bins) * width, bases[i] - (count / total / most) * rise));
    context.lineTo(left + width, bases[i]);
    // newer steps are stronger
    context.fillStyle = rampColor(colors.ramp, items.length > 1 ? 0.3 + (0.5 * i) / (items.length - 1) : 0.6);
    context.fill();
    context.strokeStyle = hovered ? colors.text : colors.surface;
    context.lineWidth = hovered ? 2 : 1;
    context.stroke();
    if (bases[i] - free >= 13 || hovered) {
      context.fillStyle = hovered ? colors.text : colors.muted;
      context.fillText(shortNumber(items[i].step), left + width + 6, bases[i]);
      free = bases[i];
    }
  });
  return { left, width, range: [low, high], bases, rise };
}

/** The histogram at a height of the canvas: the nearest baseline at or below it; -1 when there is none. */
export function ridgeAt(layout: RidgeLayout, y: number): number {
  const i = layout.bases.findIndex(base => base >= y - 2);
  return i >= 0 ? i : layout.bases.length - 1;
}
