// Copyright (c) 2026 Philipp Orlov

// Lists as Word has them: a paragraph names a list and a level, and the numbers are counted when the document is shown.

import { ListLevel, NumberFormat, WordDocument } from './model';
import { leaves } from './position';

const LEVELS = 9;
const levels = (make: (level: number) => [NumberFormat, string]): ListLevel[] =>
  Array.from({ length: LEVELS }, (_, i) => {
    const [format, text] = make(i);
    return { format, text, indent: 36 * (i + 1), hanging: 18 };
  });

const cycle = <T>(items: T[], i: number): T => items[i % items.length];
const outline = (level: number): string => Array.from({ length: level + 1 }, (_, i) => `%${i + 1}`).join('.');

/** The lists the editor offers. A document may hold any other. */
export const LIST_PRESETS = {
  bullet: levels(i => ['bullet', cycle(['•', '◦', '▪'], i)]),
  dash: levels(() => ['bullet', '–']),
  check: levels(() => ['bullet', '✓']),
  number: levels(i => [cycle<NumberFormat>(['decimal', 'lowerLetter', 'lowerRoman'], i), `%${i + 1}.`]),
  parenthesis: levels(i => [cycle<NumberFormat>(['decimal', 'lowerLetter', 'lowerRoman'], i), `%${i + 1})`]),
  letter: levels(i => [cycle<NumberFormat>(['upperLetter', 'decimal', 'lowerLetter'], i), `%${i + 1}.`]),
  roman: levels(i => [cycle<NumberFormat>(['upperRoman', 'upperLetter', 'decimal'], i), `%${i + 1}.`]),
  // the markers get longer with the level, so they hang further
  outline: levels(i => ['decimal', i === 0 ? '%1.' : outline(i)]).map((l, i) => ({ ...l, indent: 18 + 24 * i, hanging: 18 + 6 * i })),
} satisfies Record<string, ListLevel[]>;

export type ListPreset = keyof typeof LIST_PRESETS;

/** Which of the offered lists these levels are. */
export const presetOf = (list: ListLevel[]): ListPreset | undefined =>
  (Object.keys(LIST_PRESETS) as ListPreset[]).find(key => [0, 1].every(i => LIST_PRESETS[key][i].format === list[i]?.format && LIST_PRESETS[key][i].text === list[i].text));

/** a to z, then aa, bb, cc: Word repeats the letter. */
const letters = (n: number): string => (n > 0 ? String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26)) : '');

function roman(n: number): string {
  const signs: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let out = '';
  for (const [value, sign] of signs) for (; n >= value; n -= value) out += sign;
  return out;
}

export function formatCount(n: number, format: NumberFormat): string {
  switch (format) {
    case 'lowerLetter':
      return letters(n);
    case 'upperLetter':
      return letters(n).toUpperCase();
    case 'lowerRoman':
      return roman(n);
    case 'upperRoman':
      return roman(n).toUpperCase();
    case 'none':
    case 'bullet':
      return '';
    default:
      return String(n);
  }
}

/** The bullet or number of every paragraph in reading order; '' for one in no list. */
export function listMarkers(doc: WordDocument): string[] {
  const counts = new Map<string, number[]>();
  const out: string[] = [];
  for (const { paragraph } of leaves(doc)) {
    const list = paragraph.list && doc.lists[paragraph.list.id];
    const level = paragraph.list && list?.[paragraph.list.level];
    if (!paragraph.list || !list || !level) {
      out.push('');
      continue;
    }
    const at = paragraph.list.level;
    const count = counts.get(paragraph.list.id) ?? [];
    counts.set(paragraph.list.id, count);
    count[at] = count[at] === undefined ? (level.start ?? 1) : count[at] + 1;
    count.length = at + 1; // the levels below start again
    out.push(level.text.replace(/%([1-9])/g, (_, digit: string) => formatCount(count[+digit - 1] ?? list[+digit - 1]?.start ?? 1, list[+digit - 1]?.format ?? 'decimal')));
  }
  return out;
}

export const newListId = (lists: Record<string, unknown>): string => String(Object.keys(lists).reduce((n, k) => Math.max(n, Number(k) || 0), 0) + 1);
