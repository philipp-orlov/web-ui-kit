// Copyright (c) 2026 Philipp Orlov

// Layered drawing of a directed graph (Sugiyama): every node gets a rank below all nodes that lead to it, the nodes of a
// rank an order with few crossings, and x positions that keep long edges straight (Brandes and Köpf).

export interface LayeredNode {
  width: number;
  height: number;
  /** Keeps the node on the first or on the last rank. */
  pin?: 'first' | 'last';
}

/** Indexes into the nodes. */
export interface LayeredEdge {
  from: number;
  to: number;
}

export interface LayeredOptions {
  /** Between two nodes of a rank. */
  nodeGap: number;
  /** Between two ranks. */
  rankGap: number;
}

export interface Layered {
  width: number;
  height: number;
  /** The centers of the nodes. */
  x: number[];
  y: number[];
  /** For each edge, the points between its two nodes, from the first to the second. */
  bends: [number, number][][];
}

/** A place in a rank: a node, or the way of an edge through the rank. */
interface Slot {
  rank: number;
  order: number;
  width: number;
  up: number[];
  down: number[];
  way: boolean;
}

export function layoutLayered(nodes: readonly LayeredNode[], edges: readonly LayeredEdge[], { nodeGap, rankGap }: LayeredOptions): Layered {
  if (!nodes.length) return { width: 0, height: 0, x: [], y: [], bends: edges.map(() => []) };
  const forward = withoutCycles(nodes.length, edges);
  const rank = ranks(nodes, forward);
  const slots: Slot[] = nodes.map((n, i) => ({ rank: rank[i], order: 0, width: n.width, up: [], down: [], way: false }));
  const link = (a: number, b: number): void => {
    if (slots[a].down.includes(b)) return;
    slots[a].down.push(b);
    slots[b].up.push(a);
  };
  // the edges of a node go down together, on one way
  const ways = new Map<number, number[]>();
  const passed = forward.map(({ from, to }) => {
    const way = ways.get(from) ?? [];
    ways.set(from, way);
    const length = rank[to] - rank[from] - 1;
    while (way.length < length) {
      slots.push({ rank: rank[from] + way.length + 1, order: 0, width: 1, up: [], down: [], way: true });
      link(way.length ? way[way.length - 1] : from, slots.length - 1);
      way.push(slots.length - 1);
    }
    link(length > 0 ? way[length - 1] : from, to);
    return way.slice(0, Math.max(length, 0));
  });

  const rows = orderRows(slots);
  const x = positions(slots, rows, nodeGap);
  const left = Math.min(...slots.map((s, i) => x[i] - s.width / 2));
  const right = Math.max(...slots.map((s, i) => x[i] + s.width / 2));

  const tall = rows.map(row => Math.max(0, ...row.map(i => (slots[i].way ? 0 : nodes[i].height))));
  const top: number[] = [];
  let height = 0;
  for (const t of tall) {
    top.push(height);
    height += t + rankGap;
  }
  const bends = passed.map((way, e) => {
    const points = way.flatMap((s): [number, number][] => {
      const r = slots[s].rank;
      const at = x[s] - left;
      return tall[r] > 0 ? [[at, top[r]], [at, top[r] + tall[r]]] : [[at, top[r]]];
    });
    // past the taller neighbors of its ends, an edge goes straight
    const { from, to, turned } = forward[e];
    if (nodes[from].height < tall[rank[from]]) points.unshift([x[from] - left, top[rank[from]] + tall[rank[from]]]);
    if (nodes[to].height < tall[rank[to]]) points.push([x[to] - left, top[rank[to]]]);
    return turned ? points.reverse() : points;
  });
  return {
    width: right - left,
    height: height - rankGap,
    x: nodes.map((_, i) => x[i] - left),
    y: nodes.map((_, i) => top[rank[i]] + tall[rank[i]] / 2),
    bends,
  };
}

/** The edges with those that close a cycle turned around. An edge from a node to itself has no place in the drawing. */
function withoutCycles(count: number, edges: readonly LayeredEdge[]): (LayeredEdge & { turned: boolean })[] {
  const out: number[][] = Array.from({ length: count }, () => []);
  edges.forEach((e, i) => out[e.from].push(i));
  const state = new Uint8Array(count); // 1: on the path, 2: done
  const turned = new Set<number>();
  for (let start = 0; start < count; start++) {
    if (state[start]) continue;
    const path: [number, number][] = [[start, 0]];
    state[start] = 1;
    while (path.length) {
      const step = path[path.length - 1];
      const edge = out[step[0]][step[1]++];
      if (edge === undefined) {
        state[step[0]] = 2;
        path.pop();
      } else if (state[edges[edge].to] === 1) {
        turned.add(edge);
      } else if (!state[edges[edge].to]) {
        state[edges[edge].to] = 1;
        path.push([edges[edge].to, 0]);
      }
    }
  }
  return edges.map(({ from, to }, i) => (turned.has(i) ? { from: to, to: from, turned: true } : { from, to, turned: false }));
}

function ranks(nodes: readonly LayeredNode[], edges: readonly LayeredEdge[]): number[] {
  const rank = nodes.map(() => 0);
  const waiting = nodes.map(() => 0);
  const out: number[][] = nodes.map(() => []);
  for (const { from, to } of edges) {
    if (from === to) continue;
    out[from].push(to);
    waiting[to]++;
  }
  const ready = nodes.flatMap((_, i) => (waiting[i] ? [] : [i]));
  const sources = new Set(ready);
  for (let k = 0; k < ready.length; k++) {
    for (const to of out[ready[k]]) {
      rank[to] = Math.max(rank[to], rank[ready[k]] + 1);
      if (!--waiting[to]) ready.push(to);
    }
  }
  // a node that nothing leads to goes next to what it leads to
  for (const i of sources) if (nodes[i].pin !== 'first' && out[i].length) rank[i] = Math.min(...out[i].map(t => rank[t])) - 1;
  const last = Math.max(...rank);
  nodes.forEach((n, i) => {
    if (n.pin === 'last') rank[i] = last;
  });
  return rank;
}

const SWEEPS = 24;

/** The slots of every rank in an order with few crossings; sets Slot.order. */
function orderRows(slots: Slot[]): number[][] {
  const rows: number[][] = Array.from({ length: Math.max(...slots.map(s => s.rank)) + 1 }, () => []);
  // in the order of a walk down the graph: what belongs together starts together
  const seen = new Uint8Array(slots.length);
  const starts = slots.map((_, i) => i).sort((a, b) => slots[a].rank - slots[b].rank || a - b);
  for (const start of starts) {
    const open = [start];
    while (open.length) {
      const i = open.pop()!;
      if (seen[i]) continue;
      seen[i] = 1;
      rows[slots[i].rank].push(i);
      for (let k = slots[i].down.length - 1; k >= 0; k--) open.push(slots[i].down[k]);
    }
  }
  const number = (row: number[]): void => row.forEach((s, i) => (slots[s].order = i));
  rows.forEach(number);

  let best = rows.map(r => [...r]);
  let fewest = crossings(slots, rows);
  for (let sweep = 0, idle = 0; sweep < SWEEPS && idle < 6 && fewest > 0; sweep++, idle++) {
    const down = sweep % 2 === 0;
    const later = sweep % 4 >= 2; // of equal ones, the later first
    for (let k = 1; k < rows.length; k++) {
      const row = rows[down ? k : rows.length - 1 - k];
      const middle = new Map(row.map(s => [s, mean(slots, down ? slots[s].up : slots[s].down)]));
      const free = row.filter(s => Number.isNaN(middle.get(s)));
      const sorted = row
        .filter(s => !Number.isNaN(middle.get(s)))
        .sort((a, b) => middle.get(a)! - middle.get(b)! || (later ? slots[b].order - slots[a].order : slots[a].order - slots[b].order));
      for (const s of free) sorted.splice(Math.min(slots[s].order, sorted.length), 0, s); // without neighbors: stays
      row.splice(0, row.length, ...sorted);
      number(row);
    }
    const now = crossings(slots, rows);
    if (now < fewest) {
      fewest = now;
      best = rows.map(r => [...r]);
      idle = 0;
    }
  }
  best.forEach(number);
  return best;
}

const mean = (slots: Slot[], next: number[]): number => next.reduce((sum, i) => sum + slots[i].order, 0) / next.length;

function crossings(slots: Slot[], rows: number[][]): number {
  let total = 0;
  for (let r = 0; r + 1 < rows.length; r++) {
    // inversions of the lower ends, counted with a Fenwick tree
    const size = rows[r + 1].length;
    const tree = new Int32Array(size + 1);
    let placed = 0;
    for (const s of rows[r]) {
      const ends = slots[s].down.map(d => slots[d].order).sort((a, b) => a - b);
      for (const end of ends) {
        let before = 0;
        for (let i = end + 1; i > 0; i -= i & -i) before += tree[i];
        total += placed - before;
      }
      for (const end of ends) for (let i = end + 1; i <= size; i += i & -i) tree[i]++;
      placed += ends.length;
    }
  }
  return total;
}

/** The middle of four drawings, each packed towards another corner. */
function positions(slots: Slot[], rows: number[][], gap: number): number[] {
  const conflicts = crossingsOfWays(slots, rows);
  const drawings: number[][] = [];
  for (const up of [true, false]) {
    for (const left of [true, false]) {
      let use = up ? rows : [...rows].reverse();
      if (!left) use = use.map(r => [...r].reverse());
      const { root, align } = alignment(slots, use, conflicts, up, left);
      const x = compact(slots, use, root, align, gap);
      drawings.push(left ? x : x.map(v => -v));
    }
  }
  // all four at the place of the narrowest
  const bounds = drawings.map(x => [Math.min(...slots.map((s, i) => x[i] - s.width / 2)), Math.max(...slots.map((s, i) => x[i] + s.width / 2))]);
  const narrow = bounds.reduce((best, b, i) => (b[1] - b[0] < bounds[best][1] - bounds[best][0] ? i : best), 0);
  drawings.forEach((x, i) => {
    const shift = i % 2 === 0 ? bounds[narrow][0] - bounds[i][0] : bounds[narrow][1] - bounds[i][1];
    for (let k = 0; k < x.length; k++) x[k] += shift;
  });
  return slots.map((_, i) => {
    const [, a, b] = drawings.map(x => x[i]).sort((p, q) => p - q);
    return (a + b) / 2;
  });
}

const pair = (upper: number, lower: number): string => `${upper},${lower}`;

/** The other edges that cross the way of a long one: the long one stays straight. */
function crossingsOfWays(slots: Slot[], rows: number[][]): Set<string> {
  const found = new Set<string>();
  for (let r = 1; r < rows.length; r++) {
    let from = 0;
    let scanned = 0;
    rows[r].forEach((s, i) => {
      const above = slots[s].way ? slots[s].up.find(u => slots[u].way) : undefined;
      if (above === undefined && i < rows[r].length - 1) return;
      const to = above === undefined ? rows[r - 1].length : slots[above].order;
      for (; scanned <= i; scanned++) {
        const lower = rows[r][scanned];
        for (const u of slots[lower].up) {
          if ((slots[u].order < from || slots[u].order > to) && !(slots[u].way && slots[lower].way)) found.add(pair(u, lower));
        }
      }
      from = to;
    });
  }
  return found;
}

/** Puts slots below each other in blocks, each with the middle one of its neighbors. */
function alignment(slots: Slot[], rows: number[][], conflicts: Set<string>, up: boolean, left: boolean): { root: number[]; align: number[] } {
  const root = slots.map((_, i) => i);
  const align = slots.map((_, i) => i);
  const place = slots.map(() => 0);
  rows.forEach(row => row.forEach((s, i) => (place[s] = i)));
  for (const row of rows) {
    let last = -1;
    for (const s of row) {
      const next = [...(up ? slots[s].up : slots[s].down)].sort((a, b) => place[a] - place[b]);
      if (!next.length) continue;
      const middle = (next.length - 1) / 2;
      for (let i = Math.floor(middle); i <= Math.ceil(middle); i++) {
        const n = next[i];
        if (align[s] === s && last < place[n] && !conflicts.has(up ? pair(n, s) : pair(s, n))) {
          align[n] = s;
          root[s] = root[n];
          align[s] = root[s];
          last = place[n];
        }
      }
    }
  }
  return { root, align };
}

/** Puts the blocks as far to the left as they go, then each to the right as far as nothing is pushed. */
function compact(slots: Slot[], rows: number[][], root: number[], align: number[], gap: number): number[] {
  const before = new Map<number, Map<number, number>>(); // of a block: the blocks at its left, and how far they stay away
  const after = new Map<number, Map<number, number>>();
  const add = (map: typeof before, a: number, b: number, distance: number): void => {
    const list = map.get(a) ?? new Map<number, number>();
    map.set(a, list);
    list.set(b, Math.max(list.get(b) ?? 0, distance));
  };
  for (const row of rows) {
    for (let i = 1; i < row.length; i++) {
      const [a, b] = [row[i - 1], row[i]];
      const distance = (slots[a].width + slots[b].width) / 2 + (slots[a].way && slots[b].way ? gap / 2 : gap);
      add(before, root[b], root[a], distance);
      add(after, root[a], root[b], distance);
    }
  }
  const blocks = [...new Set(root)];
  const x = slots.map(() => 0);
  const visit = (next: typeof before, place: (block: number) => void): void => {
    const state = new Uint8Array(slots.length);
    const open = [...blocks];
    while (open.length) {
      const b = open[open.length - 1];
      if (state[b] === 2) {
        open.pop();
      } else if (state[b] === 1) {
        state[b] = 2;
        open.pop();
        place(b);
      } else {
        state[b] = 1;
        for (const n of next.get(b)?.keys() ?? []) if (!state[n]) open.push(n);
      }
    }
  };
  visit(before, b => {
    x[b] = Math.max(0, ...[...(before.get(b) ?? [])].map(([n, distance]) => x[n] + distance));
  });
  visit(after, b => {
    const limit = Math.min(...[...(after.get(b) ?? [])].map(([n, distance]) => x[n] - distance));
    if (Number.isFinite(limit)) x[b] = Math.max(x[b], limit);
  });
  return slots.map((_, i) => x[root[i]]);
}
