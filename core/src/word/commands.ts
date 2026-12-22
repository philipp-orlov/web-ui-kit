// Copyright (c) 2026 Philipp Orlov

// Every edit as a function from one state of the editor to the next, with no DOM: a command returns null when it does not apply.

import { OBJECT, compact, cut, imageAt, inlineLength, plainText, styleBefore, withContent } from './inline';
import { LIST_PRESETS, ListPreset, newListId, presetOf } from './lists';
import { Banner, Block, ImageRun, Inline, ListLevel, PageSetup, Paragraph, ParagraphFormat, Table, TextStyle, WordDocument, contentWidth, effectiveFormat, isImage, normalizeBlocks, paragraph, styleOf } from './model';
import { Leaf, Path, Point, Selection, caret, comparePoints, endOf, isCollapsed, leaves, leavesBetween, ordered, paragraphAt, replaceBlock, replaceParagraph, replaceSiblings, samePath, shifted, siblings } from './position';
import { CellRect, TableGrid, createTable, deleteColumns, deleteRows, evenColumns, fromGrid, insertColumn, insertRow, mergeCells, rectAround, sliceTable, splitCells, tableGrid } from './table';

export interface EditorState {
  doc: WordDocument;
  selection: Selection;
  /** The style the next typed text takes, chosen with nothing selected. */
  pending?: TextStyle;
}

export type Command = (state: EditorState) => EditorState | null;

/** A piece of a document: what is copied and pasted. */
export interface Fragment {
  blocks: Block[];
  lists: Record<string, ListLevel[]>;
}

export const startState = (doc: WordDocument): EditorState => ({ doc, selection: caret(leaves(doc).next().value!.path, 0) });

const at = (doc: WordDocument, path: Path, offset: number, pending?: TextStyle): EditorState => ({ doc, selection: caret(path, offset), pending });
const isEmpty = (p: Paragraph): boolean => inlineLength(p.content) === 0;

// ---- what is selected ----

/** A selection from one cell of a table to another means whole cells, those of the rectangle between them. */
export function cellSelection(state: EditorState): TablePlace | undefined {
  const { anchor, focus } = state.selection;
  return samePath(anchor.path.slice(0, 3), focus.path.slice(0, 3)) ? undefined : tableAt(state);
}

function cellLeaves({ index, table, matrix, cells, rect }: TablePlace): Leaf[] {
  const chosen = new Set(matrix.slice(rect.top, rect.bottom + 1).flatMap(line => line.slice(rect.left, rect.right + 1)));
  return table.rows.flatMap((row, r) => row.cells.flatMap((cell, c) => (chosen.has(cells[r][c]) ? cell.blocks.map((p, i) => ({ path: [index, r, c, i], paragraph: p })) : [])));
}

/** The selected paragraphs. One that the selection only reaches the start of is not meant (a triple click ends there). */
export function selectedLeaves(state: EditorState): Leaf[] {
  const { doc, selection } = state;
  const place = cellSelection(state);
  if (place) return cellLeaves(place);
  const [from, to] = ordered(selection);
  const found = leavesBetween(doc, from.path, to.path);
  return found.length > 1 && to.offset === 0 ? found.slice(0, -1) : found;
}

/** The selected part of each paragraph, as offsets. */
function selectedParts(state: EditorState): (Leaf & { from: number; to: number })[] {
  const { doc, selection } = state;
  const place = cellSelection(state);
  if (place) return cellLeaves(place).map(leaf => ({ ...leaf, from: 0, to: inlineLength(leaf.paragraph.content) }));
  const [from, to] = ordered(selection);
  return leavesBetween(doc, from.path, to.path).map(leaf => ({
    ...leaf,
    from: samePath(leaf.path, from.path) ? from.offset : 0,
    to: samePath(leaf.path, to.path) ? to.offset : inlineLength(leaf.paragraph.content),
  }));
}

export function selectAll(state: EditorState): EditorState {
  const all = [...leaves(state.doc)];
  return { doc: state.doc, selection: { anchor: { path: all[0].path, offset: 0 }, focus: endOf(state.doc, all[all.length - 1].path) } };
}

/** The style that text typed now takes, without what the paragraph's style gives. */
export function typingStyle(state: EditorState): TextStyle | undefined {
  if (state.pending) return compact(state.pending);
  const [from, to] = ordered(state.selection);
  // typing over a selection continues its first character
  const offset = comparePoints(from, to) < 0 && samePath(from.path, to.path) ? from.offset + 1 : from.offset;
  return styleBefore(paragraphAt(state.doc, from.path).content, offset);
}

function common<T extends object>(items: T[]): T {
  const [first, ...rest] = items;
  return Object.fromEntries(Object.entries(first ?? {}).filter(([k, v]) => v !== undefined && rest.every(o => (o as Record<string, unknown>)[k] === v))) as T;
}

export interface SelectionInfo {
  /** What all the selected text has in common, its paragraph styles included. */
  text: TextStyle;
  format: ParagraphFormat;
  /** The paragraph style, if there is only one. */
  style?: string;
  list?: ListPreset | 'other';
  /** The table around the selection and the cells it touches. */
  table?: { index: number; table: Table; rect: CellRect; merged: boolean; shading?: string };
  /** The picture, when it alone is selected. */
  image?: ImageRun;
}

export function selectionInfo(state: EditorState): SelectionInfo {
  const { doc } = state;
  const parts = selectedParts(state);
  const paragraphs = selectedLeaves(state).map(l => l.paragraph);
  const runs = parts.flatMap(({ paragraph: p, from, to }) => cut(p.content, from, to).flatMap(r => (isImage(r) ? [] : [{ ...styleOf(doc, p).text, ...r.style }])));
  const texts = runs.length > 0 ? runs : [{ ...styleOf(doc, parts[0].paragraph).text, ...typingStyle(state) }];
  const styles = new Set(paragraphs.map(p => p.style));
  const lists = new Set(paragraphs.map(p => (p.list && doc.lists[p.list.id] ? (presetOf(doc.lists[p.list.id]) ?? 'other') : undefined)));
  const place = tableAt(state);
  const touched = place && new Set(place.matrix.slice(place.rect.top, place.rect.bottom + 1).flatMap(l => l.slice(place.rect.left, place.rect.right + 1)));
  return {
    text: common(texts),
    format: common(paragraphs.map(p => effectiveFormat(doc, p))),
    style: styles.size === 1 ? paragraphs[0].style : undefined,
    list: lists.size === 1 ? [...lists][0] : undefined,
    table: place && {
      index: place.index,
      table: place.table,
      rect: place.rect,
      merged: place.table.rows.some((row, r) => row.cells.some((cell, c) => touched!.has(place.cells[r][c]) && (cell.colSpan ?? 1) * (cell.rowSpan ?? 1) > 1)),
      shading: common([...touched!].map(({ shading }) => ({ shading }))).shading,
    },
    image: parts.length === 1 && parts[0].to - parts[0].from === 1 ? imageAt(parts[0].paragraph.content, parts[0].from) : undefined,
  };
}

/** A copy of what is selected. */
export function selectedFragment(state: EditorState): Fragment {
  const { doc, selection } = state;
  const [from, to] = ordered(selection);
  const place = tableAt(state);
  let blocks: Block[];
  if (place && !samePath(from.path.slice(0, 3), to.path.slice(0, 3))) blocks = [sliceTable(place.table, place.rect)];
  else if (from.path.length === to.path.length) {
    const last = to.path[to.path.length - 1];
    const first = from.path[from.path.length - 1];
    blocks = siblings(doc, from.path).slice(first, last + 1).map((b, i) =>
      b.type === 'table' ? b : withContent(b, cut(b.content, i === 0 ? from.offset : 0, first + i === last ? to.offset : Infinity)),
    );
  } else blocks = doc.blocks.slice(from.path[0], to.path[0] + 1);
  const used = new Set(blocks.flatMap(b => (b.type === 'table' ? b.rows.flatMap(r => r.cells.flatMap(c => c.blocks)) : [b])).map(p => p.list?.id));
  return { blocks, lists: Object.fromEntries(Object.entries(doc.lists).filter(([id]) => used.has(id))) };
}

// ---- text ----

export function deleteRange(state: EditorState): EditorState {
  if (isCollapsed(state.selection)) return state;
  const { doc } = state;
  const [from, to] = ordered(state.selection);
  const all = [...leaves(doc)];
  if (all.length > 1 && samePath(from.path, all[0].path) && from.offset === 0 && comparePoints(to, endOf(doc, all[all.length - 1].path)) === 0) {
    return at({ ...doc, blocks: [paragraph()] }, [0], 0);
  }
  const place = cellSelection(state);
  if (place) {
    const { index, table, matrix, rect } = place;
    for (const line of matrix.slice(rect.top, rect.bottom + 1)) for (const cell of line.slice(rect.left, rect.right + 1)) cell.blocks = [{ ...cell.blocks[0], content: [] }];
    return putTable(state, index, fromGrid(table, matrix), rect.top, rect.left);
  }
  const first = paragraphAt(doc, from.path);
  const last = paragraphAt(doc, to.path);
  const tail = cut(last.content, to.offset);
  if (from.path.length === to.path.length && samePath(from.path.slice(0, -1), to.path.slice(0, -1))) {
    const beside = siblings(doc, from.path);
    const i = from.path[from.path.length - 1];
    const j = to.path[to.path.length - 1];
    // when the first paragraph goes as a whole, what is left is the last one
    const base = i !== j && from.offset === 0 && tail.length > 0 ? last : first;
    const joined = withContent(base, [...cut(first.content, 0, from.offset), ...tail]);
    return at(replaceSiblings(doc, from.path, [...beside.slice(0, i), joined, ...beside.slice(j + 1)]), from.path, from.offset);
  }
  // across the edge of a table or of its cells: the cells stay, their text goes
  let next = doc;
  for (const part of selectedParts(state)) {
    next = replaceParagraph(next, part.path, withContent(part.paragraph, [...cut(part.paragraph.content, 0, part.from), ...cut(part.paragraph.content, part.to)]));
  }
  if (to.path[0] - from.path[0] > 1) next = { ...next, blocks: normalizeBlocks(next.blocks.filter((_, i) => i <= from.path[0] || i >= to.path[0])) };
  return at(next, from.path, from.offset);
}

export function insertInline(state: EditorState, content: Inline[]): EditorState {
  const { doc, selection } = deleteRange(state);
  const { path, offset } = selection.focus;
  const p = paragraphAt(doc, path);
  return at(replaceParagraph(doc, path, withContent(p, [...cut(p.content, 0, offset), ...content, ...cut(p.content, offset)])), path, offset + inlineLength(content));
}

export function insertText(state: EditorState, value: string): EditorState {
  const style = typingStyle(state);
  return insertInline(state, [style ? { text: value, style } : { text: value }]);
}

/** Enter. */
export function splitParagraph(state: EditorState): EditorState {
  const pending = typingStyle(state);
  const { doc, selection } = deleteRange(state);
  const { path, offset } = selection.focus;
  const p = paragraphAt(doc, path);
  if (p.list && isEmpty(p)) return { ...indent({ doc, selection }, -1), pending };
  if (path.length === 4 && path.every(i => i === 0) && offset === 0) {
    // the only way to get above a table that starts the document
    return at({ ...doc, blocks: [paragraph(), ...doc.blocks] }, [0], 0);
  }
  const atEnd = offset === inlineLength(p.content);
  const style = atEnd ? (styleOf(doc, p).next ?? p.style) : p.style;
  const { pageBreakBefore: _, ...rest } = p;
  const second = withContent({ ...rest, style, format: style === p.style ? compact({ ...p.format, borderBottom: undefined }) : undefined }, cut(p.content, offset));
  const i = path[path.length - 1];
  const beside = siblings(doc, path);
  const next = replaceSiblings(doc, path, [...beside.slice(0, i), withContent(p, cut(p.content, 0, offset)), second, ...beside.slice(i + 1)]);
  return at(next, shifted(path, 1), 0, atEnd && style === p.style ? pending : undefined);
}

const lastCharacter = (value: string): number => [...new Intl.Segmenter().segment(value)].pop()?.segment.length ?? 0;
const firstCharacter = (value: string): number => new Intl.Segmenter().segment(value)[Symbol.iterator]().next().value?.segment.length ?? 0;

/** Backspace, and Cut. At the start of a paragraph it first takes away its list, indent or page break, then joins it to the one before. */
export function deleteBackward(state: EditorState): EditorState | null {
  const place = cellSelection(state);
  if (place) {
    // whole rows and columns go, other cells are emptied
    const { rect, table } = place;
    const allRows = rect.top === 0 && rect.bottom === table.rows.length - 1;
    const allColumns = rect.left === 0 && rect.right === table.columns.length - 1;
    return allColumns ? editTable(state, 'deleteRows') : allRows ? editTable(state, 'deleteColumns') : deleteRange(state);
  }
  if (!isCollapsed(state.selection)) return deleteRange(state);
  const { doc, selection } = state;
  const { path, offset } = selection.focus;
  const p = paragraphAt(doc, path);
  if (offset > 0) {
    const length = lastCharacter(plainText(p.content).slice(0, offset));
    return deleteRange({ doc, selection: { anchor: { path, offset: offset - length }, focus: { path, offset } } });
  }
  if (p.list) return removeList(state);
  if (p.pageBreakBefore) return at(replaceParagraph(doc, path, { ...p, pageBreakBefore: undefined }), path, 0);
  if (p.format?.indentLeft || p.format?.indentFirst) {
    return at(replaceParagraph(doc, path, { ...p, format: compact({ ...p.format, indentLeft: undefined, indentFirst: undefined }) }), path, 0);
  }
  const before = siblings(doc, path)[path[path.length - 1] - 1];
  if (!before) return null;
  if (before.type === 'table') {
    const inside = [...leaves(doc)].filter(l => l.path[0] === path[0] - 1).pop()!.path;
    return { doc, selection: { anchor: endOf(doc, inside), focus: endOf(doc, inside) } };
  }
  return deleteRange({ doc, selection: { anchor: endOf(doc, shifted(path, -1)), focus: { path, offset: 0 } } });
}

/** The Delete key. */
export function deleteForward(state: EditorState): EditorState | null {
  if (!isCollapsed(state.selection)) return deleteRange(state);
  const { doc, selection } = state;
  const { path, offset } = selection.focus;
  const rest = plainText(paragraphAt(doc, path).content).slice(offset);
  if (rest) return deleteRange({ doc, selection: { anchor: { path, offset }, focus: { path, offset: offset + firstCharacter(rest) } } });
  if (siblings(doc, path)[path[path.length - 1] + 1]?.type !== 'paragraph') return null;
  return deleteRange({ doc, selection: { anchor: { path, offset }, focus: { path: shifted(path, 1), offset: 0 } } });
}

/** Paste: the first and the last pasted paragraph join the text around the caret. */
export function insertFragment(state: EditorState, fragment: Fragment): EditorState {
  if (fragment.blocks.length === 0) return deleteRange(state);
  const start = deleteRange(state);
  const { path, offset } = start.selection.focus;
  const lists = { ...start.doc.lists };
  const ids = new Map<string, string>();
  for (const [id, list] of Object.entries(fragment.lists)) {
    ids.set(id, newListId(lists));
    lists[ids.get(id)!] = list;
  }
  const doc = { ...start.doc, lists };
  const adopt = (p: Paragraph): Paragraph => {
    const { list, ...rest } = p;
    const id = list && ids.get(list.id);
    return { ...rest, style: doc.styles[p.style] ? p.style : 'Normal', ...(id && { list: { id, level: list.level } }) };
  };
  const out = fragment.blocks.flatMap((b): Block[] => {
    if (b.type === 'paragraph') return [adopt(b)];
    const table = { ...b, rows: b.rows.map(r => ({ ...r, cells: r.cells.map(c => ({ ...c, blocks: c.blocks.map(adopt) })) })) };
    // a table inside a table is not kept: its text is
    return path.length === 1 ? [table] : table.rows.flatMap(r => r.cells.flatMap(c => c.blocks));
  });
  const p = paragraphAt(doc, path);
  const [only] = out;
  if (out.length === 1 && only.type === 'paragraph' && !(isEmpty(p) && (only.style !== 'Normal' || only.list))) return insertInline({ ...start, doc }, only.content);

  const head = cut(p.content, 0, offset);
  const tail = cut(p.content, offset);
  if (head.length > 0) {
    if (only.type === 'paragraph') out[0] = withContent(p, [...head, ...only.content]);
    else out.unshift(withContent(p, head));
  } else if (p.pageBreakBefore && only.type === 'paragraph') out[0] = { ...only, pageBreakBefore: true };
  const last = out[out.length - 1];
  let end = 0;
  if (last.type === 'paragraph') {
    end = inlineLength(last.content);
    out[out.length - 1] = withContent(last, [...last.content, ...tail]);
  } else out.push(withContent({ ...p, pageBreakBefore: undefined }, tail));
  const blocks = path.length === 1 ? normalizeBlocks(out) : out;
  const beside = siblings(doc, path);
  const i = path[path.length - 1];
  return at(replaceSiblings(doc, path, [...beside.slice(0, i), ...blocks, ...beside.slice(i + 1)]), shifted(path, blocks.length - 1), end);
}

/** Drags the selected text to another place. */
export function moveSelection(state: EditorState, to: Point): EditorState | null {
  const [from, end] = ordered(state.selection);
  if (comparePoints(to, from) >= 0 && comparePoints(to, end) <= 0) return null;
  const fragment = selectedFragment(state);
  if (comparePoints(to, end) > 0) return deleteRange({ ...insertFragment({ doc: state.doc, selection: { anchor: to, focus: to } }, fragment), selection: state.selection });
  return insertFragment({ ...deleteRange(state), selection: { anchor: to, focus: to } }, fragment);
}

// ---- how text looks ----

export function applyTextStyle(state: EditorState, patch: TextStyle): EditorState {
  const { doc, selection } = state;
  const restyle = (p: Paragraph, style: TextStyle | undefined): TextStyle | undefined => {
    const own = styleOf(doc, p).text;
    const next = { ...style, ...patch };
    // what the paragraph's style gives anyway is not said again
    for (const key of Object.keys(patch) as (keyof TextStyle)[]) if ((next[key] || undefined) === own[key]) delete next[key];
    return compact(next);
  };
  if (isCollapsed(selection)) return { ...state, pending: restyle(paragraphAt(doc, selection.focus.path), typingStyle(state)) ?? {} };
  let next = doc;
  for (const { path, paragraph: p, from, to } of selectedParts(state)) {
    const middle = cut(p.content, from, to).map(run => {
      if (isImage(run)) return run;
      const style = restyle(p, run.style);
      return style ? { text: run.text, style } : { text: run.text };
    });
    next = replaceParagraph(next, path, withContent(p, [...cut(p.content, 0, from), ...middle, ...cut(p.content, to)]));
  }
  return { doc: next, selection };
}

/** On, unless all of the selection has it. */
export function toggleText(state: EditorState, key: 'bold' | 'italic' | 'underline' | 'strike'): EditorState {
  return applyTextStyle(state, { [key]: !selectionInfo(state).text[key] });
}

export function clearFormatting(state: EditorState): EditorState {
  const plain = applyTextStyle(state, { bold: undefined, italic: undefined, underline: undefined, strike: undefined, script: undefined, caps: undefined, color: undefined, highlight: undefined, font: undefined, size: undefined });
  return isCollapsed(state.selection) ? { ...plain, pending: {} } : plain;
}

/** The link around the caret, or the selection as it is. One that holds no character (only the end of a paragraph) is a caret. */
export function linkSelection(state: EditorState): Selection {
  if (selectedParts(state).some(part => part.from < part.to)) return state.selection;
  const [{ path, offset }] = ordered(state.selection);
  let from = 0;
  for (const run of paragraphAt(state.doc, path).content) {
    const to = from + (isImage(run) ? 1 : run.text.length);
    if (!isImage(run) && run.style?.link && offset >= from && offset <= to) return { anchor: { path, offset: from }, focus: { path, offset: to } };
    from = to;
  }
  return caret(path, offset);
}

/** Links the selection, or puts `label` there as a link when nothing is selected. Null takes the link away. */
export function setLink(state: EditorState, link: string | null, label = link ?? ''): EditorState {
  const selection = linkSelection(state);
  if (link && isCollapsed(selection)) return insertInline({ ...state, selection }, [{ text: label, style: { ...typingStyle(state), link } }]);
  return applyTextStyle({ doc: state.doc, selection }, { link: link ?? undefined });
}

export function updateImage(state: EditorState, patch: Partial<ImageRun>): EditorState | null {
  const [from] = ordered(state.selection);
  const p = paragraphAt(state.doc, from.path);
  const image = selectionInfo(state).image;
  if (!image) return null;
  const content = [...cut(p.content, 0, from.offset), { ...image, ...patch }, ...cut(p.content, from.offset + 1)];
  return { doc: replaceParagraph(state.doc, from.path, withContent(p, content)), selection: state.selection };
}

/** Pictures wider than the page are made to fit. */
export function insertImage(state: EditorState, image: ImageRun): EditorState {
  const fit = Math.min(1, contentWidth(state.doc.page) / image.width);
  return insertInline(state, [{ ...image, width: image.width * fit, height: image.height * fit }]);
}

// ---- paragraphs ----

export function updateParagraphs(state: EditorState, change: (p: Paragraph) => Paragraph): EditorState {
  let { doc } = state;
  for (const { path, paragraph: p } of selectedLeaves(state)) doc = replaceParagraph(doc, path, change(p));
  return { ...state, doc };
}

export function applyFormat(state: EditorState, patch: ParagraphFormat): EditorState {
  return updateParagraphs(state, p => {
    const inherited = effectiveFormat(state.doc, { ...p, format: undefined });
    const format = { ...p.format, ...patch };
    for (const key of Object.keys(patch) as (keyof ParagraphFormat)[]) if ((format[key] || undefined) === (inherited[key] || undefined)) delete format[key];
    return { ...p, format: compact(format) };
  });
}

export const setStyle = (state: EditorState, style: string): EditorState => updateParagraphs(state, p => ({ ...p, style, format: undefined }));

/** Deeper or less deep: the level of a list item, the left indent of another paragraph. */
export function indent(state: EditorState, by: 1 | -1): EditorState {
  return updateParagraphs(state, p => {
    if (!p.list) {
      const left = Math.max((effectiveFormat(state.doc, p).indentLeft ?? 0) + 36 * by, 0);
      return { ...p, format: { ...p.format, indentLeft: left } };
    }
    const level = p.list.level + by;
    if (level < 0) return withoutList(p);
    return { ...p, list: { ...p.list, level: Math.min(level, state.doc.lists[p.list.id].length - 1) } };
  });
}

function withoutList(p: Paragraph): Paragraph {
  const { list: _, ...rest } = p;
  return { ...rest, style: p.style === 'ListParagraph' ? 'Normal' : p.style };
}

export const removeList = (state: EditorState): EditorState => updateParagraphs(state, withoutList);

/** Makes the paragraphs a list of this kind, going on with one that stands next to them; or no list, if they all are one already. */
export function toggleList(state: EditorState, preset: ListPreset): EditorState {
  if (selectionInfo(state).list === preset) return removeList(state);
  const { doc } = state;
  const selected = selectedLeaves(state);
  const beside = siblings(doc, selected[0].path);
  const first = selected[0].path[selected[0].path.length - 1];
  const neighbor = [beside[first - 1], beside[first + selected.length]]
    .map(b => (b?.type === 'paragraph' ? b.list?.id : undefined))
    .find(id => id !== undefined && doc.lists[id] && presetOf(doc.lists[id]) === preset);
  const id = neighbor ?? newListId(doc.lists);
  const lists = neighbor ? doc.lists : { ...doc.lists, [id]: LIST_PRESETS[preset] };
  return updateParagraphs({ ...state, doc: { ...doc, lists } }, p => ({
    ...p,
    style: p.style === 'Normal' ? 'ListParagraph' : p.style,
    list: { id, level: p.list?.level ?? 0 },
  }));
}

/** Counts from the first number again, from this item on. */
export function restartNumbering(state: EditorState): EditorState | null {
  const [{ path, paragraph: p }] = selectedLeaves(state);
  if (!p.list) return null;
  const old = p.list.id;
  const id = newListId(state.doc.lists);
  let doc: WordDocument = { ...state.doc, lists: { ...state.doc.lists, [id]: state.doc.lists[old] } };
  let reached = false;
  for (const leaf of leaves(state.doc)) {
    reached ||= samePath(leaf.path, path);
    if (reached && leaf.paragraph.list?.id === old) doc = replaceParagraph(doc, leaf.path, { ...leaf.paragraph, list: { ...leaf.paragraph.list, id } });
  }
  return { ...state, doc };
}

const AUTO_LISTS: Record<string, ListPreset> = { '* ': 'bullet', '- ': 'bullet', '1. ': 'number', '1) ': 'parenthesis' };

/** After a space: "* " or "1. " at the start of a paragraph becomes a list. */
export function autoList(state: EditorState): EditorState | null {
  const { path, offset } = state.selection.focus;
  const p = paragraphAt(state.doc, path);
  const preset = AUTO_LISTS[plainText(p.content).slice(0, offset)];
  if (!preset || p.list || p.style !== 'Normal') return null;
  return toggleList(deleteRange({ doc: state.doc, selection: { anchor: { path, offset: 0 }, focus: { path, offset } } }), preset);
}

export function insertPageBreak(state: EditorState): EditorState | null {
  if (state.selection.focus.path.length > 1 || state.selection.anchor.path.length > 1) return null;
  const start = deleteRange(state);
  const { offset } = start.selection.focus;
  const split = offset === 0 ? start : splitParagraph(start);
  const { path } = split.selection.focus;
  return at(replaceParagraph(split.doc, path, { ...paragraphAt(split.doc, path), pageBreakBefore: true }), path, 0);
}

/** A line across the page. */
export function insertRule(state: EditorState): EditorState {
  const start = deleteRange(state);
  const rule = paragraph([], 'Normal', { format: { borderBottom: true } });
  return insertFragment(start, { blocks: [...(start.selection.focus.offset > 0 ? [paragraph()] : []), rule, paragraph()], lists: {} });
}

// ---- tables ----

interface TablePlace extends TableGrid {
  /** Of the table among the blocks. */
  index: number;
  table: Table;
  /** The cells that the selection touches. */
  rect: CellRect;
}

/** The table that holds both ends of the selection. */
export function tableAt({ doc, selection }: EditorState): TablePlace | undefined {
  const { anchor, focus } = selection;
  const table = doc.blocks[anchor.path[0]];
  if (table.type !== 'table' || anchor.path[0] !== focus.path[0]) return undefined;
  const { matrix, cells } = tableGrid(table);
  const rect = rectAround(matrix, [anchor, focus].map(p => cells[p.path[1]][p.path[2]]));
  return { index: anchor.path[0], table, matrix, cells, rect };
}

/** The caret in the cell at a row and a column of the grid. */
function caretInCell(doc: WordDocument, index: number, row: number, column: number): EditorState {
  const table = doc.blocks[index] as Table;
  const { matrix, cells } = tableGrid(table);
  const cell = matrix[Math.min(row, matrix.length - 1)][Math.min(column, table.columns.length - 1)];
  const r = cells.findIndex(line => line.includes(cell));
  return at(doc, [index, r, cells[r].indexOf(cell), 0], 0);
}

/** Puts another table in the place of the one at `index`, with the caret in the cell at a row and a column. */
export const putTable = (state: EditorState, index: number, table: Table, row = 0, column = 0): EditorState => caretInCell(replaceBlock(state.doc, index, table), index, row, column);

/** Selects the cells from one row and column of the grid to another. */
export function selectCells(state: EditorState, index: number, { top, left, bottom, right }: CellRect): EditorState {
  const first = caretInCell(state.doc, index, top, left).selection.anchor;
  const last = caretInCell(state.doc, index, bottom, right).selection.anchor;
  return { doc: state.doc, selection: { anchor: first, focus: endOf(state.doc, shifted(last.path, siblings(state.doc, last.path).length - 1)) } };
}

/** Takes the table at `index` out and puts it before the block at `to`. */
export function moveTable(state: EditorState, index: number, to: number): EditorState | null {
  const { blocks } = state.doc;
  const table = blocks[index];
  if (table.type !== 'table' || to === index || to === index + 1) return null;
  const moved = normalizeBlocks([...blocks.slice(0, to).filter(b => b !== table), table, ...blocks.slice(to).filter(b => b !== table)]);
  return caretInCell({ ...state.doc, blocks: moved }, moved.indexOf(table), 0, 0);
}

export function insertTable(state: EditorState, rows: number, columns: number): EditorState | null {
  if (state.selection.focus.path.length > 1 || state.selection.anchor.path.length > 1) return null;
  const next = insertFragment(state, { blocks: [createTable(rows, columns, contentWidth(state.doc.page))], lists: {} });
  return at(next.doc, [next.selection.focus.path[0] - 1, 0, 0, 0], 0);
}

export type TableEdit = 'rowAbove' | 'rowBelow' | 'columnLeft' | 'columnRight' | 'deleteRows' | 'deleteColumns' | 'deleteTable' | 'merge' | 'split' | 'evenColumns' | 'headerRow';

export function editTable(state: EditorState, edit: TableEdit): EditorState | null {
  const place = tableAt(state);
  if (!place) return null;
  const { index, table, rect } = place;
  const put = (next: Table | null, row = rect.top, column = rect.left): EditorState =>
    next
      ? caretInCell(replaceBlock(state.doc, index, next), index, row, column)
      : at({ ...state.doc, blocks: state.doc.blocks.filter((_, i) => i !== index) }, [index], 0); // a paragraph follows every table
  switch (edit) {
    case 'rowAbove':
      return put(insertRow(table, rect.top));
    case 'rowBelow':
      return put(insertRow(table, rect.bottom + 1), rect.bottom + 1);
    case 'columnLeft':
      return put(insertColumn(table, rect.left));
    case 'columnRight':
      return put(insertColumn(table, rect.right + 1), rect.top, rect.right + 1);
    case 'deleteRows':
      return put(deleteRows(table, rect.top, rect.bottom));
    case 'deleteColumns':
      return put(deleteColumns(table, rect.left, rect.right));
    case 'deleteTable':
      return put(null);
    case 'merge':
      return put(mergeCells(table, rect));
    case 'split':
      return put(splitCells(table, rect));
    case 'evenColumns':
      return { ...state, doc: replaceBlock(state.doc, index, evenColumns(table, rect)) };
    case 'headerRow': {
      const header = !table.rows[0].header;
      return { ...state, doc: replaceBlock(state.doc, index, { ...table, rows: table.rows.map((row, r) => (r === 0 ? { ...row, header } : row)) }) };
    }
  }
}

/** Sets the width of the selected columns, or the least height of the selected rows (0: as high as their text). */
export function sizeCells(state: EditorState, { width, height }: { width?: number; height?: number }): EditorState | null {
  const place = tableAt(state);
  if (!place) return null;
  const { index, table, rect } = place;
  const columns = table.columns.map((w, c) => (width && c >= rect.left && c <= rect.right ? width : w));
  const rows = table.rows.map((row, r) => (height !== undefined && r >= rect.top && r <= rect.bottom ? { ...row, height: height || undefined } : row));
  return { ...state, doc: replaceBlock(state.doc, index, { ...table, columns, rows }) };
}

export function shadeCells(state: EditorState, shading: string | undefined): EditorState | null {
  const place = tableAt(state);
  if (!place) return null;
  const { index, table, matrix, rect } = place;
  for (const line of matrix.slice(rect.top, rect.bottom + 1)) for (const cell of line.slice(rect.left, rect.right + 1)) cell.shading = shading;
  return { ...state, doc: replaceBlock(state.doc, index, fromGrid(table, matrix)) };
}

export function setTableBorder(state: EditorState, border: string | undefined): EditorState | null {
  const place = tableAt(state);
  return place ? { ...state, doc: replaceBlock(state.doc, place.index, { ...place.table, border }) } : null;
}

/** Tab in a table: the next or the previous cell; after the last one, a new row. */
export function moveToCell(state: EditorState, by: 1 | -1): EditorState | null {
  const place = tableAt(state);
  if (!place) return null;
  const { path } = state.selection.focus;
  const cells = place.table.rows.flatMap((row, r) => row.cells.map((_, c) => [place.index, r, c, 0]));
  const next = cells[cells.findIndex(c => samePath(c, [...path.slice(0, 3), 0])) + by];
  if (next) return { doc: state.doc, selection: { anchor: { path: next, offset: 0 }, focus: { path: next, offset: 0 } } };
  if (by < 0) return null;
  const rows = place.table.rows.length;
  return caretInCell(replaceBlock(state.doc, place.index, insertRow(place.table, rows)), place.index, rows, 0);
}

// ---- the whole document ----

/** A table keeps to the text area when the page gets narrower. */
export function setPage(state: EditorState, page: PageSetup): EditorState {
  const width = contentWidth(page);
  const blocks = state.doc.blocks.map(b => {
    if (b.type !== 'table') return b;
    const total = b.columns.reduce((a, c) => a + c, 0);
    return total > width ? { ...b, columns: b.columns.map(c => (c * width) / total) } : b;
  });
  return { ...state, doc: { ...state.doc, page, blocks } };
}

export const setBanner = (state: EditorState, where: 'header' | 'footer', banner: Banner | undefined): EditorState => ({ ...state, doc: { ...state.doc, [where]: banner?.text ? banner : undefined } });

export function countText(doc: WordDocument): { words: number; characters: number } {
  let words = 0;
  let characters = 0;
  for (const { paragraph: p } of leaves(doc)) {
    const value = plainText(p.content).replaceAll(OBJECT, ' ');
    words += value.match(/\S+/g)?.length ?? 0;
    characters += value.replace(/\n/g, '').length;
  }
  return { words, characters };
}
