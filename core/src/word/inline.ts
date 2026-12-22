// Copyright (c) 2026 Philipp Orlov

// The runs of a paragraph as a string of characters: lengths, cuts and joins.

import { ImageRun, Inline, Paragraph, TextRun, TextStyle, isImage } from './model';

/** Stands for a picture in the plain text of a paragraph, so that offsets in both agree. */
export const OBJECT = '\u{fffc}';

export const runLength = (run: Inline): number => (isImage(run) ? 1 : run.text.length);
export const inlineLength = (content: Inline[]): number => content.reduce((n, r) => n + runLength(r), 0);
export const plainText = (content: Inline[]): string => content.map(r => (isImage(r) ? OBJECT : r.text)).join('');

export function sameStyle(a: TextStyle = {}, b: TextStyle = {}): boolean {
  const keys = [...Object.keys(a), ...Object.keys(b)] as (keyof TextStyle)[];
  return keys.every(k => a[k] === b[k]);
}

/** Drops the keys that are undefined; an empty style is no style. */
export function compact<T extends object>(style: T): T | undefined {
  const kept = Object.entries(style).filter(([, v]) => v !== undefined);
  return kept.length > 0 ? (Object.fromEntries(kept) as T) : undefined;
}

export function textRun(value: string, style?: TextStyle): TextRun {
  const kept = style && compact(style);
  return kept ? { text: value, style: kept } : { text: value };
}

/** Joins neighbors of one style and drops empty runs. */
export function tidy(content: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const run of content) {
    const last = out[out.length - 1];
    if (isImage(run)) out.push(run);
    else if (!run.text) continue;
    else if (last && !isImage(last) && sameStyle(last.style, run.style)) out[out.length - 1] = textRun(last.text + run.text, last.style);
    else out.push(run);
  }
  return out;
}

export function cut(content: Inline[], from: number, to = Infinity): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const run of content) {
    const length = runLength(run);
    const a = Math.max(from - at, 0);
    const b = Math.min(to - at, length);
    if (a < b) out.push(isImage(run) || (a === 0 && b === length) ? run : { ...run, text: run.text.slice(a, b) });
    at += length;
  }
  return out;
}

export const withContent = (p: Paragraph, content: Inline[]): Paragraph => ({ ...p, content: tidy(content) });

/** The picture at an offset. */
export function imageAt(content: Inline[], offset: number): ImageRun | undefined {
  const [run] = cut(content, offset, offset + 1);
  return run && isImage(run) ? run : undefined;
}

/** The style of the character before an offset, or of the first one: what typing there continues. */
export function styleBefore(content: Inline[], offset: number): TextStyle | undefined {
  const [run] = cut(content, Math.max(offset - 1, 0), Math.max(offset, 1));
  if (!run || isImage(run)) return undefined;
  const link = run.style?.link;
  if (!link) return run.style;
  // a link does not grow at its ends
  const [next] = cut(content, offset, offset + 1);
  const inside = offset > 0 && next && !isImage(next) && next.style?.link === link;
  return inside ? run.style : compact({ ...run.style, link: undefined });
}
