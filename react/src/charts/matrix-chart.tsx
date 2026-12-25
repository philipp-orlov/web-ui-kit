// Copyright (c) 2026 Philipp Orlov

import { KeyboardEvent, ReactNode, useRef, useState } from 'react';
import { drawMatrix, MatrixLayout, matrixCellAt } from '@web-ui-kit/core/plot';

import { usePlotColors } from '../theme/theme';
import { ChartTooltip, useCanvas, useSize } from './canvas';

export interface MatrixChartProps {
  label: string;
  rows: readonly string[];
  columns: readonly string[];
  /** Row after row; NaN is an empty cell. */
  values: ArrayLike<number>;
  /** The value of the strongest color; the largest value when not given. */
  max?: number;
  height?: number;
  rowTitle?: string;
  columnTitle?: string;
  /** The text in a cell, where it fits. */
  text?: (value: number, row: number, column: number) => string;
  tooltip: (row: number, column: number) => ReactNode;
  onSelect?: (row: number, column: number) => void;
}

export function MatrixChart({ label, rows, columns, values, max, height = 420, rowTitle, columnTitle, text, tooltip, onSelect }: MatrixChartProps) {
  const colors = usePlotColors();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useRef<MatrixLayout | null>(null);
  const { width } = useSize(box);
  const [hover, setHover] = useState<{ row: number; column: number; x: number; y: number } | null>(null);
  let top = max ?? 0;
  if (max === undefined) for (let i = 0; i < values.length; i++) top = values[i] > top ? values[i] : top;
  useCanvas(canvas, width, height, context => {
    layout.current = drawMatrix(context, { width, height, rows, columns, values, max: top, colors, text, rowTitle, columnTitle, hover });
  });
  const show = (row: number, column: number): void => {
    const l = layout.current!;
    setHover({ row, column, x: l.left + (column + 0.5) * l.cellWidth, y: l.top + (row + 0.5) * l.cellHeight });
  };
  const key = (event: KeyboardEvent): void => {
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
    if (event.key === 'Enter' && hover) onSelect?.(hover.row, hover.column);
    if (!step || !layout.current || !rows.length || !columns.length) return;
    event.preventDefault();
    const from = hover ?? { row: -step[0], column: -step[1] };
    show(Math.min(Math.max(from.row + step[0], 0), rows.length - 1), Math.min(Math.max(from.column + step[1], 0), columns.length - 1));
  };
  return (
    <div className="wk-chart">
      <div className="plot" ref={box} style={{ height }}>
        <canvas
          ref={canvas}
          style={{ height, cursor: onSelect && hover ? 'pointer' : undefined }}
          role="img"
          aria-label={label}
          tabIndex={0}
          onKeyDown={key}
          onBlur={() => setHover(null)}
          onPointerMove={e => {
            const r = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - r.left;
            const y = e.clientY - r.top;
            const cell = layout.current && matrixCellAt(layout.current, x, y);
            setHover(cell ? { ...cell, x, y } : null);
          }}
          onPointerLeave={() => setHover(null)}
          onClick={() => hover && onSelect?.(hover.row, hover.column)}
        />
        {hover && hover.row < rows.length && hover.column < columns.length && (
          <ChartTooltip x={hover.x} y={hover.y} width={width} height={height}>
            {tooltip(hover.row, hover.column)}
          </ChartTooltip>
        )}
      </div>
    </div>
  );
}
