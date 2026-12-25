import { drawPlot, plotLayout, PlotOptions, snapX, xRangeOf, yRangeOf } from './line-plot';
import { hexWithAlpha, inkOn, LIGHT_PLOT, rampColor } from './colors';
import { drawMatrix, matrixCellAt } from './matrix-plot';
import { drawRidges, histogramQuantile, rebin, ridgeAt } from './ridge-plot';
import { axisTicks, shortDuration, shortNumber } from './scale';
import { nearestIndex, quantile, smoothValues } from './series';

/** A context that records the calls; a character is 6 pixels wide. */
function recorder(): { context: CanvasRenderingContext2D; texts: string[]; points: [number, number][] } {
  const texts: string[] = [];
  const points: [number, number][] = [];
  const context = new Proxy({} as Record<string, unknown>, {
    get: (target, name: string) => {
      if (name in target) return target[name];
      if (name === 'measureText') return (t: string) => ({ width: t.length * 6 });
      if (name === 'fillText') return (t: string) => texts.push(t);
      if (name === 'lineTo' || name === 'moveTo') return (x: number, y: number) => points.push([x, y]);
      return () => undefined;
    },
    set: (target, name: string, value) => ((target[name] = value), true),
  });
  return { context: context as unknown as CanvasRenderingContext2D, texts, points };
}

const plot = (more: Partial<PlotOptions> = {}): PlotOptions => ({
  width: 400,
  height: 200,
  colors: LIGHT_PLOT,
  series: [{ key: 'a', label: 'A', color: '#257de0', x: [0, 5, 10], y: [1, 3, 2] }],
  ...more,
});

describe('axis', () => {
  it('has round ticks inside the range', () => {
    expect(axisTicks('number', 0, 1, 5).map(t => t.text)).toEqual(['0', '0.2', '0.4', '0.6', '0.8', '1.0']);
    expect(axisTicks('number', 0, 48000, 4).map(t => t.text)).toEqual(['0', '20K', '40K']);
    expect(axisTicks('number', 3, 3, 4)).toEqual([]);
    expect(axisTicks('number', 0.4821, 0.4899, 3).length).toBeGreaterThanOrEqual(3);
  });
  it('has powers of ten on a log axis, and more for a short range', () => {
    expect(axisTicks('log', 0.001, 10, 5).map(t => t.value)).toEqual([0.001, 0.01, 0.1, 1, 10]);
    expect(axisTicks('log', 1, 10, 6).map(t => t.value)).toEqual([1, 2, 5, 10]);
    expect(axisTicks('log', 1.1, 1.4, 4).length).toBeGreaterThan(1);
  });
  it('steps durations by whole units', () => {
    expect(axisTicks('duration', 0, 400, 4).map(t => t.text)).toEqual(['0 s', '2 min', '4 min', '6 min']);
    expect(shortDuration(7260)).toBe('2 h 01 min');
    expect(shortDuration(3599.7)).toBe('1 h');
    expect(shortDuration(59.7)).toBe('1 min');
    expect(shortDuration(100000)).toBe('1 d 4 h');
  });
  it('writes numbers with the digits that matter', () => {
    expect([0, 0.12345678, 12, 1234.5, 2572280, 0.00001234, 1e-7, NaN].map(v => shortNumber(v))).toEqual(['0', '0.1235', '12', '1,235', '2.572M', '1.23e-5', '1e-7', 'NaN']);
  });
});

describe('series', () => {
  it('smooths like TensorBoard: no bias at the start, gaps stay', () => {
    expect(smoothValues([1, 1, 1], 0.9).every(v => Math.abs(v - 1) < 1e-12)).toBe(true);
    const s = smoothValues([0, NaN, 10], 0.5);
    expect(s[1]).toBeNaN();
    expect(s[2]).toBeCloseTo((0.5 * 10 + 0.25 * 0) / 0.75);
    expect(smoothValues([1, 5], 0)).toEqual([1, 5]);
  });
  it('finds the nearest value', () => {
    expect([-1, 2.4, 2.6, 99].map(x => nearestIndex([0, 5, 10], x))).toEqual([0, 0, 1, 2]);
    expect(nearestIndex([], 1)).toBe(-1);
    expect(quantile([0, 10], 0.25)).toBe(2.5);
  });
});

describe('line plot', () => {
  it('maps data to pixels and back', () => {
    const layout = plotLayout(recorder().context, plot());
    expect(layout.toX(0)).toBe(layout.left);
    expect(layout.toX(10)).toBeCloseTo(layout.left + layout.width);
    expect(layout.fromX(layout.toX(7))).toBeCloseTo(7);
    const log = plotLayout(recorder().context, plot({ xKind: 'log', xRange: [1, 100] }));
    expect(log.fromX(log.left + log.width / 2)).toBeCloseTo(10);
  });
  it('takes the ranges from the data in view', () => {
    expect(xRangeOf(plot())).toEqual([0, 10]);
    expect(yRangeOf(plot(), [4, 6])[0]).toBeCloseTo(2.7 - 0.6 * 0.06); // one value in view: 10 % around it, and the margin
    expect(yRangeOf(plot(), [0, 10])[0]).toBeCloseTo(0.88);
    expect(xRangeOf(plot({ series: [] }))).toEqual([0, 1]);
    const spike = Array.from({ length: 100 }, (_, i) => (i === 3 ? 1e6 : 1 + (i % 10)));
    const options = plot({ ignoreOutliers: true, series: [{ key: 'a', label: '', color: '#000000', x: spike.map((_, i) => i), y: spike }] });
    expect(yRangeOf(options, [0, 99])[1]).toBeLessThan(12);
  });
  it('draws values that are not numbers as gaps', () => {
    const r = recorder();
    drawPlot(r.context, plot({ yKind: 'log', series: [{ key: 'a', label: '', color: '#257de0', x: [0, 1, 2], y: [1, NaN, 0] }] }));
    expect(r.points.flat().every(Number.isFinite)).toBe(true);
  });
  it('keeps the extremes of more points than pixels', () => {
    const y = Array.from({ length: 50000 }, (_, i) => (i === 31234 ? 50 : Math.sin(i)));
    const r = recorder();
    const layout = drawPlot(r.context, plot({ series: [{ key: 'a', label: '', color: '#257de0', x: y.map((_, i) => i), y }] }));
    expect(Math.min(...r.points.map(p => p[1]).filter(v => v > layout.top + 1))).toBeCloseTo(layout.toY(50), 0);
    expect(r.points.length).toBeLessThan(3000);
  });
  it('snaps the crosshair to a point of a series that is not faint', () => {
    const series = [...plot().series, { key: 'b', label: '', color: '#000000', x: [6.1], y: [1], faint: true }];
    expect(snapX(series, 6)).toBe(5);
    expect(snapX([], 6)).toBeNull();
  });
});

describe('matrix', () => {
  const options = { width: 300, height: 200, rows: ['cat', 'dog'], columns: ['cat', 'dog'], values: [5, 1, NaN, 9], max: 9, colors: LIGHT_PLOT };
  it('writes the values that fit and finds the cell under the pointer', () => {
    const r = recorder();
    const layout = drawMatrix(r.context, { ...options, text: String });
    expect(r.texts).toEqual(expect.arrayContaining(['5', '1', '9', 'cat', 'dog']));
    expect(r.texts).not.toContain('NaN');
    expect(matrixCellAt(layout, layout.left + layout.cellWidth * 1.5, layout.top + 1)).toEqual({ row: 0, column: 1 });
    expect(matrixCellAt(layout, 0, 0)).toBeNull();
  });
  it('leaves out names that have no room', () => {
    const names = Array.from({ length: 200 }, (_, i) => `class ${i}`);
    const r = recorder();
    drawMatrix(r.context, { ...options, rows: names, columns: names, values: new Float32Array(40000), text: String });
    expect(r.texts.length).toBeLessThan(80);
  });
});

describe('ridges', () => {
  const item = { step: 1, low: 0, high: 4, counts: [4, 0, 0, 4] };
  it('keeps the total when it changes the intervals', () => {
    expect(rebin(item, -2, 6, 4)).toEqual([0, 4, 4, 0]);
    expect(rebin(item, 0, 4, 7).reduce((a, b) => a + b)).toBeCloseTo(8);
    expect(rebin({ step: 0, low: 3, high: 3, counts: [7] }, 0, 4, 4)).toEqual([0, 0, 0, 7]);
  });
  it('reads quantiles', () => {
    expect(histogramQuantile(item, 0.25)).toBeCloseTo(0.5);
    expect(histogramQuantile(item, 0.75)).toBeCloseTo(3.5);
  });
  it('draws every histogram and finds the one under the pointer', () => {
    const layout = drawRidges(recorder().context, { width: 300, height: 200, colors: LIGHT_PLOT, items: [item, { ...item, step: 2 }, { ...item, step: 3 }] });
    expect(layout.bases.length).toBe(3);
    expect(ridgeAt(layout, layout.bases[1] - 3)).toBe(1);
    expect(ridgeAt(layout, 1000)).toBe(2);
    expect(() => drawRidges(recorder().context, { width: 300, height: 200, colors: LIGHT_PLOT, items: [] })).not.toThrow();
  });
});

describe('colors', () => {
  it('mixes a ramp and picks a readable ink', () => {
    expect(rampColor(['#000000', '#ffffff'], 0.5)).toBe('#808080');
    expect(rampColor(['#000000', '#ffffff'], NaN)).toBe('#000000');
    expect(rampColor(['#000000', '#ffffff'], 2)).toBe('#ffffff');
    expect(inkOn('#ffffff')).toBe('#0b0b0b');
    expect(inkOn('#0e3d7e')).toBe('#ffffff');
    expect(hexWithAlpha('#ff0080', 0.5)).toBe('rgba(255, 0, 128, 0.5)');
  });
});
