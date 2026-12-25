// Copyright (c) 2026 Philipp Orlov

// Numeric axes: ranges, round tick values and their texts.

import { niceScale } from '../charts/chart';

export type AxisKind = 'number' | 'log' | 'duration' | 'time';

export interface Tick {
  value: number;
  text: string;
}

/** A number for an axis or a readout: enough digits to tell it from its neighbors, exponents only when needed. */
export function shortNumber(value: number, step = 0): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'NaN' : value > 0 ? '∞' : '−∞';
  if (value === 0) return '0';
  const size = Math.abs(value);
  if (size >= 1e15 || size < 1e-4) return trimExponent(value.toExponential(step ? 1 : 2));
  if (step) {
    const [divisor, unit] = size >= 1e9 ? [1e9, 'B'] : size >= 1e6 ? [1e6, 'M'] : size >= 1e4 ? [1e3, 'K'] : [1, ''];
    const decimals = Math.max(0, Math.min(8, -Math.floor(Math.log10(step / divisor) + 1e-9)));
    return `${(value / divisor).toFixed(decimals)}${unit}`;
  }
  if (size >= 1e6) return `${trimZeros((value / 1e6).toPrecision(4))}M`;
  if (size >= 1000) return Math.round(value).toLocaleString('en-US');
  return trimZeros(value.toPrecision(4));
}

const trimZeros = (text: string): string => (text.includes('.') ? text.replace(/\.?0+$/, '') : text);
const trimExponent = (text: string): string => text.replace(/\.?0*e/, 'e').replace('e+', 'e');

/** Seconds as `42 s`, `3 min 20 s`, `2 h 05 min` or `3 d 4 h`. */
export function shortDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '–';
  const s = Math.abs(seconds);
  if (s < 10) return `${trimZeros(seconds.toFixed(1))} s`;
  const whole = Math.round(s);
  if (whole < 60) return `${whole} s`;
  if (whole < 3600) return whole % 60 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${whole / 60} min`;
  const minutes = Math.round(s / 60);
  if (minutes < 1440) return minutes % 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min` : `${minutes / 60} h`;
  const hours = Math.round(s / 3600);
  return hours % 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : `${hours / 24} d`;
}

const DURATION_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];

const clock = (seconds: number, step: number): string => {
  const d = new Date(seconds * 1000);
  const two = (n: number): string => String(n).padStart(2, '0');
  if (step >= 86400) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${two(d.getHours())}:${two(d.getMinutes())}${step < 60 ? `:${two(d.getSeconds())}` : ''}`;
};

/** About `count` ticks inside [min, max]. A log axis has powers of ten, with 2 and 5 between them when there are few. */
export function axisTicks(kind: AxisKind, min: number, max: number, count: number): Tick[] {
  if (!(max > min) || count < 1) return [];
  if (kind === 'log') {
    const from = Math.floor(Math.log10(min));
    const to = Math.ceil(Math.log10(max));
    const every = Math.max(1, Math.ceil((to - from) / Math.max(count, 2)));
    const parts = to - from <= count / 3 ? [1, 2, 5] : [1];
    const out: Tick[] = [];
    for (let e = from; e <= to; e += every) {
      for (const part of parts) {
        const value = part * 10 ** e;
        if (value >= min * 0.999999 && value <= max * 1.000001) out.push({ value, text: shortNumber(value) });
      }
    }
    if (out.length > 1) return out;
    return axisTicks('number', min, max, count); // less than a decade
  }
  let step: number;
  let first: number;
  if (kind === 'number') {
    // a round step can be much wider than the wanted one: a finer step when it leaves less than three ticks
    let wanted = count;
    do {
      step = niceScale(min, max, wanted).step;
      first = Math.ceil(min / step - 1e-9) * step;
    } while (first + 2 * step > max && ++wanted <= count * 3);
  } else {
    const wanted = (max - min) / count;
    step = DURATION_STEPS.find(s => s >= wanted) ?? Math.ceil(wanted / 86400) * 86400;
    if (wanted < 0.5) step = niceScale(min, max, count).step;
    const shift = kind === 'time' ? new Date(min * 1000).getTimezoneOffset() * 60 : 0; // ticks at whole local hours
    first = Math.ceil((min - shift) / step - 1e-9) * step + shift;
  }
  const out: Tick[] = [];
  for (let i = 0; first + i * step <= max + step * 1e-6 && i < 100; i++) {
    const value = Math.abs(first + i * step) < step * 1e-6 ? 0 : first + i * step;
    out.push({ value, text: kind === 'number' ? shortNumber(value, step) : kind === 'duration' ? shortDuration(value) : clock(value, step) });
  }
  return out;
}

/** The text of an exact position on an axis. */
export function axisText(kind: AxisKind, value: number): string {
  if (kind === 'duration') return shortDuration(value);
  if (kind === 'time') return new Date(value * 1000).toLocaleString();
  return shortNumber(value);
}
