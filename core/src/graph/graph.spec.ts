// Copyright (c) 2026 Philipp Orlov

import { GraphBox, graphPath, layoutGraph, layoutLayered } from './index';

const box = { width: 80, height: 30 };
const options = { nodeGap: 20, rankGap: 40 };
const apart = (a: GraphBox, b: GraphBox): boolean => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
const holds = (outer: GraphBox, b: GraphBox): boolean => b.x >= outer.x && b.y >= outer.y && b.x + b.width <= outer.x + outer.width && b.y + b.height <= outer.y + outer.height;

describe('layoutLayered', () => {
  it('puts a chain in one straight line, each node below the last', () => {
    const g = layoutLayered([box, { width: 200, height: 50 }, box], [{ from: 0, to: 1 }, { from: 1, to: 2 }], options);
    expect(new Set(g.x).size).toBe(1);
    expect(g.y).toEqual([15, 95, 175]);
    expect([g.width, g.height]).toEqual([200, 190]);
  });
  it('leads a long edge around the nodes between its ends', () => {
    const g = layoutLayered([box, box, box, box], [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }, { from: 0, to: 3 }], options);
    const way = g.bends[3];
    expect(way.length).toBe(4); // in and out of two ranks
    expect(new Set(way.map(p => p[0])).size).toBe(1);
    for (const i of [1, 2]) expect(Math.abs(way[0][0] - g.x[i])).toBeGreaterThan(box.width / 2);
  });
  it('orders the nodes of a rank without crossings where it can', () => {
    // 0 -> 2, 3 and 1 -> 4, 5, given in a mixed order
    const g = layoutLayered(Array(6).fill(box), [{ from: 0, to: 4 }, { from: 1, to: 3 }, { from: 0, to: 2 }, { from: 1, to: 5 }], options);
    const sides = [[4, 2], [3, 5]].map(ends => ends.map(i => g.x[i]));
    const zeroLeft = g.x[0] < g.x[1];
    expect(Math.max(...sides[zeroLeft ? 0 : 1])).toBeLessThan(Math.min(...sides[zeroLeft ? 1 : 0]));
  });
  it('leads the edge of a low node past its taller neighbors before it turns', () => {
    const g = layoutLayered([box, { width: 80, height: 20 }, { width: 80, height: 100 }, box], [{ from: 0, to: 1 }, { from: 0, to: 2 }, { from: 1, to: 3 }, { from: 2, to: 3 }], options);
    expect(g.bends[2]).toEqual([[g.x[1], g.y[2] + 50]]);
    expect(g.bends[0]).toEqual([[g.x[1], g.y[2] - 50]]);
    expect(g.bends[3]).toEqual([]);
  });
  it('draws a cycle and an empty graph', () => {
    const g = layoutLayered([box, box], [{ from: 0, to: 1 }, { from: 1, to: 0 }], options);
    expect(g.y[1]).toBeGreaterThan(g.y[0]);
    expect(layoutLayered([], [], options).width).toBe(0);
  });
});

describe('layoutGraph', () => {
  const nodes = [
    { id: 'in', ...box },
    { id: 'block' },
    { id: 'a', parent: 'block', ...box },
    { id: 'inner', parent: 'block' },
    { id: 'b', parent: 'inner', ...box },
    { id: 'c', parent: 'inner', ...box },
    { id: 'side', ...box },
    { id: 'out', ...box },
  ];
  const edges = [
    { from: 'in', to: 'a' },
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'in', to: 'c' },
    { from: 'in', to: 'side' },
    { from: 'c', to: 'out' },
    { from: 'side', to: 'out' },
  ];
  const g = layoutGraph(nodes, edges);
  it('draws containers around their contents, and nothing on top of another thing', () => {
    const at = (id: string): GraphBox => g.boxes.get(id)!;
    expect(holds(at('block'), at('a')) && holds(at('block'), at('inner')) && holds(at('inner'), at('b')) && holds(at('inner'), at('c'))).toBe(true);
    for (const level of [['in', 'block', 'side', 'out'], ['a', 'inner'], ['b', 'c']])
      for (const p of level) for (const q of level) if (p !== q) expect(apart(at(p), at(q)), `${p} ${q}`).toBe(true);
  });
  it('leads every edge from the bottom of its first node down to the top of its second', () => {
    g.paths.forEach((path, i) => {
      const a = g.boxes.get(edges[i].from)!;
      const b = g.boxes.get(edges[i].to)!;
      expect(path[0]).toEqual([a.x + a.width / 2, a.y + a.height]);
      expect(path[path.length - 1]).toEqual([b.x + b.width / 2, b.y]);
      for (let k = 1; k < path.length; k++) expect(path[k][1]).toBeGreaterThanOrEqual(path[k - 1][1]);
    });
  });
  it('takes edges across a border through a gate on it', () => {
    const block = g.boxes.get('block')!;
    expect(g.paths[0].some(([, y]) => y === block.y)).toBe(true);
    expect(g.paths[5].some(([, y]) => y === block.y + block.height)).toBe(true);
  });
  it('draws a large graph fast', () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ id: String(i), ...box }));
    const start = performance.now();
    const large = layoutGraph(many, many.slice(1).flatMap((_, i) => [{ from: String(i), to: String(i + 1) }, ...(i % 7 === 0 && i < 1300 ? [{ from: String(i), to: String(i + 5 + (i % 150)) }] : [])]));
    expect(performance.now() - start).toBeLessThan(3000);
    expect(large.boxes.size).toBe(1500);
  });
});

it('graphPath is straight where the points are, and a curve between', () => {
  expect(graphPath([[0, 0], [0, 10], [20, 30]])).toBe('M0 0L0 10C0 20 20 20 20 30');
});
