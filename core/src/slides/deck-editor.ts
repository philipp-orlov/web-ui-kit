// Copyright (c) 2026 Philipp Orlov

// A presentation that is being edited: its state, its history and its clipboard. The views (the stage, the list of slides) draw
// it and tell it what the person did; the application runs commands on it.

import { Command as TextCommand, EditorState, selectAll, selectionInfo, startState } from '../word/commands';
import type { WordEditor } from '../word/editor';
import { fromHtml, fromPlainText } from '../word/html';
import { plainText } from '../word/inline';
import { Paragraph } from '../word/model';
import { DeckCommand, DeckState, addElements, changeElements, commandText, deleteElements, deleteSlide, newTable, pasteElements, pasteSlides, selectedElements, slideAt, withGroups } from './commands';
import { Deck, Slide, SlideElement, isEmptyText, layoutOf, textBox } from './model';
import { textDocument } from './text';

export interface DeckEditorOptions {
  deck: Deck;
  /** The person changed the presentation, or took a change back. */
  changed?: (deck: Deck) => void;
  /** The stage fitted a text, which is no edit: the deck is this one now. */
  settled?: (deck: Deck, before: Deck) => void;
  /** The slide, the selection, the history or the text that is edited is another one. */
  updated?: () => void;
  /** A right click, at a place of the window. */
  menuAsked?: (where: 'element' | 'table' | 'slide' | 'list', x: number, y: number) => void;
  /** A double click on a chart. */
  chartOpened?: () => void;
  /** A file that is no picture was dropped on the stage. */
  fileDropped?: (file: File) => void;
  /** Something could not be done, as a sentence. */
  refused?: (message: string) => void;
}

/** The text that is being edited on the stage. */
export interface LiveText {
  id: string;
  editor: WordEditor;
}

/** What is copied. */
export type Clip = { elements: SlideElement[] } | { slides: Slide[] };

export interface DeckView {
  draw(): void;
  /** Ends the editing of text. */
  end?(): void;
  /** Starts it. */
  edit?(id: string): void;
}

const HISTORY = 200;
const CLIP = 'application/x-ui-slides';

export class DeckEditor {
  private state: DeckState;
  private past: DeckState[] = [];
  private future: DeckState[] = [];
  private last = { kind: '', time: 0 };
  private clip: Clip | null = null;
  private drawing = false;
  readonly views = new Set<DeckView>();
  live: LiveText | null = null;
  editable = true;

  constructor(readonly options: DeckEditorOptions) {
    this.state = { deck: options.deck, slide: 0, selected: [] };
  }

  get current(): DeckState {
    return this.state;
  }
  get deck(): Deck {
    return this.state.deck;
  }
  get slide(): Slide {
    return slideAt(this.state);
  }
  get selection(): SlideElement[] {
    return selectedElements(this.state);
  }
  get canUndo(): boolean {
    return this.past.length > 0 || !!this.live?.editor.canUndo;
  }
  get canRedo(): boolean {
    return this.future.length > 0 || !!this.live?.editor.canRedo;
  }

  /** Another presentation: the history starts anew. */
  setDeck(deck: Deck): void {
    this.end();
    this.past = [];
    this.future = [];
    this.last.kind = '';
    this.state = { deck, slide: 0, selected: [] };
    this.show();
  }

  setEditable(editable: boolean): void {
    if (!editable) this.end();
    this.editable = editable;
    this.show();
  }

  /** Runs a command as one step of the history. `kind` joins it with the step before when that was the same kind, just now or, for text, ever. */
  run(command: DeckCommand, kind = ''): boolean {
    if (!this.editable) return false;
    const next = command(this.state);
    if (!next) return false;
    if (next.deck === this.state.deck) {
      this.state = next;
      this.show();
      return true;
    }
    const joins = kind !== '' && kind === this.last.kind && (kind.startsWith('text') || Date.now() - this.last.time < 1500);
    if (!joins) this.past.push(this.state);
    if (this.past.length > HISTORY) this.past.shift();
    this.future = [];
    this.last = { kind, time: Date.now() };
    this.state = next;
    this.show();
    this.options.changed?.(this.state.deck);
    return true;
  }

  /** Forgets the last step when it was of this kind and nothing came of it. */
  drop(kind: string): void {
    if (this.last.kind !== kind || !this.past.length) return;
    this.past.pop();
    this.last.kind = '';
  }

  /** What a view worked out while it drew, such as the size of text that fits: no step of the history. */
  settle(command: DeckCommand): void {
    const before = this.state.deck;
    this.state = command(this.state) ?? this.state;
    if (this.state.deck !== before) this.options.settled?.(this.state.deck, before);
  }

  undo(): void {
    if (this.live?.editor.canUndo) this.live.editor.undo();
    else this.travel(this.past, this.future);
  }

  redo(): void {
    if (this.live?.editor.canRedo) this.live.editor.redo();
    else this.travel(this.future, this.past);
  }

  private travel(from: DeckState[], to: DeckState[]): void {
    this.end();
    const next = this.editable && from.pop();
    if (!next) return;
    to.push(this.state);
    this.last.kind = '';
    this.state = next;
    this.show();
    this.options.changed?.(this.state.deck);
  }

  private show(): void {
    if (this.drawing) return;
    this.drawing = true;
    for (const view of this.views) view.draw();
    this.drawing = false;
    this.options.updated?.();
  }

  goTo(slide: number): void {
    const to = Math.min(Math.max(slide, 0), this.deck.slides.length - 1);
    if (to === this.state.slide) return;
    this.end();
    this.state = { deck: this.deck, slide: to, selected: [] };
    this.show();
  }

  select(ids: readonly string[]): void {
    const selected = withGroups(this.slide, ids);
    if (this.live && !selected.includes(this.live.id)) this.end();
    this.state = { ...this.state, selected };
    this.show();
  }

  end(): void {
    for (const view of this.views) view.end?.();
  }

  edit(id: string): void {
    for (const view of this.views) view.edit?.(id);
  }

  // ---- text ----

  /** Runs a command of the word processor on the text that is edited, or on all text of the selected elements. */
  text(command: TextCommand): boolean {
    return this.live ? this.live.editor.run(command) : this.run(s => commandText(s, command));
  }

  /** The state whose selection says how the text looks: that of the editor, or all text of the first selected element. */
  get textState(): EditorState | null {
    if (this.live) return this.live.editor.current;
    for (const e of this.selection) {
      const doc = textDocument(this.deck, layoutOf(this.deck, this.slide), e);
      if (doc) return selectAll(startState(e.type === 'table' ? { ...doc, blocks: [doc.blocks[0]] } : doc));
    }
    return null;
  }

  get textInfo(): ReturnType<typeof selectionInfo> | null {
    const state = this.textState;
    return state && selectionInfo(state);
  }

  // ---- the clipboard ----

  private take(what: 'elements' | 'slide'): Clip | null {
    if (what === 'slide') return { slides: [this.slide] };
    return this.selection.length ? { elements: this.selection } : null;
  }

  copyTo(data: DataTransfer | null, what: 'elements' | 'slide', cut: boolean): boolean {
    const clip = this.take(what);
    if (!clip) return false;
    this.clip = clip;
    data?.setData(CLIP, JSON.stringify(clip));
    data?.setData('text/plain', ('slides' in clip ? clip.slides.flatMap(s => s.elements) : clip.elements).map(textOf).filter(Boolean).join('\n'));
    if (cut) this.run(what === 'slide' ? deleteSlide : s => changeElements(s, () => null));
    return true;
  }

  /** Puts what the clipboard has on the slide: elements or slides copied here, a table, or text. Pictures are for the caller. */
  pasteFrom(data: DataTransfer): boolean {
    const own = data.getData(CLIP);
    if (own) {
      try {
        return this.pasteClip(JSON.parse(own) as Clip);
      } catch {
        return false;
      }
    }
    const { width, height, theme } = this.deck;
    const html = data.getData('text/html');
    const [table] = html ? fromHtml(html, width * 0.8).blocks.filter(b => b.type === 'table') : [];
    if (table?.type === 'table' && table.rows.length) {
      const w = table.columns.reduce((a, b) => a + b, 0);
      const box = { x: (width - w) / 2, y: height / 4, width: w, height: table.rows.length * 27 };
      const look = newTable(theme, 1, 1, box);
      // the texts and the shape of the table; its look is that of the slides
      const cells = table.rows.map((row, r) => ({
        height: 27, ...(r === 0 && { header: true }),
        cells: row.cells.map(cell => ({
          ...cell, shading: r === 0 ? theme.colors.accent1 : r % 2 ? theme.colors.background2 : theme.colors.background,
          blocks: cell.blocks.flatMap((b): Paragraph[] => (b.type === 'paragraph' ? [{ type: 'paragraph', style: r === 0 ? 'CellHead' : 'Cell', content: plainText(b.content).trim() ? [{ text: plainText(b.content).trim() }] : [] }] : [])),
        })),
      }));
      return this.run(s => addElements(s, [{ ...look, table: { ...look.table, columns: table.columns, rows: cells } }]));
    }
    const plain = data.getData('text/plain').trim();
    return !!plain && this.pasteText(plain);
  }

  pasteText(text: string): boolean {
    const { width, height } = this.deck;
    const blocks = fromPlainText(text).blocks.flatMap((b): Paragraph[] => (b.type === 'paragraph' ? [{ ...b, style: 'Text' }] : []));
    return this.run(s => addElements(s, [textBox(width / 5, height / 3, (width * 3) / 5, blocks)]));
  }

  pasteClip(clip: Clip | null = this.clip): boolean {
    if (!clip) return false;
    this.end();
    return this.run(s => ('slides' in clip ? pasteSlides(s, clip.slides) : pasteElements(s, clip.elements)));
  }

  /** From a menu, where the browser may keep the clipboard to itself. */
  async paste(): Promise<void> {
    if (this.clip) return void this.pasteClip();
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) this.pasteText(text);
    } catch {
      this.options.refused?.('The browser keeps the clipboard from this button. Press Ctrl+V or ⌘V.');
    }
  }

  delete(): boolean {
    return this.run(deleteElements);
  }
}

export function textOf(e: SlideElement): string {
  const paragraphs = (list: readonly { content: Paragraph['content'] }[]): string => list.map(p => plainText(p.content)).join('\n');
  if (e.type === 'shape') return isEmptyText(e.text) ? '' : paragraphs(e.text!.blocks);
  if (e.type === 'table') return e.table.rows.map(r => r.cells.map(c => paragraphs(c.blocks)).join('\t')).join('\n');
  if (e.type === 'chart') return e.rows.map(r => r.map(v => v ?? '').join('\t')).join('\n');
  return e.alt ?? '';
}
