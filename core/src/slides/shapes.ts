// Copyright (c) 2026 Philipp Orlov

// The outlines of the shapes as SVG paths. Their names are those of the file format.

interface ShapeInfo {
  label: string;
  group: 'Basic' | 'Arrows' | 'Lines' | 'Stars and callouts';
  /** The setting that `adjust` changes: what it is by default, and the largest it can be. */
  adjust?: { normal: number; max: number };
  path: (w: number, h: number, a: number) => string;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);
const poly = (...points: [number, number][]): string => 'M' + points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L') + 'Z';
const arc = (rx: number, ry: number, x: number, y: number, large = 0, sweep = 1): string => `A${n(rx)} ${n(ry)} 0 ${large} ${sweep} ${n(x)} ${n(y)}`;

/** A polygon with corners on an ellipse, the first at the top. */
function regular(w: number, h: number, corners: number, inner?: number): string {
  const count = inner ? corners * 2 : corners;
  const raw = Array.from({ length: count }, (_, i): [number, number] => {
    const t = (2 * Math.PI * i) / count - Math.PI / 2;
    const r = inner && i % 2 ? inner : 1;
    return [Math.cos(t) * r, Math.sin(t) * r];
  });
  // stretched so that it touches all sides of the box
  const [xs, ys] = [raw.map(p => p[0]), raw.map(p => p[1])];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return poly(...raw.map(([x, y]): [number, number] => [((x - left) / (right - left)) * w, ((y - top) / (bottom - top)) * h]));
}

const roundRect = (w: number, h: number, r: number): string =>
  `M${n(r)} 0H${n(w - r)}${arc(r, r, w, r)}V${n(h - r)}${arc(r, r, w - r, h)}H${n(r)}${arc(r, r, 0, h - r)}V${n(r)}${arc(r, r, r, 0)}Z`;

const arrow = (w: number, h: number, a: number): [number, number][] => {
  const head = Math.min(Math.min(w, h) * a, w);
  return [[0, h / 4], [w - head, h / 4], [w - head, 0], [w, h / 2], [w - head, h], [w - head, (h * 3) / 4], [0, (h * 3) / 4]];
};
const turned = (points: [number, number][]): [number, number][] => points.map(([x, y]) => [y, x]);

export const SHAPES: Record<string, ShapeInfo> = {
  rect: { label: 'Rectangle', group: 'Basic', path: (w, h) => poly([0, 0], [w, 0], [w, h], [0, h]) },
  roundRect: { label: 'Rounded rectangle', group: 'Basic', adjust: { normal: 0.16667, max: 0.5 }, path: (w, h, a) => roundRect(w, h, Math.min(w, h) * a) },
  ellipse: { label: 'Ellipse', group: 'Basic', path: (w, h) => `M0 ${n(h / 2)}${arc(w / 2, h / 2, w, h / 2)}${arc(w / 2, h / 2, 0, h / 2)}Z` },
  triangle: { label: 'Triangle', group: 'Basic', adjust: { normal: 0.5, max: 1 }, path: (w, h, a) => poly([w * a, 0], [w, h], [0, h]) },
  rtTriangle: { label: 'Right triangle', group: 'Basic', path: (w, h) => poly([0, 0], [w, h], [0, h]) },
  diamond: { label: 'Diamond', group: 'Basic', path: (w, h) => poly([w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]) },
  parallelogram: { label: 'Parallelogram', group: 'Basic', adjust: { normal: 0.25, max: 1 }, path: (w, h, a) => { const s = Math.min(Math.min(w, h) * a, w); return poly([s, 0], [w, 0], [w - s, h], [0, h]); } },
  trapezoid: { label: 'Trapezoid', group: 'Basic', adjust: { normal: 0.25, max: 1 }, path: (w, h, a) => { const s = Math.min(Math.min(w, h) * a, w / 2); return poly([s, 0], [w - s, 0], [w, h], [0, h]); } },
  pentagon: { label: 'Pentagon', group: 'Basic', path: (w, h) => regular(w, h, 5) },
  hexagon: { label: 'Hexagon', group: 'Basic', adjust: { normal: 0.25, max: 0.5 }, path: (w, h, a) => { const s = Math.min(Math.min(w, h) * a, w / 2); return poly([s, 0], [w - s, 0], [w, h / 2], [w - s, h], [s, h], [0, h / 2]); } },
  octagon: { label: 'Octagon', group: 'Basic', adjust: { normal: 0.29289, max: 0.5 }, path: (w, h, a) => { const s = Math.min(w, h) * a; return poly([s, 0], [w - s, 0], [w, s], [w, h - s], [w - s, h], [s, h], [0, h - s], [0, s]); } },
  plus: { label: 'Cross', group: 'Basic', adjust: { normal: 0.25, max: 0.5 }, path: (w, h, a) => { const s = Math.min(w, h) * a; return poly([s, 0], [w - s, 0], [w - s, s], [w, s], [w, h - s], [w - s, h - s], [w - s, h], [s, h], [s, h - s], [0, h - s], [0, s], [s, s]); } },
  donut: { label: 'Ring', group: 'Basic', adjust: { normal: 0.25, max: 0.5 }, path: (w, h, a) => { const s = Math.min(w, h) * a; return `M0 ${n(h / 2)}${arc(w / 2, h / 2, w, h / 2)}${arc(w / 2, h / 2, 0, h / 2)}ZM${n(s)} ${n(h / 2)}${arc(w / 2 - s, h / 2 - s, w - s, h / 2, 0, 0)}${arc(w / 2 - s, h / 2 - s, s, h / 2, 0, 0)}Z`; } },
  heart: { label: 'Heart', group: 'Basic', path: (w, h) => `M${n(w / 2)} ${n(h / 4)}C${n(w * 0.7)} ${n(-h / 3)} ${n(w * 1.5)} ${n(h / 4)} ${n(w / 2)} ${n(h)}C${n(-w * 0.5)} ${n(h / 4)} ${n(w * 0.3)} ${n(-h / 3)} ${n(w / 2)} ${n(h / 4)}Z` },
  rightArrow: { label: 'Arrow right', group: 'Arrows', adjust: { normal: 0.5, max: 2 }, path: (w, h, a) => poly(...arrow(w, h, a)) },
  leftArrow: { label: 'Arrow left', group: 'Arrows', adjust: { normal: 0.5, max: 2 }, path: (w, h, a) => poly(...arrow(w, h, a).map(([x, y]): [number, number] => [w - x, y])) },
  downArrow: { label: 'Arrow down', group: 'Arrows', adjust: { normal: 0.5, max: 2 }, path: (w, h, a) => poly(...turned(arrow(h, w, a))) },
  upArrow: { label: 'Arrow up', group: 'Arrows', adjust: { normal: 0.5, max: 2 }, path: (w, h, a) => poly(...turned(arrow(h, w, a)).map(([x, y]): [number, number] => [x, h - y])) },
  leftRightArrow: { label: 'Arrow both ways', group: 'Arrows', adjust: { normal: 0.5, max: 1 }, path: (w, h, a) => { const s = Math.min(Math.min(w, h) * a, w / 2); return poly([0, h / 2], [s, 0], [s, h / 4], [w - s, h / 4], [w - s, 0], [w, h / 2], [w - s, h], [w - s, (h * 3) / 4], [s, (h * 3) / 4], [s, h]); } },
  homePlate: { label: 'Pointer', group: 'Arrows', adjust: { normal: 0.5, max: 1 }, path: (w, h, a) => { const s = Math.min(Math.min(w, h) * a, w); return poly([0, 0], [w - s, 0], [w, h / 2], [w - s, h], [0, h]); } },
  chevron: { label: 'Chevron', group: 'Arrows', adjust: { normal: 0.5, max: 1 }, path: (w, h, a) => { const s = Math.min(Math.min(w, h) * a, w); return poly([0, 0], [w - s, 0], [w, h / 2], [w - s, h], [0, h], [s, h / 2]); } },
  star4: { label: 'Star with 4 points', group: 'Stars and callouts', path: (w, h) => regular(w, h, 4, 0.25) },
  star5: { label: 'Star', group: 'Stars and callouts', path: (w, h) => regular(w, h, 5, 0.382) },
  star8: { label: 'Star with 8 points', group: 'Stars and callouts', path: (w, h) => regular(w, h, 8, 0.75) },
  wedgeRectCallout: { label: 'Callout', group: 'Stars and callouts', path: (w, h) => poly([0, 0], [w, 0], [w, h], [w * 0.42, h], [w * 0.29, h * 1.125], [w * 0.17, h], [0, h]) },
  wedgeRoundRectCallout: { label: 'Rounded callout', group: 'Stars and callouts', path: (w, h) => { const r = Math.min(w, h) / 6; return `M${n(r)} 0H${n(w - r)}${arc(r, r, w, r)}V${n(h - r)}${arc(r, r, w - r, h)}H${n(w * 0.42)}L${n(w * 0.29)} ${n(h * 1.125)}L${n(w * 0.17)} ${n(h)}H${n(r)}${arc(r, r, 0, h - r)}V${n(r)}${arc(r, r, r, 0)}Z`; } },
  cloud: { label: 'Cloud', group: 'Stars and callouts', path: (w, h) => { const p = (x: number, y: number): [number, number] => [x * w, y * h]; const puff = (rx: number, ry: number, x: number, y: number): string => arc(rx * w, ry * h, ...p(x, y)); return `M${p(0.12, 0.62).map(n).join(' ')}${puff(0.15, 0.2, 0.17, 0.27)}${puff(0.19, 0.25, 0.5, 0.14)}${puff(0.18, 0.22, 0.83, 0.28)}${puff(0.16, 0.22, 0.88, 0.67)}${puff(0.17, 0.22, 0.62, 0.87)}${puff(0.18, 0.2, 0.31, 0.85)}${puff(0.14, 0.17, 0.12, 0.62)}Z`; } },
  line: { label: 'Line', group: 'Lines', path: (w, h) => `M0 0L${n(w)} ${n(h)}` },
  bentConnector3: { label: 'Elbow', group: 'Lines', path: (w, h) => `M0 0H${n(w / 2)}V${n(h)}H${n(w)}` },
  curvedConnector3: { label: 'Curve', group: 'Lines', path: (w, h) => `M0 0C${n(w / 2)} 0 ${n(w / 2)} ${n(h)} ${n(w)} ${n(h)}` },
};

/** Lines have two ends and no inside. */
export const isLine = (shape: string): boolean => SHAPES[shape]?.group === 'Lines';

export function shapePath(shape: string, width: number, height: number, adjust?: number): string {
  const info = SHAPES[shape] ?? SHAPES['rect'];
  return info.path(width, height, Math.min(Math.max(adjust ?? info.adjust?.normal ?? 0, 0), info.adjust?.max ?? 1));
}

/** The arrowhead at the end of a line that arrives at a point from a direction, in radians. */
function head(x: number, y: number, angle: number, size: number): string {
  const at = (turn: number): [number, number] => [x - Math.cos(angle + turn) * size, y - Math.sin(angle + turn) * size];
  return poly([x, y], at(0.42), at(-0.42));
}

export function arrowHeads(shape: string, width: number, height: number, lineWidth: number, start?: boolean, end?: boolean): string {
  const angle = shape === 'line' ? Math.atan2(height, width) : 0;
  const size = 5 + lineWidth * 3;
  return (start ? head(0, 0, angle + Math.PI, size) : '') + (end ? head(width, height, angle, size) : '');
}
