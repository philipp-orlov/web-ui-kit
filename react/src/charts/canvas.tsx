// Copyright (c) 2026 Philipp Orlov

import { CSSProperties, ReactNode, RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** The size of an element in CSS pixels, kept up to date; 0 before it is on the page. */
export function useSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = (): void => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setSize(old => (old.width === width && old.height === height ? old : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** Calls `draw` with a context in CSS pixels after every render, and again when the fonts of the page are there. */
export function useCanvas(ref: RefObject<HTMLCanvasElement | null>, width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): void {
  const [, setFonts] = useState(false);
  useEffect(() => {
    void document.fonts?.ready.then(() => setFonts(true));
  }, []);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || width <= 0 || height <= 0) return;
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(context);
  });
}

/** A readout beside the pointer, inside the box of a chart. */
export function ChartTooltip({ x, y, width, height, children }: { x: number; y: number; width: number; height: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const box = ref.current;
    if (box && (box.offsetWidth !== size.width || box.offsetHeight !== size.height)) setSize({ width: box.offsetWidth, height: box.offsetHeight });
  });
  const style: CSSProperties = {
    left: x + 14 + size.width > width ? Math.max(0, x - 14 - size.width) : x + 14,
    top: Math.max(0, Math.min(y + 12, height - size.height)),
  };
  return (
    <div className="wk-tooltip" ref={ref} style={style} role="status">
      {children}
    </div>
  );
}
