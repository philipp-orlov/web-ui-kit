// Copyright (c) 2026 Philipp Orlov

import { ReactNode, useRef, useState } from 'react';
import { axisTicks, shortNumber } from '@web-ui-kit/core/plot';

import { usePlotColors } from '../theme/theme';
import { ChartTooltip, useSize } from './canvas';

export interface Bar {
  key: string;
  label: string;
  value: number;
  color?: string;
  /** What the pointer shows beside the value. */
  detail?: ReactNode;
}

/** Horizontal bars with names and values: a ranked list. With `onSelect`, the names are buttons. */
export function BarList({ label, bars, max, format = shortNumber, onSelect }: { label: string; bars: readonly Bar[]; max?: number; format?: (value: number) => string; onSelect?: (key: string) => void }) {
  const colors = usePlotColors();
  const top = max ?? Math.max(1e-12, ...bars.map(b => b.value));
  return (
    <ul className="wk-bars" aria-label={label}>
      {bars.map(b => (
        <li key={b.key} title={typeof b.detail === 'string' ? b.detail : b.label}>
          {onSelect ? (
            <button type="button" className="name" onClick={() => onSelect(b.key)}>
              {b.label}
            </button>
          ) : (
            <span className="name">{b.label}</span>
          )}
          <span className="track">
            <i style={{ width: `${Math.max(0, Math.min(1, b.value / top)) * 100}%`, background: b.color ?? colors.series[0] }} />
          </span>
          <b>{format(b.value)}</b>
        </li>
      ))}
    </ul>
  );
}

export interface Column {
  key: string;
  /** Under the column, where it fits. */
  label: string;
  value: number;
  /** A mark across the column: the value it should have. */
  target?: number;
  detail?: ReactNode;
}

/** Vertical columns over ordered bins. */
export function ColumnChart({ label, columns, max, height = 200, xLabel, format = shortNumber }: { label: string; columns: readonly Column[]; max?: number; height?: number; xLabel?: string; format?: (value: number) => string }) {
  const colors = usePlotColors();
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box);
  const [hover, setHover] = useState<number | null>(null);
  const left = 44;
  const bottom = height - (xLabel ? 36 : 20);
  const top = 8;
  const most = max ?? Math.max(1e-12, ...columns.map(c => c.value)) * 1.05;
  const slot = Math.max(1, (width - left - 8) / Math.max(1, columns.length));
  const bar = Math.max(1, Math.min(24, slot - 2));
  const y = (v: number): number => bottom - (Math.min(v, most) / most) * (bottom - top);
  const every = Math.max(1, Math.ceil((Math.max(0, ...columns.map(c => c.label.length)) * 6.2 + 6) / slot));
  const h = hover !== null ? columns[hover] : undefined;
  return (
    <div className="wk-chart">
      <div className="plot" ref={box} style={{ height }} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={label}>
            {axisTicks('number', 0, most, Math.max(2, Math.floor((bottom - top) / 42))).map(t => (
              <g key={t.value}>
                <line x1={left} x2={width - 8} y1={Math.round(y(t.value)) + 0.5} y2={Math.round(y(t.value)) + 0.5} stroke={t.value ? colors.grid : colors.axis} />
                <text x={left - 6} y={y(t.value)} dy="0.32em" textAnchor="end">
                  {t.text}
                </text>
              </g>
            ))}
            {columns.map((c, i) => {
              const x = left + i * slot + (slot - bar) / 2;
              const tall = Math.max(0, bottom - y(c.value));
              const r = Math.min(4, bar / 2, tall);
              return (
                <g key={c.key} onPointerEnter={() => setHover(i)}>
                  <rect x={left + i * slot} y={top} width={slot} height={bottom - top} fill="transparent" />
                  {tall > 0 && (
                    <path d={`M${x} ${bottom}V${bottom - tall + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${bottom}z`} fill={colors.series[0]} opacity={hover === null || hover === i ? 1 : 0.6} />
                  )}
                  {c.target !== undefined && <line x1={x - 2} x2={x + bar + 2} y1={y(c.target)} y2={y(c.target)} stroke={colors.text} strokeWidth="2" />}
                  {i % every === 0 && (
                    <text x={left + (i + 0.5) * slot} y={bottom + 14} textAnchor="middle">
                      {c.label}
                    </text>
                  )}
                </g>
              );
            })}
            {xLabel && (
              <text x={left + (width - left - 8) / 2} y={height - 4} textAnchor="middle">
                {xLabel}
              </text>
            )}
          </svg>
        )}
        {h && (
          <ChartTooltip x={left + (hover! + 0.5) * slot} y={y(h.value)} width={width} height={height}>
            <header>{h.label}</header>
            <div className="row">
              <b>{format(h.value)}</b>
            </div>
            {h.detail}
          </ChartTooltip>
        )}
      </div>
    </div>
  );
}

/** One whole in parts, with a legend that has the amounts. */
export function PartsBar({ label, parts, format = shortNumber }: { label: string; parts: readonly Bar[]; format?: (value: number) => string }) {
  const colors = usePlotColors();
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  const color = (p: Bar, i: number): string => p.color ?? colors.series[i % colors.series.length];
  return (
    <div className="wk-parts" role="img" aria-label={`${label}: ${parts.map(p => `${p.label} ${format(p.value)}`).join(', ')}`}>
      <div className="bar">
        {parts.map((p, i) => p.value > 0 && <i key={p.key} style={{ flex: `${p.value / total} 1 0`, background: color(p, i) }} title={`${p.label}: ${format(p.value)}`} />)}
      </div>
      <ul>
        {parts.map((p, i) => (
          <li key={p.key} title={typeof p.detail === 'string' ? p.detail : undefined}>
            <i style={{ background: color(p, i) }} />
            <span>{p.label}</span>
            <b>{format(p.value)}</b>
            <small>{total > 0 ? `${((100 * p.value) / total).toFixed(1)} %` : ''}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}
