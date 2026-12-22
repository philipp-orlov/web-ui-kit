// Copyright (c) 2026 Philipp Orlov

// The grid on the screen. It draws only the cells in sight, takes the mouse and the keyboard, and keeps the history. The
// focus is always in one text area: out of sight over the active cell, it gets the keys and the clipboard; while a cell is
// edited, it is the editor. A second field, the formula bar, can show and change the same text.

import { calculatorOf } from './calc';
import { chartSvg } from './charts';
import { Clipping, clear, copyCells, deleteChart, enter, fillCells, moveCells, pasteCells, pasteRange, pasteText, regionAt, resizeLines, rowsOfText, updateChart, wholeMerges } from './commands';
import { GRID_CSS } from './css';
import { FUNCTIONS } from './functions';
import { Ref, Token, refText, tokenize } from './formula';
import { PADDING, alignOf, cellCss, escapeHtml, fitNumber, fontOf, measure, naturalHeights, sheetHtml, widthOf } from './look';
import { COLUMN_WIDTH, CellStyle, MAX_COLUMNS, MAX_ROWS, ROW_HEIGHT, Range, Sheet, SheetChart, Workbook, cellName, contains, extent, mergeAt, overlaps, rangeName, union, usedRange } from './model';
import { columnName } from '../export/xlsx';
import { editText } from './numfmt';
import { parseTsv, toTsv } from './tsv';

export interface GridSelection {
  /** The active cell, inside the range. */
  row: number;
  column: number;
  range: Range;
}

export interface GridViewOptions {
  workbook: Workbook;
  /** The person changed the workbook, or took a change back. */
  changed?: (workbook: Workbook) => void;
  /** The selection, the sheet, the history or the text that is edited is another one. */
  updated?: () => void;
  /** A click on the arrow of a filter; the place is in the window. */
  filterClicked?: (column: number, x: number, y: number) => void;
  menuAsked?: (where: 'cells' | 'rows' | 'columns' | 'chart', x: number, y: number) => void;
  /** Something could not be done, as a sentence; null when that is over. */
  refused?: (message: string | null) => void;
}

/** An edit: null leaves the workbook as it is. */
export type SheetCommand = (book: Workbook, sheet: number, selection: GridSelection) => Workbook | null;

interface Saved {
  book: Workbook;
  sheet: number;
  selection: GridSelection;
}

interface Edit {
  sheet: number;
  row: number;
  column: number;
  before: string;
  /** Begun by typing: the arrow keys end it. */
  quick: boolean;
  /** What was typed was refused once. */
  refused?: boolean;
  /** The reference that the mouse or the arrow keys are putting in, as a part of the text. */
  pointing: { start: number; end: number; from: { row: number; column: number }; to: { row: number; column: number } } | null;
}

/** The rows or the columns: where each begins, on the screen (at the zoom) and in the sheet. */
class Lines {
  readonly at: Float64Array;
  private readonly raw: Float64Array;
  constructor(readonly count: number, size: (i: number) => number, zoom: number) {
    this.at = new Float64Array(count + 1);
    this.raw = new Float64Array(count + 1);
    for (let i = 0; i < count; i++) {
      const s = size(i);
      this.raw[i + 1] = this.raw[i] + s;
      this.at[i + 1] = this.at[i] + (s > 0 ? Math.max(Math.round(s * zoom), 2) : 0);
    }
  }
  size(i: number): number {
    return this.at[i + 1] - this.at[i];
  }
  /** The line at a place on the screen, never a hidden one. */
  find(place: number): number {
    return this.search(this.at, place);
  }
  /** Between the places in the sheet and those on the screen, for charts. */
  toScreen = (place: number): number => this.convert(this.raw, this.at, place);
  toSheet = (place: number): number => this.convert(this.at, this.raw, place);

  private search(list: Float64Array, place: number): number {
    let [low, high] = [0, this.count - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle + 1] > place) high = middle;
      else low = middle + 1;
    }
    return low;
  }
  private convert(from: Float64Array, to: Float64Array, place: number): number {
    const i = this.search(from, place);
    const size = from[i + 1] - from[i];
    return to[i] + (size > 0 ? ((place - from[i]) / size) * (to[i + 1] - to[i]) : 0);
  }
}

/** One of up to four parts of the grid, with the frozen rows and columns apart. */
interface Pane {
  element: HTMLElement;
  cells: HTMLElement;
  marks: HTMLElement;
  frozenRows: boolean;
  frozenColumns: boolean;
  /** The place in the sheet at its corner. */
  x: number;
  y: number;
}

interface Drag {
  move(x: number, y: number): void;
  end?(): void;
}

const REF_COLORS = ['#1a73e8', '#c5221f', '#188038', '#9334e6', '#e8710a', '#12858d', '#b80672'];
const MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
const HISTORY = 200;

let styleSheet: CSSStyleSheet | null = null;

export class GridView {
  private book: Workbook;
  private index = 0;
  private selected: GridSelection = { row: 0, column: 0, range: { top: 0, left: 0, bottom: 0, right: 0 } };
  private readonly places = new Map<string, GridSelection>();
  /** The corner that stays while the selection is stretched. */
  private origin = { row: 0, column: 0 };
  private tabFrom: number | null = null;
  private chartId: string | null = null;
  private edit: Edit | null = null;
  private clip: { clipping: Clipping; text: string; cut: boolean; sheet: number; book: Workbook } | null = null;
  private target: Range | null = null;
  private words = '';
  private readonly undoStack: Saved[] = [];
  private readonly redoStack: Saved[] = [];

  private readonly dom: Document;
  private readonly frame: HTMLElement;
  private readonly scroller: HTMLElement;
  private readonly space: HTMLElement;
  private readonly view: HTMLElement;
  private readonly panes: Pane[];
  private readonly columnHeads: HTMLElement[];
  private readonly rowHeads: HTMLElement[];
  private readonly corner: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly help: HTMLElement;
  private bar: HTMLInputElement | HTMLTextAreaElement | null = null;
  private suggestions: string[] = [];
  private suggestion = 0;

  private rows = new Lines(1, () => ROW_HEIGHT, 1);
  private columns = new Lines(1, () => COLUMN_WIDTH, 1);
  private laidOut: { sheet: Sheet; zoom: number; rows: number; columns: number } | null = null;
  /** Rows and columns beyond the usual that the person went to. */
  private reach = { rows: 0, columns: 0 };
  private head = { width: 0, height: 0 };
  private factor = 1;
  private editable = true;
  private due = 0;
  private drag: Drag | null = null;
  private touched = false;
  private readonly charts = new Map<string, { book: Workbook; chart: SheetChart; svg: string }>();
  private readonly stop = new AbortController();
  private readonly resizes: ResizeObserver;

  constructor(host: HTMLElement, private readonly options: GridViewOptions) {
    this.book = options.workbook;
    this.dom = host.ownerDocument;
    if (!styleSheet) {
      styleSheet = new CSSStyleSheet();
      styleSheet.replaceSync(GRID_CSS);
    }
    if (!this.dom.adoptedStyleSheets.includes(styleSheet)) this.dom.adoptedStyleSheets = [...this.dom.adoptedStyleSheets, styleSheet];
    const div = (className: string, ...children: HTMLElement[]): HTMLElement => {
      const e = Object.assign(this.dom.createElement('div'), { className });
      e.append(...children);
      return e;
    };
    this.panes = [[false, false], [false, true], [true, false], [true, true]].map(([frozenRows, frozenColumns]) => {
      const [cells, marks] = [div('ui-sheet-layer'), div('ui-sheet-layer')];
      return { element: div(`ui-sheet-pane${frozenRows ? ' frozen-rows' : ''}${frozenColumns ? ' frozen-columns' : ''}`, cells, marks), cells, marks, frozenRows, frozenColumns, x: 0, y: 0 };
    });
    this.columnHeads = [div('ui-sheet-head columns'), div('ui-sheet-head columns')];
    this.rowHeads = [div('ui-sheet-head rows'), div('ui-sheet-head rows')];
    this.corner = div('ui-sheet-corner');
    this.corner.title = 'Select all';
    this.input = Object.assign(this.dom.createElement('textarea'), { className: 'ui-sheet-input idle', rows: 1, spellcheck: false, autocomplete: 'off' });
    this.input.setAttribute('autocapitalize', 'off');
    this.help = div('ui-sheet-help');
    this.help.hidden = true;
    this.view = div('ui-sheet-view', ...this.panes.map(p => p.element), this.input, ...this.columnHeads, ...this.rowHeads, this.corner, this.help);
    // the headers cover what is scrolled under them, the editor too
    [...this.columnHeads, ...this.rowHeads, this.corner].forEach(e => (e.style.zIndex = '2'));
    this.space = div('ui-sheet-space', this.view);
    this.scroller = div('ui-sheet-scroll', this.space);
    this.scroller.tabIndex = -1;
    this.frame = div('ui-sheet-frame', this.scroller);
    host.append(this.frame);

    const { signal } = this.stop;
    this.scroller.addEventListener('scroll', () => this.draw(), { signal, passive: true });
    this.view.addEventListener('pointerdown', e => this.pointerDown(e), { signal });
    this.view.addEventListener('pointermove', e => !this.drag && this.hover(e), { signal });
    this.view.addEventListener('click', e => this.tapped(e), { signal });
    this.view.addEventListener('dblclick', e => this.doubleClick(e), { signal });
    this.view.addEventListener('contextmenu', e => this.contextMenu(e), { signal });
    this.listen(this.input, signal);
    this.input.addEventListener('copy', e => this.onCopy(e, false), { signal });
    this.input.addEventListener('cut', e => this.onCopy(e, true), { signal });
    this.input.addEventListener('paste', e => this.onPaste(e), { signal });
    this.input.addEventListener('focus', () => this.update(), { signal });
    this.resizes = new ResizeObserver(() => this.draw());
    this.resizes.observe(this.scroller);
    this.draw();
  }

  destroy(): void {
    this.stop.abort();
    this.resizes.disconnect();
    if (this.due) cancelAnimationFrame(this.due);
    this.frame.remove();
  }

  // ---- the state ----

  get workbook(): Workbook {
    return this.book;
  }
  get sheet(): number {
    return this.index;
  }
  get selection(): GridSelection {
    return this.selected;
  }
  get chart(): SheetChart | undefined {
    return this.at.charts?.find(c => c.id === this.chartId);
  }
  get editing(): boolean {
    return this.edit !== null;
  }
  /** What the formula bar shows: the text being edited, or the content of the active cell. */
  get text(): string {
    return this.edit ? this.input.value : this.contentOf(this.selected.row, this.selected.column);
  }
  get history(): { undo: boolean; redo: boolean } {
    return { undo: this.undoStack.length > 0, redo: this.redoStack.length > 0 };
  }
  private get at(): Sheet {
    return this.book.sheets[this.index];
  }

  /** Another workbook: the history begins anew. */
  setWorkbook(book: Workbook): void {
    if (book === this.book) return;
    this.endEdit();
    this.book = book;
    this.undoStack.length = this.redoStack.length = 0;
    this.places.clear();
    this.clip = null;
    this.chartId = null;
    this.reach = { rows: 0, columns: 0 };
    this.index = 0;
    this.selected = this.cellSelection(0, 0);
    this.origin = { row: 0, column: 0 };
    this.scroller.scrollTo(0, 0);
    this.update();
  }

  setSheet(sheet: number): void {
    if (sheet === this.index || !this.book.sheets[sheet]) return;
    // a formula can take cells from another sheet
    if (this.edit && !this.canPoint() && !this.commit()) return;
    this.places.set(this.at.name, this.selected);
    this.index = sheet;
    this.chartId = null;
    this.selected = this.places.get(this.at.name) ?? this.cellSelection(0, 0);
    this.origin = { row: this.selected.row, column: this.selected.column };
    if (!this.edit) this.reveal(this.selected.row, this.selected.column);
    this.update();
    if (this.edit) this.focus();
  }

  setZoom(factor: number): void {
    if (factor === this.factor) return;
    const { x, y } = this.scrolled();
    const [row, column] = [this.rows.find(y), this.columns.find(x)];
    this.factor = factor;
    this.layOut();
    this.scroller.scrollTo(this.columns.at[column] - this.frozenSize('columns'), this.rows.at[row] - this.frozenSize('rows'));
    this.draw();
  }

  setEditable(editable: boolean): void {
    this.editable = editable;
    if (!editable) this.endEdit();
    this.draw();
  }

  /** Marks a text in the cells, for a search. */
  setFound(text: string): void {
    this.words = text.toLowerCase();
    this.draw();
  }

  /** Does an edit that can be taken back. An edit that is still being typed comes first. */
  run(command: SheetCommand): boolean {
    if (!this.editable || !this.commit()) return false;
    const next = command(this.book, this.index, this.selected);
    if (!next || next === this.book) return false;
    this.save();
    this.show(next, this.index, this.selected);
    this.options.changed?.(next);
    return true;
  }

  undo(): void {
    this.travel(this.undoStack, this.redoStack);
  }
  redo(): void {
    this.travel(this.redoStack, this.undoStack);
  }

  private travel(from: Saved[], to: Saved[]): void {
    if (!this.editable) return;
    this.endEdit();
    const state = from.pop();
    if (!state) return;
    to.push({ book: this.book, sheet: this.index, selection: this.selected });
    this.clip = null;
    this.show(state.book, state.sheet, state.selection);
    this.reveal(this.selected.row, this.selected.column);
    this.options.changed?.(this.book);
  }

  private save(): void {
    this.undoStack.push({ book: this.book, sheet: this.index, selection: this.selected });
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  private show(book: Workbook, sheet: number, selection: GridSelection): void {
    this.book = book;
    this.index = Math.min(sheet, book.sheets.length - 1);
    this.selected = selection;
    if (this.chartId && !this.chart) this.chartId = null;
    this.update();
  }

  private update(): void {
    this.draw();
    this.input.setAttribute('aria-label', this.describe());
    if (this.bar && !this.edit) this.bar.value = this.text;
    this.options.updated?.();
  }

  private describe(): string {
    const { row, column, range } = this.selected;
    const place = range.top === range.bottom && range.left === range.right ? cellName(row, column) : `${rangeName(range)}, ${cellName(row, column)}`;
    return `${place} ${calculatorOf(this.book).text(this.index, row, column) || 'empty'}`;
  }

  private contentOf(row: number, column: number): string {
    const merge = mergeAt(this.at, row, column);
    const cell = this.at.cells[merge ? cellName(merge.top, merge.left) : cellName(row, column)];
    if (!cell) return '';
    return cell.formula !== undefined ? '=' + cell.formula : editText(cell.value ?? null, cell.style?.format ?? this.at.columnStyles?.[column]?.format);
  }

  // ---- the selection ----

  private cellSelection(row: number, column: number): GridSelection {
    const range = mergeAt(this.at, row, column) ?? { top: row, left: column, bottom: row, right: column };
    return { row: range.top, column: range.left, range };
  }

  /** Selects cells and brings the first one in sight. */
  select(range: Range, sheet = this.index): void {
    if (!this.commit()) return;
    if (sheet !== this.index) this.setSheet(sheet);
    this.chartId = null;
    this.origin = { row: range.top, column: range.left };
    this.selected = { row: range.top, column: range.left, range: wholeMerges(this.at, range) };
    this.reveal(range.top, range.left);
    this.update();
  }

  selectChart(id: string | null): void {
    this.chartId = id;
    this.update();
  }

  private setCell(row: number, column: number): void {
    this.chartId = null;
    this.selected = this.cellSelection(row, column);
    this.origin = { row, column };
    this.reveal(row, column);
    this.update();
  }

  /** Stretches the selection from the corner where it began. */
  private stretch(row: number, column: number, reveal = true): void {
    const range = wholeMerges(this.at, union({ top: this.origin.row, bottom: this.origin.row, left: this.origin.column, right: this.origin.column }, { top: row, bottom: row, left: column, right: column }));
    this.selected = { ...this.selected, range };
    if (reveal) this.reveal(row, column);
    this.update();
  }

  private selectLines(axis: 'rows' | 'columns', from: number, to: number): void {
    const [a, b] = [Math.min(from, to), Math.max(from, to)];
    this.chartId = null;
    this.origin = axis === 'rows' ? { row: from, column: 0 } : { row: 0, column: from };
    this.selected = { ...this.origin, range: axis === 'rows' ? { top: a, bottom: b, left: 0, right: MAX_COLUMNS - 1 } : { top: 0, bottom: MAX_ROWS - 1, left: a, right: b } };
    this.update();
  }

  selectAll(): void {
    this.chartId = null;
    this.selected = { ...this.selected, range: { top: 0, left: 0, bottom: MAX_ROWS - 1, right: MAX_COLUMNS - 1 } };
    this.origin = { row: 0, column: 0 };
    this.update();
  }

  /** Scrolls until a cell is in sight. */
  reveal(row: number, column: number): void {
    const { rows, columns } = extent(this.at);
    if (row >= rows - 1) this.reach.rows = Math.max(this.reach.rows, row + 100);
    if (column >= columns - 1) this.reach.columns = Math.max(this.reach.columns, column + 20);
    this.layOut();
    const { frozen } = this.at;
    const [width, height] = [this.scroller.clientWidth - this.head.width, this.scroller.clientHeight - this.head.height];
    if (!width || !height) return;
    const near = (now: number, start: number, end: number, frozenSize: number, room: number): number => (start - frozenSize < now ? start - frozenSize : end > now + room ? Math.min(end - room, start - frozenSize) : now);
    const { scrollLeft, scrollTop } = this.scroller;
    this.scroller.scrollTo(
      column < (frozen?.columns ?? 0) ? scrollLeft : near(scrollLeft, this.columns.at[column], this.columns.at[column + 1], this.frozenSize('columns'), width),
      row < (frozen?.rows ?? 0) ? scrollTop : near(scrollTop, this.rows.at[row], this.rows.at[row + 1], this.frozenSize('rows'), height),
    );
  }

  /** The next line in a direction that is not hidden; the same one at the edge. */
  private next(lines: Lines, from: number, by: number): number {
    for (let i = from + by; i >= 0 && i < lines.count; i += by) if (lines.size(i) > 0) return i;
    return from;
  }

  private moveBy(rows: number, columns: number): void {
    const { row, column } = this.selected;
    const merge = mergeAt(this.at, row, column);
    const from = { row: rows > 0 && merge ? merge.bottom : row, column: columns > 0 && merge ? merge.right : column };
    this.setCell(rows ? this.next(this.rows, from.row, Math.sign(rows)) : row, columns ? this.next(this.columns, from.column, Math.sign(columns)) : column);
  }

  /** Where Ctrl and an arrow key lead: to the end of a block of cells, or to the next one. */
  private jump(row: number, column: number, rows: number, columns: number): { row: number; column: number } {
    const filled = (r: number, c: number): boolean => {
      const cell = this.at.cells[cellName(r, c)];
      return !!cell && (cell.value !== undefined || cell.formula !== undefined);
    };
    const used = usedRange(this.at) ?? { bottom: 0, right: 0 };
    const inside = (r: number, c: number): boolean => r >= 0 && c >= 0 && r <= Math.max(used.bottom, row) && c <= Math.max(used.right, column);
    let [r, c] = [row + rows, column + columns];
    const run = filled(row, column) && inside(r, c) && filled(r, c);
    while (inside(r, c) && filled(r, c) === run) [r, c] = [r + rows, c + columns];
    if (run) return { row: r - rows, column: c - columns };
    if (inside(r, c)) return { row: r, column: c };
    return { row: rows ? (rows < 0 ? 0 : this.rows.count - 1) : row, column: columns ? (columns < 0 ? 0 : this.columns.count - 1) : column };
  }

  /** Enter and Tab: to the next cell, or around inside a selection of several. */
  private advance(rows: number, columns: number): void {
    const { row, column, range } = this.selected;
    const merge = mergeAt(this.at, row, column);
    const one = merge ? range.top === merge.top && range.bottom === merge.bottom && range.left === merge.left && range.right === merge.right : range.top === range.bottom && range.left === range.right;
    if (one) {
      if (columns) {
        const from = this.tabFrom ?? column;
        this.moveBy(0, columns);
        this.tabFrom = from;
      } else {
        const from = this.tabFrom;
        this.tabFrom = null;
        if (from !== null && rows > 0) this.setCell(this.next(this.rows, row, 1), from);
        else this.moveBy(rows, 0);
      }
      return;
    }
    const bottom = Math.min(range.bottom, Math.max(usedRange(this.at)?.bottom ?? 0, range.top));
    const right = Math.min(range.right, Math.max(usedRange(this.at)?.right ?? 0, range.left));
    const [height, width] = [bottom - range.top + 1, right - range.left + 1];
    const count = height * width;
    let at = columns ? (row - range.top) * width + column - range.left : (column - range.left) * height + row - range.top;
    for (let i = 0; i < count; i++) {
      at = (((at + rows + columns) % count) + count) % count;
      const [r, c] = columns ? [range.top + Math.floor(at / width), range.left + (at % width)] : [range.top + (at % height), range.left + Math.floor(at / height)];
      const m = mergeAt(this.at, r, c);
      if (this.rows.size(r) && this.columns.size(c) && (!m || (m.top === r && m.left === c))) {
        this.selected = { row: r, column: c, range };
        this.reveal(r, c);
        this.update();
        return;
      }
    }
  }

  // ---- keys ----

  focus(): void {
    this.input.focus({ preventScroll: true });
  }

  /** The field that shows the content of the active cell and can change it. */
  setBar(bar: HTMLInputElement | HTMLTextAreaElement | null): void {
    if (bar === this.bar) return;
    this.bar = bar;
    if (!bar) return;
    const { signal } = this.stop;
    this.listen(bar, signal);
    bar.addEventListener('focus', () => {
      if (!this.edit && this.editable) this.startEdit(undefined, false);
    }, { signal });
    this.update();
  }

  private listen(field: HTMLInputElement | HTMLTextAreaElement, signal: AbortSignal): void {
    field.addEventListener('keydown', e => this.keyDown(e as KeyboardEvent), { signal });
    field.addEventListener('input', () => this.typed(field), { signal });
    // the caret decides about the help and about where a reference goes
    for (const type of ['keyup', 'click'] as const) field.addEventListener(type, () => this.edit && this.drawHelp(), { signal });
  }

  private keyDown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (this.edit ? this.editKey(e) : this.moveKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private static readonly ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

  private moveKey(e: KeyboardEvent): boolean {
    const { key, shiftKey } = e;
    const command = MAC ? e.metaKey : e.ctrlKey;
    const jump = command || (MAC && e.ctrlKey);
    if (this.chartId && (key === 'Delete' || key === 'Backspace')) {
      const id = this.chartId;
      this.run((b, s) => deleteChart(b, s, id));
      return true;
    }
    const arrow = GridView.ARROWS[key];
    // Enter goes back to where Tab began, also after typing
    if (key.length > 1 && key !== 'Tab' && key !== 'Enter' && key !== 'Shift') this.tabFrom = null;
    const { row, column, range } = this.selected;
    // the end of the selection that moves is the one opposite to where it began
    const end = { row: range.top < this.origin.row ? range.top : range.bottom, column: range.left < this.origin.column ? range.left : range.right };
    const go = (r: number, c: number): void => {
      const [a, b] = [Math.min(Math.max(r, 0), this.rows.count - 1), Math.min(Math.max(c, 0), this.columns.count - 1)];
      if (shiftKey) this.stretch(a, b);
      else this.setCell(a, b);
    };
    if (arrow) {
      const [r, c] = arrow;
      const from = shiftKey ? { row: Math.min(end.row, this.rows.count - 1), column: Math.min(end.column, this.columns.count - 1) } : { row, column };
      if (jump) {
        const to = this.jump(from.row, from.column, r, c);
        go(to.row, to.column);
      } else if (shiftKey) this.stretch(r ? this.next(this.rows, from.row, r) : from.row, c ? this.next(this.columns, from.column, c) : from.column);
      else this.moveBy(r, c);
      return true;
    }
    const page = Math.max(Math.floor((this.scroller.clientHeight - this.head.height - this.frozenSize('rows')) / (ROW_HEIGHT * this.factor)) - 1, 1);
    const used = usedRange(this.at) ?? { bottom: 0, right: 0 };
    switch (key) {
      case 'Tab': this.advance(0, shiftKey ? -1 : 1); return true;
      case 'Enter':
        if (command) return false;
        this.advance(shiftKey ? -1 : 1, 0);
        return true;
      case 'PageDown': go((shiftKey ? end.row : row) + page, shiftKey ? end.column : column); return true;
      case 'PageUp': go((shiftKey ? end.row : row) - page, shiftKey ? end.column : column); return true;
      case 'Home': go(jump ? 0 : shiftKey ? end.row : row, 0); return true;
      case 'End': go(jump ? used.bottom : shiftKey ? end.row : row, used.right); return true;
      case 'Escape':
        this.clip = null;
        this.chartId = null;
        this.update();
        return true;
      case 'F2': this.startEdit(undefined, false); return true;
      case 'Backspace':
      case 'Delete': this.run((b, s, { range: r }) => clear(b, s, r)); return true;
      case ' ':
        if (!shiftKey && !e.ctrlKey) return false;
        if (shiftKey) this.selectLines('rows', range.top, range.bottom);
        else this.selectLines('columns', range.left, range.right);
        return true;
    }
    if (!command || e.altKey) return false;
    switch (key.toLowerCase()) {
      case 'a': this.selectAll(); return true;
      case 'z':
        if (shiftKey) this.redo();
        else this.undo();
        return true;
      case 'y': this.redo(); return true;
      case 'd': this.run((b, s, { range: r }) => fillCells(b, s, { ...r, bottom: r.top }, r)); return true;
      case 'r':
        if (range.left === range.right) return false; // the browser's reload
        this.run((b, s, { range: r }) => fillCells(b, s, { ...r, right: r.left }, r));
        return true;
      default: return false;
    }
  }

  private editKey(e: KeyboardEvent): boolean {
    const { key, shiftKey } = e;
    const field = e.target as HTMLTextAreaElement;
    if (this.suggestions.length) {
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        this.suggestion = (this.suggestion + (key === 'ArrowDown' ? 1 : -1) + this.suggestions.length) % this.suggestions.length;
        this.drawHelp(true);
        return true;
      }
      if (key === 'Tab' || key === 'Enter') {
        this.complete(this.suggestions[this.suggestion]);
        return true;
      }
      if (key === 'Escape') {
        this.suggestions = [];
        this.help.hidden = true;
        return true;
      }
    }
    switch (key) {
      case 'Enter':
        if (e.altKey) {
          field.setRangeText('\n', field.selectionStart!, field.selectionEnd!, 'end');
          this.typed(field);
        } else if (e.ctrlKey || e.metaKey) this.commit(this.selected.range);
        else if (this.commit()) this.advance(shiftKey ? -1 : 1, 0);
        return true;
      case 'Tab':
        if (this.commit()) this.advance(0, shiftKey ? -1 : 1);
        return true;
      case 'Escape':
        this.endEdit();
        this.focus();
        return true;
      case 'F2':
        this.edit!.quick = !this.edit!.quick;
        return true;
      case 'F4':
        this.toggleFixed(field);
        return true;
    }
    const arrow = GridView.ARROWS[key];
    if (!arrow || e.altKey || e.ctrlKey || e.metaKey || !this.edit!.quick) return false;
    if (this.canPoint()) {
      const from = this.edit!.pointing?.to ?? { row: this.selected.row, column: this.selected.column };
      const to = { row: arrow[0] ? this.next(this.rows, from.row, arrow[0]) : from.row, column: arrow[1] ? this.next(this.columns, from.column, arrow[1]) : from.column };
      this.point(shiftKey ? this.edit!.pointing?.from ?? from : to, to);
      this.reveal(to.row, to.column);
      return true;
    }
    if (shiftKey) return false;
    if (this.commit()) this.moveBy(arrow[0], arrow[1]);
    return true;
  }

  // ---- editing a cell ----

  /** Opens the active cell with its content, or with a text in place of it. */
  startEdit(text?: string, quick = text !== undefined): void {
    if (!this.editable || this.edit) return;
    const { row, column } = this.selected;
    this.chartId = null;
    const before = this.contentOf(row, column);
    this.edit = { sheet: this.index, row, column, before, quick, pointing: null };
    if (text !== undefined || this.input.value === '') this.input.value = text ?? before;
    this.reveal(row, column);
    if (this.dom.activeElement !== this.bar) {
      this.focus();
      if (text !== undefined || !quick) this.input.setSelectionRange(this.input.value.length, this.input.value.length);
    }
    if (this.bar) this.bar.value = this.input.value;
    this.update();
    this.drawHelp();
  }

  /** A text for the formula in the active cell, with the caret between its parentheses. */
  insertFunction(name: string): void {
    if (!this.edit) this.startEdit('=');
    if (!this.edit) return;
    const field = this.field();
    if (!field.value.startsWith('=')) field.value = '=' + field.value;
    this.edit.pointing = null;
    field.setRangeText(name + '()', field.selectionStart!, field.selectionEnd!, 'end');
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.selectionStart! - 1, field.selectionStart! - 1);
    this.edit.quick = true;
    this.typed(field);
  }

  /** The field that is being typed into. */
  private field(): HTMLInputElement | HTMLTextAreaElement {
    return this.bar && this.dom.activeElement === this.bar ? this.bar : this.input;
  }

  private typed(field: HTMLInputElement | HTMLTextAreaElement): void {
    if (!this.edit) {
      if (field === this.input && field.value) {
        if (this.editable) this.startEdit(undefined, true);
        else field.value = '';
      }
      return;
    }
    this.edit.pointing = null;
    if (field !== this.input) this.input.value = field.value;
    else if (this.bar) this.bar.value = field.value;
    this.update();
    this.drawHelp();
  }

  /** Puts what was typed into the cell. False when it is not a formula: then the person can go on with it. */
  commit(into?: Range): boolean {
    const { edit } = this;
    if (!edit) return true;
    const text = this.input.value;
    if (text === edit.before && !into) {
      this.endEdit();
      return true;
    }
    const range = into ?? { top: edit.row, bottom: edit.row, left: edit.column, right: edit.column };
    // a whole column gets the text where the sheet has cells
    const used = usedRange(this.book.sheets[edit.sheet]) ?? { bottom: 0, right: 0 };
    const area = { ...range, bottom: Math.min(range.bottom, Math.max(used.bottom, range.top, range.bottom < MAX_ROWS - 1 ? range.bottom : 0)), right: Math.min(range.right, Math.max(used.right, range.left, range.right < MAX_COLUMNS - 1 ? range.right : 0)) };
    const next = enter(this.book, edit.sheet, area, text);
    if (!next) {
      edit.refused = true;
      this.options.refused?.('This is not a complete formula. Correct it, or press Escape to go back. To type text that starts with =, begin with an apostrophe.');
      this.field().focus({ preventScroll: true });
      return false;
    }
    this.endEdit();
    this.save();
    this.show(next, this.index, this.selected);
    this.options.changed?.(next);
    return true;
  }

  /** Stops the editing and leaves the cell as it was. */
  private endEdit(): void {
    const { edit } = this;
    if (!edit) return;
    this.edit = null;
    if (edit.refused) this.options.refused?.(null);
    this.input.value = '';
    this.suggestions = [];
    this.help.hidden = true;
    if (edit.sheet !== this.index) {
      this.index = edit.sheet;
      this.selected = this.cellSelection(edit.row, edit.column);
    }
    if (this.bar && this.dom.activeElement === this.bar) this.focus();
    this.update();
  }

  // ---- references with the mouse and the arrow keys ----

  /** Whether a reference can stand where the caret is. */
  private canPoint(): boolean {
    if (!this.edit || !this.input.value.startsWith('=')) return false;
    const field = this.field();
    const caret = field.selectionStart!;
    if (this.edit.pointing && caret === this.edit.pointing.end) return true;
    return caret === field.selectionEnd && /[=(,;+\-*/^&<>]\s*$/.test(field.value.slice(0, caret)) && /^\s*([),;+\-*/^&<>=]|$)/.test(field.value.slice(caret));
  }

  private point(from: { row: number; column: number }, to: { row: number; column: number }, kind: Ref['kind'] = 'range'): void {
    const edit = this.edit!;
    const field = this.field();
    const { start, end } = edit.pointing ?? { start: field.selectionStart!, end: field.selectionEnd! };
    const range = wholeMerges(this.at, { top: Math.min(from.row, to.row), bottom: Math.max(from.row, to.row), left: Math.min(from.column, to.column), right: Math.max(from.column, to.column) });
    const merge = mergeAt(this.at, range.top, range.left);
    const one = (range.top === range.bottom && range.left === range.right) || (merge?.bottom === range.bottom && merge.right === range.right);
    const text = refText({ ...range, kind: kind === 'range' && one ? 'cell' : kind, fixed: { top: false, left: false, bottom: false, right: false }, sheet: edit.sheet === this.index ? undefined : this.at.name });
    field.setRangeText(text, start, end, 'end');
    this.typed(field);
    edit.pointing = { start, end: start + text.length, from, to };
    this.draw();
  }

  /** F4: A1, $A$1, A$1, $A1. */
  private toggleFixed(field: HTMLInputElement | HTMLTextAreaElement): void {
    if (!field.value.startsWith('=')) return;
    const caret = field.selectionStart! - 1;
    const token = tokenize(field.value.slice(1)).find(t => t.ref && t.start <= caret && caret <= t.start + t.text.length);
    if (!token) return;
    const { fixed, ...ref } = token.ref!;
    const [row, column] = fixed.top && fixed.left ? [true, false] : fixed.top ? [false, true] : fixed.left ? [false, false] : [true, true];
    const text = refText({ ...ref, fixed: { top: row, bottom: row, left: column, right: column } });
    field.setRangeText(text, token.start + 1, token.start + 1 + token.text.length, 'end');
    this.typed(field);
  }

  // ---- help with functions ----

  private drawHelp(keep = false): void {
    const field = this.field();
    const caret = (field.selectionStart ?? 0) - 1;
    this.help.hidden = true;
    if (!this.edit || !field.value.startsWith('=') || caret < 0) {
      this.suggestions = [];
      return;
    }
    const tokens = tokenize(field.value.slice(1));
    const word = tokens.find(t => t.start < caret && t.start + t.text.length === caret && /^[a-z][a-z\d.]*$/i.test(t.text));
    if (!keep) {
      const start = word?.text.toUpperCase();
      this.suggestions = start && !this.edit.pointing && field.value[caret + 1] !== '(' ? Object.keys(FUNCTIONS).filter(n => n.startsWith(start) && FUNCTIONS[n].group !== undefined).sort().slice(0, 12) : [];
      this.suggestion = 0;
    }
    const line = (name: string): string => `${name}(${FUNCTIONS[name].args})`;
    if (this.suggestions.length) this.help.innerHTML = this.suggestions.map((n, i) => `<div class="item${i === this.suggestion ? ' on' : ''}" data-function="${n}">${escapeHtml(line(n))}${i === this.suggestion ? `<small>${escapeHtml(FUNCTIONS[n].about)}</small>` : ''}</div>`).join('');
    else {
      const name = this.functionAround(tokens, caret);
      if (!name) return;
      this.help.innerHTML = `<div><b>${escapeHtml(line(name))}</b><small>${escapeHtml(FUNCTIONS[name].about)}</small></div>`;
    }
    this.help.hidden = false;
    // under the cell, or at the top for the formula bar
    const below = field === this.input;
    this.help.style.left = `${below ? Math.max(Math.min(this.input.offsetLeft, this.view.clientWidth - this.help.offsetWidth - 8), 0) : this.head.width}px`;
    const top = below ? this.input.offsetTop + this.input.offsetHeight + 4 : 4;
    this.help.style.top = `${below && top + this.help.offsetHeight > this.view.clientHeight ? Math.max(this.input.offsetTop - this.help.offsetHeight - 4, 0) : top}px`;
    this.help.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  /** The function whose parentheses the caret is in. */
  private functionAround(tokens: Token[], caret: number): string | null {
    const open: (string | null)[] = [];
    tokens.filter(t => t.start < caret && t.type !== 'space').forEach((t, i, list) => {
      if (t.type === 'open') open.push(list[i - 1]?.type === 'function' ? list[i - 1].text.toUpperCase() : null);
      else if (t.type === 'close') open.pop();
    });
    const name = open.filter(Boolean).pop();
    return name && name in FUNCTIONS ? name : null;
  }

  private complete(name: string): void {
    const field = this.field();
    const caret = field.selectionStart!;
    const start = caret - /[a-z\d.]*$/i.exec(field.value.slice(0, caret))![0].length;
    field.setRangeText(name + (field.value[caret] === '(' ? '' : '('), start, caret, 'end');
    this.typed(field);
  }

  // ---- the clipboard ----

  private onCopy(e: ClipboardEvent, cut: boolean): void {
    if (this.edit) return;
    e.preventDefault();
    if (this.chartId) return;
    const { range } = this.selected;
    const clipping = copyCells(this.book, this.index, range);
    const rows = rowsOfText(this.book, this.index, clipping.range);
    const text = toTsv(rows);
    e.clipboardData?.setData('text/plain', text);
    e.clipboardData?.setData('text/html', `<table>${rows.map((r, i) => `<tr>${r.map((t, j) => `<td style="${this.clipCss(clipping.cells[cellName(clipping.range.top + i, clipping.range.left + j)]?.style)}">${escapeHtml(t)}</td>`).join('')}</tr>`).join('')}</table>`);
    this.clip = { clipping, text, cut: cut && this.editable, sheet: this.index, book: this.book };
    this.draw();
  }

  /** The look for a text program. */
  private clipCss(style: CellStyle | undefined): string {
    if (!style) return '';
    return escapeHtml([style.bold && 'font-weight:bold', style.italic && 'font-style:italic', style.color && `color:${style.color}`, style.fill && `background:${style.fill}`, style.align && `text-align:${style.align}`].filter(Boolean).join(';'));
  }

  private onPaste(e: ClipboardEvent): void {
    if (this.edit) return;
    e.preventDefault();
    this.insert(e.clipboardData?.getData('text/plain') ?? '');
  }

  /** Copies or cuts the selection, for a button; Ctrl+C works without it. */
  copy(cut = false): void {
    this.focus();
    this.dom.execCommand(cut ? 'cut' : 'copy');
  }

  /** Pastes what was copied here: all of it, only the results, or only the look. Text from other programs comes when the browser allows it. */
  async paste(what: 'all' | 'values' | 'style' = 'all'): Promise<void> {
    let text = this.clip?.text;
    try {
      if (what !== 'style') text = await navigator.clipboard.readText();
    } catch {
      // not allowed: what was copied here is known without the clipboard
      if (!this.clip) return this.options.refused?.(`The browser keeps the clipboard from this button. Press ${MAC ? '⌘V' : 'Ctrl+V'}.`);
    }
    if (text !== undefined) this.insert(text, what);
    this.focus();
  }

  private insert(text: string, what: 'all' | 'values' | 'style' = 'all'): void {
    if (!this.editable) return;
    const { clip } = this;
    const { range } = this.selected;
    if (clip && clip.text === text.replace(/\r\n/g, '\n').replace(/\n$/, '') || (clip && clip.text === text)) {
      const { clipping } = clip!;
      if (clip!.cut) {
        this.clip = null;
        const moved = this.run((b, s) => moveCells(b, clip!.sheet, clipping.range, s, range.top, range.left));
        if (moved) this.select({ top: range.top, left: range.left, bottom: range.top + clipping.range.bottom - clipping.range.top, right: range.left + clipping.range.right - clipping.range.left });
        return;
      }
      this.run((b, s) => pasteCells(b, s, clipping, range, what));
      this.select(pasteRange(clipping, range));
      return;
    }
    if (!text) return;
    const rows = parseTsv(text);
    this.run((b, s) => pasteText(b, s, rows, range));
    if (rows.length > 1 || rows[0].length > 1) this.select({ top: range.top, left: range.left, bottom: range.top + rows.length - 1, right: range.left + Math.max(...rows.map(r => r.length)) - 1 });
  }

  // ---- the mouse ----

  /** A place in the window as one in the view, and what is there. */
  private locate(e: { clientX: number; clientY: number }): { x: number; y: number; row: number; column: number; sheetX: number; sheetY: number } {
    const box = this.view.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left, e.clientY - box.top];
    return { x, y, ...this.placeAt(x, y) };
  }

  private placeAt(x: number, y: number): { row: number; column: number; sheetX: number; sheetY: number } {
    const [cx, cy] = [x - this.head.width, y - this.head.height];
    const scroll = this.scrolled();
    const sheetX = Math.max(cx < this.frozenSize('columns') ? cx : cx + scroll.x, 0);
    const sheetY = Math.max(cy < this.frozenSize('rows') ? cy : cy + scroll.y, 0);
    return { row: this.rows.find(sheetY), column: this.columns.find(sheetX), sheetX, sheetY };
  }

  /** The row or column whose edge is under the pointer in the headers. */
  private edgeAt(lines: Lines, place: number): number | null {
    const i = lines.find(place);
    if (lines.at[i + 1] - place <= 4) return i;
    if (place - lines.at[i] > 3 || i === 0) return null;
    // the edge of what is hidden belongs to it, so that it can be pulled out
    return i - 1;
  }

  private hover(e: PointerEvent): void {
    const at = this.locate(e);
    const head = at.y < this.head.height && at.x > this.head.width ? this.edgeAt(this.columns, at.sheetX) : at.x < this.head.width && at.y > this.head.height ? this.edgeAt(this.rows, at.sheetY) : null;
    this.view.classList.toggle('ui-sheet-resize', head !== null && this.editable);
    this.view.classList.toggle('rows', head !== null && at.x < this.head.width);
    for (const h of [...this.columnHeads, ...this.rowHeads]) h.style.cursor = head !== null && this.editable ? 'inherit' : '';
  }

  private pointerDown(e: PointerEvent): void {
    this.touched = e.pointerType === 'touch';
    const target = e.target as HTMLElement;
    if (e.button !== 0 || target === this.input) return;
    const item = target.closest<HTMLElement>('[data-function]');
    if (item) {
      e.preventDefault();
      this.complete(item.dataset['function']!);
      return;
    }
    if (this.help.contains(target)) return e.preventDefault();
    // a finger scrolls; its tap comes as a click
    if (this.touched) return;
    e.preventDefault();
    this.press(e, target);
  }

  private tapped(e: MouseEvent): void {
    if (this.touched && e.target !== this.input) this.press(e, e.target as HTMLElement);
  }

  private press(e: MouseEvent, target: HTMLElement): void {
    const at = this.locate(e);
    const drags = e instanceof PointerEvent && e.type === 'pointerdown';
    const start = (drag: Drag): void => {
      if (drags) this.startDrag(e, drag);
      else drag.end?.();
    };

    if (this.canPoint()) {
      const [rows, columns] = [at.x < this.head.width, at.y < this.head.height];
      const from = { row: columns ? 0 : at.row, column: rows ? 0 : at.column };
      const kind = rows ? 'rows' : columns ? 'columns' : 'range';
      const end = (row: number, column: number): { row: number; column: number } => ({ row: columns ? MAX_ROWS - 1 : row, column: rows ? MAX_COLUMNS - 1 : column });
      this.point(from, end(at.row, at.column), kind);
      start({ move: (x, y) => {
        const to = this.placeAt(x, y);
        this.point(from, end(to.row, to.column), kind);
      } });
      return;
    }
    if (!this.commit()) return;
    this.focus();
    this.tabFrom = null;

    const filter = target.closest<HTMLElement>('[data-filter]');
    if (filter) {
      const box = filter.getBoundingClientRect();
      this.options.filterClicked?.(+filter.dataset['filter']!, box.left, box.bottom);
      return;
    }
    const chart = target.closest<HTMLElement>('[data-chart]');
    if (chart) return this.pressChart(chart.dataset['chart']!, target.dataset['corner'], at, start);
    if (target.dataset['grab'] === 'fill') return this.dragFill(start);
    if (target.dataset['grab'] === 'move') return this.dragMove(at, start);

    if (target === this.corner) return this.selectAll();
    for (const axis of ['columns', 'rows'] as const) {
      if (axis === 'columns' ? at.y >= this.head.height : at.x >= this.head.width) continue;
      const lines = this[axis];
      const line = (p: { row: number; column: number }): number => (axis === 'rows' ? p.row : p.column);
      const edge = this.editable ? this.edgeAt(lines, axis === 'rows' ? at.sheetY : at.sheetX) : null;
      if (edge !== null) return this.dragSize(axis, edge, axis === 'rows' ? at.sheetY : at.sheetX, start);
      const from = e.shiftKey ? this.origin[axis === 'rows' ? 'row' : 'column'] : line(at);
      this.selectLines(axis, from, line(at));
      return start({ move: (x, y) => this.selectLines(axis, from, line(this.placeAt(x, y))) });
    }

    if (e.shiftKey) this.stretch(at.row, at.column, false);
    else {
      this.chartId = null;
      this.selected = this.cellSelection(at.row, at.column);
      this.origin = { row: at.row, column: at.column };
      this.update();
    }
    start({ move: (x, y) => {
      const to = this.placeAt(x, y);
      this.stretch(to.row, to.column, false);
    } });
  }

  /** Follows the pointer until the button goes up, and scrolls when it leaves the grid. */
  private startDrag(e: PointerEvent, drag: Drag): void {
    this.drag = drag;
    const stop = new AbortController();
    const { signal } = stop;
    let last = { x: 0, y: 0, moved: false };
    const move = (p: PointerEvent): void => {
      const box = this.view.getBoundingClientRect();
      last = { x: p.clientX - box.left, y: p.clientY - box.top, moved: true };
      drag.move(last.x, last.y);
    };
    const timer = setInterval(() => {
      if (!last.moved) return;
      const beyond = (n: number, low: number, high: number): number => (n < low ? n - low : n > high ? n - high : 0);
      const [dx, dy] = [beyond(last.x, this.head.width, this.view.clientWidth), beyond(last.y, this.head.height, this.view.clientHeight)];
      if (!dx && !dy) return;
      this.scroller.scrollBy(Math.sign(dx) * Math.min(Math.abs(dx), 60), Math.sign(dy) * Math.min(Math.abs(dy), 60));
      drag.move(last.x, last.y);
    }, 50);
    const end = (done: boolean): void => {
      clearInterval(timer);
      stop.abort();
      this.drag = null;
      this.target = null;
      if (done) drag.end?.();
      this.draw();
    };
    const win = this.dom.defaultView!;
    win.addEventListener('pointermove', move, { signal });
    win.addEventListener('pointerup', () => end(true), { signal });
    win.addEventListener('pointercancel', () => end(false), { signal });
    win.addEventListener('blur', () => end(false), { signal });
    this.stop.signal.addEventListener('abort', () => end(false), { signal });
    void e;
  }

  private dragSize(axis: 'rows' | 'columns', line: number, from: number, start: (drag: Drag) => void): void {
    const key = axis === 'rows' ? 'row' : 'column';
    const [first, last] = axis === 'rows' ? [this.selected.range.top, this.selected.range.bottom] : [this.selected.range.left, this.selected.range.right];
    const whole = axis === 'rows' ? this.selected.range.right === MAX_COLUMNS - 1 : this.selected.range.bottom === MAX_ROWS - 1;
    // all selected columns get the size of the one that is pulled
    const lines: [number, number] = whole && line >= first && line <= last ? [first, Math.min(last, this[axis].count - 1)] : [line, line];
    const { book } = this;
    const size = this[axis].size(line);
    let next: Workbook | null = null;
    start({
      move: (x, y) => {
        const place = this.placeAt(x, y);
        next = resizeLines(book, this.index, key, ...lines, Math.max((size + (axis === 'rows' ? place.sheetY : place.sheetX) - from) / this.factor, 0));
        this.book = next; // seen at once, kept at the end
        this.draw();
      },
      end: () => {
        this.book = book;
        if (next) this.run(() => next);
      },
    });
  }

  private dragFill(start: (drag: Drag) => void): void {
    const { range } = this.selected;
    let to = range;
    start({
      move: (x, y) => {
        const { row, column } = this.placeAt(x, y);
        const down = Math.max(row - range.bottom, range.top - row, 0);
        const across = Math.max(column - range.right, range.left - column, 0);
        to = !down && !across ? range : down >= across ? { ...range, top: Math.min(range.top, row), bottom: Math.max(range.bottom, row) } : { ...range, left: Math.min(range.left, column), right: Math.max(range.right, column) };
        this.target = to;
        this.draw();
      },
      end: () => this.fill(range, to),
    });
  }

  private fill(from: Range, to: Range): void {
    if (this.run((b, s) => fillCells(b, s, from, to))) this.select(to);
  }

  private dragMove(at: { row: number; column: number }, start: (drag: Drag) => void): void {
    const { range } = this.selected;
    const grip = { row: Math.min(Math.max(at.row, range.top), range.bottom), column: Math.min(Math.max(at.column, range.left), range.right) };
    let to = range;
    start({
      move: (x, y) => {
        const { row, column } = this.placeAt(x, y);
        const [down, across] = [Math.max(row - grip.row, -range.top), Math.max(column - grip.column, -range.left)];
        to = { top: range.top + down, bottom: range.bottom + down, left: range.left + across, right: range.right + across };
        this.target = to;
        this.draw();
      },
      end: () => {
        if (this.run((b, s) => moveCells(b, s, range, s, to.top, to.left))) this.select(to);
      },
    });
  }

  private pressChart(id: string, corner: string | undefined, at: { sheetX: number; sheetY: number }, start: (drag: Drag) => void): void {
    this.selectChart(id);
    const chart = this.chart;
    if (!chart || !this.editable) return;
    const { book } = this;
    let next: Workbook | null = null;
    const from = { x: this.columns.toSheet(at.sheetX), y: this.rows.toSheet(at.sheetY) };
    start({
      move: (x, y) => {
        const place = this.placeAt(x, y);
        const [dx, dy] = [Math.round(this.columns.toSheet(place.sheetX) - from.x), Math.round(this.rows.toSheet(place.sheetY) - from.y)];
        let box = { x: Math.max(chart.x + dx, 0), y: Math.max(chart.y + dy, 0), width: chart.width, height: chart.height };
        if (corner) {
          const [left, top] = [corner.includes('w'), corner.includes('n')];
          const width = Math.max(chart.width + (left ? -dx : dx), 120);
          const height = Math.max(chart.height + (top ? -dy : dy), 90);
          box = { x: left ? Math.max(chart.x + chart.width - width, 0) : chart.x, y: top ? Math.max(chart.y + chart.height - height, 0) : chart.y, width, height };
        }
        next = updateChart(book, this.index, id, box);
        this.book = next;
        this.draw();
      },
      end: () => {
        this.book = book;
        if (next) this.run(() => next);
      },
    });
  }

  private doubleClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    if (target === this.input || this.help.contains(target) || target.closest('[data-chart], [data-filter]') || this.edit) return;
    const at = this.locate(e);
    if (target.dataset['grab'] === 'fill') {
      // down as far as the cells beside it go
      const { range } = this.selected;
      const beside = [range.left - 1, range.right + 1].find(c => c >= 0 && this.at.cells[cellName(range.top, c)]);
      if (beside === undefined) return;
      const { bottom } = regionAt(this.at, range.top, beside);
      if (bottom > range.bottom) this.fill(range, { ...range, bottom });
      return;
    }
    if (at.y < this.head.height || at.x < this.head.width) {
      const axis = at.y < this.head.height ? 'column' : 'row';
      const line = this.editable && at.x !== at.y ? this.edgeAt(axis === 'column' ? this.columns : this.rows, axis === 'column' ? at.sheetX : at.sheetY) : null;
      if (line !== null) this.fitLines(axis, line, line);
      return;
    }
    this.startEdit(undefined, false);
  }

  /** Makes columns as wide as their widest text, and rows as high as their text needs. */
  fitLines(axis: 'row' | 'column', first: number, last: number): void {
    if (axis === 'row') {
      this.run((b, s) => resizeLines(b, s, 'row', first, Math.min(last, this.rows.count - 1), undefined));
      return;
    }
    this.run((b, s) => {
      const calculator = calculatorOf(b);
      const sheet = b.sheets[s];
      const used = usedRange(sheet);
      let next = b;
      for (let c = first; c <= Math.min(last, used?.right ?? 0); c++) {
        let width = 0;
        for (let r = used?.top ?? 0; r <= (used?.bottom ?? -1); r++) {
          const cell = sheet.cells[cellName(r, c)];
          if (!cell || (cell.value === undefined && cell.formula === undefined)) continue;
          const merge = mergeAt(sheet, r, c);
          if (merge && merge.left !== merge.right) continue;
          const arrow = sheet.filter && r === sheet.filter.range.top && contains(sheet.filter.range, r, c) ? 18 : 0;
          const font = fontOf(cell.style ?? sheet.columnStyles?.[c]);
          width = Math.max(width, arrow + Math.max(...calculator.text(s, r, c).split('\n').map(t => measure(t, font))));
        }
        next = resizeLines(next, s, 'column', c, c, width ? Math.min(Math.ceil(width) + 2 * PADDING + 3, 600) : undefined);
      }
      return next;
    });
  }

  private contextMenu(e: MouseEvent): void {
    if (this.edit || !this.editable || !this.options.menuAsked) return;
    e.preventDefault();
    const at = this.locate(e);
    const chart = (e.target as HTMLElement).closest<HTMLElement>('[data-chart]')?.dataset['chart'];
    const { range } = this.selected;
    const where = chart ? 'chart' : at.y < this.head.height ? 'columns' : at.x < this.head.width ? 'rows' : 'cells';
    if (chart) this.selectChart(chart);
    else if (where === 'columns') {
      if (range.bottom !== MAX_ROWS - 1 || at.column < range.left || at.column > range.right) this.selectLines('columns', at.column, at.column);
    } else if (where === 'rows') {
      if (range.right !== MAX_COLUMNS - 1 || at.row < range.top || at.row > range.bottom) this.selectLines('rows', at.row, at.row);
    } else if (!contains(range, at.row, at.column)) this.setCell(at.row, at.column);
    this.focus();
    this.options.menuAsked(where, e.clientX, e.clientY);
  }

  // ---- drawing ----

  private scrolled(): { x: number; y: number } {
    return { x: this.scroller.scrollLeft, y: this.scroller.scrollTop };
  }
  private frozenSize(axis: 'rows' | 'columns'): number {
    const lines = this[axis];
    return lines.at[Math.min(this.at.frozen?.[axis] ?? 0, lines.count)];
  }

  /** Works out where the rows and columns are, when that changed. */
  private layOut(): void {
    const sheet = this.at;
    const size = extent(sheet);
    const [rowCount, columnCount] = [Math.min(Math.max(size.rows, this.reach.rows), MAX_ROWS), Math.min(Math.max(size.columns, this.reach.columns), MAX_COLUMNS)];
    const old = this.laidOut;
    if (old?.sheet === sheet && old.zoom === this.factor && old.rows === rowCount && old.columns === columnCount) return;
    const calculator = calculatorOf(this.book);
    const hidden = calculator.filtered(this.index);
    const natural = naturalHeights(calculator, this.index);
    const normal = sheet.rowHeight ?? ROW_HEIGHT;
    this.rows = new Lines(rowCount, r => (hidden.has(r) ? 0 : sheet.heights?.[r] ?? natural.get(r) ?? normal), this.factor);
    this.columns = new Lines(columnCount, c => widthOf(sheet, c), this.factor);
    this.laidOut = { sheet, zoom: this.factor, rows: rowCount, columns: columnCount };
    this.head = { width: Math.round((String(rowCount).length * 7.5 + 14) * this.factor), height: Math.round(22 * this.factor) };
    this.space.style.width = `${this.head.width + this.columns.at[columnCount]}px`;
    this.space.style.height = `${this.head.height + this.rows.at[rowCount]}px`;
  }

  private draw(): void {
    this.due ||= requestAnimationFrame(() => {
      this.due = 0;
      this.drawNow();
    });
  }

  private drawNow(): void {
    this.layOut();
    const [width, height] = [this.scroller.clientWidth, this.scroller.clientHeight];
    if (!width || !height) return;
    this.view.style.width = `${width}px`;
    this.view.style.height = `${height}px`;
    const { head } = this;
    const scroll = this.scrolled();
    const [fw, fh] = [this.frozenSize('columns'), this.frozenSize('rows')];
    const box = (e: HTMLElement, left: number, top: number, w: number, h: number): void => {
      e.style.cssText = `left:${left}px;top:${top}px;width:${Math.max(w, 0)}px;height:${Math.max(h, 0)}px${w > 0 && h > 0 ? '' : ';display:none'}${e.style.zIndex ? `;z-index:${e.style.zIndex}` : ''}`;
    };
    const [end, bottom] = [Math.min(width, head.width + this.columns.at[this.columns.count] - scroll.x), Math.min(height, head.height + this.rows.at[this.rows.count] - scroll.y)];
    for (const pane of this.panes) {
      const [left, w] = pane.frozenColumns ? [0, fw] : [fw, end - head.width - fw];
      const [top, h] = pane.frozenRows ? [0, fh] : [fh, bottom - head.height - fh];
      box(pane.element, head.width + left, head.height + top, w, h);
      pane.x = pane.frozenColumns ? 0 : scroll.x + fw;
      pane.y = pane.frozenRows ? 0 : scroll.y + fh;
      const visible = w > 0 && h > 0;
      const area = visible ? { top: this.rows.find(pane.y), left: this.columns.find(pane.x), bottom: this.rows.find(pane.y + h - 1), right: this.columns.find(pane.x + w - 1) } : null;
      pane.cells.innerHTML = area ? this.cellsHtml(pane, area, w, h) : '';
      pane.marks.innerHTML = area ? this.marksHtml(pane, area) : '';
    }
    this.columnHeads.forEach((e, frozen) => {
      const [left, w, x] = frozen ? [0, fw, 0] : [fw, end - head.width - fw, scroll.x + fw];
      box(e, head.width + left, 0, w, head.height);
      e.innerHTML = w > 0 ? this.headHtml('columns', x, w) : '';
    });
    this.rowHeads.forEach((e, frozen) => {
      const [top, h, y] = frozen ? [0, fh, 0] : [fh, bottom - head.height - fh, scroll.y + fh];
      box(e, 0, head.height + top, head.width, h);
      e.innerHTML = h > 0 ? this.headHtml('rows', y, h) : '';
    });
    this.corner.style.width = `${head.width}px`;
    this.corner.style.height = `${head.height}px`;
    this.placeInput();
  }

  private headHtml(axis: 'rows' | 'columns', from: number, room: number): string {
    const lines = this[axis];
    const { range } = this.selected;
    const [first, last, whole] = axis === 'rows' ? [range.top, range.bottom, range.right === MAX_COLUMNS - 1] : [range.left, range.right, range.bottom === MAX_ROWS - 1];
    let html = '';
    for (let i = lines.find(from); i <= lines.find(from + room - 1); i++) {
      const size = lines.size(i);
      if (!size) continue;
      const mark = this.chartId || i < first || i > last ? '' : whole ? 'whole' : 'part';
      const gap = i > 0 && !lines.size(i - 1) ? ' gap' : '';
      const at = `${lines.at[i] - from}px`;
      const place = axis === 'rows' ? `left:0;width:100%;top:${at};height:${size}px` : `top:0;height:100%;left:${at};width:${size}px`;
      html += `<div class="${mark}${gap}" style="${place};font-size:${11 * this.factor}px">${axis === 'rows' ? i + 1 : columnName(i)}</div>`;
    }
    return html;
  }

  private rect(pane: Pane, r: Range): { left: number; top: number; width: number; height: number } {
    const [x, y] = [this.columns.at[r.left], this.rows.at[r.top]];
    return { left: x - pane.x, top: y - pane.y, width: this.columns.at[Math.min(r.right + 1, this.columns.count)] - x, height: this.rows.at[Math.min(r.bottom + 1, this.rows.count)] - y };
  }

  private cellsHtml(pane: Pane, area: Range, width: number, height: number): string {
    const sheet = this.at;
    const zoom = this.factor;
    const calculator = calculatorOf(this.book);
    let lines = '';
    if (!sheet.hideGridlines) {
      for (let r = area.top; r <= area.bottom; r++) if (this.rows.size(r)) lines += `<i style="left:0;width:${width}px;height:1px;top:${this.rows.at[r + 1] - pane.y - 1}px"></i>`;
      for (let c = area.left; c <= area.right; c++) if (this.columns.size(c)) lines += `<i style="top:0;height:${height}px;width:1px;left:${this.columns.at[c + 1] - pane.x - 1}px"></i>`;
    }
    let [fills, texts] = ['', ''];
    const covered = new Set<string>();
    const holds = (r: number, c: number): boolean => {
      const cell = sheet.cells[cellName(r, c)];
      return !!cell && (cell.value !== undefined || cell.formula !== undefined);
    };
    const add = (r: number, c: number, range: Range): void => {
      const name = cellName(r, c);
      const cell = sheet.cells[name];
      const style = cell?.style ?? sheet.columnStyles?.[c];
      if (!cell && !style) return;
      const box = this.rect(pane, range);
      if (!box.width || !box.height) return;
      const value = calculator.value(this.index, r, c);
      const { text, color } = calculator.shown(this.index, r, c);
      const place = (w = box.width): string => `left:${box.left - 1}px;top:${box.top - 1}px;width:${w + 1}px;height:${box.height + 1}px`;
      const merged = range.right > range.left || range.bottom > range.top;
      if (style?.fill || merged) fills += `<div class="ui-sheet-fill" style="${place()};background:${style?.fill ?? '#fff'}"></div>`;
      if (!text && !style?.borders) return;
      const font = fontOf(style, zoom);
      const room = box.width - 2 * PADDING * zoom;
      let shown = text;
      let w = box.width;
      if (typeof value === 'number') shown = fitNumber(value, text, style, room, font);
      else if (!style?.wrap && !merged && text) {
        shown = text.replace(/\n/g, ' ');
        // a long text runs over the empty cells beside it
        if (alignOf(value, style) === 'left' && !style?.borders?.right) {
          const need = measure(shown, font) + 2 * PADDING * zoom;
          for (let next = c + 1; w < need && next < this.columns.count && !holds(r, next) && !mergeAt(sheet, r, next); next++) w += this.columns.size(next);
          if (w > box.width) fills += `<div class="ui-sheet-fill" style="left:${box.left + 1}px;top:${box.top}px;width:${Math.min(need, w) - 2}px;height:${box.height - 1}px;background:${style?.fill ?? '#fff'}"></div>`;
        }
      }
      const marked = this.words && shown.toLowerCase().includes(this.words) ? this.markWords(shown) : escapeHtml(shown);
      texts += `<div class="ui-sheet-cell${style?.wrap ? ' wrap' : ''}" data-cell="${name}" style="${place(w)};${escapeHtml(cellCss(value, style, color, zoom))}"><span>${marked}</span></div>`;
    };
    for (const m of sheet.merges ?? []) {
      if (!overlaps(m, area)) continue;
      for (let r = Math.max(m.top, area.top); r <= Math.min(m.bottom, area.bottom); r++) for (let c = Math.max(m.left, area.left); c <= Math.min(m.right, area.right); c++) covered.add(cellName(r, c));
      add(m.top, m.left, m);
      if (!sheet.cells[cellName(m.top, m.left)]) {
        const b = this.rect(pane, m);
        fills += `<div class="ui-sheet-fill" style="left:${b.left}px;top:${b.top}px;width:${b.width - 1}px;height:${b.height - 1}px;background:#fff"></div>`;
      }
    }
    for (let r = area.top; r <= area.bottom; r++) {
      if (!this.rows.size(r)) continue;
      // a text that begins out of sight can reach into it
      for (let c = area.left - 1; c >= Math.max(area.left - 20, 0); c--) {
        if (!holds(r, c)) continue;
        if (typeof calculator.value(this.index, r, c) === 'string' && !mergeAt(sheet, r, c)) add(r, c, { top: r, bottom: r, left: c, right: c });
        break;
      }
      for (let c = area.left; c <= area.right; c++) if (!covered.has(cellName(r, c))) add(r, c, { top: r, bottom: r, left: c, right: c });
    }
    return lines + fills + texts;
  }

  private markWords(text: string): string {
    const lower = text.toLowerCase();
    let [html, from] = ['', 0];
    for (let at = lower.indexOf(this.words); at >= 0; at = lower.indexOf(this.words, from)) {
      html += `${escapeHtml(text.slice(from, at))}<mark>${escapeHtml(text.slice(at, at + this.words.length))}</mark>`;
      from = at + this.words.length;
    }
    return html + escapeHtml(text.slice(from));
  }

  private marksHtml(pane: Pane, area: Range): string {
    const sheet = this.at;
    const zoom = this.factor;
    const css = (b: { left: number; top: number; width: number; height: number }): string => `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px`;
    let html = '';
    const { filter } = sheet;
    if (filter && filter.range.top >= area.top && filter.range.top <= area.bottom && this.rows.size(filter.range.top)) {
      for (let c = Math.max(filter.range.left, area.left); c <= Math.min(filter.range.right, area.right); c++) {
        if (!this.columns.size(c)) continue;
        const b = this.rect(pane, { top: filter.range.top, bottom: filter.range.top, left: c, right: c });
        const size = Math.min(16 * zoom, b.height - 2);
        html += `<button type="button" tabindex="-1" class="ui-sheet-filter${filter.shown[c] ? ' on' : ''}" data-filter="${c}" aria-label="Filter ${columnName(c)}" style="left:${b.left + b.width - size - 3}px;top:${b.top + b.height - size - 2}px;width:${size}px;height:${size}px"></button>`;
      }
    }

    const { row, column, range } = this.selected;
    const here = !this.edit || this.edit.sheet === this.index;
    if (!this.chartId && here) {
      const b = this.rect(pane, range);
      const active = this.rect(pane, mergeAt(sheet, row, column) ?? { top: row, bottom: row, left: column, right: column });
      const several = b.width !== active.width || b.height !== active.height;
      if (several) {
        const strips = [
          { left: b.left, top: b.top, width: b.width, height: active.top - b.top },
          { left: b.left, top: active.top + active.height, width: b.width, height: b.top + b.height - active.top - active.height },
          { left: b.left, top: active.top, width: active.left - b.left, height: active.height },
          { left: active.left + active.width, top: active.top, width: b.left + b.width - active.left - active.width, height: active.height },
        ];
        html += strips.filter(s => s.width > 0 && s.height > 0).map(s => `<div class="ui-sheet-tint" style="${css(s)}"></div>`).join('') + `<div class="ui-sheet-range active" style="${css({ left: active.left - 1, top: active.top - 1, width: active.width + 1, height: active.height + 1 })}"></div>`;
      }
      html += `<div class="ui-sheet-range" style="${css({ left: b.left - 1, top: b.top - 1, width: b.width + 1, height: b.height + 1 })}"></div>`;
      if (this.editable && !this.edit) {
        const [right, bottom] = [b.left + b.width, b.top + b.height];
        const bands = [[b.left, b.top - 3, b.width, 5], [b.left, bottom - 3, b.width, 5], [b.left - 3, b.top, 5, b.height], [right - 3, b.top, 5, b.height]];
        html += bands.map(([left, top, width, height]) => `<div class="ui-sheet-edge" data-grab="move" style="${css({ left, top, width, height })}"></div>`).join('') + `<div class="ui-sheet-handle" data-grab="fill" style="left:${right - 5}px;top:${bottom - 5}px"></div>`;
      }
    }
    if (this.clip && this.clip.sheet === this.index && this.book.sheets[this.index]?.name === this.clip.clipping.sheet) html += `<div class="ui-sheet-range copied" style="${css(this.rect(pane, this.clip.clipping.range))}"></div>`;
    if (this.target) html += `<div class="ui-sheet-range target" style="${css(this.rect(pane, this.target))}"></div>`;
    if (this.edit && this.input.value.startsWith('=')) {
      const seen = new Map<string, number>();
      for (const { ref } of tokenize(this.input.value.slice(1))) {
        if (!ref) continue;
        const text = refText({ ...ref, fixed: { top: false, left: false, bottom: false, right: false } });
        if (!seen.has(text)) seen.set(text, seen.size);
        const on = ref.sheet === undefined ? this.edit.sheet : this.book.sheets.findIndex(s => s.name.toLowerCase() === ref.sheet!.toLowerCase());
        if (on === this.index) html += `<div class="ui-sheet-range ref" style="--ref:${REF_COLORS[seen.get(text)! % REF_COLORS.length]};${css(this.rect(pane, ref))}"></div>`;
      }
    }

    // the selected one lies on top
    for (const chart of [...(sheet.charts ?? [])].sort((a, b) => +(a.id === this.chartId) - +(b.id === this.chartId))) {
      const [left, top] = [this.columns.toScreen(chart.x), this.rows.toScreen(chart.y)];
      const b = { left: left - pane.x, top: top - pane.y, width: chart.width * zoom, height: chart.height * zoom };
      const [right, bottom] = [this.columns.at[area.right + 1] - pane.x, this.rows.at[area.bottom + 1] - pane.y];
      if (b.left > right || b.top > bottom || b.left + b.width < 0 || b.top + b.height < 0) continue;
      const on = chart.id === this.chartId;
      const corners = on && this.editable ? [['nw', 0, 0], ['ne', 1, 0], ['sw', 0, 1], ['se', 1, 1]].map(([name, x, y]) => `<b data-corner="${name}" style="left:calc(${+x * 100}% - 6px);top:calc(${+y * 100}% - 6px);cursor:${name === 'nw' || name === 'se' ? 'nwse' : 'nesw'}-resize"></b>`).join('') : '';
      html += `<div class="ui-sheet-chart${on ? ' on' : ''}" data-chart="${chart.id}" role="img" aria-label="Chart ${escapeHtml(chart.title ?? '')}" style="${css(b)}">${this.picture(chart)}${corners}</div>`;
    }
    return html;
  }

  private picture(chart: SheetChart): string {
    const key = `${this.index}:${chart.id}`;
    const old = this.charts.get(key);
    // only another place needs no new picture
    if (old && old.book.sheets[this.index]?.cells === this.at.cells && old.book.sheets.length === this.book.sheets.length && old.book.sheets.every((s, i) => s.cells === this.book.sheets[i].cells && s.filter === this.book.sheets[i].filter) && JSON.stringify({ ...old.chart, x: 0, y: 0 }) === JSON.stringify({ ...chart, x: 0, y: 0 })) return old.svg;
    const svg = chartSvg(this.book, this.index, chart);
    this.charts.set(key, { book: this.book, chart, svg });
    return svg;
  }

  /** Puts the text area over the active cell; while it edits, it grows with its text. */
  private placeInput(): void {
    const { edit, input } = this;
    const { row, column } = edit ?? this.selected;
    const elsewhere = !!edit && edit.sheet !== this.index;
    input.classList.toggle('idle', !edit || elsewhere);
    const frozen = this.at.frozen ?? { rows: 0, columns: 0 };
    const merge = mergeAt(this.at, row, column) ?? { top: row, left: column, bottom: row, right: column };
    const scroll = this.scrolled();
    const left = elsewhere ? 0 : this.head.width + this.columns.at[Math.min(column, this.columns.count)] - (column < frozen.columns ? 0 : scroll.x) - 1;
    const top = elsewhere ? 0 : this.head.height + this.rows.at[Math.min(row, this.rows.count)] - (row < frozen.rows ? 0 : scroll.y) - 1;
    const style = edit ? this.book.sheets[edit.sheet].cells[cellName(row, column)]?.style ?? this.book.sheets[edit.sheet].columnStyles?.[column] : undefined;
    const least = elsewhere ? 1 : this.columns.at[Math.min(merge.right + 1, this.columns.count)] - this.columns.at[Math.min(column, this.columns.count)] + 1;
    const height = elsewhere ? 1 : this.rows.at[Math.min(merge.bottom + 1, this.rows.count)] - this.rows.at[Math.min(row, this.rows.count)] + 1;
    let width = least;
    if (edit && !elsewhere) {
      const font = fontOf(style, this.factor);
      input.style.font = font;
      input.style.lineHeight = '1.22';
      width = Math.min(Math.max(least, ...input.value.split('\n').map(t => measure(t, font) + 14)), Math.max(this.view.clientWidth - left - 4, least));
    }
    Object.assign(input.style, { left: `${Math.max(left, 0)}px`, top: `${Math.max(top, 0)}px`, width: `${width}px`, height: `${height}px`, background: style?.fill ?? '', color: style?.color ?? '' });
    if (edit && !elsewhere && input.scrollHeight + 4 > height) input.style.height = `${Math.min(input.scrollHeight + 4, Math.max(this.view.clientHeight - top - 4, height))}px`;
  }

  // ---- printing ----

  /** Opens the print window of the browser for this sheet. */
  print(): void {
    if (!this.commit()) return;
    const html = sheetHtml(calculatorOf(this.book), this.index);
    if (!html) return this.options.refused?.('This sheet is empty.');
    const frame = this.dom.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
    frame.srcdoc = html;
    frame.addEventListener('load', () => {
      const win = frame.contentWindow!;
      win.addEventListener('afterprint', () => setTimeout(() => frame.remove()));
      win.focus();
      win.print();
    });
    this.dom.body.append(frame);
  }
}
