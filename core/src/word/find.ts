// Copyright (c) 2026 Philipp Orlov

// Find and replace over the plain text of the paragraphs; a match never runs over the end of a paragraph.

import { EditorState } from './commands';
import { cut, plainText, styleBefore, withContent } from './inline';
import { WordDocument } from './model';
import { Path, caret, leaves, paragraphAt, replaceParagraph } from './position';

export interface FindOptions {
  matchCase?: boolean;
  wholeWords?: boolean;
}

export interface Match {
  path: Path;
  from: number;
  to: number;
}

export function findAll(doc: WordDocument, query: string, options: FindOptions = {}): Match[] {
  if (!query) return [];
  const literal = query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const pattern = new RegExp(options.wholeWords ? `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])` : literal, options.matchCase ? 'gu' : 'giu');
  const out: Match[] = [];
  for (const { path, paragraph } of leaves(doc)) {
    for (const found of plainText(paragraph.content).matchAll(pattern)) out.push({ path, from: found.index, to: found.index + found[0].length });
  }
  return out;
}

/** Puts `text` in the place of every match, in the style of the match's first character. */
export function replaceMatches(state: EditorState, matches: Match[], text: string): EditorState | null {
  if (matches.length === 0) return null;
  let { doc } = state;
  // from the end, so that the places of the others stay right
  for (const { path, from, to } of [...matches].reverse()) {
    const p = paragraphAt(doc, path);
    const style = styleBefore(cut(p.content, from), 1);
    doc = replaceParagraph(doc, path, withContent(p, [...cut(p.content, 0, from), style ? { text, style } : { text }, ...cut(p.content, to)]));
  }
  const [first] = matches;
  return { doc, selection: caret(first.path, first.from + text.length) };
}
