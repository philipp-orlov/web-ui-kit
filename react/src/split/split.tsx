// Copyright (c) 2026 Philipp Orlov

import { KeyboardEvent, PointerEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { fitPanes, sashTarget } from '@web-ui-kit/core/split';

export interface SplitProps {
  /** The first pane has a size, the second takes the rest. */
  children: [ReactNode, ReactNode];
  /** The size of the first pane in pixels, until the user moves the sash. */
  size: number;
  minFirst?: number;
  minSecond?: number;
  /** `vertical` stacks the panes. */
  orientation?: 'horizontal' | 'vertical';
  label?: string;
}

/** Two panes with a sash between them, for mouse, touch and the arrow keys. */
export function Split({ children, size, minFirst = 120, minSecond = 240, orientation = 'horizontal', label = 'Resize the panes' }: SplitProps) {
  const host = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(size);
  const drag = useRef<{ from: number; size: number } | null>(null);
  const across = orientation === 'horizontal';
  const extent = useCallback((): number => (across ? host.current?.clientWidth : host.current?.clientHeight) ?? 0, [across]);
  const move = (from: number, delta: number): void => {
    const target = sashTarget(from, extent() - from, minFirst, minSecond, delta);
    if (target !== null) setFirst(target);
  };

  // a smaller container takes from the first pane, down to its minimum
  useEffect(() => {
    if (!host.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const available = extent();
      if (available > 0) {
        setFirst(now => fitPanes([{ size: now, min: minFirst, flexible: false }, { size: 0, min: minSecond, flexible: true }], available)[0]);
      }
    });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [extent, minFirst, minSecond]);

  const key = (event: KeyboardEvent): void => {
    const step = { ArrowLeft: -16, ArrowUp: -16, ArrowRight: 16, ArrowDown: 16 }[event.key];
    if (!step) return;
    event.preventDefault();
    move(first, step);
  };
  const position = (event: PointerEvent): number => (across ? event.clientX : event.clientY);
  return (
    <div className={`wk-split ${orientation}`} ref={host}>
      <div className="pane" style={{ flex: `0 0 ${first}px` }}>
        {children[0]}
      </div>
      <div
        className="sash"
        role="separator"
        aria-label={label}
        aria-orientation={across ? 'vertical' : 'horizontal'}
        aria-valuenow={Math.round(first)}
        aria-valuemin={minFirst}
        tabIndex={0}
        onKeyDown={key}
        onPointerDown={e => {
          drag.current = { from: position(e), size: first };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => drag.current && move(drag.current.size, position(e) - drag.current.from)}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => setFirst(size)}
      />
      <div className="pane rest">{children[1]}</div>
    </div>
  );
}
