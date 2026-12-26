// Copyright (c) 2026 Philipp Orlov

// The layout of a graph whose nodes can hold other nodes. Every container is a drawing of its own, and a node of the
// drawing around it; an edge that crosses the border of a container goes through a gate on this border.

import { layoutLayered, LayeredNode } from './layered';

export interface GraphLayoutNode {
  id: string;
  /** The container that holds the node. */
  parent?: string;
  /** Of a node without children. A container takes the size of its contents. */
  width?: number;
  height?: number;
}

export interface GraphLayoutEdge {
  from: string;
  to: string;
}

export interface GraphLayoutOptions {
  nodeGap?: number;
  rankGap?: number;
  /** Between the border of a container and its contents. */
  padding?: number;
  /** The height of the title at the top of a container. */
  title?: number;
  /** The smallest width of a container, for its title. */
  minWidth?: number;
}

export interface GraphBox {
  /** The top left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GraphLayout {
  width: number;
  height: number;
  boxes: Map<string, GraphBox>;
  /** For each edge, its points from the bottom of the first node to the top of the second. */
  paths: [number, number][][];
}

type Point = [number, number];

/** A container, and what is drawn directly in it. */
interface Level {
  children: string[];
  /** Edges between the children and the gates, and the edges of the graph that use each of them. */
  links: Map<string, { from: string; to: string; edges: number[] }>;
  /** Gates by their name: where they are on the border, from the left. */
  gates: Map<string, number>;
}

const isGate = (id: string): boolean => id.startsWith('\u0001');

export function layoutGraph(nodes: readonly GraphLayoutNode[], edges: readonly GraphLayoutEdge[], options: GraphLayoutOptions = {}): GraphLayout {
  const { nodeGap = 28, rankGap = 40, padding = 16, title = 28, minWidth = 0 } = options;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const levels = new Map<string, Level>([['', { children: [], links: new Map(), gates: new Map() }]]);
  for (const n of nodes) {
    const parent = n.parent ?? '';
    if (parent && !byId.has(parent)) throw new Error(`the container ${parent} of ${n.id} is not a node`);
    if (!levels.has(parent)) levels.set(parent, { children: [], links: new Map(), gates: new Map() });
    levels.get(parent)!.children.push(n.id);
  }
  const chain = (id: string): string[] => {
    const all: string[] = [];
    for (let at: string | undefined = id; at; at = byId.get(at)?.parent) all.unshift(at);
    return all; // from the outermost container to the node
  };
  const link = (level: string, from: string, to: string, edge: number): void => {
    const { links, gates } = levels.get(level)!;
    if (isGate(from)) gates.set(from, 0);
    if (isGate(to)) gates.set(to, 0);
    const key = `${from}\n${to}`;
    const found = links.get(key);
    if (found) found.edges.push(edge);
    else links.set(key, { from, to, edges: [edge] });
  };
  // the parts of every edge: out of the containers around its start, across, and into those around its end
  const parts = edges.map((e, i) => {
    const a = chain(e.from);
    const b = chain(e.to);
    if (!byId.has(e.from) || !byId.has(e.to)) throw new Error(`an edge from ${e.from} to ${e.to}: no such node`);
    let common = 0;
    while (common < a.length - 1 && common < b.length - 1 && a[common] === b[common]) common++;
    const list: { level: string; from: string; to: string }[] = [];
    // one gate for everything that comes from the same node
    for (let k = a.length - 1; k > common; k--) list.push({ level: a[k - 1], from: a[k], to: `\u0001out ${e.from}` });
    list.push({ level: common ? a[common - 1] : '', from: a[common], to: b[common] });
    for (let k = common + 1; k < b.length; k++) list.push({ level: b[k - 1], from: `\u0001in ${e.from}`, to: b[k] });
    for (const p of list) link(p.level, p.from, p.to, i);
    return list;
  });

  const size = new Map<string, { width: number; height: number }>();
  const inside = new Map<string, { at: Map<string, Point>; bends: Map<string, Point[]> }>();
  const draw = (id: string): void => {
    const level = levels.get(id)!;
    for (const child of level.children) {
      if (levels.has(child)) draw(child);
      else size.set(child, { width: byId.get(child)!.width ?? 0, height: byId.get(child)!.height ?? 0 });
    }
    const gates = [...level.gates.keys()];
    const names = [...gates.filter(g => g.startsWith('\u0001in')), ...level.children, ...gates.filter(g => g.startsWith('\u0001out'))];
    const index = new Map(names.map((n, i) => [n, i]));
    const boxes = names.map((n): LayeredNode => (isGate(n) ? { width: 1, height: 0, pin: n.startsWith('\u0001in') ? 'first' : 'last' } : size.get(n)!));
    const links = [...level.links.entries()];
    const drawn = layoutLayered(boxes, links.map(([, l]) => ({ from: index.get(l.from)!, to: index.get(l.to)! })), { nodeGap, rankGap });
    const around = id ? padding : 0;
    const width = Math.max(drawn.width + 2 * around, id ? minWidth : 0);
    const dx = (width - drawn.width) / 2;
    // the gates are on the border: the first rank of a container with gates is empty
    const dy = id ? title + (gates.some(g => g.startsWith('\u0001in')) ? 0 : around) : 0;
    const below = id && !gates.some(g => g.startsWith('\u0001out')) ? around : 0;
    size.set(id, { width, height: drawn.height + dy + below });
    names.forEach((n, i) => isGate(n) && level.gates.set(n, drawn.x[i] + dx));
    inside.set(id, {
      at: new Map(names.map((n, i) => [n, [drawn.x[i] + dx, drawn.y[i] + dy]])),
      bends: new Map(links.map(([key], i) => [key, drawn.bends[i].map(([x, y]): Point => [x + dx, y + dy])])),
    });
  };
  draw('');

  const boxes = new Map<string, GraphBox>();
  const place = (id: string, x: number, y: number): void => {
    for (const child of levels.get(id)!.children) {
      const [cx, cy] = inside.get(id)!.at.get(child)!;
      const { width, height } = size.get(child)!;
      const box = { x: x + cx - width / 2, y: y + cy - height / 2, width, height };
      boxes.set(child, box);
      if (levels.has(child)) place(child, box.x, box.y);
    }
  };
  place('', 0, 0);

  const paths = parts.map((list, i) => {
    const { from, to } = edges[i];
    const points: Point[] = [];
    for (const { level, from: a, to: b } of list) {
      const box = level ? boxes.get(level)! : { x: 0, y: 0 };
      points.push(...inside.get(level)!.bends.get(`${a}\n${b}`)!.map(([x, y]): Point => [box.x + x, box.y + y]));
      if (isGate(b)) points.push([box.x + levels.get(level)!.gates.get(b)!, boxes.get(level)!.y + boxes.get(level)!.height]);
      else if (levels.has(b)) points.push([boxes.get(b)!.x + levels.get(b)!.gates.get(`\u0001in ${from}`)!, boxes.get(b)!.y]);
    }
    const start = boxes.get(from)!;
    const end = boxes.get(to)!;
    return [[start.x + start.width / 2, start.y + start.height] as Point, ...points, [end.x + end.width / 2, end.y] as Point];
  });
  const { width, height } = size.get('')!;
  return { width, height, boxes, paths };
}

/** An SVG path through the points of an edge: vertical at every point, so that it leaves and enters nodes straight. */
export function graphPath(points: readonly (readonly [number, number])[]): string {
  const r = (v: number): number => Math.round(v * 10) / 10;
  let path = `M${r(points[0][0])} ${r(points[0][1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x, y] = points[i];
    if (Math.abs(x - x0) < 0.5) path += `L${r(x)} ${r(y)}`;
    else path += `C${r(x0)} ${r((y0 + y) / 2)} ${r(x)} ${r((y0 + y) / 2)} ${r(x)} ${r(y)}`;
  }
  return path;
}
