// Copyright (c) 2026 Philipp Orlov

import { useRef, useState } from 'react';
import { drawRidges, Histogram, histogramQuantile, RidgeLayout, ridgeAt, shortNumber } from '@web-ui-kit/core/plot';

import { usePlotColors } from '../theme/theme';
import { ChartTooltip, useCanvas, useSize } from './canvas';

/** Histograms of one tensor over the steps. */
export function RidgeChart({ label, items, height = 240, stepName = 'step' }: { label: string; items: readonly Histogram[]; height?: number; stepName?: string }) {
  const colors = usePlotColors();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useRef<RidgeLayout | null>(null);
  const { width } = useSize(box);
  const [hover, setHover] = useState<{ index: number; x: number; y: number } | null>(null);
  useCanvas(canvas, width, height, context => {
    layout.current = drawRidges(context, { width, height, items, colors, hover: hover?.index });
  });
  const item = hover && items[hover.index];
  return (
    <div className="wk-chart">
      <div className="plot" ref={box} style={{ height }}>
        <canvas
          ref={canvas}
          style={{ height }}
          role="img"
          aria-label={label}
          onPointerMove={e => {
            const r = e.currentTarget.getBoundingClientRect();
            const y = e.clientY - r.top;
            setHover(layout.current && items.length ? { index: ridgeAt(layout.current, y), x: e.clientX - r.left, y } : null);
          }}
          onPointerLeave={() => setHover(null)}
        />
        {hover && item && (
          <ChartTooltip x={hover.x} y={hover.y} width={width} height={height}>
            <header>
              {stepName} {shortNumber(item.step)}
            </header>
            {(
              [
                ['maximum', item.high],
                ['95 %', histogramQuantile(item, 0.95)],
                ['median', histogramQuantile(item, 0.5)],
                ['5 %', histogramQuantile(item, 0.05)],
                ['minimum', item.low],
              ] as const
            ).map(([name, value]) => (
              <div key={name} className="row">
                <b>{shortNumber(value)}</b>
                <span>{name}</span>
              </div>
            ))}
          </ChartTooltip>
        )}
      </div>
    </div>
  );
}
