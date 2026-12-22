// Copyright (c) 2026 Philipp Orlov

// Every edit as a function from one state to the next, with no DOM: a command returns null when it does not apply.

import { EditorState, Command as TextCommand, startState } from '../word/commands';
import { FindOptions, Match, findAll, replaceMatches } from '../word/find';
import { Paragraph, isImage } from '../word/model';
import { createTable } from '../word/table';
import { ChartElement, Color, Deck, Fill, ImageElement, Layout, NUMBER, SLOTS, ShapeElement, Slide, SlideElement, TableElement, TextBody, Theme, Transition, createSlide, freeId, isEmptyText, isGradient, isPicture, layoutOf, shape } from './model';
import { editText, textDocument, tidyText, withText } from './text';
import { Look } from './themes';

export interface DeckState {
  deck: Deck;
  /** The index of the slide on the stage. */
  slide: number;
  /** The ids of the selected elements. */
  selected: string[];
}

export type DeckCommand = (state: DeckState) => DeckState | null;

export const slideAt = ({ deck, slide }: DeckState): Slide => deck.slides[Math.min(slide, deck.slides.length - 1)];
export const selectedElements = (state: DeckState): SlideElement[] => slideAt(state).elements.filter(e => state.selected.includes(e.id));

/** With the others of their groups. */
export function withGroups(slide: Slide, ids: readonly string[]): string[] {
  const groups = new Set(slide.elements.filter(e => e.group && ids.includes(e.id)).map(e => e.group));
  return slide.elements.filter(e => ids.includes(e.id) || (e.group && groups.has(e.group))).map(e => e.id);
}

const clampSlide = (deck: Deck, slide: number): number => Math.min(Math.max(slide, 0), deck.slides.length - 1);
const withSlides = (deck: Deck, slides: Slide[]): Deck => ({ ...deck, slides });

export function updateSlide(state: DeckState, change: (slide: Slide) => Slide): DeckState | null {
  const slide = slideAt(state);
  const next = change(slide);
  return next === slide ? null : { ...state, deck: withSlides(state.deck, state.deck.slides.map(s => (s === slide ? next : s))) };
}

/** A key that is undefined is taken away. */
function patched<T extends object>(target: T, patch: Partial<T>): T {
  return Object.fromEntries(Object.entries({ ...target, ...patch }).filter(([, v]) => v !== undefined)) as T;
}

// ---- slides ----

export function addSlide(state: DeckState, layout: string): DeckState {
  const { deck } = state;
  const at = deck.slides.length ? clampSlide(deck, state.slide) + 1 : 0;
  const slide = { ...createSlide(deck, layout), id: freeId('s', deck.slides.map(s => s.id)) };
  return { deck: withSlides(deck, [...deck.slides.slice(0, at), slide, ...deck.slides.slice(at)]), slide: at, selected: [] };
}

/** Puts copies of slides after the one on the stage. */
export function pasteSlides(state: DeckState, slides: readonly Slide[]): DeckState {
  const { deck } = state;
  const at = clampSlide(deck, state.slide) + 1;
  const taken = deck.slides.map(s => s.id);
  const copies = slides.map(s => {
    const id = freeId('s', taken);
    taken.push(id);
    return { ...s, id, layout: deck.layouts.some(l => l.id === s.layout) ? s.layout : deck.layouts[deck.layouts.length - 1].id };
  });
  return { deck: withSlides(deck, [...deck.slides.slice(0, at), ...copies, ...deck.slides.slice(at)]), slide: at, selected: [] };
}

export const duplicateSlide = (state: DeckState): DeckState => pasteSlides(state, [slideAt(state)]);

export function deleteSlide(state: DeckState): DeckState | null {
  const { deck } = state;
  if (deck.slides.length < 2) return null;
  const at = clampSlide(deck, state.slide);
  const next = withSlides(deck, deck.slides.filter((_, i) => i !== at));
  return { deck: next, slide: clampSlide(next, at), selected: [] };
}

/** Takes the slide at `from` to the place `to`, counted without it. */
export function moveSlide(state: DeckState, from: number, to: number): DeckState | null {
  const rest = state.deck.slides.filter((_, i) => i !== from);
  const at = Math.min(Math.max(to, 0), rest.length);
  if (at === from) return null;
  return { deck: withSlides(state.deck, [...rest.slice(0, at), state.deck.slides[from], ...rest.slice(at)]), slide: at, selected: [] };
}

const sameBox = (a: SlideElement, b: SlideElement): boolean => (['x', 'y', 'width', 'height'] as const).every(k => Math.abs(a[k] - b[k]) < 0.5);

/** Gives a slide another layout: what stands in the places of the old one goes to those of the new one. */
export function relayout(slide: Slide, was: Layout, is: Layout, keepMoved = false): Slide {
  const free = [...is.places];
  const kept: SlideElement[] = [];
  for (const e of slide.elements) {
    if (e.type !== 'shape' || !e.role || !['title', 'subtitle', 'body'].includes(e.role)) {
      kept.push(e);
      continue;
    }
    const old = was.places.find(p => sameBox(p, e));
    const at = free.findIndex(p => p.role === e.role);
    // the text under a title is a subtitle here and body text there
    const other = at >= 0 ? at : free.findIndex(p => p.role !== 'title' && e.role !== 'title');
    if (other < 0) {
      if (!isEmptyText(e.text)) kept.push(e);
      continue;
    }
    const [place] = free.splice(other, 1);
    const box = keepMoved && !old ? {} : { x: place.x, y: place.y, width: place.width, height: place.height };
    const { scale: _, ...text } = e.text!;
    const moved: ShapeElement = { ...e, ...box, role: place.role, text: { ...text, valign: place.text!.valign } };
    if (!moved.text!.valign) delete moved.text!.valign;
    kept.push(moved.role === e.role ? moved : { ...moved, text: tidied(moved) });
  }
  const taken = kept.map(e => e.id);
  const added = keepMoved ? [] : free.map((place): ShapeElement => {
    const id = freeId('e', taken);
    taken.push(id);
    return { ...place, id };
  });
  return { ...slide, layout: is.id, elements: [...kept, ...added] };
}

/** The text in the styles of the element's role. */
function tidied(e: ShapeElement): ShapeElement['text'] {
  const doc = { blocks: e.text!.blocks.length ? e.text!.blocks : [], styles: {}, lists: {}, page: { width: 1, height: 1, marginTop: 0, marginRight: 0, marginBottom: 0, marginLeft: 0 } };
  if (!doc.blocks.length) return e.text;
  const { blocks } = tidyText(e, startState(doc)).doc;
  return { ...e.text!, blocks: blocks.flatMap(b => (b.type === 'paragraph' ? [e.role === 'body' && !b.list ? { ...b, style: 'Body', list: { id: 'bullet', level: 0 } } : e.role !== 'body' && b.list ? { ...b, list: undefined } : b] : [])) };
}

export const setLayout = (state: DeckState, id: string): DeckState | null => {
  const is = state.deck.layouts.find(l => l.id === id);
  return is ? updateSlide({ ...state, selected: [] }, s => (s.layout === id ? s : relayout(s, layoutOf(state.deck, s), is))) : null;
};

/** Puts the places of the layout back where the layout has them. */
export const resetSlide = (state: DeckState): DeckState | null => updateSlide({ ...state, selected: [] }, s => relayout(s, layoutOf(state.deck, s), layoutOf(state.deck, s)));

export const setBackground = (state: DeckState, background: Fill | undefined, all = false): DeckState | null => {
  const set = (s: Slide): Slide => patched(s, { background });
  return all ? { ...state, deck: withSlides(state.deck, state.deck.slides.map(set)) } : updateSlide(state, set);
};

export const setTransition = (state: DeckState, transition: Transition | undefined, all = false): DeckState | null => {
  const set = (s: Slide): Slide => patched(s, { transition });
  return all ? { ...state, deck: withSlides(state.deck, state.deck.slides.map(set)) } : updateSlide(state, set);
};

export const setNotes = (state: DeckState, notes: string): DeckState | null => updateSlide(state, s => ((s.notes ?? '') === notes ? s : patched(s, { notes: notes || undefined })));
export const toggleHidden = (state: DeckState): DeckState | null => updateSlide(state, s => patched(s, { hidden: s.hidden ? undefined : true }));

export const hasNumbers = (deck: Deck): boolean => deck.slides.some(s => s.elements.some(e => e.role === 'number'));

/** The number of the slide at the lower right of all slides but the title slides, or on none. */
export function toggleNumbers(state: DeckState): DeckState {
  const { deck } = state;
  const on = !hasNumbers(deck);
  return {
    ...state,
    selected: [],
    deck: withSlides(deck, deck.slides.map(s => {
      const elements = s.elements.filter(e => e.role !== 'number');
      if (!on || layoutOf(deck, s).kind === 'title') return { ...s, elements };
      const box = shape('rect', deck.width - 108, deck.height - 40, 72, 24, { id: freeId('e', elements.map(e => e.id)), role: 'number' });
      const number: ShapeElement = { ...box, text: { blocks: [{ type: 'paragraph', style: 'Text', format: { align: 'right' }, content: [{ text: NUMBER, style: { size: 12 } }] }], valign: 'middle' } };
      return { ...s, elements: [...elements, number] };
    })),
  };
}

// ---- the whole presentation ----

const mapFill = (fill: Fill | undefined, map: (c: Color) => Color): Fill | undefined =>
  !fill || isPicture(fill) ? fill : isGradient(fill) ? { ...fill, stops: fill.stops.map(s => ({ ...s, color: map(s.color) })) } : map(fill);

/** Another theme. Slides take the layout of the same kind; colors of the old theme in text and tables become those of the new one. */
export function applyLook(state: DeckState, look: Look): DeckState {
  const { deck } = state;
  const ratio = deck.width / 960;
  const layouts = ratio === 1 && deck.height === 540 ? look.layouts : look.layouts.map(l => ({ ...l, decor: l.decor.map(e => stretched(e, ratio, deck.height / 540)), places: l.places.map(e => stretched(e, ratio, deck.height / 540)) }));
  const colors = new Map(SLOTS.slice(2).map(slot => [deck.theme.colors[slot], look.theme.colors[slot]]));
  const map = (c: Color): Color => colors.get(c) ?? c;
  const slides = deck.slides.map((slide): Slide => {
    const was = layoutOf(deck, slide);
    const is = layouts.find(l => l.kind === was.kind) ?? layouts.find(l => l.kind === (was.places.some(p => p.role === 'body') ? 'obj' : was.places.length ? 'titleOnly' : 'blank'))!;
    const next = relayout(slide, was, is, true);
    return { ...next, elements: next.elements.map(e => recolored(e, map)), ...(next.background && { background: mapFill(next.background, map) }) };
  });
  return { ...state, deck: { ...deck, theme: look.theme, layouts, slides } };
}

function recolored(e: SlideElement, map: (c: Color) => Color): SlideElement {
  const blocks = (list: Paragraph[]): Paragraph[] => list.map(p => ({ ...p, content: p.content.map(r => (!isImage(r) && r.style?.color ? { ...r, style: { ...r.style, color: map(r.style.color) } } : r)) }));
  switch (e.type) {
    case 'shape':
      return patched(e, { fill: mapFill(e.fill, map), line: e.line && { ...e.line, color: map(e.line.color) }, text: e.text && { ...e.text, blocks: blocks(e.text.blocks) } });
    case 'table':
      return { ...e, table: { ...e.table, ...(e.table.border && { border: map(e.table.border) }), rows: e.table.rows.map(r => ({ ...r, cells: r.cells.map(c => ({ ...c, ...(c.shading && { shading: map(c.shading) }), blocks: blocks(c.blocks) })) })) } };
    default:
      return e;
  }
}

const stretched = <T extends SlideElement>(e: T, x: number, y: number): T => ({ ...e, x: e.x * x, y: e.y * y, width: e.width * x, height: e.height * y });

/** Another size of the slides. Boxes follow it; pictures, charts, tables and drawn shapes keep their proportions. */
export function setSlideSize(state: DeckState, width: number, height: number): DeckState | null {
  const { deck } = state;
  if (deck.width === width && deck.height === height) return null;
  const [x, y] = [width / deck.width, height / deck.height];
  const fit = Math.min(x, y);
  const place = (e: SlideElement): SlideElement => {
    if (e.type === 'shape' && (e.role || (e.shape === 'rect' && !e.rotation))) return stretched(e, x, y);
    const [w, h] = [e.width * fit, e.height * fit];
    const box = { x: (e.x + e.width / 2) * x - w / 2, y: (e.y + e.height / 2) * y - h / 2, width: w, height: h };
    return e.type === 'table' ? { ...e, ...box, table: scaleTable(e.table, fit, fit) } : { ...e, ...box };
  };
  return {
    ...state,
    deck: {
      ...deck, width, height,
      layouts: deck.layouts.map(l => ({ ...l, decor: l.decor.map(e => stretched(e, x, y)), places: l.places.map(e => stretched(e, x, y)) })),
      slides: deck.slides.map(s => ({ ...s, elements: s.elements.map(place) })),
    },
  };
}

// ---- elements ----

export const scaleTable = (table: TableElement['table'], x: number, y: number): TableElement['table'] =>
  ({ ...table, columns: table.columns.map(c => c * x), rows: table.rows.map(r => (r.height ? { ...r, height: r.height * y } : r)) });

/** Puts elements on the slide, on top, and selects them. */
export function addElements(state: DeckState, elements: readonly SlideElement[]): DeckState {
  const slide = slideAt(state);
  const taken = slide.elements.map(e => e.id);
  const groups = new Map<string, string>();
  const names = slide.elements.map(e => e.group);
  const added = elements.map(e => {
    const id = freeId('e', taken);
    taken.push(id);
    if (!e.group) return { ...e, id };
    if (!groups.has(e.group)) {
      groups.set(e.group, freeId('g', names));
      names.push(groups.get(e.group));
    }
    return { ...e, id, group: groups.get(e.group) };
  });
  return { ...updateSlide(state, s => ({ ...s, elements: [...s.elements, ...added] }))!, selected: added.map(e => e.id) };
}

/** Pasted elements stand a little beside those that lie at their place already. */
export function pasteElements(state: DeckState, elements: readonly SlideElement[]): DeckState {
  let by = 0;
  while (slideAt(state).elements.some(e => elements.some(p => p.type === e.type && sameBox({ ...p, x: p.x + by, y: p.y + by }, e)))) by += 12;
  // a second title is only text
  return addElements(state, elements.map(e => ({ ...e, x: e.x + by, y: e.y + by })));
}

export const duplicateElements = (state: DeckState): DeckState | null => (state.selected.length ? pasteElements(state, selectedElements(state)) : null);

export function changeElements(state: DeckState, change: (e: SlideElement) => SlideElement | null, ids: readonly string[] = state.selected): DeckState | null {
  const next = updateSlide(state, slide => {
    let changed = false;
    const elements = slide.elements.flatMap(e => {
      if (!ids.includes(e.id)) return [e];
      const to = change(e);
      changed ||= to !== e;
      return to ? [to] : [];
    });
    return changed ? { ...slide, elements } : slide;
  });
  return next && { ...next, selected: next.selected.filter(id => slideAt(next).elements.some(e => e.id === id)) };
}

/** Sets keys of the selected shapes; an undefined one is taken away. */
export const patchShapes = (state: DeckState, patch: Partial<ShapeElement>): DeckState | null => changeElements(state, e => (e.type === 'shape' ? patched(e, patch) : e));
export const patchImages = (state: DeckState, patch: Partial<ImageElement>): DeckState | null => changeElements(state, e => (e.type === 'image' ? patched(e, patch) : e));
export const patchCharts = (state: DeckState, patch: Partial<ChartElement>): DeckState | null => changeElements(state, e => (e.type === 'chart' ? patched(e, patch) : e));
export const patchElements = (state: DeckState, patch: Partial<Pick<SlideElement, 'x' | 'y' | 'rotation' | 'alt' | 'link'>>): DeckState | null => changeElements(state, e => patched(e, patch as Partial<SlideElement>));

/** Deletes the selection. A place of the layout that holds text loses the text first, and then goes itself. */
export function deleteElements(state: DeckState): DeckState | null {
  const next = changeElements(state, e => (e.type === 'shape' && e.role && e.role !== 'number' && !isEmptyText(e.text) ? { ...e, text: patched(e.text!, { blocks: [], scale: undefined }) } : null));
  return next && { ...next, selected: [] };
}

/** An element of another size. The columns of a table and its rows follow. */
export function resized(e: SlideElement, box: { x: number; y: number; width: number; height: number }): SlideElement {
  if (e.type === 'table') return { ...e, ...box, table: scaleTable(e.table, box.width / (e.width || 1), box.height / (e.height || 1)) };
  return { ...e, ...box };
}

export type Arrange = 'front' | 'back' | 'forward' | 'backward';

export function arrange(state: DeckState, to: Arrange): DeckState | null {
  return updateSlide(state, slide => {
    const { elements } = slide;
    const is = (e: SlideElement | undefined): boolean => !!e && state.selected.includes(e.id);
    const mine = elements.filter(is);
    const others = elements.filter(e => !is(e));
    let next: SlideElement[];
    if (to === 'front') next = [...others, ...mine];
    else if (to === 'back') next = [...mine, ...others];
    else {
      next = [...elements];
      const order = to === 'forward' ? next.map((_, i) => next.length - 1 - i) : next.map((_, i) => i);
      const by = to === 'forward' ? 1 : -1;
      for (const i of order) if (is(next[i]) && next[i + by] && !is(next[i + by])) [next[i], next[i + by]] = [next[i + by], next[i]];
    }
    return next.every((e, i) => e === elements[i]) ? slide : { ...slide, elements: next };
  });
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The upright box around an element, turned as it is. */
export function outline(e: SlideElement): Box {
  if (!e.rotation) return { x: e.x, y: e.y, width: e.width, height: e.height };
  const t = (e.rotation * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(t)), Math.abs(Math.sin(t))];
  const [width, height] = [e.width * c + e.height * s, e.width * s + e.height * c];
  return { x: e.x + (e.width - width) / 2, y: e.y + (e.height - height) / 2, width, height };
}

export function around(elements: readonly SlideElement[]): Box {
  const boxes = elements.map(outline);
  const [x, y] = [Math.min(...boxes.map(b => b.x)), Math.min(...boxes.map(b => b.y))];
  return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x, height: Math.max(...boxes.map(b => b.y + b.height)) - y };
}

/** A group moves as one. */
function units(state: DeckState): SlideElement[][] {
  const units = new Map<string, SlideElement[]>();
  for (const e of selectedElements(state)) {
    const key = e.group ?? ` ${e.id}`;
    units.set(key, [...(units.get(key) ?? []), e]);
  }
  return [...units.values()];
}

function moveUnits(state: DeckState, moves: [SlideElement[], number, number][]): DeckState | null {
  const by = new Map(moves.flatMap(([unit, x, y]) => unit.map((e): [string, [number, number]] => [e.id, [x, y]])));
  return changeElements(state, e => {
    const [x, y] = by.get(e.id) ?? [0, 0];
    return x || y ? { ...e, x: e.x + x, y: e.y + y } : e;
  });
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Lines the selection up: one element with the slide, several with each other. */
export function align(state: DeckState, to: Alignment): DeckState | null {
  const all = units(state);
  if (!all.length) return null;
  const frame = all.length === 1 ? { x: 0, y: 0, width: state.deck.width, height: state.deck.height } : around(all.flat());
  return moveUnits(state, all.map(unit => {
    const box = around(unit);
    const part = to === 'left' || to === 'top' ? 0 : to === 'center' || to === 'middle' ? 0.5 : 1;
    return to === 'left' || to === 'center' || to === 'right' ? [unit, frame.x + (frame.width - box.width) * part - box.x, 0] : [unit, 0, frame.y + (frame.height - box.height) * part - box.y];
  }));
}

/** The same room between three elements or more. */
export function distribute(state: DeckState, axis: 'x' | 'y'): DeckState | null {
  const size = axis === 'x' ? 'width' : 'height';
  const all = units(state).map(unit => ({ unit, box: around(unit) })).sort((a, b) => a.box[axis] - b.box[axis]);
  if (all.length < 3) return null;
  const [first, last] = [all[0].box, all[all.length - 1].box];
  const gap = (last[axis] + last[size] - first[axis] - all.reduce((sum, { box }) => sum + box[size], 0)) / (all.length - 1);
  let at = first[axis];
  return moveUnits(state, all.map(({ unit, box }) => {
    const by = at - box[axis];
    at += box[size] + gap;
    return axis === 'x' ? [unit, by, 0] : [unit, 0, by];
  }));
}

export const moveBy = (state: DeckState, x: number, y: number): DeckState | null => changeElements(state, e => ({ ...e, x: e.x + x, y: e.y + y }));

export function group(state: DeckState): DeckState | null {
  if (units(state).length < 2) return null;
  const name = freeId('g', slideAt(state).elements.map(e => e.group));
  const next = changeElements(state, e => ({ ...e, group: name }))!;
  // what is one thing lies on one level: right under its topmost part
  return updateSlide(next, slide => {
    const mine = slide.elements.filter(e => e.group === name);
    const top = slide.elements.lastIndexOf(mine[mine.length - 1]);
    return { ...slide, elements: [...slide.elements.slice(0, top).filter(e => e.group !== name), ...mine, ...slide.elements.slice(top + 1)] };
  });
}

export const ungroup = (state: DeckState): DeckState | null =>
  selectedElements(state).some(e => e.group) ? changeElements(state, e => (e.group ? patched(e, { group: undefined }) : e)) : null;

/** A table with a colored first row and shaded rows below it. */
export function newTable(theme: Theme, rows: number, columns: number, box: Box): TableElement {
  const plain = createTable(rows, columns, box.width);
  const table = {
    ...plain,
    border: theme.colors.background,
    rows: plain.rows.map((row, r) => ({
      ...row, height: box.height / rows, ...(r === 0 && { header: true }),
      cells: row.cells.map(cell => ({ ...cell, shading: r === 0 ? theme.colors.accent1 : r % 2 ? theme.colors.background2 : theme.colors.background, blocks: [{ type: 'paragraph' as const, style: r === 0 ? 'CellHead' : 'Cell', content: [] }] })),
    })),
  };
  return { id: '', type: 'table', ...box, table };
}

// ---- text ----

/** Sets how the text of the selected shapes stands in them; an undefined key is taken away. */
export const patchText = (state: DeckState, patch: Partial<Omit<TextBody, 'blocks'>>): DeckState | null =>
  changeElements(state, e => (e.type === 'shape' && e.text ? { ...e, text: patched(e.text, { scale: undefined, ...patch }) } : e));

/** Runs a command of the word processor on all the text of the selected elements. */
export const commandText = (state: DeckState, command: TextCommand): DeckState | null =>
  changeElements(state, e => {
    const next = editText(state.deck, layoutOf(state.deck, slideAt(state)), e, command);
    return next?.type === 'shape' && next !== e && next.text?.scale !== undefined ? { ...next, text: patched(next.text, { scale: undefined }) } : next;
  });

export interface DeckMatch extends Match {
  slide: number;
  id: string;
}

export function findText(deck: Deck, query: string, options?: FindOptions): DeckMatch[] {
  return deck.slides.flatMap((s, slide) => s.elements.flatMap(e => {
    const doc = textDocument(deck, layoutOf(deck, s), e);
    return doc ? findAll(doc, query, options).map(m => ({ ...m, slide, id: e.id })) : [];
  }));
}

export function replaceText(state: DeckState, matches: readonly DeckMatch[], text: string): DeckState | null {
  if (!matches.length) return null;
  const { deck } = state;
  const slides = deck.slides.map((s, i) => {
    const here = matches.filter(m => m.slide === i);
    if (!here.length) return s;
    return { ...s, elements: s.elements.map(e => {
      const mine = here.filter(m => m.id === e.id);
      const doc = mine.length ? textDocument(deck, layoutOf(deck, s), e) : null;
      const next = doc && (replaceMatches(startState(doc), mine, text) as EditorState | null);
      return next ? withText(e, next.doc) ?? e : e;
    }) };
  });
  return { ...state, deck: withSlides(deck, slides) };
}
