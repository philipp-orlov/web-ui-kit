// Copyright (c) 2026 Philipp Orlov

import { KeyboardEvent, memo, PointerEvent, Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GraphBox, graphPath, layoutGraph } from '@web-ui-kit/core/graph';
import { inkOn } from '@web-ui-kit/core/plot';

import { IconButton } from '../controls/basics';

/** One part of a node: a colored title, and lines under it. */
export interface GraphBlock {
  title: string;
  /** At the right of the title. */
  note?: string;
  /** A hex color; without it the title has the color of the page. */
  color?: string;
  lines?: { name: string; value: string }[];
}

export interface GraphViewNode {
  id: string;
  /** The container that holds the node. */
  parent?: string;
  /** From the top to the bottom. A container shows only the first title. */
  blocks: GraphBlock[];
  /** Shows a button: the node has more to show, or is a container that can close. */
  toggle?: 'open' | 'close';
}

export interface GraphViewEdge {
  from: string;
  to: string;
  /** Written once where the edges of a node start. */
  label?: string;
}

export interface GraphViewHandle {
  /** Shows the whole graph. */
  fit: () => void;
  /** Brings a node into the middle. */
  show: (id: string) => void;
}

export interface GraphViewProps {
  label: string;
  nodes: readonly GraphViewNode[];
  edges: readonly GraphViewEdge[];
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  onToggle?: (id: string) => void;
  ref?: Ref<GraphViewHandle>;
}

const TITLE = 24;
const LINE = 16;
const SIDE = 10;
const BUTTON = 20;
const OPTIONS = { nodeGap: 30, rankGap: 40, padding: 18, title: 30 };
const SMALLEST = 0.01;
const LARGEST = 3;

interface View {
  x: number;
  y: number;
  scale: number;
}

let pen: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
function textWidth(text: string, bold: boolean): number {
  const key = `${bold ? 'b' : 'n'}${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    pen ??= document.createElement('canvas').getContext('2d');
    if (pen) pen.font = bold ? '500 12px Roboto, sans-serif' : '11px Roboto, sans-serif';
    width = pen?.measureText(text).width ?? text.length * 6;
    widths.set(key, width);
  }
  return width;
}

function sizeOf({ blocks, toggle }: GraphViewNode): { width: number; height: number } {
  let width = 60;
  let height = 0;
  blocks.forEach(({ title, note, lines = [] }, i) => {
    width = Math.max(width, textWidth(title, true) + (note ? textWidth(note, false) + 12 : 0) + (toggle && !i ? BUTTON : 0) + 2 * SIDE);
    for (const l of lines) width = Math.max(width, textWidth(l.name, false) + textWidth(l.value, false) + 12 + 2 * SIDE);
    height += TITLE + (lines.length ? lines.length * LINE + 6 : 0);
  });
  return { width: Math.ceil(width), height };
}

/** A rectangle with round corners at the top, the bottom, or both. */
const rounded = (w: number, y: number, h: number, top: number, bottom: number): string =>
  `M0 ${y + top}a${top} ${top} 0 0 1 ${top} ${-top}h${w - 2 * top}a${top} ${top} 0 0 1 ${top} ${top}v${h - top - bottom}a${bottom} ${bottom} 0 0 1 ${-bottom} ${bottom}h${2 * bottom - w}a${bottom} ${bottom} 0 0 1 ${-bottom} ${-bottom}z`;

/**
 * A directed graph from the top to the bottom, with nodes that open into the graph inside them. Drag to move it, zoom
 * with a pinch or with Ctrl and the wheel. The arrow keys go from node to node, Enter opens and closes.
 */
export function GraphView({ label, nodes, edges, selected = null, onSelect, onToggle, ref }: GraphViewProps) {
  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  const view = useRef<View | null>(null);
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    // the sizes of the texts are right only with the font of the page
    let gone = false;
    void document.fonts?.load('500 12px Roboto').then(() => document.fonts.load('11px Roboto')).then(() => {
      if (gone) return;
      widths.clear();
      setFonts(1);
    }, () => undefined);
    return () => void (gone = true);
  }, []);
  const layout = useMemo(() => {
    const holders = new Set(nodes.map(n => n.parent));
    const sized = nodes.map(n => (holders.has(n.id) ? { id: n.id, parent: n.parent } : { id: n.id, parent: n.parent, ...sizeOf(n) }));
    return layoutGraph(sized, edges, { ...OPTIONS, minWidth: 140 });
  }, [nodes, edges, fonts]);

  const apply = useCallback((next: View): void => {
    view.current = next;
    scene.current?.setAttribute('transform', `translate(${next.x} ${next.y}) scale(${next.scale})`);
  }, []);
  const motion = useRef(0);
  const glide = useCallback(
    (to: View): void => {
      cancelAnimationFrame(motion.current);
      const from = view.current;
      if (!from || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return apply(to);
      const start = performance.now();
      const step = (now: number): void => {
        const t = Math.min((now - start) / 220, 1);
        const ease = 1 - (1 - t) ** 3;
        const mix = (a: number, b: number): number => a + (b - a) * ease;
        apply({ x: mix(from.x, to.x), y: mix(from.y, to.y), scale: mix(from.scale, to.scale) });
        if (t < 1) motion.current = requestAnimationFrame(step);
      };
      motion.current = requestAnimationFrame(step);
    },
    [apply],
  );
  useEffect(() => () => cancelAnimationFrame(motion.current), []);
  const room = (): { width: number; height: number } => ({ width: svg.current?.clientWidth || 800, height: svg.current?.clientHeight || 600 });
  const whole = (smallest = SMALLEST): View => {
    const { width, height } = room();
    const scale = Math.max(Math.min((width - 48) / layout.width, (height - 48) / layout.height, 1.2), smallest);
    return { x: (width - layout.width * scale) / 2, y: Math.max((height - layout.height * scale) / 2, 24), scale };
  };
  const show = (id: string): void => {
    const box = layout.boxes.get(id);
    if (!box) return;
    const { width, height } = room();
    const scale = Math.max(view.current?.scale ?? 1, 0.8);
    glide({ x: width / 2 - (box.x + box.width / 2) * scale, y: height / 2 - (box.y + Math.min(box.height, height / scale) / 2) * scale, scale });
  };
  useImperativeHandle(ref, () => ({ fit: () => glide(whole()), show }));

  // in a new drawing, the node that opened or closed stays where it is on the screen; without one, the node in the middle
  const anchor = useRef<string | null>(null);
  const drawn = useRef(layout);
  useLayoutEffect(() => {
    const now = view.current;
    const before = drawn.current.boxes;
    drawn.current = layout;
    let kept = anchor.current;
    anchor.current = null;
    if (!now) return apply(whole(0.9));
    const middle = (b: GraphBox): number => b.x + b.width / 2;
    if (!kept) {
      const { width, height } = room();
      let nearest = Infinity;
      for (const [id, box] of before) {
        const distance = Math.hypot(now.x + middle(box) * now.scale - width / 2, now.y + box.y * now.scale - height / 2);
        if (distance < nearest && layout.boxes.has(id)) [nearest, kept] = [distance, id];
      }
    }
    const from = kept && before.get(kept);
    const to = kept && layout.boxes.get(kept);
    if (from && to) apply({ ...now, x: now.x + (middle(from) - middle(to)) * now.scale, y: now.y + (from.y - to.y) * now.scale });
  }, [layout, apply]);
  const toggle = useCallback(
    (id: string): void => {
      anchor.current = id;
      onToggle?.(id);
    },
    [onToggle],
  );

  const zoom = useCallback(
    (factor: number, x?: number, y?: number): void => {
      const now = view.current;
      if (!now) return;
      cancelAnimationFrame(motion.current);
      const cx = x ?? room().width / 2;
      const cy = y ?? room().height / 2;
      const scale = Math.min(Math.max(now.scale * factor, SMALLEST), LARGEST);
      const k = scale / now.scale;
      apply({ x: cx - (cx - now.x) * k, y: cy - (cy - now.y) * k, scale });
    },
    [apply],
  );
  useEffect(() => {
    const host = svg.current;
    if (!host) return;
    const wheel = (e: WheelEvent): void => {
      e.preventDefault();
      const now = view.current;
      if (!now) return;
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        const box = host.getBoundingClientRect();
        zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) / 120), e.clientX - box.left, e.clientY - box.top);
      } else {
        cancelAnimationFrame(motion.current);
        const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
        apply({ ...now, x: now.x - dx * unit, y: now.y - dy * unit });
      }
    };
    host.addEventListener('wheel', wheel, { passive: false }); // React's own listener cannot stop the page
    return () => host.removeEventListener('wheel', wheel);
  }, [apply, zoom]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const down = (e: PointerEvent): void => {
    if (e.button) return;
    if (!pointers.current.size) moved.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const move = (e: PointerEvent<SVGSVGElement>): void => {
    const last = pointers.current.get(e.pointerId);
    const now = view.current;
    if (!last || !now) return;
    const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
    if (!moved.current) {
      if (Math.hypot(dx, dy) < 4) return; // still a click
      moved.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    cancelAnimationFrame(motion.current);
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const box = e.currentTarget.getBoundingClientRect();
      const before = Math.hypot(last.x - other.x, last.y - other.y);
      if (before > 0) zoom(Math.hypot(e.clientX - other.x, e.clientY - other.y) / before, (e.clientX + other.x) / 2 - box.left, (e.clientY + other.y) / 2 - box.top);
    } else apply({ ...now, x: now.x + dx, y: now.y + dy });
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const up = (e: PointerEvent): void => void pointers.current.delete(e.pointerId);

  const select = useCallback((id: string | null): void => void (moved.current || onSelect?.(id)), [onSelect]);
  const key = (e: KeyboardEvent): void => {
    if (e.key === '+' || e.key === '=') zoom(1.25);
    else if (e.key === '-') zoom(0.8);
    else if (e.key === '0') glide(whole());
    else if (e.key === 'Escape') onSelect?.(null);
    else if (e.key === 'Enter' && selected && nodes.find(n => n.id === selected)?.toggle) toggle(selected);
    else if (e.key.startsWith('Arrow')) {
      const next = selected && layout.boxes.has(selected) ? neighbor(selected, e.key) : nodes[0]?.id;
      if (next) {
        onSelect?.(next);
        show(next);
      }
    } else return;
    e.preventDefault();
  };
  const neighbor = (id: string, way: string): string | undefined => {
    if (way === 'ArrowDown') return edges.find(x => x.from === id)?.to;
    if (way === 'ArrowUp') return edges.find(x => x.to === id)?.from;
    const at = layout.boxes.get(id)!;
    const parent = nodes.find(n => n.id === id)?.parent;
    const side = way === 'ArrowRight' ? 1 : -1;
    const distance = (b: GraphBox): number => side * (b.x + b.width / 2 - at.x - at.width / 2);
    return nodes
      .filter(n => n.parent === parent && n.id !== id)
      .map(n => ({ id: n.id, box: layout.boxes.get(n.id)! }))
      .filter(({ box }) => distance(box) > 0 && box.y < at.y + at.height && at.y < box.y + box.height)
      .sort((a, b) => distance(a.box) - distance(b.box))[0]?.id;
  };

  return (
    <div className="wk-graph">
      <svg
        ref={svg}
        role="group"
        aria-label={label}
        tabIndex={0}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={() => select(null)}
        onKeyDown={key}
      >
        <defs>
          {['arrow', 'arrow-on'].map(id => (
            <marker key={id} id={`wk-graph-${id}`} className={id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0.5L8 4L0 7.5z" />
            </marker>
          ))}
        </defs>
        <g ref={scene}>
          <Nodes nodes={nodes} boxes={layout.boxes} containers onSelect={select} onToggle={toggle} />
          <Edges edges={edges} paths={layout.paths} />
          <Nodes nodes={nodes} boxes={layout.boxes} onSelect={select} onToggle={toggle} />
          {selected && <Selection id={selected} edges={edges} paths={layout.paths} box={layout.boxes.get(selected)} />}
        </g>
      </svg>
      <div className="buttons">
        <IconButton icon="add" label="Zoom in" onClick={() => zoom(1.4)} />
        <IconButton icon="remove" label="Zoom out" onClick={() => zoom(1 / 1.4)} />
        <IconButton icon="fit_screen" label="Show the whole graph" onClick={() => glide(whole())} />
      </div>
    </div>
  );
}

const Edges = memo(function Edges({ edges, paths }: { edges: readonly GraphViewEdge[]; paths: [number, number][][] }) {
  const labels = new Map<string, Set<string>>();
  for (const { from, label } of edges) if (label) labels.set(from, (labels.get(from) ?? new Set()).add(label));
  const first = new Map(edges.map((e, i) => [e.from, paths[i][0]]));
  return (
    <>
      <g className="edges">
        {edges.map((e, i) => (
          <path key={i} d={graphPath(paths[i])} markerEnd="url(#wk-graph-arrow)" />
        ))}
      </g>
      <g className="labels">
        {[...labels].map(([from, all]) =>
          [...all].slice(0, 2).map((text, i) => (
            <text key={`${from} ${text}`} x={first.get(from)![0] + 5} y={first.get(from)![1] + 12 + 12 * i}>
              {text}
            </text>
          )),
        )}
      </g>
    </>
  );
});

function Selection({ id, edges, paths, box }: { id: string; edges: readonly GraphViewEdge[]; paths: [number, number][][]; box?: GraphBox }) {
  return (
    <g className="selection">
      {edges.map((e, i) => (e.from === id || e.to === id ? <path key={i} d={graphPath(paths[i])} markerEnd="url(#wk-graph-arrow-on)" /> : null))}
      {box && <rect x={box.x - 2} y={box.y - 2} width={box.width + 4} height={box.height + 4} rx={8} />}
    </g>
  );
}

interface NodesProps {
  nodes: readonly GraphViewNode[];
  boxes: Map<string, GraphBox>;
  containers?: boolean;
  onSelect: (id: string | null) => void;
  onToggle: (id: string) => void;
}

/** The nodes, or the containers: these are under the edges. */
const Nodes = memo(function Nodes({ nodes, boxes, containers = false, onSelect, onToggle }: NodesProps) {
  const holders = new Set(nodes.map(n => n.parent));
  return (
    <>
      {nodes.map(n => {
        const box = boxes.get(n.id);
        if (!box || holders.has(n.id) !== containers) return null;
        const [{ title, note, color }] = n.blocks;
        return (
          <g
            key={n.id}
            className={containers ? 'container' : 'node'}
            data-node={n.id}
            role="button"
            aria-label={note ? `${title} ${note}` : title}
            transform={`translate(${box.x} ${box.y})`}
            onClick={e => {
              e.stopPropagation();
              onSelect(n.id);
            }}
            onDoubleClick={() => n.toggle && onToggle(n.id)}
          >
            {containers ? (
              <>
                <path className="body" d={rounded(box.width, 0, box.height, 8, 8)} />
                {color && <path d={rounded(box.width, 0, 5, 5, 0)} fill={color} />}
                <text className="title" x={SIDE} y={21}>
                  {title}
                  {note && (
                    <tspan className="note" dx={8}>
                      {note}
                    </tspan>
                  )}
                </text>
              </>
            ) : (
              <Blocks blocks={n.blocks} width={box.width} button={!!n.toggle} />
            )}
            {n.toggle && (
              <g
                className="toggle"
                role="button"
                aria-label={n.toggle === 'open' ? `Open ${title}` : `Close ${title}`}
                transform={`translate(${box.width - 15} ${containers ? 17 : 12})`}
                fill={!containers && color ? inkOn(color) : undefined}
                onClick={e => {
                  e.stopPropagation();
                  onToggle(n.id);
                }}
              >
                <circle r={8} />
                <path d={n.toggle === 'open' ? 'M-4 -0.75h3.25v-3.25h1.5v3.25h3.25v1.5h-3.25v3.25h-1.5v-3.25h-3.25z' : 'M-4 -0.75h8v1.5h-8z'} />
              </g>
            )}
          </g>
        );
      })}
    </>
  );
});

function Blocks({ blocks, width, button }: { blocks: GraphBlock[]; width: number; button: boolean }) {
  let y = 0;
  const height = blocks.reduce((sum, b) => sum + TITLE + (b.lines?.length ? b.lines.length * LINE + 6 : 0), 0);
  return (
    <>
      <path className="body" d={rounded(width, 0, height, 6, 6)} />
      {blocks.map(({ title, note, color, lines = [] }, i) => {
        const top = y;
        y += TITLE + (lines.length ? lines.length * LINE + 6 : 0);
        const ink = color ? inkOn(color) : undefined;
        return (
          <g key={i}>
            {color && <path d={rounded(width, top, TITLE, i ? 0 : 6, y === height && !lines.length ? 6 : 0)} fill={color} />}
            <text className="title" x={SIDE} y={top + 16.5} fill={ink}>
              {title}
            </text>
            {note && (
              <text className="note" x={width - SIDE - (button && !i ? BUTTON : 0)} y={top + 16.5} textAnchor="end" fill={ink}>
                {note}
              </text>
            )}
            {lines.map((l, k) => (
              <text key={k} className="line" x={SIDE} y={top + TITLE + 15 + k * LINE}>
                <tspan className="name">{l.name}</tspan>
                <tspan x={width - SIDE} textAnchor="end">
                  {l.value}
                </tspan>
              </text>
            ))}
          </g>
        );
      })}
    </>
  );
}
