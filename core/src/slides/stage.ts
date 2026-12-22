// Copyright (c) 2026 Philipp Orlov

// The slide that is being edited: select, move, size and turn its elements with the mouse, the keyboard or a finger, and edit
// text where it stands. The slide is drawn at its natural size and scaled; what is over it (frames, handles) is not.

import { selectAll, toggleText } from '../word/commands';
import { WordEditor, readPicture } from '../word/editor';
import { Match } from '../word/find';
import { safeLink } from '../word/model';
import { leaves } from '../word/position';
import { inlineLength } from '../word/inline';
import { Box, addElements, arrange, around, changeElements, duplicateElements, group, moveBy, outline, resized, ungroup, withGroups } from './commands';
import { DeckEditor, DeckView } from './deck-editor';
import { Deck, ImageElement, Layout, ShapeElement, Slide, SlideElement, backgroundOf, isEmptyText, layoutOf } from './model';
import { PX, SLIDE_CSS, Scene, cssFill, fitText, placeElement, renderElement, textFrame } from './render';
import { isLine } from './shapes';
import { insetOf, textDocument, tidyText, withText } from './text';

const MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
const MARGIN = 24;

const STAGE_CSS = `
.ui-stage { position: relative; overflow: auto; outline: none; display: grid; box-sizing: border-box; }
.ui-stage-frame { position: relative; margin: auto; touch-action: none; }
.ui-stage .ui-slide { transform-origin: 0 0; box-shadow: 0 1px 6px rgb(0 0 0 / 35%); position: absolute; }
.ui-stage .ui-slide-element { pointer-events: none; }
.ui-stage .ui-slide-element.whole, .ui-stage .ui-slide-element.live, .ui-stage .ui-slide-text > div, .ui-stage .ui-slide-element path { pointer-events: auto; }
.ui-stage .ui-slide-element path { pointer-events: visiblePainted; }
.ui-stage .ui-slide-element path.hit { pointer-events: stroke; }
.ui-stage .decor, .ui-stage .decor * { pointer-events: none !important; }
.ui-stage .ui-slide-text a { cursor: inherit; }
.ui-stage .live .ui-word-content { outline: none; cursor: text; }
.ui-stage .live .ui-slide-text { cursor: text; }
.ui-stage .live .ui-slide-text > div { flex: none; }
.ui-stage .live .ui-word-tool.move { display: none; }
.ui-stage-over { position: absolute; inset: 0; pointer-events: none; }
.ui-stage-over > * { position: absolute; box-sizing: border-box; }
.ui-stage-box { outline: 1.5px solid #1a73e8; }
.ui-stage-box.part { outline: 1px dashed #1a73e8; }
.ui-stage-box.place { outline: 1px dashed #9aa0a6; }
.ui-stage-edge { position: absolute; pointer-events: auto; cursor: move; }
.ui-stage-handle { position: absolute; width: 11px; height: 11px; margin: -5.5px 0 0 -5.5px; box-sizing: border-box; border: 1.5px solid #1a73e8; border-radius: 50%; background: #fff; pointer-events: auto; touch-action: none; }
.ui-stage-handle::after { content: ''; position: absolute; inset: -6px; }
.ui-stage-handle.turn { background: #1a73e8; cursor: grab; }
.ui-stage-guide { background: #e8710a; }
.ui-stage-marquee { border: 1px solid #1a73e8; background: rgb(26 115 232 / 12%); }
`;

let styleSheet: CSSStyleSheet | undefined;

export function adoptStyles(dom: Document): void {
  if (!styleSheet) {
    styleSheet = new CSSStyleSheet();
    styleSheet.replaceSync(SLIDE_CSS + STAGE_CSS);
  }
  if (!dom.adoptedStyleSheets.includes(styleSheet)) dom.adoptedStyleSheets = [...dom.adoptedStyleSheets, styleSheet];
}

interface Live {
  id: string;
  editor: WordEditor;
  element: HTMLElement;
  frame: HTMLElement;
  /** The document that the slide has. */
  doc: WordEditor['document'];
  start: WordEditor['document'];
  /** What the slide holds; another one means that something else changed the text. */
  known: unknown;
  kind: string;
  busy: boolean;
}

const HANDLES: [name: string, x: number, y: number][] = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]];
const contentOf = (e: SlideElement): unknown => (e.type === 'table' ? e.table : e.type === 'shape' ? e.text?.blocks : null);
const hasText = (e: SlideElement | undefined): e is SlideElement => !!e && (e.type === 'table' || (e.type === 'shape' && !isLine(e.shape)));
/** A box of text without a frame: nothing of it is left when its text is gone. */
const isTextBox = (e: SlideElement): boolean => e.type === 'shape' && !e.role && !e.fill && !e.line;

export class Stage implements DeckView {
  private readonly dom: Document;
  private readonly frame: HTMLElement;
  private readonly page: HTMLElement;
  private readonly over: HTMLElement;
  private readonly stop = new AbortController();
  private readonly resizes: ResizeObserver;
  private drawn: { deck: Deck; slide: Slide; layout: Layout; number: number } | null = null;
  private parts = new Map<string, { e: SlideElement; element: HTMLElement }>();
  private live: Live | null = null;
  private sessions = 0;
  private wanted: number | 'fit' = 'fit';
  private factor = 1;
  /** The elements as the mouse has them, until it lets go. */
  private preview: Map<string, SlideElement> | null = null;
  private guides: { axis: 'x' | 'y'; at: number }[] = [];

  constructor(private readonly host: HTMLElement, private readonly editor: DeckEditor) {
    this.dom = host.ownerDocument;
    adoptStyles(this.dom);
    host.classList.add('ui-stage');
    host.tabIndex = 0;
    host.setAttribute('role', 'application');
    host.setAttribute('aria-label', 'Slide');
    const div = (className: string): HTMLElement => Object.assign(this.dom.createElement('div'), { className });
    this.frame = div('ui-stage-frame');
    this.page = div('ui-slide');
    this.over = div('ui-stage-over');
    this.frame.append(this.page, this.over);
    host.append(this.frame);
    this.resizes = new ResizeObserver(() => this.setZoom(this.wanted));
    this.resizes.observe(host);
    this.listen();
    editor.views.add(this);
    this.setZoom('fit');
    this.draw();
    this.dom.fonts?.addEventListener('loadingdone', () => this.redraw(), { signal: this.stop.signal });
  }

  dispose(): void {
    this.drop();
    this.editor.views.delete(this);
    this.stop.abort();
    this.resizes.disconnect();
    this.frame.remove();
  }

  get zoom(): number {
    return this.factor;
  }

  setZoom(zoom: number | 'fit'): void {
    this.wanted = zoom;
    const { width, height } = this.editor.deck;
    const room = (size: number, part: number): number => Math.max(size - 2 * MARGIN, 40) / (part * PX);
    const next = zoom === 'fit' ? Math.min(room(this.host.clientWidth, width), room(this.host.clientHeight, height), 4) : zoom;
    const changed = Math.abs(next - this.factor) > 0.0005;
    this.factor = next;
    this.place();
    if (changed) this.editor.options.updated?.();
  }

  private place(): void {
    const { width, height } = this.editor.deck;
    const px = this.factor * PX;
    Object.assign(this.frame.style, { width: `${width * px}px`, height: `${height * px}px`, borderWidth: '0', padding: '0' });
    this.host.style.padding = `${MARGIN}px`;
    Object.assign(this.page.style, { width: `${width}pt`, height: `${height}pt`, transform: `scale(${this.factor})` });
    this.drawOver();
  }

  focus(): void {
    if (this.live) this.live.editor.focus();
    else this.host.focus({ preventScroll: true });
  }

  // ---- drawing ----

  private redraw(): void {
    if (this.live) return;
    this.drawn = null;
    this.draw();
  }

  draw(): void {
    const { deck } = this.editor;
    const { slide } = this.editor;
    const layout = layoutOf(deck, slide);
    const number = deck.slides.indexOf(slide) + 1;
    const was = this.drawn;
    const sized = !was || was.deck.width !== deck.width || was.deck.height !== deck.height;
    if (!was || sized || was.deck.theme !== deck.theme || was.layout !== layout || was.slide.id !== slide.id || was.number !== number) {
      this.drop();
      this.parts.clear();
      this.page.replaceChildren(...layout.decor.map(e => {
        const element = renderElement({ deck, layout, number }, e, this.dom);
        element.classList.add('decor');
        return element;
      }));
    }
    this.drawn = { deck, slide, layout, number };
    if (sized) this.setZoom(this.wanted);
    this.page.style.background = cssFill(deck.theme, backgroundOf(deck, slide));
    const scene = this.scene();
    const { live } = this;
    const mine = live && slide.elements.find(e => e.id === live.id);
    if (live && (!mine || (!live.busy && contentOf(mine) !== live.known))) this.drop();
    const seen = new Set<string>();
    const fresh: string[] = [];
    let before: ChildNode | null = this.page.children[layout.decor.length] ?? null;
    for (const e of slide.elements) {
      seen.add(e.id);
      let part = this.parts.get(e.id);
      if (part?.e !== e) {
        if (part && this.live?.id === e.id) {
          part.e = e;
          this.redrawLive(e);
        } else {
          const element = renderElement(scene, e, this.dom);
          part?.element.replaceWith(element);
          if (before === part?.element) before = element;
          part = { e, element };
          this.parts.set(e.id, part);
        }
        fresh.push(e.id);
      }
      if (part!.element !== before) this.page.insertBefore(part!.element, before);
      else before = before.nextSibling;
    }
    for (const [id, { element }] of this.parts) {
      if (seen.has(id)) continue;
      element.remove();
      this.parts.delete(id);
    }
    if (this.live) this.live.known = contentOf(this.parts.get(this.live.id)!.e);
    this.settle(fresh);
    this.drawOver();
  }

  private scene(): Scene {
    const { deck, layout, number } = this.drawn!;
    return { deck, layout, number, prompts: this.editor.editable };
  }

  /** What the text makes of its element: the size of text that shrinks, the height of a box that grows, that of a table. */
  private settle(ids: string[]): void {
    if (!this.host.clientHeight) return;
    for (const id of ids) {
      const part = this.parts.get(id)!;
      const { e, element } = part;
      const live = this.live?.id === id;
      let next = e;
      if (e.type === 'table') {
        const table = element.querySelector('table');
        const height = table ? table.offsetHeight / PX : e.height;
        if (Math.abs(height - e.height) > 0.5) next = { ...e, height };
      } else if (e.type === 'shape' && e.text) {
        const frame = element.querySelector<HTMLElement>(':scope > .ui-slide-text');
        if (!frame) continue;
        if (e.text.fit === 'shrink' && (e.text.scale === undefined || live)) {
          const scale = fitText(frame);
          if (!isEmptyText(e.text) && scale !== e.text.scale) next = { ...e, text: { ...e.text, scale } };
        } else if (e.text.fit === 'grow') {
          const [, top, , bottom] = insetOf(e);
          const height = Math.max((frame.firstElementChild as HTMLElement).offsetHeight / PX, 12) + top + bottom;
          const by = height - e.height;
          if (Math.abs(by) > 0.5) next = { ...e, height, y: e.y - (e.text.valign === 'middle' ? by / 2 : e.text.valign === 'bottom' ? by : 0) };
        }
      }
      if (next === e) continue;
      part.e = next;
      this.editor.settle(s => changeElements(s, () => next, [id]));
      if (next.height !== e.height) this.refresh(part);
    }
    this.drawn!.slide = this.editor.slide;
  }

  /** Draws the shape under a text anew and leaves the text. */
  private refresh({ e, element }: { e: SlideElement; element: HTMLElement }): void {
    placeElement(element, this.live?.id === e.id ? { ...e, rotation: 0 } : e);
    const old = element.querySelector(':scope > svg');
    if (e.type !== 'shape') return;
    const drawing = renderElement(this.scene(), e, this.dom).querySelector(':scope > svg');
    if (old && drawing) old.replaceWith(drawing);
    else if (drawing) element.prepend(drawing);
    else old?.remove();
  }

  private redrawLive(e: SlideElement): void {
    const { element, frame } = this.live!;
    this.refresh({ e, element });
    if (e.type !== 'shape') return;
    const now = textFrame(this.dom, e);
    frame.style.cssText = now.style.cssText;
    if (e.text?.fit !== 'shrink') (frame.firstElementChild!.firstElementChild as HTMLElement).style.removeProperty('zoom');
  }

  private at(id: string): SlideElement | undefined {
    return this.preview?.get(id) ?? this.editor.slide.elements.find(e => e.id === id);
  }

  /** The frames, the handles and the guides. */
  private drawOver(): void {
    const px = this.factor * PX;
    const { selected } = this.editor.current;
    const elements = selected.flatMap(id => this.at(id) ?? []);
    const nodes: HTMLElement[] = [];
    const add = (className: string, style: Partial<CSSStyleDeclaration>): HTMLElement => {
      const node = Object.assign(this.dom.createElement('div'), { className });
      Object.assign(node.style, style);
      nodes.push(node);
      return node;
    };
    const box = (className: string, b: Box, rotation = 0): HTMLElement =>
      add(className, { left: `${b.x * px}px`, top: `${b.y * px}px`, width: `${b.width * px}px`, height: `${b.height * px}px`, transform: rotation ? `rotate(${rotation}deg)` : '' });
    if (this.editor.editable) for (const e of this.editor.slide.elements) if (e.type === 'shape' && e.role && isEmptyText(e.text) && !selected.includes(e.id)) box('ui-stage-box place', e, e.rotation);
    const [first] = elements;
    const many = elements.length > 1;
    if (many) for (const e of elements) box('ui-stage-box part', e, e.rotation);
    if (first) {
      const line = !many && first.type === 'shape' && isLine(first.shape);
      const live = this.live?.id === first.id;
      const main = line ? box('', first, first.rotation) : box('ui-stage-box', many ? around(elements) : first, many || live ? 0 : first.rotation);
      const handle = (name: string, x: number, y: number, cursor = ''): void => {
        const node = Object.assign(this.dom.createElement('div'), { className: `ui-stage-handle${name === 'turn' ? ' turn' : ''}` });
        node.dataset['handle'] = name;
        Object.assign(node.style, { left: `${x * 100}%`, top: name === 'turn' ? '-22px' : `${y * 100}%`, cursor });
        main.append(node);
      };
      if (live) {
        // the border still moves the box while its text is edited
        for (const [style] of [['left:-5px;top:-5px;right:-5px;height:7px'], ['left:-5px;bottom:-5px;right:-5px;height:7px'], ['left:-5px;top:-5px;bottom:-5px;width:7px'], ['right:-5px;top:-5px;bottom:-5px;width:7px']]) {
          const edge = Object.assign(this.dom.createElement('div'), { className: 'ui-stage-edge' });
          edge.style.cssText = style;
          edge.dataset['handle'] = 'move';
          main.append(edge);
        }
      }
      if (this.editor.editable && line) {
        const { flipX, flipY } = first as ShapeElement;
        handle('start', flipX ? 1 : 0, flipY ? 1 : 0, 'crosshair');
        handle('end', flipX ? 0 : 1, flipY ? 0 : 1, 'crosshair');
      } else if (this.editor.editable && !(live && first.type === 'table')) {
        const small = Math.min(main.offsetWidth || first.width * px, first.width * px) < 30;
        for (const [name, x, y] of HANDLES) if (!small || (x !== 0.5 && y !== 0.5)) handle(name, x, y, `${name}-resize`);
        if (!live && elements.some(e => e.type === 'shape' || e.type === 'image')) handle('turn', 0.5, 0);
      }
    }
    for (const g of this.guides) add('ui-stage-guide', g.axis === 'x' ? { left: `${g.at * px}px`, top: '0', width: '1px', height: '100%' } : { top: `${g.at * px}px`, left: '0', height: '1px', width: '100%' });
    this.over.replaceChildren(...nodes);
  }

  // ---- text ----

  edit(id: string, caret: { x: number; y: number } | 'all' | 'end' = 'end'): void {
    if (this.live?.id === id || !this.editor.editable) return;
    this.end();
    const e = this.editor.slide.elements.find(o => o.id === id);
    if (!hasText(e)) return;
    if (this.editor.current.selected.join() !== id) {
      // one of a group is edited alone
      this.editor.settle(s => ({ ...s, selected: [id] }));
    }
    const { deck, layout } = this.drawn!;
    const { element } = this.parts.get(id)!;
    const box = this.dom.createElement('div');
    let frame: HTMLElement = box;
    if (e.type === 'shape') {
      element.querySelector(':scope > .ui-slide-text')?.remove();
      frame = textFrame(this.dom, e);
      frame.append(box);
      element.append(frame);
    } else element.replaceChildren(box);
    element.classList.add('live');
    placeElement(element, { ...e, rotation: 0 });
    const doc = textDocument(deck, layout, e)!;
    const editor = new WordEditor(box, {
      document: doc,
      onUpdate: () => this.written(),
      onTableMenu: (x, y) => this.editor.options.menuAsked?.('table', x, y),
      box: { label: 'Text', tidy: state => tidyText(this.at(id) ?? e, state) },
    });
    if (e.type === 'shape' && e.text?.scale) (box.firstElementChild as HTMLElement).style.setProperty('zoom', String(e.text.scale));
    this.live = { id, editor, element, frame, doc, start: doc, known: contentOf(e), kind: `text${++this.sessions}`, busy: false };
    this.editor.live = { id, editor };
    editor.focus();
    if (caret === 'all') editor.run(selectAll);
    else if (caret === 'end') {
      const all = [...leaves(doc)];
      // the paragraph after a table is not shown
      const { path, paragraph } = e.type === 'table' ? all[0] : all[all.length - 1];
      const point = { path, offset: inlineLength(paragraph.content) };
      editor.select({ anchor: point, focus: point });
    } else this.caretAt(caret);
    this.drawOver();
    this.editor.options.updated?.();
  }

  private caretAt({ x, y }: { x: number; y: number }): void {
    const dom = this.dom as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    const place = dom.caretPositionFromPoint?.(x, y);
    const range = place ? null : this.dom.caretRangeFromPoint?.(x, y);
    const [node, offset] = place ? [place.offsetNode, place.offset] : range ? [range.startContainer, range.startOffset] : [null, 0];
    if (node && this.live!.element.contains(node)) this.dom.getSelection()?.setPosition(node, offset);
  }

  /** The text changed, or the caret moved. */
  private written(): void {
    const { live } = this;
    if (!live) return;
    const doc = live.editor.document;
    if (doc === live.doc) return this.editor.options.updated?.();
    live.doc = doc;
    live.busy = true;
    this.editor.run(s => changeElements(s, e => withText(e, doc), [live.id]), live.kind);
    live.busy = false;
  }

  /** Takes the text editor away. */
  private drop(): Live | null {
    const { live } = this;
    if (!live) return null;
    this.live = null;
    this.editor.live = null;
    const focused = live.element.contains(this.dom.activeElement);
    live.editor.dispose();
    live.element.remove();
    this.parts.delete(live.id);
    if (focused) this.host.focus({ preventScroll: true });
    return live;
  }

  end(): void {
    const live = this.drop();
    if (!live) return;
    if (live.editor.document.blocks === live.start.blocks) this.editor.drop(live.kind);
    const e = this.at(live.id);
    if (e && isTextBox(e) && isEmptyText((e as ShapeElement).text)) this.editor.run(s => changeElements(s, () => null, [live.id]), live.kind);
    else {
      this.draw();
      this.editor.options.updated?.();
    }
  }

  /** Marks a match of a search; the focus stays where it is. */
  showMatch(id: string, match: Match): void {
    const { activeElement } = this.dom;
    this.edit(id);
    this.live?.editor.select({ anchor: { path: match.path, offset: match.from }, focus: { path: match.path, offset: match.to } });
    this.live?.editor.highlight([match], 0);
    (activeElement as HTMLElement | null)?.focus();
  }

  // ---- the mouse ----

  private listen(): void {
    const { signal } = this.stop;
    const { host } = this;
    host.addEventListener('pointerdown', e => this.press(e), { signal });
    host.addEventListener('dblclick', e => {
      // the press captured the pointer, so the event is the stage's
      const hit = this.at(this.hit(this.dom.elementFromPoint(e.clientX, e.clientY)) ?? '');
      if (hit?.type === 'chart' && this.editor.editable) this.editor.options.chartOpened?.();
      else if (hit && !this.live) this.edit(hit.id, { x: e.clientX, y: e.clientY });
    }, { signal });
    host.addEventListener('contextmenu', e => this.menu(e), { signal });
    host.addEventListener('keydown', e => this.key(e), { signal, capture: true });
    for (const name of ['copy', 'cut'] as const) {
      host.addEventListener(name, e => {
        if (this.inText(e.target) || !this.editor.copyTo(e.clipboardData, 'elements', name === 'cut' && this.editor.editable)) return;
        e.preventDefault();
      }, { signal });
    }
    host.addEventListener('paste', e => {
      if (this.inText(e.target) || !e.clipboardData) return;
      e.preventDefault();
      const pictures = [...e.clipboardData.files].filter(f => f.type.startsWith('image/'));
      if (!this.editor.pasteFrom(e.clipboardData)) for (const file of pictures) void this.insertPicture(file);
    }, { signal });
    host.addEventListener('dragover', e => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    }, { signal });
    host.addEventListener('drop', e => {
      if (!e.dataTransfer?.files.length || this.inText(e.target)) return;
      e.preventDefault();
      for (const file of e.dataTransfer.files) {
        if (file.type.startsWith('image/')) void this.insertPicture(file, this.point(e));
        else this.editor.options.fileDropped?.(file);
      }
    }, { signal });
  }

  private inText(target: EventTarget | null): boolean {
    return !!this.live?.element.contains(target as Node);
  }

  /** Puts a picture file on the slide, not larger than a part of it. */
  async insertPicture(file: Blob, at?: { x: number; y: number }): Promise<void> {
    try {
      const picture = await readPicture(file, this.dom);
      const { width: w, height: h } = this.editor.deck;
      const scale = Math.min((w * 0.6) / picture.width, (h * 0.6) / picture.height, 1);
      const [width, height] = [picture.width * scale, picture.height * scale];
      const center = at ?? { x: w / 2, y: h / 2 };
      this.end();
      this.editor.run(s => addElements(s, [{ id: '', type: 'image', image: picture.image, x: center.x - width / 2, y: center.y - height / 2, width, height }]));
    } catch (error) {
      this.editor.options.refused?.((error as Error).message);
    }
  }

  private hit(target: EventTarget | null): string | null {
    const element = (target as Element).closest<HTMLElement>('.ui-slide-element');
    const id = element?.dataset['id'];
    return id && this.parts.get(id)?.element === element ? id : null;
  }

  /** A place in the window as one on the slide. */
  private point(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const box = this.frame.getBoundingClientRect();
    return { x: (e.clientX - box.left) / (this.factor * PX), y: (e.clientY - box.top) / (this.factor * PX) };
  }

  /** Follows the pointer until it is let go; `moved` tells a drag from a click. */
  private track(e: PointerEvent, move: (e: PointerEvent, dx: number, dy: number) => void, up: (moved: boolean, e: PointerEvent) => void): void {
    const done = new AbortController();
    const signal = AbortSignal.any([done.signal, this.stop.signal]);
    const from = this.point(e);
    let moved = false;
    this.host.setPointerCapture(e.pointerId);
    this.host.addEventListener('pointermove', m => {
      moved ||= Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 3;
      const to = this.point(m);
      if (moved) move(m, to.x - from.x, to.y - from.y);
    }, { signal });
    const finish = (u: PointerEvent): void => {
      done.abort();
      this.guides = [];
      up(moved && u.type === 'pointerup', u);
      this.preview = null;
      if (u.type !== 'pointerup') this.redraw();
      this.drawOver();
    };
    this.host.addEventListener('pointerup', finish, { signal });
    this.host.addEventListener('pointercancel', finish, { signal });
  }

  private press(e: PointerEvent): void {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (this.inText(target)) return;
    if (target === this.host && (e.offsetX >= this.host.clientWidth || e.offsetY >= this.host.clientHeight)) return;
    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset['handle'];
    e.preventDefault();
    if (handle === 'move') return this.drag(e);
    if (!this.live || !handle) this.host.focus({ preventScroll: true });
    if (handle === 'turn') return this.turn(e);
    if (handle === 'start' || handle === 'end') return this.dragEnd(e, handle);
    if (handle) return this.resize(e, handle);
    const id = this.hit(target);
    const { selected } = this.editor.current;
    const several = e.shiftKey || (MAC ? e.metaKey : e.ctrlKey);
    const element = this.at(id ?? '');
    if (element?.link && (MAC ? e.metaKey : e.ctrlKey || !this.editor.editable)) return this.follow(element.link);
    if (!id) {
      this.end();
      if (!several && selected.length) this.editor.select([]);
      return this.marquee(e, several ? selected : []);
    }
    if (several) {
      const unit = withGroups(this.editor.slide, [id]);
      return this.editor.select(selected.includes(id) ? selected.filter(o => !unit.includes(o)) : [...selected, ...unit]);
    }
    const again = selected.includes(id);
    this.end();
    if (!again) this.editor.select([id]);
    this.drag(e, () => {
      const text = (target.closest('.ui-slide-text, td') || element?.type === 'table') && this.editor.current.selected.length === 1;
      if (element?.type === 'shape' && element.role && isEmptyText(element.text)) this.edit(id);
      else if (again && text) this.edit(id, { x: e.clientX, y: e.clientY });
    });
  }

  private follow(link: string): void {
    const address = safeLink(link);
    if (address) this.dom.defaultView?.open(address, '_blank', 'noopener');
  }

  private marquee(e: PointerEvent, already: string[]): void {
    const from = this.point(e);
    const node = Object.assign(this.dom.createElement('div'), { className: 'ui-stage-marquee' });
    const px = this.factor * PX;
    const inside = (x: number, y: number): string[] => {
      const [left, right, top, bottom] = [Math.min(from.x, from.x + x), Math.max(from.x, from.x + x), Math.min(from.y, from.y + y), Math.max(from.y, from.y + y)];
      Object.assign(node.style, { left: `${left * px}px`, top: `${top * px}px`, width: `${(right - left) * px}px`, height: `${(bottom - top) * px}px` });
      return this.editor.slide.elements.filter(o => { const b = outline(o); return b.x >= left && b.y >= top && b.x + b.width <= right && b.y + b.height <= bottom; }).map(o => o.id);
    };
    let found: string[] = [];
    this.track(e, (_, x, y) => {
      found = inside(x, y);
      if (!node.isConnected) this.over.append(node);
    }, moved => {
      node.remove();
      if (moved && (found.length || already.length)) this.editor.select([...already, ...found]);
    });
  }

  private show(elements: SlideElement[], anew: boolean): void {
    this.preview = new Map(elements.map(e => [e.id, e]));
    for (const e of elements) {
      const part = this.parts.get(e.id);
      if (!part) continue;
      const live = this.live?.id === e.id;
      if (anew && !live) {
        const element = renderElement(this.scene(), e, this.dom);
        part.element.replaceWith(element);
        part.element = element;
        const frame = element.querySelector<HTMLElement>(':scope > .ui-slide-text');
        if (frame && e.type === 'shape' && e.text?.fit === 'shrink') fitText(frame);
      } else if (anew) this.refresh({ e, element: part.element });
      else placeElement(part.element, live ? { ...e, rotation: 0 } : e);
    }
    this.drawOver();
  }

  private keep(command?: (e: SlideElement) => SlideElement): void {
    const { preview } = this;
    if (!preview) return;
    this.preview = null;
    this.editor.run(s => changeElements(s, e => command?.(e) ?? preview.get(e.id) ?? e));
  }

  /** The lines that others can be lined up with. */
  private lines(axis: 'x' | 'y'): number[] {
    const { deck, slide, current } = this.editor;
    const size = axis === 'x' ? 'width' : 'height';
    return [0, deck[size] / 2, deck[size], ...slide.elements.filter(e => !current.selected.includes(e.id)).map(outline).flatMap(b => [b[axis], b[axis] + b[size] / 2, b[axis] + b[size]])];
  }

  /** How far to go so that one of the places meets a line near it. */
  private snap(axis: 'x' | 'y', places: number[], off: boolean): number {
    if (off) return 0;
    let best = 6 / (this.factor * PX);
    let by = 0;
    let line: number | null = null;
    for (const at of this.lines(axis)) {
      for (const place of places) {
        if (Math.abs(at - place) >= best) continue;
        best = Math.abs(at - place);
        by = at - place;
        line = at;
      }
    }
    if (line !== null) this.guides.push({ axis, at: line });
    return by;
  }

  private drag(e: PointerEvent, click?: () => void): void {
    const was = this.editor.selection;
    const box = was.length ? around(was) : null;
    let copy = false;
    this.track(e, (m, dx, dy) => {
      if (!box || !this.editor.editable) return;
      if (m.shiftKey) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
      this.guides = [];
      const off = m.ctrlKey || m.metaKey;
      dx += this.snap('x', [box.x + dx, box.x + dx + box.width / 2, box.x + dx + box.width], off || (m.shiftKey && dx === 0));
      dy += this.snap('y', [box.y + dy, box.y + dy + box.height / 2, box.y + dy + box.height], off || (m.shiftKey && dy === 0));
      copy = m.altKey;
      this.show(was.map(o => ({ ...o, x: o.x + dx, y: o.y + dy })), false);
    }, moved => {
      if (!moved) return click?.();
      const { preview } = this;
      if (!preview) return;
      if (!copy) return this.keep();
      this.preview = null;
      this.redraw();
      this.editor.run(s => addElements(s, [...preview.values()]));
    });
  }

  private resize(e: PointerEvent, name: string): void {
    const was = this.editor.selection;
    const single = was.length === 1 ? was[0] : null;
    const t = ((this.live ? 0 : single?.rotation ?? 0) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(t), Math.sin(t)];
    const box: Box = single ?? around(was);
    const [px, py] = [name.includes('w') ? -1 : name.includes('e') ? 1 : 0, name.includes('n') ? -1 : name.includes('s') ? 1 : 0];
    this.track(e, (m, dx, dy) => {
      this.guides = [];
      const off = m.ctrlKey || m.metaKey || t !== 0;
      if (px) dx += this.snap('x', [(px > 0 ? box.x + box.width : box.x) + dx], off);
      if (py) dy += this.snap('y', [(py > 0 ? box.y + box.height : box.y) + dy], off);
      const twice = m.altKey ? 2 : 1;
      let width = Math.max(box.width + (dx * cos + dy * sin) * px * twice, 4);
      let height = Math.max(box.height + (dy * cos - dx * sin) * py * twice, 4);
      // pictures keep their proportions at the corners, other elements with Shift
      if (px && py && (was.every(o => o.type === 'image') !== m.shiftKey || was.length > 1)) {
        const scale = Math.max(width / box.width, height / box.height);
        [width, height] = [box.width * scale, box.height * scale];
      }
      // the side across stays where it is
      const [sx, sy] = m.altKey ? [0, 0] : [((width - box.width) / 2) * px, ((height - box.height) / 2) * py];
      const to = { x: box.x + box.width / 2 + sx * cos - sy * sin - width / 2, y: box.y + box.height / 2 + sx * sin + sy * cos - height / 2, width, height };
      const [kx, ky] = [width / box.width, height / box.height];
      this.show(was.map(o => {
        const next = single ? resized(o, to) : resized(o, { x: to.x + (o.x - box.x) * kx, y: to.y + (o.y - box.y) * ky, width: o.width * kx, height: o.height * ky });
        // a box that was as high as its text gets a height of its own only from below or above
        if (next.type !== 'shape' || !next.text) return next;
        const { scale: _, ...text } = next.text;
        return { ...next, text: text.fit === 'grow' && py && single ? { ...text, fit: undefined } : text };
      }), true);
    }, moved => moved && this.keep());
  }

  private turn(e: PointerEvent): void {
    const was = this.editor.selection;
    const box = was.length === 1 ? was[0] : around(was);
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const angle = (m: PointerEvent): number => { const p = this.point(m); return (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI; };
    const from = angle(e);
    this.track(e, m => {
      let by = angle(m) - from;
      const base = was.length === 1 ? was[0].rotation ?? 0 : 0;
      const free = base + by;
      const step = m.shiftKey ? 15 : 45;
      const near = Math.round(free / step) * step;
      if (m.shiftKey || Math.abs(free - near) < 3) by = near - base;
      const t = (by * Math.PI) / 180;
      this.show(was.map(o => {
        const [x, y] = [o.x + o.width / 2 - center.x, o.y + o.height / 2 - center.y];
        const [cx, cy] = [center.x + x * Math.cos(t) - y * Math.sin(t), center.y + x * Math.sin(t) + y * Math.cos(t)];
        const moved = { ...o, x: cx - o.width / 2, y: cy - o.height / 2 };
        if (o.type === 'table' || o.type === 'chart') return moved;
        const rotation = (((Math.round(((o.rotation ?? 0) + by) * 10) / 10) % 360) + 360) % 360;
        return { ...moved, rotation: rotation || undefined };
      }), false);
    }, moved => moved && this.keep());
  }

  /** One end of a line goes with the mouse. */
  private dragEnd(e: PointerEvent, which: 'start' | 'end'): void {
    const line = this.editor.selection[0] as ShapeElement;
    const t = ((line.rotation ?? 0) * Math.PI) / 180;
    const end = (last: boolean): { x: number; y: number } => {
      const [x, y] = [(last !== !!line.flipX ? 0.5 : -0.5) * line.width, (last !== !!line.flipY ? 0.5 : -0.5) * line.height];
      return { x: line.x + line.width / 2 + x * Math.cos(t) - y * Math.sin(t), y: line.y + line.height / 2 + x * Math.sin(t) + y * Math.cos(t) };
    };
    const fixed = end(which === 'start');
    const loose = end(which === 'end');
    this.track(e, (m, dx, dy) => {
      this.guides = [];
      let to = { x: loose.x + dx, y: loose.y + dy };
      if (m.shiftKey) {
        const angle = (Math.round(Math.atan2(to.y - fixed.y, to.x - fixed.x) / (Math.PI / 4)) * Math.PI) / 4;
        const length = Math.hypot(to.x - fixed.x, to.y - fixed.y);
        to = { x: fixed.x + Math.cos(angle) * length, y: fixed.y + Math.sin(angle) * length };
      } else {
        const off = m.ctrlKey || m.metaKey;
        to = { x: to.x + this.snap('x', [to.x], off), y: to.y + this.snap('y', [to.y], off) };
        // nearly level or upright means level or upright
        if (!off && Math.abs(to.y - fixed.y) < 3) to.y = fixed.y;
        if (!off && Math.abs(to.x - fixed.x) < 3) to.x = fixed.x;
      }
      const [a, b] = which === 'end' ? [fixed, to] : [to, fixed];
      const { rotation: _, flipX: _x, flipY: _y, ...rest } = line;
      this.show([{ ...rest, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), ...(b.x < a.x && { flipX: true }), ...(b.y < a.y && { flipY: true }) }], true);
    }, moved => moved && this.keep());
  }

  private menu(e: MouseEvent): void {
    const { menuAsked } = this.editor.options;
    // the browser's own menu helps with spelling
    if (!menuAsked || e.shiftKey || !this.editor.editable || this.inText(e.target)) return;
    e.preventDefault();
    const id = this.hit(e.target) ?? ((e.target as Element).closest('[data-handle]') ? this.editor.current.selected[0] : null);
    if (id && !this.editor.current.selected.includes(id)) this.editor.select([id]);
    if (!id) {
      this.end();
      this.editor.select([]);
    }
    menuAsked(id ? 'element' : 'slide', e.clientX, e.clientY);
  }

  // ---- the keyboard ----

  private key(e: KeyboardEvent): void {
    if (e.isComposing) return;
    const command = (MAC ? e.metaKey : e.ctrlKey) && !(MAC ? e.ctrlKey : e.metaKey);
    const key = e.key.toLowerCase();
    if (this.live ? this.keyInText(e, key, command) : command ? this.shortcut(e, key) : !e.altKey && !e.ctrlKey && !e.metaKey && this.plainKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private keyInText(e: KeyboardEvent, key: string, command: boolean): boolean {
    const { editor, id } = this.live!;
    if (e.key === 'Escape') {
      this.end();
      return true;
    }
    if (command && (key === 'z' || key === 'y')) {
      if (key === 'y' || e.shiftKey) this.editor.redo();
      else this.editor.undo();
      return true;
    }
    if (command && key === 'a' && this.at(id)?.type === 'table') {
      const cells = [...leaves(editor.document)];
      const last = cells[cells.length - 2];
      editor.select({ anchor: { path: cells[0].path, offset: 0 }, focus: { path: last.path, offset: inlineLength(last.paragraph.content) } });
      return true;
    }
    return false;
  }

  private shortcut(e: KeyboardEvent, key: string): boolean {
    const { editor } = this;
    const run = (command: Parameters<DeckEditor['run']>[0]): true => {
      editor.run(command);
      return true;
    };
    switch (key) {
      case 'z':
        if (e.shiftKey) editor.redo();
        else editor.undo();
        return true;
      case 'y':
        editor.redo();
        return true;
      case 'a':
        editor.select(editor.slide.elements.map(o => o.id));
        return true;
      case 'd':
        return run(duplicateElements);
      case 'g':
        return run(e.shiftKey ? ungroup : group);
      case ']':
        return run(s => arrange(s, e.shiftKey ? 'front' : 'forward'));
      case '[':
        return run(s => arrange(s, e.shiftKey ? 'back' : 'backward'));
      case 'b':
        return editor.text(s => toggleText(s, 'bold')) || true;
      case 'i':
        return editor.text(s => toggleText(s, 'italic')) || true;
      case 'u':
        return editor.text(s => toggleText(s, 'underline')) || true;
    }
    return false;
  }

  private plainKey(e: KeyboardEvent): boolean {
    const { editor } = this;
    const { selected, slide } = editor.current;
    const sole = selected.length === 1 ? this.at(selected[0]) : undefined;
    const step = e.shiftKey ? 10 : 1;
    const arrow = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
    if (arrow) {
      if (selected.length) return editor.run(s => moveBy(s, ...arrow), 'nudge') || true;
      editor.goTo(slide + (arrow[0] + arrow[1] > 0 ? 1 : -1));
      return true;
    }
    switch (e.key) {
      case 'PageDown':
      case 'PageUp':
        editor.goTo(slide + (e.key === 'PageDown' ? 1 : -1));
        return true;
      case 'Home':
      case 'End':
        editor.goTo(e.key === 'Home' ? 0 : editor.deck.slides.length - 1);
        return true;
      case 'Escape':
        if (!selected.length) return false;
        editor.select([]);
        return true;
      case 'Tab': {
        const { elements } = editor.slide;
        const at = elements.findIndex(o => o.id === selected[0]);
        const next = selected.length ? at + (e.shiftKey ? -1 : 1) : e.shiftKey ? elements.length - 1 : 0;
        // past the last one the focus moves on
        if (!elements[next]) {
          if (selected.length) editor.select([]);
          return false;
        }
        editor.select([elements[next].id]);
        return true;
      }
      case 'Delete':
      case 'Backspace':
        return editor.delete() || true;
      case 'Enter':
      case 'F2':
        if (sole?.type === 'chart') editor.options.chartOpened?.();
        else if (hasText(sole)) this.edit(sole.id, sole.type === 'table' ? 'end' : 'all');
        return true;
    }
    // typing goes to the end of the text; the key that began it is typed there
    if (e.key.length === 1 && e.key !== ' ' && sole?.type === 'shape' && hasText(sole)) this.edit(sole.id);
    return false;
  }
}

/** The picture with other parts cut off; what is left stays where it is. */
export function cropped(e: ImageElement, crop: [number, number, number, number]): ImageElement {
  const was = e.crop ?? [0, 0, 0, 0];
  const [w, h] = [e.width / (1 - was[0] - was[2]), e.height / (1 - was[1] - was[3])];
  if (crop[0] + crop[2] > 0.95 || crop[1] + crop[3] > 0.95) return e;
  const { crop: _, ...rest } = e;
  return { ...rest, x: e.x + (crop[0] - was[0]) * w, y: e.y + (crop[1] - was[1]) * h, width: w * (1 - crop[0] - crop[2]), height: h * (1 - crop[1] - crop[3]), ...(crop.some(c => c > 0) && { crop }) };
}
