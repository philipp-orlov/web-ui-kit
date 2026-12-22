// Copyright (c) 2026 Philipp Orlov

// The slides as small pictures in a column: choose one, drag it to another place, copy and delete it.

import { addSlide, deleteSlide, duplicateSlide, moveSlide, toggleHidden } from './commands';
import { DeckEditor, DeckView } from './deck-editor';
import { Deck, Slide, layoutOf } from './model';
import { PX, fitAll, renderSlide } from './render';
import { adoptStyles } from './stage';

const LIST_CSS = `
.ui-slide-list { overflow-y: auto; outline: none; box-sizing: border-box; padding: 8px 8px 8px 0; user-select: none; }
.ui-slide-list-item { position: relative; display: grid; grid-template-columns: 28px 1fr; align-items: start; padding: 5px 0; cursor: default; }
.ui-slide-list-item > span { font-size: 11px; line-height: 1.4; text-align: end; padding-inline-end: 6px; }
.ui-slide-list-item > div { position: relative; overflow: hidden; border-radius: 3px; outline: 1px solid rgb(128 128 128 / 45%); }
.ui-slide-list-item[aria-selected=true] > div { outline: 3px solid var(--mat-sys-primary, #1a73e8); }
.ui-slide-list-item[aria-selected=true] > span { font-weight: 700; }
.ui-slide-list-item.hidden > div { opacity: .4; }
.ui-slide-list-item.hidden > span { text-decoration: line-through; }
.ui-slide-list-item.dragged { opacity: .4; }
.ui-slide-list-item.before::before, .ui-slide-list-item.after::after { content: ''; position: absolute; left: 28px; right: 0; height: 3px; border-radius: 2px; background: var(--mat-sys-primary, #1a73e8); }
.ui-slide-list-item.before::before { top: -1.5px; }
.ui-slide-list-item.after::after { bottom: -1.5px; }
.ui-slide-list .ui-slide { position: absolute; transform-origin: 0 0; pointer-events: none; }
`;
const MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
let styleSheet: CSSStyleSheet | undefined;

interface Item {
  slide: Slide;
  number: number;
  element: HTMLElement;
  picture: HTMLElement;
}

export class SlideList implements DeckView {
  private readonly dom: Document;
  private readonly stop = new AbortController();
  private readonly resizes: ResizeObserver;
  private items = new Map<string, Item>();
  private deck: Deck | null = null;
  private slide = -1;
  private due = 0;

  constructor(private readonly host: HTMLElement, private readonly editor: DeckEditor) {
    this.dom = host.ownerDocument;
    adoptStyles(this.dom);
    if (!styleSheet) {
      styleSheet = new CSSStyleSheet();
      styleSheet.replaceSync(LIST_CSS);
    }
    if (!this.dom.adoptedStyleSheets.includes(styleSheet)) this.dom.adoptedStyleSheets = [...this.dom.adoptedStyleSheets, styleSheet];
    host.classList.add('ui-slide-list');
    host.tabIndex = 0;
    host.setAttribute('role', 'listbox');
    host.setAttribute('aria-label', 'Slides');
    this.resizes = new ResizeObserver(() => this.scale());
    this.resizes.observe(host);
    const { signal } = this.stop;
    host.addEventListener('pointerdown', e => this.press(e), { signal });
    host.addEventListener('keydown', e => this.key(e), { signal });
    host.addEventListener('contextmenu', e => {
      const at = this.indexOf(e.target);
      if (at < 0 || !editor.editable || !editor.options.menuAsked) return;
      e.preventDefault();
      editor.goTo(at);
      editor.options.menuAsked('list', e.clientX, e.clientY);
    }, { signal });
    for (const name of ['copy', 'cut'] as const) {
      host.addEventListener(name, e => {
        if (editor.copyTo(e.clipboardData, 'slide', name === 'cut' && editor.editable)) e.preventDefault();
      }, { signal });
    }
    host.addEventListener('paste', e => {
      e.preventDefault();
      if (e.clipboardData) editor.pasteFrom(e.clipboardData);
    }, { signal });
    editor.views.add(this);
    this.render();
  }

  dispose(): void {
    this.editor.views.delete(this);
    this.stop.abort();
    this.resizes.disconnect();
    cancelAnimationFrame(this.due);
    this.host.replaceChildren();
  }

  /** Drawn a moment later, so that typing does not wait for it. */
  draw(): void {
    if (this.editor.deck === this.deck && this.editor.current.slide === this.slide) return;
    cancelAnimationFrame(this.due);
    this.due = requestAnimationFrame(() => this.render());
  }

  private render(): void {
    const { deck } = this.editor;
    const { slide: current } = this.editor.current;
    const all = !this.deck || this.deck.theme !== deck.theme || this.deck.layouts !== deck.layouts || this.deck.width !== deck.width || this.deck.height !== deck.height;
    const items = new Map<string, Item>();
    deck.slides.forEach((slide, i) => {
      const old = this.items.get(slide.id);
      const item = old ?? this.item(slide);
      if (!old || all || item.slide !== slide || item.number !== i + 1) {
        const picture = renderSlide(deck, slide, this.dom);
        item.picture.replaceChildren(picture);
        item.picture.style.aspectRatio = `${deck.width} / ${deck.height}`;
        // its text and pictures are not for the keyboard and for readers of the screen
        picture.inert = true;
      }
      Object.assign(item, { slide, number: i + 1 });
      item.element.firstElementChild!.textContent = String(i + 1);
      item.element.classList.toggle('hidden', !!slide.hidden);
      item.element.setAttribute('aria-selected', String(i === current));
      const title = slide.elements.find(e => e.role === 'title');
      const name = title?.type === 'shape' ? title.text?.blocks.flatMap(b => b.content.map(r => ('text' in r ? r.text : ''))).join(' ') : '';
      item.element.setAttribute('aria-label', `Slide ${i + 1}${name ? `: ${name}` : `: ${layoutOf(deck, slide).name}`}${slide.hidden ? ', hidden' : ''}`);
      items.set(slide.id, item);
      if (this.host.children[i] !== item.element) this.host.insertBefore(item.element, this.host.children[i] ?? null);
      if (i === current) this.host.setAttribute('aria-activedescendant', item.element.id);
    });
    for (const [id, { element }] of this.items) if (!items.has(id)) element.remove();
    this.items = items;
    if (this.slide !== current) items.get(deck.slides[current]?.id)?.element.scrollIntoView({ block: 'nearest' });
    this.deck = deck;
    this.slide = current;
    this.scale();
    for (const { picture } of items.values()) fitAll(picture);
  }

  private item(slide: Slide): Item {
    const element = Object.assign(this.dom.createElement('div'), { className: 'ui-slide-list-item', id: `ui-slide-${Math.random().toString(36).slice(2)}` });
    element.setAttribute('role', 'option');
    const picture = this.dom.createElement('div');
    element.append(this.dom.createElement('span'), picture);
    return { slide, number: 0, element, picture };
  }

  private scale(): void {
    if (!this.deck) return;
    for (const { picture } of this.items.values()) {
      const slide = picture.firstElementChild as HTMLElement | null;
      if (slide) slide.style.transform = `scale(${picture.clientWidth / (this.deck.width * PX)})`;
    }
  }

  private indexOf(target: EventTarget | null): number {
    const element = (target as Element).closest('.ui-slide-list-item');
    return element ? [...this.host.children].indexOf(element) : -1;
  }

  private press(e: PointerEvent): void {
    const from = this.indexOf(e.target);
    if (from < 0 || e.button !== 0) return;
    this.editor.goTo(from);
    this.editor.end();
    if (!this.editor.editable || e.pointerType === 'touch') return;
    const done = new AbortController();
    const signal = AbortSignal.any([done.signal, this.stop.signal]);
    const items = [...this.host.children] as HTMLElement[];
    let to = from;
    let moved = false;
    this.host.setPointerCapture(e.pointerId);
    this.host.addEventListener('pointermove', m => {
      moved ||= Math.abs(m.clientY - e.clientY) > 4;
      if (!moved) return;
      const view = this.host.getBoundingClientRect();
      if (m.clientY < view.top + 24) this.host.scrollTop -= 12;
      if (m.clientY > view.bottom - 24) this.host.scrollTop += 12;
      const gap = items.filter(i => { const b = i.getBoundingClientRect(); return m.clientY > b.top + b.height / 2; }).length;
      to = gap > from ? gap - 1 : gap;
      items.forEach((item, i) => {
        item.classList.toggle('dragged', i === from);
        item.classList.toggle('before', to !== from && i === gap);
        item.classList.toggle('after', to !== from && gap === items.length && i === gap - 1);
      });
    }, { signal });
    const finish = (u: PointerEvent): void => {
      done.abort();
      for (const item of items) item.classList.remove('dragged', 'before', 'after');
      if (moved && u.type === 'pointerup') this.editor.run(s => moveSlide(s, from, to));
    };
    this.host.addEventListener('pointerup', finish, { signal });
    this.host.addEventListener('pointercancel', finish, { signal });
  }

  private key(e: KeyboardEvent): void {
    const { editor } = this;
    const { slide, deck } = editor.current;
    const command = MAC ? e.metaKey : e.ctrlKey;
    const by = e.key === 'ArrowDown' || e.key === 'PageDown' ? 1 : e.key === 'ArrowUp' || e.key === 'PageUp' ? -1 : 0;
    const key = e.key.toLowerCase();
    if (by && e.altKey) editor.run(s => moveSlide(s, slide, slide + by));
    else if (by) editor.goTo(slide + by);
    else if (e.key === 'Home') editor.goTo(0);
    else if (e.key === 'End') editor.goTo(deck.slides.length - 1);
    else if (command && key === 'z') e.shiftKey ? editor.redo() : editor.undo();
    else if (command && key === 'y') editor.redo();
    else if (command && key === 'd') editor.run(duplicateSlide);
    else if (command && key === 'h' && e.shiftKey) editor.run(toggleHidden);
    else if (e.key === 'Enter' && !command) editor.run(s => addSlide(s, nextLayout(s.deck, s.slide)));
    else if ((e.key === 'Delete' || e.key === 'Backspace') && !command) editor.run(deleteSlide);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}

/** The layout for a slide after this one: the same again, but content after a title. */
export function nextLayout(deck: Deck, slide: number): string {
  const layout = layoutOf(deck, deck.slides[Math.min(slide, deck.slides.length - 1)]);
  return layout.kind === 'title' || layout.kind === 'secHead' ? (deck.layouts.find(l => l.kind === 'obj') ?? layout).id : layout.id;
}
