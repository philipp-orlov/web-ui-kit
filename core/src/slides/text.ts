// Copyright (c) 2026 Philipp Orlov

// The text of a shape and the cells of a table as documents of the word processor, and back: its commands and its editor work
// on them as they are.

import { Command, EditorState, selectAll, startState } from '../word/commands';
import { Block, Paragraph, ParagraphStyle, Table, TextRun, WordDocument, isImage, paragraph } from '../word/model';
import { LIST_PRESETS } from '../word/lists';
import { clampSelection } from '../word/position';
import { Deck, INSET, LISTS, Layout, LookOf, NUMBER, SlideElement, StyleName, TextBody, Theme, bodyStyle, colorOf, styleFor } from './model';

/** A style on a slide with this layout; its color may be a Slot. */
export function lookOf(theme: Theme, layout: Layout | undefined, name: StyleName): LookOf {
  const [base, own] = [theme.styles[name], layout?.styles?.[name]];
  return { text: { font: name === 'Title' ? theme.headFont : theme.bodyFont, color: 'text', ...base.text, ...own?.text }, format: { ...base.format, ...own?.format } };
}

type Styles = Record<string, ParagraphStyle>;
const known = new WeakMap<Theme, WeakMap<Layout, Styles>>();

/** The paragraph styles on a slide with this layout. */
export function stylesOf(theme: Theme, layout: Layout): Styles {
  let ofTheme = known.get(theme);
  if (!ofTheme) known.set(theme, (ofTheme = new WeakMap()));
  let styles = ofTheme.get(layout);
  if (!styles) {
    styles = Object.fromEntries((Object.keys(theme.styles) as StyleName[]).map((name): [string, ParagraphStyle] => {
      const { text, format } = lookOf(theme, layout, name);
      return [name, { name, text: { ...text, color: colorOf(theme, text.color!) }, format }];
    }));
    styles['Normal'] = styles['Text'];
    ofTheme.set(layout, styles);
  }
  return styles;
}

export const insetOf = (e: SlideElement): [number, number, number, number] => (e.type === 'shape' && e.text?.inset) || INSET;

/** The text of an element, with one empty paragraph when it has none. Null for a picture and a chart. */
export function textDocument(deck: Deck, layout: Layout, e: SlideElement): WordDocument | null {
  if (e.type === 'image' || e.type === 'chart') return null;
  const text = e.type === 'shape' ? e.text : undefined;
  const [left, , right] = insetOf(e);
  const blocks: Block[] = e.type === 'table' ? [e.table, paragraph([], 'Cell')] : text?.blocks.length ? text.blocks : [emptyParagraph(e)];
  return {
    blocks,
    styles: stylesOf(deck.theme, layout),
    lists: { ...LISTS, ...text?.lists },
    page: { width: e.type === 'table' ? e.width : Math.max(e.width - left - right, 1), height: e.height, marginTop: 0, marginRight: 0, marginBottom: 0, marginLeft: 0 },
  };
}

const emptyParagraph = (e: SlideElement): Paragraph => paragraph([], styleFor(e), styleFor(e) === 'Body' ? { list: { id: 'bullet', level: 0 } } : {});

/** The document's text in the element. A table without cells is no element any more: null. */
export function withText(e: SlideElement, doc: WordDocument): SlideElement | null {
  if (e.type === 'table') {
    const [table] = doc.blocks;
    if (table?.type !== 'table') return null;
    return table === e.table ? e : { ...e, table, width: table.columns.reduce((a, b) => a + b, 0) };
  }
  if (e.type !== 'shape' || doc.blocks === e.text?.blocks) return e;
  const blocks = doc.blocks.filter(b => b.type === 'paragraph');
  const used = new Set(blocks.map(b => b.list?.id));
  const lists = Object.fromEntries(Object.entries(doc.lists).filter(([id, levels]) => used.has(id) && levels !== LISTS[id]));
  const { lists: _, ...text } = e.text ?? ({ valign: 'middle' } as TextBody);
  return { ...e, text: { ...text, blocks, ...(Object.keys(lists).length && { lists }) } };
}

/** Brings text that a command or the clipboard made back to what a slide has: its styles, and no pictures or tables between the lines. */
export function tidyText(e: SlideElement, state: EditorState): EditorState {
  const style = styleFor(e);
  // the lists of the word processor are made for paper: here they stand closer to the edge
  const { doc } = state;
  const bullets = new Set(Object.keys(doc.lists).filter(id => doc.lists[id] === LIST_PRESETS.bullet));
  const lists = Object.fromEntries(Object.entries(doc.lists).filter(([id]) => !bullets.has(id)).map(([id, levels]) => [id, Object.values(LIST_PRESETS).includes(levels) ? levels.map((l, i) => ({ ...l, indent: LISTS['bullet'][i].indent })) : levels]));
  const restyle = (p: Paragraph, name: StyleName): Paragraph => {
    const content = p.content.some(isImage) ? p.content.filter((r): r is TextRun => !isImage(r)) : p.content;
    const is = style === 'Body' && p.list ? bodyStyle(p.list.level) : name;
    const own = p.list && (bullets.has(p.list.id) ? { ...p.list, id: 'bullet' } : p.list);
    if (p.style === is && content === p.content && !p.pageBreakBefore && own === p.list) return p;
    const { pageBreakBefore: _, ...rest } = p;
    return { ...rest, style: is, content, ...(own && { list: own }) };
  };
  let blocks: Block[];
  if (e.type === 'table') {
    // new cells look like those beside them
    const before = new Set(e.table.rows.flatMap(row => row.cells.map(cell => cell.blocks)));
    const grown = (t: Table): boolean => t.rows.length > e.table.rows.length || t.columns.length > e.table.columns.length;
    const shadingOf = ({ rows }: Table, r: number, c: number): string | undefined =>
      (rows[r].cells.some(cell => before.has(cell.blocks)) ? (rows[r].cells[c - 1] ?? rows[r].cells[c + 1]) : (rows[r - 1]?.header ? rows[r + 1] : rows[r - 1])?.cells[c])?.shading;
    blocks = doc.blocks.map(b => (b.type !== 'table' ? b : {
      ...b,
      rows: b.rows.map((row, r) => ({ ...row, cells: row.cells.map((cell, c) => {
        const shading = grown(b) && !before.has(cell.blocks) ? shadingOf(b, r, c) : undefined;
        return { ...cell, ...(shading && { shading }), blocks: cell.blocks.map(p => restyle(p, row.header ? 'CellHead' : 'Cell')) };
      }) })),
    }));
    // nothing stands beside the table
    if (blocks[0]?.type === 'table' && blocks.length > 2) blocks = [blocks[0], paragraph([], 'Cell')];
  } else blocks = doc.blocks.flatMap(b => (b.type === 'table' ? b.rows.flatMap(r => r.cells.flatMap(c => c.blocks)) : [b])).map(p => restyle(p, style));
  if (JSON.stringify(blocks) === JSON.stringify(doc.blocks) && Object.keys(lists).every(id => lists[id] === doc.lists[id])) return state;
  const next = { ...doc, blocks, lists };
  return { ...state, doc: next, selection: clampSelection(next, state.selection) };
}

/** Runs a command of the word processor on all the text of an element. */
export function editText(deck: Deck, layout: Layout, e: SlideElement, command: Command): SlideElement | null {
  const doc = textDocument(deck, layout, e);
  if (!doc) return e;
  // all but the paragraph that stands after a table
  const all = selectAll(startState(e.type === 'table' ? { ...doc, blocks: [doc.blocks[0]] } : doc));
  const next = command({ ...all, doc });
  if (!next) return e;
  return withText(e, tidyText(e, next).doc);
}

/** The text with the number of the slide in its place. */
export function withNumber(doc: WordDocument, slide: number): WordDocument {
  const fill = (p: Paragraph): Paragraph =>
    p.content.some(r => !isImage(r) && r.text.includes(NUMBER)) ? { ...p, content: p.content.map(r => (isImage(r) ? r : { ...r, text: r.text.replaceAll(NUMBER, String(slide)) })) } : p;
  return { ...doc, blocks: doc.blocks.map(b => (b.type === 'paragraph' ? fill(b) : b)) };
}
