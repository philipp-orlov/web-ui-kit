// Copyright (c) 2026 Philipp Orlov

// The document as DOM: one element per block, in order, so that a place in one is a place in the other.

import { sameStyle } from './inline';
import { listMarkers } from './lists';
import { Block, Paragraph, Table, TableCell, WordDocument, effectiveFormat, isImage, styleOf } from './model';
import { leaves } from './position';
import { paragraphCss, textCss } from './css';

/** Marks the line break that only holds an empty last line open; it is no character of the document. */
const FILLER = 'filler';

function applyCss(element: HTMLElement, css: Record<string, string>): void {
  for (const [name, value] of Object.entries(css)) element.style.setProperty(name, value);
}

function filler(dom: Document): HTMLElement {
  const br = dom.createElement('br');
  br.className = FILLER;
  return br;
}

export function renderParagraph(doc: WordDocument, p: Paragraph, dom: Document): HTMLElement {
  const style = styleOf(doc, p);
  const element = dom.createElement(style.outline ? `h${Math.min(style.outline, 6)}` : 'p');
  element.setAttribute('data-p', '');
  applyCss(element, { ...textCss(style.text), ...paragraphCss(effectiveFormat(doc, p)) });
  for (const run of p.content) {
    if (isImage(run)) {
      const img = dom.createElement('img');
      img.src = run.image;
      img.alt = run.alt ?? '';
      img.draggable = false;
      applyCss(img, { width: `${run.width}pt`, height: `${run.height}pt` });
      element.append(img);
      continue;
    }
    const link = run.style?.link;
    const span = dom.createElement(link ? 'a' : 'span');
    if (link) {
      span.setAttribute('href', link);
      span.setAttribute('target', '_blank');
      span.setAttribute('rel', 'noopener noreferrer');
    }
    applyCss(span, textCss(style.text, run.style ?? {}));
    run.text.split('\n').forEach((line, i) => {
      if (i > 0) span.append(dom.createElement('br'));
      if (line) span.append(dom.createTextNode(line));
    });
    element.append(span);
  }
  const last = p.content[p.content.length - 1];
  if (!last || (!isImage(last) && last.text.endsWith('\n'))) element.append(filler(dom));
  return element;
}

function renderCell(doc: WordDocument, table: Table, cell: TableCell, dom: Document): HTMLElement {
  const td = dom.createElement('td');
  if (cell.colSpan) td.colSpan = cell.colSpan;
  if (cell.rowSpan) td.rowSpan = cell.rowSpan;
  if (cell.shading) td.style.setProperty('background-color', cell.shading);
  if (table.border) td.style.setProperty('border', `1px solid ${table.border}`);
  td.append(...cell.blocks.map(p => renderParagraph(doc, p, dom)));
  return td;
}

export function renderBlock(doc: WordDocument, block: Block, dom: Document): HTMLElement {
  if (block.type === 'paragraph') return renderParagraph(doc, block, dom);
  const table = dom.createElement('table');
  table.style.setProperty('width', `${block.columns.reduce((a, b) => a + b, 0)}pt`);
  if (!block.border) table.className = 'plain';
  const columns = dom.createElement('colgroup');
  for (const width of block.columns) {
    const col = dom.createElement('col');
    col.style.setProperty('width', `${width}pt`);
    columns.append(col);
  }
  const head = dom.createElement('thead');
  const body = dom.createElement('tbody');
  let inHead = true;
  for (const row of block.rows) {
    inHead &&= !!row.header;
    const tr = dom.createElement('tr');
    if (row.height) tr.style.setProperty('height', `${row.height}pt`);
    tr.append(...row.cells.map(cell => renderCell(doc, block, cell, dom)));
    (inHead ? head : body).append(tr);
  }
  table.append(columns, ...(head.firstChild ? [head] : []), body);
  return table;
}

/** Typing changes the text of one run: the element stays, and with it the spell checker's marks. False when more than that changed. */
function patchParagraph(element: HTMLElement, old: Paragraph, next: Paragraph): boolean {
  const { content: a, ...restOld } = old;
  const { content: b, ...restNext } = next;
  if (a.length !== b.length || JSON.stringify(restOld) !== JSON.stringify(restNext)) return false;
  const changed: [Text, string][] = [];
  for (let i = 0; i < a.length; i++) {
    const [was, is] = [a[i], b[i]];
    if (was === is) continue;
    if (isImage(was) || isImage(is) || !sameStyle(was.style, is.style) || (was.text + is.text).includes('\n')) return false;
    const node = element.childNodes[i]?.firstChild;
    if (!(node instanceof Text) || node.data !== was.text || node.nextSibling) return false;
    changed.push([node, is.text]);
  }
  for (const [node, text] of changed) {
    let start = 0;
    while (start < node.length && node.data[start] === text[start]) start++;
    let end = 0;
    while (end < Math.min(node.length, text.length) - start && node.data[node.length - 1 - end] === text[text.length - 1 - end]) end++;
    node.replaceData(start, node.length - start - end, text.slice(start, text.length - end));
  }
  return true;
}

/** Same table but for the text of some cells: only those are drawn again. */
function patchTable(doc: WordDocument, element: HTMLTableElement, old: Table, next: Table): boolean {
  if (old.columns !== next.columns || old.border !== next.border || old.rows.length !== next.rows.length) return false;
  if (!old.rows.every((row, r) => row.header === next.rows[r].header && row.height === next.rows[r].height && row.cells.length === next.rows[r].cells.length)) return false;
  next.rows.forEach((row, r) =>
    row.cells.forEach((cell, c) => {
      const was = old.rows[r].cells[c];
      if (was === cell) return;
      const td = element.rows[r].cells[c];
      const sameFrame = was.colSpan === cell.colSpan && was.rowSpan === cell.rowSpan && was.shading === cell.shading && was.blocks.length === cell.blocks.length;
      if (!sameFrame) td.replaceWith(renderCell(doc, next, cell, element.ownerDocument));
      else cell.blocks.forEach((p, i) => patchBlock(doc, td.children[i] as HTMLElement, was.blocks[i], p));
    }),
  );
  return true;
}

/** Brings the element of a block up to date, drawing it anew when it has to. */
export function patchBlock(doc: WordDocument, element: HTMLElement, old: Block, next: Block): void {
  if (old === next) return;
  if (old.type === 'paragraph' && next.type === 'paragraph' && patchParagraph(element, old, next)) return;
  if (old.type === 'table' && next.type === 'table' && patchTable(doc, element as HTMLTableElement, old, next)) return;
  element.replaceWith(renderBlock(doc, next, element.ownerDocument));
}

/** What a paragraph's look takes from its neighbors: the number in its list, and the space above it. Returns the paragraphs' elements in reading order. */
export function decorate(doc: WordDocument, content: HTMLElement): HTMLElement[] {
  const elements = [...content.querySelectorAll<HTMLElement>('[data-p]')];
  const markers = listMarkers(doc);
  let i = 0;
  for (const { paragraph: p } of leaves(doc)) {
    const element = elements[i];
    const marker = markers[i++];
    if (!marker) {
      element.removeAttribute('data-marker');
      continue;
    }
    if (element.getAttribute('data-marker') !== marker) element.setAttribute('data-marker', marker);
    element.style.setProperty('--hang', `${Math.max(-(effectiveFormat(doc, p).indentFirst ?? 0), 0)}pt`);
  }
  spaceBlocks(doc, doc.blocks, content.children);
  return elements;
}

/** Word adds the space after one paragraph to the space before the next, where CSS would take the larger margin. */
function spaceBlocks(doc: WordDocument, blocks: readonly Block[], elements: HTMLCollection): number {
  let below = 0;
  let before: Block | undefined;
  blocks.forEach((block, i) => {
    const element = elements[i] as HTMLElement;
    if (block.type === 'table') {
      element.style.setProperty('margin-top', `${below}pt`);
      below = 0;
      block.rows.forEach((row, r) =>
        row.cells.forEach((cell, c) => {
          const td = (element as HTMLTableElement).rows[r].cells[c];
          td.style.setProperty('padding-bottom', `${spaceBlocks(doc, cell.blocks, td.children)}pt`);
        }),
      );
    } else {
      const format = effectiveFormat(doc, block);
      const alike = before?.type === 'paragraph' && before.style === block.style;
      const kept = alike && effectiveFormat(doc, before as Paragraph).contextualSpacing ? 0 : below;
      element.style.setProperty('margin-top', `${kept + (alike && format.contextualSpacing ? 0 : (format.spaceBefore ?? 0))}pt`);
      below = format.spaceAfter ?? 0;
    }
    before = block;
  });
  return below;
}
