// Copyright (c) 2026 Philipp Orlov

// Tables under the mouse, as in Word: the pointer over the edge of a column or a row changes its size, beside or above the table it
// selects rows or columns, and between two of them a plus adds one. The handle at the top left selects or moves the table, the
// one at the bottom right changes its size.

import { Command, EditorState, cellSelection, moveTable, putTable, selectCells } from './commands';
import { Table, contentWidth } from './model';
import { replaceBlock } from './position';
import { insertColumn, insertRow } from './table';

const PX = 96 / 72;
/** The narrowest column and the lowest row, in points. */
const LEAST_WIDTH = 18;
const LEAST_HEIGHT = 8;
/** How near the pointer has to be, in pixels of the screen. */
const NEAR = 4;
const BESIDE = 30;
const ABOVE = 18;

export const TABLE_TOOLS_CSS = `
.ui-word-frame[data-over=column] * { cursor: col-resize !important; }
.ui-word-frame[data-over=row] * { cursor: row-resize !important; }
.ui-word-frame[data-over=rows] * { cursor: e-resize !important; }
.ui-word-frame[data-over=columns] * { cursor: s-resize !important; }
.ui-word-content td.picked { box-shadow: inset 0 0 0 1000px rgb(26 115 232 / 25%); }
.ui-word-content.cells ::selection { background: transparent; }
.ui-word-tool { position: absolute; display: grid; place-items: center; box-sizing: border-box; width: 16px; height: 16px; margin: -8px 0 0 -8px; padding: 0; border: 1px solid #1a73e8; background: #fff; color: #1a73e8; font: 700 13px/1 sans-serif; touch-action: none; user-select: none; }
.ui-word-tool[hidden] { display: none; }
.ui-word-tool.move { cursor: move; }
.ui-word-tool.size { width: 10px; height: 10px; margin: -5px 0 0 -5px; cursor: nwse-resize; }
.ui-word-tool.add { border-radius: 50%; cursor: pointer !important; }
.ui-word-line { position: absolute; background: #1a73e8; pointer-events: none; }
`;

/** What the tools need of the editor. */
export interface TableToolsHost {
  readonly frame: HTMLElement;
  readonly paper: HTMLElement;
  readonly content: HTMLElement;
  current(): EditorState;
  isEditable(): boolean;
  /** From CSS pixels of the paper to pixels of the screen. */
  scale(): number;
  run(command: Command): boolean;
  /** Takes on a selection, and the focus. */
  choose(state: EditorState): void;
  /** Draws a block anew after a change that was only shown. */
  redraw(index: number): void;
  /** Follows the pointer; `up` gets null when the gesture was broken off. */
  track(e: PointerEvent, move: (e: PointerEvent) => void, up: (e: PointerEvent | null) => void): void;
}

type Spot = { kind: 'column' | 'row' | 'rows' | 'columns'; at: number };

export class TableTools {
  private readonly mover: HTMLElement;
  private readonly sizer: HTMLElement;
  private readonly adder: HTMLElement;
  private readonly line: HTMLElement;
  /** The table that the tools stand at. */
  private over: number | null = null;
  private adds: { side: 'row' | 'column'; at: number } | null = null;
  private busy = false;
  /** The gesture has shown something that the document does not hold yet. */
  private shown = false;

  constructor(private readonly host: TableToolsHost, signal: AbortSignal) {
    const dom = host.paper.ownerDocument;
    const tool = (className: string, text: string, title: string): HTMLElement => {
      const element = Object.assign(dom.createElement('div'), { className: `ui-word-tool ${className}`, textContent: text, title, hidden: true });
      host.paper.append(element);
      return element;
    };
    this.mover = tool('move', '✥', 'Click to select the table, drag to move it');
    this.sizer = tool('size', '', 'Drag to change the size of the table');
    this.adder = tool('add', '+', '');
    this.line = Object.assign(dom.createElement('div'), { className: 'ui-word-line', hidden: true });
    host.paper.append(this.line);
    host.frame.addEventListener('pointermove', e => this.hover(e), { signal });
    host.frame.addEventListener('pointerleave', () => this.busy || this.hide(), { signal });
    host.frame.addEventListener('pointerdown', e => this.press(e), { signal });
    host.frame.addEventListener('dblclick', e => this.fit(e), { signal });
  }

  /** After the document or the selection changed: marks the selected cells, and lets the tools follow the table. */
  draw(): void {
    const { content } = this.host;
    const place = cellSelection(this.host.current());
    const picked = new Set<Element>();
    if (place) {
      const rows = (content.children[place.index] as HTMLTableElement).rows;
      const chosen = new Set(place.matrix.slice(place.rect.top, place.rect.bottom + 1).flatMap(line => line.slice(place.rect.left, place.rect.right + 1)));
      place.cells.forEach((line, r) => line.forEach((cell, c) => chosen.has(cell) && picked.add(rows[r].cells[c])));
    }
    content.classList.toggle('cells', !!place);
    for (const td of content.querySelectorAll('td.picked')) if (!picked.has(td)) td.classList.remove('picked');
    picked.forEach(td => td.classList.add('picked'));
    if (this.over !== null && !this.busy) this.stand(this.over);
  }

  private table(index: number): { element: HTMLTableElement; table: Table } | null {
    const table = this.host.current().doc.blocks[index];
    const element = this.host.content.children[index];
    return table?.type === 'table' && element instanceof HTMLTableElement ? { element, table } : null;
  }

  private hide(): void {
    this.over = null;
    this.adds = null;
    for (const element of [this.mover, this.sizer, this.adder, this.line]) element.hidden = true;
    delete this.host.frame.dataset['over'];
  }

  /** Puts an element at a place of the screen. */
  private put(element: HTMLElement, x: number, y: number, width?: number, height?: number): void {
    const paper = this.host.paper.getBoundingClientRect();
    const scale = this.host.scale();
    element.style.left = `${(x - paper.left) / scale}px`;
    element.style.top = `${(y - paper.top) / scale}px`;
    if (width !== undefined) element.style.width = `${width / scale}px`;
    if (height !== undefined) element.style.height = `${height / scale}px`;
    element.hidden = false;
  }

  private stand(index: number): void {
    const found = this.table(index);
    if (!found || !this.host.isEditable()) return this.hide();
    this.over = index;
    const box = found.element.getBoundingClientRect();
    this.put(this.mover, box.left - 12, box.top - 12);
    this.put(this.sizer, box.right + 6, box.bottom + 6);
  }

  /** The right edges of the columns, on the screen. */
  private columnEdges(element: HTMLElement, table: Table): number[] {
    let x = element.getBoundingClientRect().left;
    return table.columns.map(w => (x += w * PX * this.host.scale()));
  }

  private rowEdges(element: HTMLTableElement): number[] {
    return [...element.rows].map(row => row.getBoundingClientRect().bottom);
  }

  private hover(e: PointerEvent): void {
    if (this.busy || e.buttons !== 0) return;
    if ([this.mover, this.sizer, this.adder].includes(e.target as HTMLElement)) return void delete this.host.frame.dataset['over'];
    const index = [...this.host.content.children].findIndex(child => {
      if (!(child instanceof HTMLTableElement)) return false;
      const box = child.getBoundingClientRect();
      return e.clientX > box.left - BESIDE && e.clientX < box.right + ABOVE && e.clientY > box.top - ABOVE && e.clientY < box.bottom + ABOVE;
    });
    if (index < 0 || !this.host.isEditable()) return this.hide();
    this.stand(index);
    this.offerAdder(index, e);
    const spot = this.spotAt(index, e);
    if (spot) this.host.frame.dataset['over'] = spot.kind;
    else delete this.host.frame.dataset['over'];
  }

  /** The plus stands at the line between two rows or columns, and after the last. */
  private offerAdder(index: number, e: PointerEvent): void {
    const { element, table } = this.table(index)!;
    const box = element.getBoundingClientRect();
    const nearest = (edges: number[], value: number): number => edges.findIndex(edge => Math.abs(edge - value) < 7);
    const row = e.clientX < box.left - 1 ? nearest(this.rowEdges(element), e.clientY) : -1;
    const column = row < 0 && e.clientY < box.top - 1 ? nearest(this.columnEdges(element, table), e.clientX) : -1;
    this.adder.hidden = this.line.hidden = row < 0 && column < 0;
    this.adds = row >= 0 ? { side: 'row', at: row + 1 } : column >= 0 ? { side: 'column', at: column + 1 } : null;
    if (row >= 0) {
      const y = this.rowEdges(element)[row];
      this.put(this.adder, box.left - 14, y);
      this.put(this.line, box.left - 6, y - 1, box.width + 6, 2);
      this.adder.title = 'Insert a row here';
    } else if (column >= 0) {
      const x = this.columnEdges(element, table)[column];
      this.put(this.adder, x, box.top - 12);
      this.put(this.line, x - 1, box.top - 4, 2, box.height + 4);
      this.adder.title = 'Insert a column here';
    }
  }

  private spotAt(index: number, e: PointerEvent | MouseEvent): Spot | null {
    const { element, table } = this.table(index)!;
    const box = element.getBoundingClientRect();
    const within = (edges: number[], value: number): number => edges.findIndex(edge => value < edge);
    if (e.clientX < box.left - 1) {
      const row = e.clientY >= box.top ? within(this.rowEdges(element), e.clientY) : -1;
      return row < 0 ? null : { kind: 'rows', at: row };
    }
    if (e.clientY < box.top - 1) {
      const column = e.clientY > box.top - 8 ? within(this.columnEdges(element, table), e.clientX) : -1;
      return column < 0 ? null : { kind: 'columns', at: column };
    }
    // the edges of the cell under the pointer: a merged cell has none where a line of the table would run through it
    const td = (e.target as Element).closest('td') ?? this.host.content.ownerDocument.elementFromPoint(Math.min(e.clientX, box.right - 2), Math.min(e.clientY, box.bottom - 2))?.closest('td');
    if (!td || !element.contains(td) || e.clientX > box.right + NEAR || e.clientY > box.bottom + NEAR) return null;
    const cell = td.getBoundingClientRect();
    const near = (edges: number[], ...values: number[]): number => edges.findIndex(edge => values.some(v => Math.abs(edge - v) < 3));
    const side = Math.abs(cell.right - e.clientX) <= NEAR ? cell.right : Math.abs(e.clientX - cell.left) <= NEAR ? cell.left : null;
    const column = side === null ? -1 : near(this.columnEdges(element, table), side);
    if (column >= 0) return { kind: 'column', at: column };
    const level = Math.abs(cell.bottom - e.clientY) < NEAR ? cell.bottom : Math.abs(e.clientY - cell.top) < NEAR ? cell.top : null;
    const row = level === null ? -1 : near(this.rowEdges(element), level);
    return row < 0 ? null : { kind: 'row', at: row };
  }

  private press(e: PointerEvent): void {
    if (e.button !== 0 || !this.host.isEditable()) return;
    if (this.over === null) this.hover(e); // a finger comes without hovering
    const index = this.over;
    const found = index === null ? null : this.table(index);
    if (index === null || !found) return;
    if (e.target === this.mover) this.move(e, index);
    else if (e.target === this.sizer) this.resize(e, index);
    else if (e.target === this.adder && this.adds) {
      const { side, at } = this.adds;
      this.hide();
      this.host.run(s => (side === 'row' ? putTable(s, index, insertRow(found.table, at), at, 0) : putTable(s, index, insertColumn(found.table, at), 0, at)));
      this.host.choose(this.host.current());
    } else {
      const spot = this.spotAt(index, e);
      if (!spot) return;
      if (spot.kind === 'column') this.dragColumn(e, index, spot.at);
      else if (spot.kind === 'row') this.dragRow(e, index, spot.at);
      else this.pick(e, index, spot);
    }
    e.preventDefault();
  }

  private follow(e: PointerEvent, move: (e: PointerEvent) => void, up: (e: PointerEvent | null) => void): void {
    this.busy = true;
    this.shown = false;
    this.adder.hidden = this.line.hidden = true;
    this.host.track(e, at => { this.shown = true; move(at); }, last => {
      this.busy = false;
      this.line.hidden = true;
      up(last);
    });
  }

  /** From the first row or column to the one under the pointer. */
  private pick(e: PointerEvent, index: number, { kind, at }: Spot): void {
    const { element, table } = this.table(index)!;
    const edges = kind === 'rows' ? this.rowEdges(element) : this.columnEdges(element, table);
    const choose = (last: PointerEvent): void => {
      const found = edges.findIndex(edge => (kind === 'rows' ? last.clientY : last.clientX) < edge);
      const to = found < 0 ? edges.length - 1 : found;
      const [from, until] = [Math.min(at, to), Math.max(at, to)];
      this.host.choose(selectCells(this.host.current(), index, kind === 'rows'
        ? { top: from, bottom: until, left: 0, right: table.columns.length - 1 }
        : { left: from, right: until, top: 0, bottom: table.rows.length - 1 }));
    };
    choose(e);
    this.follow(e, choose, () => undefined);
  }

  private showWidths(element: HTMLTableElement, columns: number[]): void {
    element.querySelectorAll('col').forEach((col, i) => (col.style.width = `${columns[i]}pt`));
    element.style.width = `${columns.reduce((a, b) => a + b, 0)}pt`;
  }

  /** Changes the table when the gesture ended in another one, and else takes back what was shown. */
  private finish(index: number, old: Table, next: Table | null): void {
    if (next) this.host.run(s => (s.doc.blocks[index] === old ? { ...s, doc: replaceBlock(s.doc, index, next) } : null));
    else if (this.shown) this.host.redraw(index);
  }

  private dragColumn(e: PointerEvent, index: number, column: number): void {
    const { element, table } = this.table(index)!;
    const widths = (at: PointerEvent): number[] => {
      let by = Math.max((at.clientX - e.clientX) / this.host.scale() / PX, LEAST_WIDTH - table.columns[column]);
      const next = table.columns[column + 1];
      if (next !== undefined) by = Math.min(by, next - LEAST_WIDTH);
      // the edge moves between two columns; the last one changes the width of the table
      return table.columns.map((w, i) => (i === column ? w + by : i === column + 1 ? w - by : w));
    };
    this.follow(e, at => this.showWidths(element, widths(at)), last => this.finish(index, table, last && last.clientX !== e.clientX ? { ...table, columns: widths(last) } : null));
  }

  private heights(element: HTMLTableElement): number[] {
    return [...element.rows].map(row => row.getBoundingClientRect().height / this.host.scale() / PX);
  }

  private dragRow(e: PointerEvent, index: number, row: number): void {
    const { element, table } = this.table(index)!;
    const start = this.heights(element)[row];
    const height = (at: PointerEvent): number => Math.max(start + (at.clientY - e.clientY) / this.host.scale() / PX, LEAST_HEIGHT);
    this.follow(e, at => (element.rows[row].style.height = `${height(at)}pt`), last => {
      const next = last && last.clientY !== e.clientY ? { ...table, rows: table.rows.map((r, i) => (i === row ? { ...r, height: height(last) } : r)) } : null;
      this.finish(index, table, next);
    });
  }

  private resize(e: PointerEvent, index: number): void {
    const { element, table } = this.table(index)!;
    const heights = this.heights(element);
    const [width, height] = [table.columns, heights].map(sizes => sizes.reduce((a, b) => a + b, 0));
    const sized = (at: PointerEvent): Table => {
      const [x, y] = [at.clientX - e.clientX, at.clientY - e.clientY].map(by => by / this.host.scale() / PX);
      const scaled = (size: number, by: number, least: number): number => Math.max(size * by, Math.min(size, least));
      // a hand is never quite level: rows keep to their text until the pointer goes clearly up or down
      const rows = Math.abs(y) < 3 ? table.rows : table.rows.map((r, i) => ({ ...r, height: scaled(heights[i], (height + y) / height, LEAST_HEIGHT) }));
      return { ...table, columns: table.columns.map(w => scaled(w, (width + x) / width, LEAST_WIDTH)), rows };
    };
    this.follow(e, at => {
      const next = sized(at);
      this.showWidths(element, next.columns);
      next.rows.forEach((r, i) => (element.rows[i].style.height = r.height ? `${r.height}pt` : ''));
    }, last => this.finish(index, table, last && (last.clientX !== e.clientX || last.clientY !== e.clientY) ? sized(last) : null));
  }

  private move(e: PointerEvent, index: number): void {
    const { table } = this.table(index)!;
    const blocks = [...this.host.content.children];
    const boxes = blocks.map(b => b.getBoundingClientRect());
    const far = (at: PointerEvent): boolean => Math.hypot(at.clientX - e.clientX, at.clientY - e.clientY) > 4;
    // the boxes were measured at the start, and the pages may scroll meanwhile
    const target = (at: PointerEvent): number => {
      const y = at.clientY - (blocks[0].getBoundingClientRect().top - boxes[0].top);
      const found = boxes.findIndex(box => y < (box.top + box.bottom) / 2);
      return found < 0 ? boxes.length : found;
    };
    this.follow(e, at => {
      this.line.hidden = !far(at);
      if (!far(at)) return;
      const to = target(at);
      const box = blocks[Math.min(to, blocks.length - 1)].getBoundingClientRect();
      this.put(this.line, this.host.content.getBoundingClientRect().left, (to < blocks.length ? box.top : box.bottom) - 2, contentWidth(this.host.current().doc.page) * PX * this.host.scale(), 3);
    }, last => {
      if (!last) return;
      if (far(last)) this.host.run(s => moveTable(s, index, target(last)));
      else this.host.choose(selectCells(this.host.current(), index, { top: 0, left: 0, bottom: table.rows.length - 1, right: table.columns.length - 1 }));
    });
  }

  /** A double click on the edge of a column makes it as wide as its longest line. */
  private fit(e: MouseEvent): void {
    const index = this.over;
    if (index === null || !this.host.isEditable() || !this.table(index)) return;
    const spot = this.spotAt(index, e);
    if (spot?.kind !== 'column') return;
    e.preventDefault();
    const { element, table } = this.table(index)!;
    const edge = this.columnEdges(element, table)[spot.at];
    let widest = 0;
    for (const td of element.querySelectorAll('td')) {
      if (td.colSpan > 1 || Math.abs(td.getBoundingClientRect().right - edge) > 3) continue;
      td.style.whiteSpace = 'pre';
      for (const p of td.children as HTMLCollectionOf<HTMLElement>) {
        const range = p.ownerDocument.createRange();
        range.selectNodeContents(p);
        const marker = parseFloat(p.style.marginLeft) || 0;
        widest = Math.max(widest, range.getBoundingClientRect().width / this.host.scale() / PX + marker);
      }
      td.style.whiteSpace = '';
    }
    if (widest === 0) return;
    // 5.4 points inside each edge of a cell, and a little for rounding
    const width = Math.min(Math.max(widest + 12, LEAST_WIDTH), contentWidth(this.host.current().doc.page));
    this.finish(index, table, { ...table, columns: table.columns.map((w, i) => (i === spot.at ? width : w)) });
  }
}
