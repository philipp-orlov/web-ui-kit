// Copyright (c) 2026 Philipp Orlov

// Slides as DOM, for the stage, the small pictures of the slides, the show and the printer: they all draw with this.

import { ChartKind, PALETTE, drawChart } from '../charts/chart';
import { FontFace } from '../export/primitives';
import { pageToSvg } from '../export/svg';
import { textWidth } from '../sheet/charts';
import { CONTENT_CSS, cssFont } from '../word/css';
import { WordDocument, paragraph } from '../word/model';
import { decorate, renderBlock } from '../word/render';
import { ChartElement, Deck, Fill, ImageElement, Layout, Line, SLOTS, ShapeElement, Slide, SlideElement, Theme, backgroundOf, colorOf, isEmptyText, isGradient, isPicture, layoutOf, styleFor } from './model';
import { SHAPES, arrowHeads, isLine, shapePath } from './shapes';
import { insetOf, textDocument, withNumber } from './text';

export const PX = 96 / 72;
const SVG = 'http://www.w3.org/2000/svg';

export const SLIDE_CSS = `${CONTENT_CSS}
.ui-slide { position: relative; overflow: hidden; color-scheme: light; user-select: none; -webkit-user-select: none; }
.ui-slide-element { position: absolute; }
.ui-slide-element > svg { position: absolute; inset: 0; overflow: visible; }
.ui-slide-text { position: absolute; inset: 0; box-sizing: border-box; display: flex; flex-direction: column; }
.ui-slide .ui-word-content { color: inherit; }
.ui-slide .ui-word-content a { color: inherit; }
.ui-slide-image { position: absolute; inset: 0; overflow: hidden; }
.ui-slide-image img { position: absolute; max-width: none; }
.ui-slide-table td { vertical-align: middle; padding: 3.6pt 7.2pt !important; }
.ui-slide-table .ui-word-content > p:last-child { display: none; }
.ui-slide-prompt { opacity: .5; }
`;

let count = 0;

function svg(dom: Document, name: string, attributes: Record<string, string | number | undefined>): SVGElement {
  const element = dom.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined) element.setAttribute(key, String(value));
  return element;
}

export function cssFill(theme: Theme, fill: Fill): string {
  if (isPicture(fill)) return `center / cover no-repeat url("${fill.image.replace(/["\\\n]/g, '')}")`;
  if (!isGradient(fill)) return colorOf(theme, fill);
  return `linear-gradient(${fill.angle + 90}deg, ${fill.stops.map(s => `${colorOf(theme, s.color)} ${Math.round(s.at * 100)}%`).join(', ')})`;
}

/** A fill as the value of an SVG attribute; gradients and pictures get a definition. */
function svgFill(dom: Document, root: SVGElement, theme: Theme, fill: Fill | undefined): string {
  if (!fill) return 'none';
  if (typeof fill === 'string') return colorOf(theme, fill);
  const id = `ui-slide-${++count}`;
  const defs = svg(dom, 'defs', {});
  if (isPicture(fill)) {
    const pattern = svg(dom, 'pattern', { id, width: 1, height: 1, patternContentUnits: 'objectBoundingBox' });
    pattern.append(svg(dom, 'image', { href: fill.image, width: 1, height: 1, preserveAspectRatio: 'none' }));
    defs.append(pattern);
  } else {
    const [dx, dy] = [Math.cos((fill.angle * Math.PI) / 180) / 2, Math.sin((fill.angle * Math.PI) / 180) / 2];
    const gradient = svg(dom, 'linearGradient', { id, x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy });
    gradient.append(...fill.stops.map(s => svg(dom, 'stop', { offset: s.at, 'stop-color': colorOf(theme, s.color) })));
    defs.append(gradient);
  }
  root.append(defs);
  return `url(#${id})`;
}

const dashes = ({ dash, width }: Line): string | undefined => (dash === 'dash' ? `${width * 4} ${width * 3}` : dash === 'dot' ? `${width} ${width * 1.5}` : undefined);
const SHADOW = 'drop-shadow(0 2pt 4pt rgb(0 0 0 / 40%))';

function drawShape(dom: Document, theme: Theme, e: ShapeElement): SVGElement {
  const { width, height, line } = e;
  const own = e.shape === 'custom' && e.path;
  const root = svg(dom, 'svg', { width: `${width}pt`, height: `${height}pt`, viewBox: own ? undefined : `0 0 ${Math.max(width, 0.01)} ${Math.max(height, 0.01)}`, 'aria-hidden': 'true' });
  // the box of a level line has no height, and what it draws still shows
  if (!own && (width === 0 || height === 0)) {
    root.removeAttribute('viewBox');
    root.style.cssText = `width: 1px; height: 1px`;
  }
  const flat = !own && (width === 0 || height === 0);
  const scale = own ? `scale(${(width / (own.width || 1)) * PX} ${(height / (own.height || 1)) * PX})` : flat ? `scale(${PX})` : undefined;
  const flip = e.flipX || e.flipY ? `matrix(${e.flipX ? -1 : 1} 0 0 ${e.flipY ? -1 : 1} ${e.flipX ? width * (own || flat ? PX : 1) : 0} ${e.flipY ? height * (own || flat ? PX : 1) : 0})` : '';
  const group = svg(dom, 'g', { transform: [flip, scale].filter(Boolean).join(' ') || undefined });
  const color = line && colorOf(theme, line.color);
  const path = svg(dom, 'path', {
    d: own ? own.d : shapePath(e.shape, width, height, e.adjust), fill: isLine(e.shape) ? 'none' : svgFill(dom, root, theme, e.fill), 'fill-rule': 'evenodd',
    stroke: color ?? 'none', 'stroke-width': line && (own ? line.width * PX : line.width), 'stroke-dasharray': line && dashes(line), 'stroke-linejoin': 'round', 'vector-effect': own ? 'non-scaling-stroke' : undefined,
  });
  if (isLine(e.shape)) {
    // a thin line is hard to hit
    group.append(svg(dom, 'path', { d: shapePath(e.shape, width, height), fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(line?.width ?? 0, 10), class: 'hit' }));
    const heads = line && arrowHeads(e.shape, width, height, line.width, line.start, line.end);
    if (heads) group.append(svg(dom, 'path', { d: heads, fill: color }));
  }
  group.append(path);
  root.append(group);
  if (e.shadow) root.style.filter = SHADOW;
  return root;
}

function drawImage(dom: Document, theme: Theme, e: ImageElement): HTMLElement[] {
  const [left, top, right, bottom] = e.crop ?? [0, 0, 0, 0];
  const frame = dom.createElement('div');
  frame.className = 'ui-slide-image';
  const round = e.shape === 'ellipse' ? '50%' : e.shape === 'roundRect' ? `${Math.min(e.width, e.height) / 6}pt` : '';
  frame.style.borderRadius = round;
  if (e.opacity !== undefined) frame.style.opacity = String(e.opacity);
  const img = dom.createElement('img');
  img.src = e.image;
  img.alt = e.alt ?? '';
  img.draggable = false;
  const [w, h] = [Math.max(1 - left - right, 0.01), Math.max(1 - top - bottom, 0.01)];
  Object.assign(img.style, { width: `${100 / w}%`, height: `${100 / h}%`, left: `${(-left / w) * 100}%`, top: `${(-top / h) * 100}%`, transform: `scale(${e.flipX ? -1 : 1}, ${e.flipY ? -1 : 1})` });
  frame.append(img);
  if (!e.line && !e.shadow) return [frame];
  const under = dom.createElement('div');
  Object.assign(under.style, { position: 'absolute', inset: '0', borderRadius: round, pointerEvents: 'none', ...(e.shadow && { boxShadow: '0 2pt 6pt rgb(0 0 0 / 40%)' }) });
  const over = dom.createElement('div');
  if (e.line) Object.assign(over.style, { position: 'absolute', inset: `-${e.line.width / 2}pt`, borderRadius: round, pointerEvents: 'none', border: `${e.line.width}pt ${e.line.dash === 'dash' ? 'dashed' : e.line.dash === 'dot' ? 'dotted' : 'solid'} ${colorOf(theme, e.line.color)}` });
  return [under, frame, over];
}

/** The colors that the series of a chart take. */
export const chartColors = (theme: Theme): string[] => [...SLOTS.slice(4).map(slot => theme.colors[slot]), ...PALETTE];

const KINDS: Record<ChartElement['kind'], ChartKind> = { column: 'bar', bar: 'bar', line: 'line', area: 'area', pie: 'pie', donut: 'pie' };

function mixed(a: string, b: string, part: number): string {
  const at = (hex: string, i: number): number => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  return '#' + [0, 1, 2].map(i => Math.round(at(a, i) * part + at(b, i) * (1 - part)).toString(16).padStart(2, '0')).join('');
}

export function chartSvg(theme: Theme, e: ChartElement): string {
  const [names = [], ...rows] = e.rows;
  const colors = chartColors(theme);
  const pie = KINDS[e.kind] === 'pie';
  const series = names.slice(1).map((label, i) => ({ label: String(label ?? `Series ${i + 1}`), color: colors[i % colors.length], values: rows.map(r => (typeof r[i + 1] === 'number' ? (r[i + 1] as number) : null)) }));
  if (!series.length || !rows.length) return '';
  const font = cssFont(theme.bodyFont);
  const measure = { width: (text: string, face: FontFace, size: number) => textWidth(text, `${face === 'bold' ? '700 ' : ''}${size}px ${font}`) };
  // the drawing is made for pages of a report; on a slide its text is half as large again
  const page = { width: e.width / 1.4, height: e.height / 1.4 };
  const prims = drawChart({ kind: KINDS[e.kind], stacked: e.stacked, labels: e.labels, horizontal: e.kind === 'bar', donut: e.kind === 'donut' }, { categories: rows.map(r => String(r[0] ?? '')), series },
    { x: 0, y: 0, w: page.width, h: page.height }, { title: e.title, legend: pie || series.length > 1 }, measure);
  const { text, background } = theme.colors;
  // slices take their colors from the palette of the reports
  const own = (color: string): string => (pie && PALETTE.includes(color) ? colors[PALETTE.indexOf(color)] : color === '#222222' ? text : color === '#6b7280' ? mixed(text, background, 0.7) : color === '#e5e7eb' ? mixed(text, background, 0.15) : color === '#9ca3af' ? mixed(text, background, 0.4) : color);
  return pageToSvg({ ...page, prims }, font)
    .replace(/<rect [^>]*fill="#ffffff" pointer-events="none"\/>/, '')
    .replace(/(fill|stroke)="(#[0-9a-f]{6})"/gi, (_, key: string, color: string) => `${key}="${own(color.toLowerCase())}"`)
    .replace(/ width="[^"]*" height="[^"]*" style="/, ' width="100%" height="100%" style="');
}

/** What an element is drawn with. */
export interface Scene {
  deck: Deck;
  layout: Layout;
  /** From 1. */
  number: number;
  /** Empty places say what they are for. */
  prompts?: boolean;
}

const PROMPTS: Partial<Record<string, string>> = { title: 'Click to add a title', subtitle: 'Click to add a subtitle', body: 'Click to add text' };

function content(dom: Document, doc: WordDocument): HTMLElement {
  const element = dom.createElement('div');
  element.className = 'ui-word-content';
  element.append(...doc.blocks.map(b => renderBlock(doc, b, dom)));
  decorate(doc, element);
  return element;
}

/** The box that the text of a shape stands in. Its only child is as high as the text. */
export function textFrame(dom: Document, e: ShapeElement): HTMLElement {
  const frame = dom.createElement('div');
  frame.className = 'ui-slide-text';
  const [left, top, right, bottom] = insetOf(e);
  frame.style.padding = `${top}pt ${right}pt ${bottom}pt ${left}pt`;
  frame.style.justifyContent = e.text?.valign === 'middle' ? 'safe center' : e.text?.valign === 'bottom' ? 'flex-end' : 'flex-start';
  if (e.text?.fit === 'shrink') frame.dataset['fit'] = e.text.scale === undefined ? '' : String(e.text.scale);
  return frame;
}

/** Finds the size at which text fits its frame, which must be in a page. */
export function fitText(frame: HTMLElement): number {
  const text = frame.firstElementChild as HTMLElement;
  const inner = text.firstElementChild as HTMLElement;
  const style = getComputedStyle(frame);
  const room = frame.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) + 1;
  const fits = (scale: number): boolean => {
    inner.style.setProperty('zoom', String(scale));
    return text.offsetHeight <= room;
  };
  if (!room || fits(1)) return 1;
  let [low, high] = [0.25, 1];
  for (let i = 0; i < 6; i++) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  low = Math.floor(low * 100) / 100;
  fits(low);
  return low;
}

/** Fits the text that is to be fitted and whose size is not known; to be called once the slide is in a page. */
export function fitAll(root: ParentNode): void {
  for (const frame of root.querySelectorAll<HTMLElement>('.ui-slide-text[data-fit=""]')) fitText(frame);
}

export function placeElement(element: HTMLElement, e: SlideElement): void {
  Object.assign(element.style, { left: `${e.x}pt`, top: `${e.y}pt`, width: `${e.width}pt`, height: `${e.height}pt`, transform: e.rotation ? `rotate(${e.rotation}deg)` : '' });
}

export function renderElement(scene: Scene, e: SlideElement, dom: Document): HTMLElement {
  const { deck, layout } = scene;
  const element = dom.createElement('div');
  element.className = 'ui-slide-element';
  element.dataset['id'] = e.id;
  if (e.alt) {
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', e.alt);
  }
  // where a press means the element: anywhere in it, or only on what is drawn and on its text
  if (e.type !== 'shape' || !(e.fill || e.line)) element.classList.add('whole');
  placeElement(element, e);
  switch (e.type) {
    case 'shape': {
      if (e.fill || e.line || !e.text) element.append(drawShape(dom, deck.theme, e));
      const empty = isEmptyText(e.text);
      const prompt = empty && scene.prompts && e.role && PROMPTS[e.role];
      if (!e.text || (empty && !prompt)) break;
      const own = textDocument(deck, layout, e)!;
      const doc = prompt ? { ...own, blocks: [paragraph(prompt, styleFor(e))] } : withNumber(own, scene.number);
      const frame = textFrame(dom, e);
      const fit = dom.createElement('div');
      const text = content(dom, doc);
      if (prompt) text.classList.add('ui-slide-prompt');
      if (e.text.fit === 'shrink' && e.text.scale) text.style.setProperty('zoom', String(e.text.scale));
      fit.append(text);
      frame.append(fit);
      element.append(frame);
      break;
    }
    case 'image':
      element.append(...drawImage(dom, deck.theme, e));
      break;
    case 'table': {
      element.classList.add('ui-slide-table');
      element.append(content(dom, textDocument(deck, layout, e)!));
      break;
    }
    case 'chart':
      element.innerHTML = chartSvg(deck.theme, e);
      break;
  }
  return element;
}

/** A slide at its natural size. */
export function renderSlide(deck: Deck, slide: Slide, dom: Document = document): HTMLElement {
  const layout = layoutOf(deck, slide);
  const scene: Scene = { deck, layout, number: deck.slides.indexOf(slide) + 1 };
  const root = dom.createElement('div');
  root.className = 'ui-slide';
  Object.assign(root.style, { width: `${deck.width}pt`, height: `${deck.height}pt`, background: cssFill(deck.theme, backgroundOf(deck, slide)) });
  root.append(...[...layout.decor, ...slide.elements].map(e => renderElement(scene, e, dom)));
  return root;
}

/** A small picture of a shape, for a menu: SVG path data in a box of 24. */
export const shapeIcon = (name: string): string => shapePath(name, 20, name === 'line' ? 20 : 16, SHAPES[name].adjust && Math.min(SHAPES[name].adjust.normal, SHAPES[name].adjust.max));
