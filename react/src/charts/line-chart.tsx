// Copyright (c) 2026 Philipp Orlov

import { KeyboardEvent, PointerEvent, useMemo, useRef, useState } from 'react';
import { AxisKind, axisText, drawPlot, nearestIndex, PlotLayout, PlotSeries, ReferenceLine, shortNumber, smoothValues, snapX } from '@web-ui-kit/core/plot';

import { usePlotColors } from '../theme/theme';
import { ChartTooltip, useCanvas, useSize } from './canvas';

export interface LineChartProps {
  series: readonly PlotSeries[];
  /** The name of the chart for screen readers. */
  label: string;
  height?: number;
  xKind?: AxisKind;
  yKind?: 'number' | 'log';
  xLabel?: string;
  /** What the readout writes before the position: `step 120`. */
  xName?: string;
  xRange?: readonly [number, number] | null;
  yRange?: readonly [number, number] | null;
  ignoreOutliers?: boolean;
  diagonal?: boolean;
  references?: readonly ReferenceLine[];
  /** 0..1: draws the smoothed lines over the faint originals. */
  smoothing?: number;
  /** A drag selects a range to zoom to, a double click gives null: the whole range. */
  onZoom?: (range: [number, number] | null) => void;
  /** The crosshair, for charts that move together. The chart keeps its own without them. */
  hoverX?: number | null;
  onHoverX?: (x: number | null) => void;
  /** The text of a value in the readout. */
  format?: (value: number) => string;
  /** On by default for two or more series that are not faint. */
  legend?: boolean;
  /** Shows the numbers as a table in place of the lines. */
  table?: boolean;
}

const MOST_ROWS = 12;

export function LineChart(props: LineChartProps) {
  const { label, height = 220, xKind = 'number', yKind = 'number', xName = '', smoothing = 0, onZoom, format = shortNumber } = props;
  const colors = usePlotColors();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useRef<PlotLayout | null>(null);
  const { width } = useSize(box);
  const [ownHover, setOwnHover] = useState<number | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const series = useMemo(
    () => (smoothing > 0 ? props.series.map(s => (s.faint ? s : { ...s, raw: s.y, y: smoothValues(s.y, smoothing) })) : props.series),
    [props.series, smoothing],
  );
  const hoverX = props.hoverX !== undefined ? props.hoverX : ownHover;
  const hover = (x: number | null): void => {
    setOwnHover(x);
    props.onHoverX?.(x);
  };
  useCanvas(canvas, props.table ? 0 : width, height, context => {
    layout.current = drawPlot(context, {
      width,
      height,
      series,
      colors,
      xKind,
      yKind,
      xLabel: props.xLabel,
      xRange: props.xRange,
      yRange: props.yRange,
      ignoreOutliers: props.ignoreOutliers,
      diagonal: props.diagonal,
      references: props.references,
      hoverX,
      selection: drag,
    });
  });

  const main = series.filter(s => !s.faint);
  const legend = (props.legend ?? main.length > 1) && (
    <ul className="wk-legend">
      {main.map(s => (
        <li key={s.key}>
          <i style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
  if (props.table) return <SeriesTable series={main} label={label} xKind={xKind} xName={xName} format={format} height={height} />;

  const at = (event: PointerEvent): { x: number; y: number } => {
    const r = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - r.left, y: event.clientY - r.top };
  };
  const inPlot = (x: number): number => {
    const l = layout.current!;
    return l.fromX(Math.min(Math.max(x, l.left), l.left + l.width));
  };
  const key = (event: KeyboardEvent): void => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const xs = main.reduce<readonly number[]>((longest, s) => (s.x.length > longest.length ? s.x : longest), []);
    if (event.key === 'Escape') hover(null);
    if (!step || !xs.length) return;
    event.preventDefault();
    const i = hoverX === null ? (step > 0 ? 0 : xs.length - 1) : nearestIndex(xs, hoverX) + step;
    const x = xs[Math.min(Math.max(i, 0), xs.length - 1)];
    hover(x);
    if (layout.current) setPointer({ x: layout.current.toX(x), y: 20 });
  };
  const rows =
    hoverX === null
      ? []
      : main
          .map(s => ({ s, i: nearestIndex(s.x, hoverX) }))
          .filter(r => r.i >= 0)
          .sort((a, b) => (main.length > 8 ? b.s.y[b.i] - a.s.y[a.i] : 0));
  return (
    <div className="wk-chart">
      {legend}
      <div className="plot" ref={box} style={{ height }}>
        <canvas
          ref={canvas}
          style={{ height }}
          role="img"
          aria-label={`${label}. ${main.map(s => `${s.label}: ${s.y.length ? format(s.y[s.y.length - 1]) : 'no data'}`).join(', ')}`}
          tabIndex={0}
          onKeyDown={key}
          onBlur={() => {
            hover(null);
            setPointer(null);
          }}
          onPointerDown={e => {
            if (!onZoom || !layout.current || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const x = inPlot(at(e).x);
            setDrag([x, x]);
          }}
          onPointerMove={e => {
            if (!layout.current) return;
            const p = at(e);
            const x = inPlot(p.x);
            setPointer(p);
            hover(snapX(series, x));
            if (drag) setDrag([drag[0], x]);
          }}
          onPointerUp={() => {
            const l = layout.current;
            if (drag && l && Math.abs(l.toX(drag[1]) - l.toX(drag[0])) > 6) onZoom?.([Math.min(...drag), Math.max(...drag)]);
            setDrag(null);
          }}
          onPointerCancel={() => setDrag(null)}
          onPointerLeave={() => {
            if (drag) return;
            hover(null);
            setPointer(null);
          }}
          onDoubleClick={() => onZoom?.(null)}
        />
        {pointer && hoverX !== null && rows.length > 0 && (
          <ChartTooltip x={pointer.x} y={pointer.y} width={width} height={height}>
            <header>
              {xName} {axisText(xKind, hoverX)}
            </header>
            {rows.slice(0, MOST_ROWS).map(({ s, i }) => (
              <div key={s.key} className="row">
                <i style={{ background: s.color }} />
                <b>{format(s.y[i])}</b>
                <span>{s.label}</span>
              </div>
            ))}
            {rows.length > MOST_ROWS && <footer>and {rows.length - MOST_ROWS} more</footer>}
          </ChartTooltip>
        )}
      </div>
    </div>
  );
}

function SeriesTable({ series, label, xKind, xName, format, height }: { series: readonly PlotSeries[]; label: string; xKind: AxisKind; xName: string; format: (v: number) => string; height: number }) {
  const xs = [...new Set(series.flatMap(s => [...s.x]))].sort((a, b) => a - b);
  const values = series.map(s => new Map(s.x.map((x, i) => [x, s.y[i]])));
  const every = Math.max(1, Math.ceil(xs.length / 500));
  const shown = xs.filter((_, i) => i % every === 0 || i === xs.length - 1);
  return (
    <div className="wk-table" style={{ maxHeight: height + 28 }}>
      <table aria-label={label}>
        <thead>
          <tr>
            <th>{xName || 'x'}</th>
            {series.map(s => (
              <th key={s.key}>{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map(x => (
            <tr key={x}>
              <td>{axisText(xKind, x)}</td>
              {values.map((v, i) => (
                <td key={series[i].key}>{v.has(x) ? format(v.get(x)!) : ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A small line without axes, for a tile: the shape of a series, and its last value as a dot. */
export function TrendLine({ values, color, label, width = 120, height = 32 }: { values: readonly number[]; color?: string; label: string; width?: number; height?: number }) {
  const colors = usePlotColors();
  const step = Math.max(1, Math.floor(values.length / width));
  const points = values.filter((v, i) => Number.isFinite(v) && (i % step === 0 || i === values.length - 1));
  if (points.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const low = Math.min(...points);
  const high = Math.max(...points);
  const x = (i: number): number => 2 + (i / (points.length - 1)) * (width - 8);
  const y = (v: number): number => height - 4 - (high > low ? (v - low) / (high - low) : 0.5) * (height - 8);
  const stroke = color ?? colors.series[0];
  return (
    <svg className="wk-trend" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <polyline points={points.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(points.length - 1)} cy={y(points[points.length - 1])} r="3" fill={stroke} />
    </svg>
  );
}
