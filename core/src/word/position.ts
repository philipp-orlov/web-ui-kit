// Copyright (c) 2026 Philipp Orlov

// Places in a document: a paragraph by its path, a character by its offset in the paragraph.

import { inlineLength } from './inline';
import { Block, Paragraph, Table, WordDocument, normalizeBlocks } from './model';

/** [block], or [block, row, cell, paragraph] inside a table. */
export type Path = readonly number[];

export interface Point {
  path: Path;
  offset: number;
}

/** From where the person started to where they are; the focus may come first in the document. */
export interface Selection {
  anchor: Point;
  focus: Point;
}

export const caret = (path: Path, offset: number): Selection => ({ anchor: { path, offset }, focus: { path, offset } });

export function comparePaths(a: Path, b: Path): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

export const samePath = (a: Path, b: Path): boolean => comparePaths(a, b) === 0;
export const comparePoints = (a: Point, b: Point): number => comparePaths(a.path, b.path) || a.offset - b.offset;
export const isCollapsed = (s: Selection): boolean => comparePoints(s.anchor, s.focus) === 0;
export const ordered = (s: Selection): [Point, Point] => (comparePoints(s.anchor, s.focus) <= 0 ? [s.anchor, s.focus] : [s.focus, s.anchor]);

export interface Leaf {
  path: Path;
  paragraph: Paragraph;
}

/** Every paragraph in reading order, those in tables too. */
export function* leaves(doc: WordDocument): Generator<Leaf> {
  for (let i = 0; i < doc.blocks.length; i++) yield* blockLeaves(doc.blocks[i], i);
}

function* blockLeaves(block: Block, i: number): Generator<Leaf> {
  if (block.type === 'paragraph') yield { path: [i], paragraph: block };
  else
    for (let r = 0; r < block.rows.length; r++)
      for (let c = 0; c < block.rows[r].cells.length; c++)
        for (let p = 0; p < block.rows[r].cells[c].blocks.length; p++) yield { path: [i, r, c, p], paragraph: block.rows[r].cells[c].blocks[p] };
}

/** The paragraphs that a range touches. */
export function leavesBetween(doc: WordDocument, from: Path, to: Path): Leaf[] {
  const out: Leaf[] = [];
  for (let i = from[0]; i <= to[0]; i++)
    for (const leaf of blockLeaves(doc.blocks[i], i)) if (comparePaths(leaf.path, from) >= 0 && comparePaths(leaf.path, to) <= 0) out.push(leaf);
  return out;
}

/** The paragraphs beside this one: the body's blocks or its cell's. */
export function siblings(doc: WordDocument, path: Path): readonly Block[] {
  return path.length === 1 ? doc.blocks : (doc.blocks[path[0]] as Table).rows[path[1]].cells[path[2]].blocks;
}

export function paragraphAt(doc: WordDocument, path: Path): Paragraph {
  const found = siblings(doc, path)[path[path.length - 1]];
  if (found?.type !== 'paragraph') throw new Error(`no paragraph at ${path.join('.')}`);
  return found;
}

/** Puts other blocks in the place of the body's blocks or of a cell's. */
export function replaceSiblings(doc: WordDocument, path: Path, blocks: readonly Block[]): WordDocument {
  if (path.length === 1) return { ...doc, blocks: normalizeBlocks(blocks as Block[]) };
  const [b, r, c] = path;
  const table = doc.blocks[b] as Table;
  const rows = table.rows.map((row, i) =>
    i !== r ? row : { ...row, cells: row.cells.map((cell, j) => (j !== c ? cell : { ...cell, blocks: blocks as Paragraph[] })) },
  );
  return replaceBlock(doc, b, { ...table, rows });
}

export function replaceBlock(doc: WordDocument, index: number, block: Block): WordDocument {
  return { ...doc, blocks: doc.blocks.map((b, i) => (i === index ? block : b)) };
}

export function replaceParagraph(doc: WordDocument, path: Path, next: Paragraph): WordDocument {
  const index = path[path.length - 1];
  return replaceSiblings(doc, path, siblings(doc, path).map((b, i) => (i === index ? next : b)));
}

/** The path of the paragraph `by` places further among the siblings. */
export const shifted = (path: Path, by: number): Path => [...path.slice(0, -1), path[path.length - 1] + by];

export const endOf = (doc: WordDocument, path: Path): Point => ({ path, offset: inlineLength(paragraphAt(doc, path).content) });

/** The selection, with an end that points at nothing moved to the nearest place that exists. */
export function clampSelection(doc: WordDocument, { anchor, focus }: Selection): Selection {
  const clamp = (point: Point): Point => {
    let nearest: Leaf | undefined;
    for (const leaf of leaves(doc)) {
      const order = comparePaths(leaf.path, point.path);
      if (order === 0) return { path: leaf.path, offset: Math.min(point.offset, inlineLength(leaf.paragraph.content)) };
      if (order > 0 && nearest) break;
      nearest = leaf;
    }
    return endOf(doc, nearest!.path);
  };
  return { anchor: clamp(anchor), focus: clamp(focus) };
}
