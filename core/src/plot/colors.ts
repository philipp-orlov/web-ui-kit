// Copyright (c) 2026 Philipp Orlov

// The colors of plots, for light and dark surfaces. A canvas cannot read CSS `light-dark()` values, so they are here.

export interface PlotColors {
  /** What a plot stands on, for the rings and gaps between marks. */
  surface: string;
  text: string;
  muted: string;
  grid: string;
  axis: string;
  /**
   * Series colors, used in this order and never repeated: neighbors stay apart for color-blind readers. Checked on the
   * card surfaces of the kit's theme.
   */
  series: readonly string[];
  /** One hue from "nothing" to "most", for magnitudes. */
  ramp: readonly string[];
  good: string;
  warning: string;
  critical: string;
}

export const LIGHT_PLOT: PlotColors = {
  surface: '#ffffff',
  text: '#191919',
  muted: '#666666',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  ramp: ['#f3f8fe', '#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'],
  good: '#0aac23',
  warning: '#fbb315',
  critical: '#dc3c3d',
};

export const DARK_PLOT: PlotColors = {
  surface: '#1a1b1f',
  text: '#efefef',
  muted: '#9c9c9c',
  grid: '#303136',
  axis: '#4a4b50',
  series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
  ramp: ['#202228', '#0e3d7e', '#0f4a96', '#1b64be', '#257de0', '#519ced', '#84b9f3', '#cce3fd'],
  good: '#0aac23',
  warning: '#fbb315',
  critical: '#dc3c3d',
};

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** The color at `t` (0..1) of a ramp, mixed between its steps. */
export function rampColor(ramp: readonly string[], t: number): string {
  const at = Math.min(Math.max(Number.isFinite(t) ? t : 0, 0), 1) * (ramp.length - 1);
  const i = Math.min(Math.floor(at), ramp.length - 2);
  const a = hexToRgb(ramp[i]);
  const b = hexToRgb(ramp[i + 1]);
  const mix = a.map((v, k) => Math.round(v + (b[k] - v) * (at - i)));
  return `#${mix.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Black or white, whichever reads better on `hex`. */
export function inkOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? '#0b0b0b' : '#ffffff';
}
