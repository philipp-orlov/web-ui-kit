// Copyright (c) 2026 Philipp Orlov

// The document on the screen: pages of paper, the text a person edits on them, and the keyboard, mouse and clipboard. The
// browser shows the caret and says what was typed; every change is made in the document and then drawn, never by the browser
// itself. Text from an input method (IME) is the exception: it is read back once the composition ends.

import {
  Command, EditorState, applyFormat, autoList, deleteBackward, deleteForward, deleteRange, indent, insertFragment, insertImage, insertText,
  moveSelection, moveToCell, selectAll, selectedFragment, selectionInfo, splitParagraph, setStyle, startState, tableAt, toggleList, toggleText, updateImage,
} from './commands';
import { CONTENT_CSS, cssFont } from './css';
import { Match } from './find';
import { PICTURE_URL, fromHtml, fromPlainText, toHtml, toPlainText } from './html';
import { inlineLength, plainText } from './inline';
import { Banner, Block, ImageRun, WordDocument, contentWidth, isImage, safeLink, styleOf } from './model';
import { Path, Point, Selection, clampSelection, comparePoints, isCollapsed, leaves, ordered, paragraphAt, samePath } from './position';
import { decorate, patchBlock, renderBlock } from './render';
import { TABLE_TOOLS_CSS, TableTools } from './table-tools';

export interface WordEditorOptions {
  document: WordDocument;
  /** After every change of the document, the selection, the history or the number of pages. */
  onUpdate?: () => void;
  /** A Word file was dropped on the page. */
  onFile?: (file: File) => void;
  /** A right click in a table, at a place of the window. Without it the browser shows its own menu. */
  onTableMenu?: (x: number, y: number) => void;
  /** The text stands in a box that the application drew, such as a shape on a slide: without paper, margins and pages. */
  box?: {
    label: string;
    /** Puts right what a command made of the text, before it is shown. */
    tidy: (state: EditorState) => EditorState;
  };
}

const PX = 96 / 72;
/** Between two sheets of paper on the screen, in CSS pixels. */
const GAP = 20;
const HISTORY = 300;
const MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

let sheet: CSSStyleSheet | undefined;
const EDITOR_CSS = `
.ui-word-frame { position: relative; margin: 0 auto; }
.ui-word-paper { position: absolute; top: 0; left: 0; transform-origin: 0 0; color-scheme: light; }
.ui-word-sheet { position: absolute; left: 0; box-sizing: border-box; width: 100%; background: #fff; box-shadow: 0 1px 4px rgb(0 0 0 / 35%); }
.ui-word-banner { position: absolute; display: flex; flex-direction: column; color: #595959; font-size: 11pt; line-height: 1.2; white-space: pre-wrap; }
.ui-word-banner div { display: flex; justify-content: space-between; }
.ui-word-banner span { flex: 1; }
.ui-word-paper .ui-word-content { position: absolute; outline: none; cursor: text; }
.ui-word-frame.box, .ui-word-frame.box .ui-word-paper, .ui-word-frame.box .ui-word-content { position: relative; margin: 0; }
.ui-word-content table.plain td { outline: 1px dotted #bbb; }
.ui-word-content img.selected { outline: 2px solid #1a73e8; }
.ui-word-handle { position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; box-sizing: border-box; border: 2px solid #fff; border-radius: 50%; background: #1a73e8; cursor: nwse-resize; touch-action: none; }
::highlight(ui-word-found) { background-color: #ffe08a; }
::highlight(ui-word-current) { background-color: #ff9632; }
`;

interface Saved {
  state: EditorState;
  kind: string;
  time: number;
}

export class WordEditor {
  private state: EditorState;
  private readonly undoStack: EditorState[] = [];
  private readonly redoStack: EditorState[] = [];
  private lastEdit: Saved | null = null;

  private readonly dom: Document;
  private readonly frame: HTMLElement;
  private readonly paper: HTMLElement;
  private readonly sheets: HTMLElement;
  private readonly content: HTMLElement;
  private readonly handle: HTMLElement;
  private readonly tables: TableTools;
  private drawn: WordDocument | null = null;
  private paths = new WeakMap<Element, Path>();
  private elements = new Map<string, HTMLElement>();
  /** The first blocks of pages, moved down to them, and the margins they had. */
  private readonly pushed = new Map<HTMLElement, string>();

  private readonly stop = new AbortController();
  private readonly resizes: ResizeObserver;
  private composing = false;
  private dragged = false;
  private zoomFactor = 1;
  private editable = true;
  private pageCount = 1;
  private layoutDue = 0;

  constructor(private readonly host: HTMLElement, private readonly options: WordEditorOptions) {
    this.state = startState(options.document);
    this.dom = host.ownerDocument;
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(CONTENT_CSS + EDITOR_CSS + TABLE_TOOLS_CSS);
    }
    if (!this.dom.adoptedStyleSheets.includes(sheet)) this.dom.adoptedStyleSheets = [...this.dom.adoptedStyleSheets, sheet];
    const div = (className: string): HTMLElement => Object.assign(this.dom.createElement('div'), { className });
    this.frame = div(options.box ? 'ui-word-frame box' : 'ui-word-frame');
    this.paper = div('ui-word-paper');
    this.sheets = div('ui-word-sheets');
    this.sheets.setAttribute('aria-hidden', 'true');
    this.content = div('ui-word-content');
    this.content.setAttribute('role', 'textbox');
    this.content.setAttribute('aria-multiline', 'true');
    this.content.setAttribute('aria-label', options.box?.label ?? 'Document');
    this.content.contentEditable = 'true';
    this.content.tabIndex = 0; // so that text can be selected and copied where it cannot be edited
    this.content.spellcheck = true;
    this.handle = div('ui-word-handle');
    this.handle.hidden = true;
    this.paper.append(this.sheets, this.content, this.handle);
    this.frame.append(this.paper);
    host.append(this.frame);
    this.tables = new TableTools({
      frame: this.frame,
      paper: this.paper,
      content: this.content,
      current: () => this.state,
      isEditable: () => this.editable,
      scale: () => this.scale(),
      run: command => this.run(command),
      choose: state => this.choose(state),
      redraw: index => this.redraw(index),
      track: (e, move, up) => this.track(e, move, up),
    }, this.stop.signal);
    this.listen();
    // pictures and fonts that arrive late move the page breaks
    this.resizes = new ResizeObserver(() => this.scheduleLayout());
    this.resizes.observe(this.content);
    this.dom.fonts?.addEventListener('loadingdone', () => this.scheduleLayout(), { signal: this.stop.signal });
    this.draw();
  }

  dispose(): void {
    this.stop.abort();
    this.resizes.disconnect();
    cancelAnimationFrame(this.layoutDue);
    this.highlight([], -1);
    this.frame.remove();
  }

  // ---- what the application asks and tells ----

  get current(): EditorState {
    return this.state;
  }

  get document(): WordDocument {
    return this.state.doc;
  }

  get pages(): number {
    return this.pageCount;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Another document: the history starts anew. */
  setDocument(document: WordDocument): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.lastEdit = null;
    this.state = startState(document);
    this.draw();
    this.host.scrollTop = 0;
    this.options.onUpdate?.();
  }

  /** Runs a command as one step of the history. `kind` joins it with the step before when that was the same kind, just now. */
  run(command: Command, kind = ''): boolean {
    if (!this.editable) return false;
    this.endComposition();
    let next = command(this.state);
    if (!next) return false;
    if (this.options.box && next.doc !== this.state.doc) next = this.options.box.tidy(next);
    if (next.doc !== this.state.doc) {
      const now = Date.now();
      const joins = kind && this.lastEdit?.kind === kind && now - this.lastEdit.time < 1500 && this.lastEdit.state === this.state;
      if (!joins) this.undoStack.push(this.state);
      if (this.undoStack.length > HISTORY) this.undoStack.shift();
      this.redoStack.length = 0;
      this.lastEdit = { state: next, kind, time: now };
    }
    this.show(next);
    return true;
  }

  undo(): void {
    this.travel(this.undoStack, this.redoStack);
  }

  redo(): void {
    this.travel(this.redoStack, this.undoStack);
  }

  select(selection: Selection): void {
    this.show({ doc: this.state.doc, selection: clampSelection(this.state.doc, selection) });
  }

  focus(): void {
    this.content.focus({ preventScroll: true });
    this.drawSelection();
  }

  setEditable(editable: boolean): void {
    this.editable = editable;
    this.content.contentEditable = String(editable);
    this.content.setAttribute('aria-readonly', String(!editable));
    this.drawHandle();
  }

  setSpellcheck(on: boolean): void {
    this.content.spellcheck = on;
  }

  setZoom(factor: number): void {
    this.zoomFactor = factor;
    this.layout();
  }

  /** Marks matches of a search without touching the text. */
  highlight(matches: readonly Match[], current: number): void {
    const highlights = typeof CSS === 'undefined' ? undefined : CSS.highlights;
    if (!highlights || typeof Highlight === 'undefined') return;
    const ranges = matches.map(m => {
      const range = this.dom.createRange();
      range.setStart(...this.toDom({ path: m.path, offset: m.from }));
      range.setEnd(...this.toDom({ path: m.path, offset: m.to }));
      return range;
    });
    highlights.delete('ui-word-found');
    highlights.delete('ui-word-current');
    if (ranges.length === 0) return;
    highlights.set('ui-word-found', new Highlight(...ranges));
    if (!ranges[current]) return;
    const mark = new Highlight(ranges[current]);
    mark.priority = 1;
    highlights.set('ui-word-current', mark);
  }

  /** Selects a match and brings it into view; the focus stays where it is, in the search field. */
  showMatch({ path, from, to }: Match): void {
    this.select({ anchor: { path, offset: from }, focus: { path, offset: to } });
    const range = this.dom.createRange();
    range.setStart(...this.toDom({ path, offset: from }));
    range.setEnd(...this.toDom({ path, offset: to }));
    this.reveal(range);
  }

  /** Opens the browser's print dialog (which also saves a PDF) with the document alone, on its own paper. */
  print(): void {
    const frame = this.dom.createElement('iframe');
    frame.style.cssText = 'position: fixed; left: -10px; width: 0; height: 0; border: 0';
    this.host.append(frame);
    const view = frame.contentWindow!;
    const dom = view.document;
    const { page, header, footer } = this.state.doc;
    const css = dom.createElement('style');
    css.textContent = `${CONTENT_CSS}
@page { size: ${page.width}pt ${page.height}pt; margin: ${page.marginTop}pt ${page.marginRight}pt ${page.marginBottom}pt ${page.marginLeft}pt; ${marginBoxes('top', header)} ${marginBoxes('bottom', footer)} }
body { margin: 0; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
h1, h2, h3, h4, h5, h6 { break-after: avoid; }
tr, img { break-inside: avoid; }`;
    dom.head.append(css);
    dom.title = this.state.doc.title ?? this.dom.title;
    const content = dom.createElement('div');
    content.className = 'ui-word-content';
    content.append(...this.state.doc.blocks.map(b => {
      const element = renderBlock(this.state.doc, b, dom);
      if (b.type === 'paragraph' && b.pageBreakBefore) element.style.setProperty('break-before', 'page');
      return element;
    }));
    decorate(this.state.doc, content);
    dom.body.append(content);
    view.addEventListener('afterprint', () => setTimeout(() => frame.remove()));
    const pictures = [...dom.images].map(i => i.decode().catch(() => undefined));
    void Promise.all(pictures).then(() => {
      view.focus();
      view.print();
    });
  }

  // ---- history ----

  private travel(from: EditorState[], to: EditorState[]): void {
    if (!this.editable) return;
    this.endComposition();
    const next = from.pop();
    if (!next) return;
    to.push(this.state);
    this.lastEdit = null;
    this.show(next);
  }

  private show(next: EditorState): void {
    this.state = next;
    this.draw();
    this.drawSelection();
    const selection = this.dom.getSelection();
    if (this.hasFocus() && selection?.rangeCount) this.reveal(selection.getRangeAt(0));
    this.options.onUpdate?.();
  }

  // ---- drawing ----

  private draw(): void {
    const { doc } = this.state;
    const was = this.drawn;
    if (was === doc) return;
    if (was && was.styles === doc.styles && was.lists === doc.lists) this.drawChanges(was.blocks, doc.blocks);
    else this.content.replaceChildren(...doc.blocks.map(b => renderBlock(doc, b, this.dom)));
    this.drawn = doc;
    this.settle();
  }

  /** After blocks were drawn: what they take from each other, where they are, and the pages. */
  private settle(): void {
    const { doc } = this.state;
    const elements = decorate(doc, this.content);
    this.pushed.clear();
    this.paths = new WeakMap();
    this.elements = new Map();
    let i = 0;
    for (const { path } of leaves(doc)) {
      this.paths.set(elements[i], path);
      this.elements.set(path.join('.'), elements[i++]);
    }
    this.layout();
  }

  /** Blocks are shared between versions of a document, so the ones that are the same object need no drawing. */
  private drawChanges(was: Block[], is: Block[]): void {
    const { doc } = this.state;
    const shorter = Math.min(was.length, is.length);
    let start = 0;
    while (start < shorter && was[start] === is[start]) start++;
    let end = 0;
    while (end < shorter - start && was[was.length - 1 - end] === is[is.length - 1 - end]) end++;
    const old = [...this.content.children].slice(start, was.length - end) as HTMLElement[];
    const next = is.slice(start, is.length - end);
    if (old.length === next.length) {
      old.forEach((element, i) => patchBlock(doc, element, was[start + i], next[i]));
      return;
    }
    const after = this.content.children[was.length - end] ?? null;
    old.forEach(element => element.remove());
    for (const block of next) this.content.insertBefore(renderBlock(doc, block, this.dom), after);
  }

  private scheduleLayout(): void {
    cancelAnimationFrame(this.layoutDue);
    this.layoutDue = requestAnimationFrame(() => this.layout());
  }

  /**
   * Lays the text out on sheets of paper. A block that does not fit on the rest of a sheet goes to the next as a whole, with
   * a heading right before it; a block higher than a sheet makes its sheet longer.
   */
  private layout(): void {
    if (this.options.box) return this.drawHandle();
    const { page, blocks } = this.state.doc;
    const elements = [...this.content.children] as HTMLElement[];
    this.paper.style.width = `${page.width}pt`;
    this.content.style.left = `${page.marginLeft}pt`;
    this.content.style.top = `${page.marginTop}pt`;
    this.content.style.width = `${contentWidth(page)}pt`;
    for (const [element, margin] of this.pushed) element.style.marginTop = margin;
    this.pushed.clear();
    const heights = elements.map(e => e.getBoundingClientRect().height / this.scale());
    const margins = elements.map(e => parseFloat(e.style.marginTop) * PX || 0);
    const room = Math.max((page.height - page.marginTop - page.marginBottom) * PX, 50);
    const between = (page.marginTop + page.marginBottom) * PX + GAP;

    const starts = [0]; // the first block of every page
    let used = 0;
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const first = starts[starts.length - 1] === i;
      const forced = block.type === 'paragraph' && block.pageBreakBefore && i > 0;
      if (!first && (forced || used + margins[i] + heights[i] > room + 0.5)) {
        let from = i;
        if (!forced) while (from - 1 > starts[starts.length - 1] && this.isHeading(blocks[from - 1])) from--;
        starts.push(from);
        used = 0;
        for (let k = from; k < i; k++) used += (k === from ? 0 : margins[k]) + heights[k];
        if (from < i) used += margins[i];
      } else if (!first) used += margins[i];
      used += heights[i];
    }

    let top = 0;
    const sheets: { top: number; height: number }[] = [];
    starts.forEach((from, n) => {
      const to = starts[n + 1] ?? blocks.length;
      let height = 0;
      for (let k = from; k < to; k++) height += (k === from && n > 0 ? 0 : margins[k]) + heights[k];
      const full = Math.max(height, room);
      sheets.push({ top, height: full + (page.marginTop + page.marginBottom) * PX });
      if (to < blocks.length) {
        // the margin of a page's first block is all that is left of the page before, and the gap
        this.pushed.set(elements[to], elements[to].style.marginTop);
        elements[to].style.setProperty('margin-top', `${(full - height + between) / PX}pt`);
      }
      top += full + between;
    });
    const total = top - GAP;
    this.paper.style.height = `${total}px`;
    this.frame.style.width = `${page.width * PX * this.zoomFactor}px`;
    this.frame.style.height = `${total * this.zoomFactor}px`;
    this.paper.style.transform = `scale(${this.zoomFactor})`;
    this.sheets.replaceChildren(...sheets.map((s, i) => this.sheet(s, i + 1, sheets.length)));
    if (this.pageCount !== sheets.length) {
      this.pageCount = sheets.length;
      this.options.onUpdate?.();
    }
    this.drawHandle();
  }

  private isHeading(block: Block): boolean {
    return block.type === 'paragraph' && !!styleOf(this.state.doc, block).outline;
  }

  private sheet(place: { top: number; height: number }, number: number, count: number): HTMLElement {
    const { page, header, footer } = this.state.doc;
    const element = this.dom.createElement('div');
    element.className = 'ui-word-sheet';
    element.style.top = `${place.top}px`;
    element.style.height = `${place.height}px`;
    const banner = (value: Banner | undefined, side: 'top' | 'bottom', margin: number): void => {
      if (!value?.text) return;
      const box = this.dom.createElement('div');
      box.className = 'ui-word-banner';
      box.style.fontFamily = cssFont(this.state.doc.styles['Normal']?.text.font ?? 'Calibri');
      box.style.left = `${page.marginLeft}pt`;
      box.style.right = `${page.marginRight}pt`;
      box.style.setProperty(side, `${Math.min(36, margin / 2)}pt`);
      for (const line of value.text.split('\n')) {
        const row = this.dom.createElement('div');
        const parts = line.split('\t');
        parts.forEach((part, i) => {
          const span = this.dom.createElement('span');
          span.textContent = part.replaceAll('{page}', String(number)).replaceAll('{pages}', String(count)) || ' ';
          span.style.textAlign = parts.length === 1 ? (value.align ?? 'left') : i === 0 ? 'left' : i === parts.length - 1 && i > 1 ? 'right' : 'center';
          row.append(span);
        });
        box.append(row);
      }
      element.append(box);
    };
    banner(header, 'top', page.marginTop);
    banner(footer, 'bottom', page.marginBottom);
    return element;
  }

  /** From CSS pixels of the paper to pixels of the screen. */
  private scale(): number {
    return this.paper.getBoundingClientRect().width / this.paper.offsetWidth || 1;
  }

  private reveal(range: Range): void {
    const box = range.getClientRects()[0] ?? (range.startContainer as Element).getBoundingClientRect?.();
    if (!box) return;
    const view = this.host.getBoundingClientRect();
    if (box.bottom > view.bottom - 24) this.host.scrollTop += box.bottom - view.bottom + 48;
    else if (box.top < view.top + 8) this.host.scrollTop -= view.top - box.top + 48;
  }

  // ---- places in the DOM and in the document ----

  private toDom({ path, offset }: Point): [Node, number] {
    const element = this.elements.get(path.join('.'))!;
    let left = offset;
    let found: [Node, number] | undefined;
    const visit = (node: Node): boolean => {
      if (node instanceof Text) {
        if (left <= node.length) {
          found = [node, left];
          return true;
        }
        left -= node.length;
        return false;
      }
      if (node instanceof HTMLImageElement || (node instanceof HTMLBRElement && node.className !== 'filler')) {
        const index = [...node.parentNode!.childNodes].indexOf(node as ChildNode);
        if (left === 0) {
          found = [node.parentNode!, index];
          return true;
        }
        left--;
        // the end of the paragraph may be right after a picture
        if (left === 0) found = [node.parentNode!, index + 1];
        return false;
      }
      return [...node.childNodes].some(visit);
    };
    visit(element);
    return found ?? [element, 0];
  }

  private fromDom(node: Node, offset: number): Point | null {
    if (!this.content.contains(node)) return null;
    const element = (node instanceof Element ? node : node.parentElement)?.closest('[data-p]');
    const path = element && this.paths.get(element);
    if (!element || !path) {
      // between paragraphs: the start of the one that follows, or the end of the last
      const next = node.childNodes[offset];
      const inside = next instanceof Element ? (next.matches('[data-p]') ? next : next.querySelector('[data-p]')) : null;
      const at = inside && this.paths.get(inside);
      if (at) return { path: at, offset: 0 };
      const all = [...(node as Element).querySelectorAll('[data-p]')];
      const last = all.length > 0 && this.paths.get(all[all.length - 1]);
      return last ? { path: last, offset: inlineLength(paragraphAt(this.state.doc, last).content) } : null;
    }
    const range = this.dom.createRange();
    range.setStart(element, 0);
    range.setEnd(node, offset);
    let count = 0;
    const visit = (n: Node): void => {
      if (n instanceof Text) count += n.length;
      else if (n instanceof HTMLImageElement || (n instanceof HTMLBRElement && n.className !== 'filler')) count++;
      else n.childNodes.forEach(visit);
    };
    visit(range.cloneContents());
    return { path, offset: Math.min(count, inlineLength(paragraphAt(this.state.doc, path).content)) };
  }

  private hasFocus(): boolean {
    return this.dom.activeElement === this.content;
  }

  private drawSelection(): void {
    this.drawHandle();
    if (!this.hasFocus()) return;
    const { anchor, focus } = this.state.selection;
    this.dom.getSelection()?.setBaseAndExtent(...this.toDom(anchor), ...this.toDom(focus));
  }

  /** The person moved the caret or selected something. */
  private readSelection(): void {
    const selection = this.dom.getSelection();
    if (this.composing || !this.hasFocus() || !selection?.anchorNode || !selection.focusNode) return;
    const anchor = this.fromDom(selection.anchorNode, selection.anchorOffset);
    const focus = this.fromDom(selection.focusNode, selection.focusOffset);
    if (!anchor || !focus) return;
    const now = this.state.selection;
    if (comparePoints(anchor, now.anchor) === 0 && comparePoints(focus, now.focus) === 0) return;
    this.state = { doc: this.state.doc, selection: { anchor, focus } };
    this.drawHandle();
    this.options.onUpdate?.();
  }

  private pointAt(x: number, y: number): Point | null {
    const dom = this.dom as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    const place = dom.caretPositionFromPoint?.(x, y);
    if (place) return this.fromDom(place.offsetNode, place.offset);
    const range = this.dom.caretRangeFromPoint?.(x, y);
    return range ? this.fromDom(range.startContainer, range.startOffset) : null;
  }

  // ---- input ----

  private listen(): void {
    const { signal } = this.stop;
    const on = <K extends keyof HTMLElementEventMap>(name: K, handler: (event: HTMLElementEventMap[K]) => void, target: HTMLElement = this.content): void =>
      target.addEventListener(name, handler, { signal });
    on('beforeinput', e => this.beforeInput(e));
    on('keydown', e => this.keyDown(e));
    on('compositionstart', () => this.startComposition());
    on('compositionend', () => this.endComposition());
    on('copy', e => this.copy(e));
    on('cut', e => {
      this.copy(e);
      this.run(s => (isCollapsed(s.selection) ? null : deleteBackward(s)));
    });
    on('paste', e => {
      e.preventDefault();
      if (e.clipboardData) void this.take(e.clipboardData);
    });
    on('dragstart', () => (this.dragged = true));
    on('dragend', () => (this.dragged = false));
    on('dragover', e => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    on('drop', e => this.drop(e));
    on('focus', () => this.drawSelection());
    on('click', e => this.click(e));
    on('contextmenu', e => this.contextMenu(e));
    on('pointerdown', e => {
      // a press in selected cells starts another selection, where the browser would start to drag their text
      const point = e.button === 0 && !e.shiftKey && (e.target as Element).closest('td.picked') && this.pointAt(e.clientX, e.clientY);
      if (point) this.choose({ doc: this.state.doc, selection: { anchor: point, focus: point } });
    });
    on('pointerdown', e => this.resizeImage(e), this.handle);
    // a press on the paper beside the text, or under its end, still means the text
    on('mousedown', e => this.pressPaper(e), this.host);
    this.dom.addEventListener('selectionchange', () => this.readSelection(), { signal });
  }

  private beforeInput(e: InputEvent): void {
    if (this.composing || e.inputType === 'insertCompositionText') return;
    e.preventDefault();
    this.readSelection();
    const data = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
    switch (e.inputType) {
      case 'insertText':
      case 'insertReplacementText': {
        // the spell checker names the word it replaces
        const target = e.inputType === 'insertReplacementText' ? this.targetOf(e) : null;
        if (target) this.state = { doc: this.state.doc, selection: target };
        if (!data) return;
        this.run(s => insertText(s, data), 'type');
        if (data === ' ' && this.run(autoList)) this.lastEdit = null;
        return;
      }
      case 'insertParagraph':
        return void this.run(splitParagraph);
      case 'insertLineBreak':
        return void this.run(s => insertText(s, '\n'));
      case 'deleteContentBackward':
        return void this.run(deleteBackward, 'delete');
      case 'deleteContentForward':
        return void this.run(deleteForward, 'delete');
      case 'historyUndo':
        return this.undo();
      case 'historyRedo':
        return this.redo();
      case 'formatBold':
        return void this.run(s => toggleText(s, 'bold'));
      case 'formatItalic':
        return void this.run(s => toggleText(s, 'italic'));
      case 'formatUnderline':
        return void this.run(s => toggleText(s, 'underline'));
    }
    // a word or a line: the browser knows how far that goes
    if (!e.inputType.startsWith('delete') || e.inputType === 'deleteByDrag') return;
    const target = this.targetOf(e);
    const back = e.inputType.endsWith('Backward');
    if (!target || isCollapsed(target) || !isCollapsed(this.state.selection)) this.run(back ? deleteBackward : deleteForward);
    else this.run(s => deleteRange({ doc: s.doc, selection: target }));
  }

  private targetOf(e: InputEvent): Selection | null {
    const [range] = e.getTargetRanges();
    const anchor = range && this.fromDom(range.startContainer, range.startOffset);
    const focus = range && this.fromDom(range.endContainer, range.endOffset);
    return anchor && focus ? { anchor, focus } : null;
  }

  private keyDown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    this.readSelection();
    const command = (MAC ? e.metaKey : e.ctrlKey) && !(MAC ? e.ctrlKey : e.metaKey);
    const done = command ? this.shortcut(e) : e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey && this.tab(e.shiftKey ? -1 : 1);
    if (done) e.preventDefault();
  }

  private shortcut(e: KeyboardEvent): boolean {
    const key = e.key.toLowerCase();
    const run = (command: Command): boolean => {
      this.run(command);
      return true;
    };
    const align = { l: 'left', e: 'center', r: 'right', j: 'justify' } as const;
    if (e.altKey) {
      const digit = /^Digit([0-4])$/.exec(e.code)?.[1];
      return digit ? run(s => setStyle(s, digit === '0' ? 'Normal' : `Heading${digit}`)) : false;
    }
    if (e.shiftKey) {
      if (key === 'z') this.redo();
      else if (key === 'x') return run(s => toggleText(s, 'strike'));
      else if (e.code === 'Digit7') return run(s => toggleList(s, 'number'));
      else if (e.code === 'Digit8') return run(s => toggleList(s, 'bullet'));
      else if (key in align) return run(s => applyFormat(s, { align: align[key as 'l'] }));
      else return false;
      return true;
    }
    switch (key) {
      case 'b':
        return run(s => toggleText(s, 'bold'));
      case 'i':
        return run(s => toggleText(s, 'italic'));
      case 'u':
        return run(s => toggleText(s, 'underline'));
      case 'z':
        this.undo();
        return true;
      case 'y':
        this.redo();
        return true;
      case 'a':
        this.show(selectAll(this.state));
        return true;
    }
    return false;
  }

  /** False leaves the key to the browser, which moves the focus on: a page that cannot be edited is no trap for the keyboard. */
  private tab(by: 1 | -1): boolean {
    if (!this.editable) return false;
    if (tableAt(this.state)) this.run(s => moveToCell(s, by));
    else if (paragraphAt(this.state.doc, this.state.selection.focus.path).list || by < 0 || !isCollapsed(this.state.selection)) this.run(s => indent(s, by));
    else this.run(s => insertText(s, '\t'), 'type');
    return true;
  }

  // ---- input methods: the browser writes, and what it wrote is read back ----

  private startComposition(): void {
    if (!isCollapsed(this.state.selection)) this.run(deleteRange);
    this.composing = true;
  }

  private endComposition(): void {
    if (!this.composing) return;
    this.composing = false;
    const { path } = this.state.selection.focus;
    const element = this.elements.get(path.join('.'))!;
    const was = plainText(paragraphAt(this.state.doc, path).content);
    const is = readText(element);
    let start = 0;
    while (start < Math.min(was.length, is.length) && was[start] === is[start]) start++;
    let end = 0;
    while (end < Math.min(was.length, is.length) - start && was[was.length - 1 - end] === is[is.length - 1 - end]) end++;
    // draw the paragraph anew in any case: the browser may have changed more than its text
    const block = this.state.doc.blocks[path[0]];
    const fresh = renderBlock(this.state.doc, block, this.dom);
    this.content.children[path[0]].replaceWith(fresh);
    this.settle();
    const typed = is.slice(start, is.length - end);
    if (!typed && was.length === is.length) return this.drawSelection();
    this.run(s => insertText({ ...s, selection: { anchor: { path, offset: start }, focus: { path, offset: was.length - end } } }, typed));
  }

  // ---- clipboard and dragging ----

  private copy(e: ClipboardEvent): void {
    this.readSelection();
    e.preventDefault();
    if (isCollapsed(this.state.selection) || !e.clipboardData) return;
    const fragment = selectedFragment(this.state);
    e.clipboardData.setData('text/html', toHtml(this.state.doc, fragment));
    e.clipboardData.setData('text/plain', toPlainText(fragment));
  }

  private async take(data: DataTransfer): Promise<void> {
    const html = data.getData('text/html');
    const plain = data.getData('text/plain');
    const files = [...data.files];
    if (html) {
      const fragment = fromHtml(html, contentWidth(this.state.doc.page));
      if (fragment.blocks.length > 0) return void this.run(s => insertFragment(s, fragment));
    }
    if (plain) return void this.run(s => insertFragment(s, fromPlainText(plain)));
    for (const file of files) {
      if (/\.docx$/i.test(file.name)) this.options.onFile?.(file);
      else if (file.type.startsWith('image/')) await this.insertPicture(file).catch(() => undefined);
    }
  }

  /** Puts a picture file at the caret. Rejects when the browser cannot read it. */
  async insertPicture(file: Blob, alt?: string): Promise<void> {
    const image = await readPicture(file, this.dom);
    this.run(s => insertImage(s, { ...image, ...(alt && { alt }) }));
  }

  private drop(e: DragEvent): void {
    e.preventDefault();
    const point = this.pointAt(e.clientX, e.clientY);
    if (!point || !e.dataTransfer || !this.editable) return;
    if (this.dragged) this.run(s => moveSelection(s, point));
    else {
      this.content.focus({ preventScroll: true });
      this.select({ anchor: point, focus: point });
      void this.take(e.dataTransfer);
    }
    this.dragged = false;
  }

  // ---- mouse ----

  private click(e: MouseEvent): void {
    const target = e.target as Element;
    const link = target.closest('a');
    if (link) {
      e.preventDefault();
      const address = safeLink(link.getAttribute('href') ?? '');
      if (address && (!this.editable || (MAC ? e.metaKey : e.ctrlKey))) this.dom.defaultView?.open(address, '_blank', 'noopener');
    }
    if (target instanceof HTMLImageElement) {
      const element = target.closest('[data-p]');
      const path = element && this.paths.get(element);
      const start = this.fromDom(target.parentNode!, [...target.parentNode!.childNodes].indexOf(target));
      if (path && start) this.select({ anchor: start, focus: { path, offset: start.offset + 1 } });
    }
  }

  private pressPaper(e: MouseEvent): void {
    if (this.content.contains(e.target as Node) || e.target === this.handle || e.button !== 0) return;
    // the scrollbar of the host is not the paper
    if (e.target === this.host && !this.options.box) return;
    e.preventDefault();
    const box = this.content.getBoundingClientRect();
    const point = this.pointAt(Math.min(Math.max(e.clientX, box.left + 1), box.right - 1), Math.min(Math.max(e.clientY, box.top + 1), box.bottom - 1));
    if (!point) return;
    this.content.focus({ preventScroll: true });
    this.select({ anchor: point, focus: point });
  }

  /** Follows the pointer until it is let go. */
  private track(e: PointerEvent, move: (e: PointerEvent) => void, up: (e: PointerEvent | null) => void): void {
    const target = e.target as Element;
    const done = new AbortController();
    const signal = AbortSignal.any([done.signal, this.stop.signal]);
    target.setPointerCapture(e.pointerId);
    target.addEventListener('pointermove', m => move(m as PointerEvent), { signal });
    target.addEventListener('pointerup', u => { done.abort(); up(u as PointerEvent); }, { signal });
    target.addEventListener('pointercancel', () => { done.abort(); up(null); }, { signal });
  }

  /** The menu of a table stands in the place of the browser's; with Shift, the browser's comes. */
  private contextMenu(e: MouseEvent): void {
    const td = (e.target as Element).closest('td');
    if (!td || !this.editable || e.shiftKey || !this.options.onTableMenu) return;
    e.preventDefault();
    const point = this.pointAt(e.clientX, e.clientY);
    if (!td.classList.contains('picked') && point) this.choose({ doc: this.state.doc, selection: { anchor: point, focus: point } });
    this.options.onTableMenu(e.clientX, e.clientY);
  }

  private choose(state: EditorState): void {
    this.content.focus({ preventScroll: true });
    this.select(state.selection);
  }

  private redraw(index: number): void {
    this.content.children[index].replaceWith(renderBlock(this.state.doc, this.state.doc.blocks[index], this.dom));
    this.settle();
    this.drawSelection();
  }

  private selectedPicture(): HTMLImageElement | null {
    const [from, to] = ordered(this.state.selection);
    if (!samePath(from.path, to.path) || to.offset - from.offset !== 1) return null;
    let at = 0;
    let pictures = 0;
    for (const run of paragraphAt(this.state.doc, from.path).content) {
      if (at === from.offset) return isImage(run) ? this.elements.get(from.path.join('.'))!.querySelectorAll('img')[pictures] : null;
      if (isImage(run)) pictures++;
      at += isImage(run) ? 1 : run.text.length;
    }
    return null;
  }

  /** What stands over the text: the handle of a picture, the tools of a table. */
  private drawHandle(): void {
    this.tables.draw();
    const picture = this.editable ? this.selectedPicture() : null;
    for (const other of this.content.querySelectorAll('img.selected')) if (other !== picture) other.classList.remove('selected');
    this.handle.hidden = !picture;
    if (!picture) return;
    picture.classList.add('selected');
    const box = picture.getBoundingClientRect();
    const paper = this.paper.getBoundingClientRect();
    this.handle.style.left = `${(box.right - paper.left) / this.scale()}px`;
    this.handle.style.top = `${(box.bottom - paper.top) / this.scale()}px`;
  }

  private resizeImage(e: PointerEvent): void {
    const picture = this.selectedPicture();
    const image: ImageRun | undefined = selectionInfo(this.state).image;
    if (!picture || !image || e.button !== 0) return;
    e.preventDefault();
    const size = (at: PointerEvent): { width: number; height: number } => {
      const width = Math.min(Math.max(image.width + (at.clientX - e.clientX) / this.scale() / PX, 12), contentWidth(this.state.doc.page));
      return { width, height: (image.height * width) / image.width };
    };
    this.track(e, move => {
      const { width, height } = size(move);
      picture.style.width = `${width}pt`;
      picture.style.height = `${height}pt`;
      this.drawHandle();
    }, last => (last ? void this.run(s => updateImage(s, size(last))) : this.redraw(this.state.selection.focus.path[0])));
  }
}

function readText(element: Element): string {
  let text = '';
  const visit = (node: Node): void => {
    if (node instanceof Text) text += node.data;
    else if (node instanceof HTMLImageElement) text += '\u{fffc}';
    else if (node instanceof HTMLBRElement) text += node.className === 'filler' ? '' : '\n';
    else node.childNodes.forEach(visit);
  };
  visit(element);
  return text;
}

/** A picture file as a run at its natural size. A kind that Word does not know, such as WebP or SVG, becomes a PNG. */
export async function readPicture(file: Blob, dom: Document = document): Promise<ImageRun> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('The file cannot be read.'));
    reader.readAsDataURL(file);
  });
  const img = dom.createElement('img');
  img.src = url;
  try {
    await img.decode();
  } catch {
    throw new Error('This is not a picture that the browser can show.');
  }
  const [width, height] = [img.naturalWidth || 300, img.naturalHeight || 150];
  let image = url;
  if (!PICTURE_URL.test(url)) {
    const canvas = Object.assign(dom.createElement('canvas'), { width, height });
    canvas.getContext('2d')!.drawImage(img, 0, 0, width, height);
    image = canvas.toDataURL('image/png');
  }
  return { image, width: width / PX, height: height / PX };
}

/** A header or footer as the margin boxes of a printed page. */
function marginBoxes(side: 'top' | 'bottom', banner: Banner | undefined): string {
  if (!banner?.text) return '';
  const content = (value: string): string =>
    value
      .split(/(\{pages?\})/)
      .filter(Boolean)
      .map(part => (part === '{page}' ? 'counter(page)' : part === '{pages}' ? 'counter(pages)' : `"${part.replace(/["\\<]/g, c => `\\${c.charCodeAt(0).toString(16)} `).replace(/\n/g, '\\a ')}"`))
      .join(' ');
  const box = (place: string, value: string): string => (value ? `@${side}-${place} { content: ${content(value)}; font: 11pt Calibri, Carlito, sans-serif; color: #595959; white-space: pre-wrap; }` : '');
  const parts = banner.text.split('\t');
  if (parts.length === 1) return box(banner.align === 'center' ? 'center' : banner.align === 'right' ? 'right' : 'left', banner.text);
  return box('left', parts[0]) + (parts.length > 2 ? box('center', parts[1]) + box('right', parts.slice(2).join(' ')) : box('center', parts[1]));
}
