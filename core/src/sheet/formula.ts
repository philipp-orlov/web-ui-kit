// Copyright (c) 2026 Philipp Orlov

// Formulas as text: the tokens, the tree to work out, and the references, which move when rows and cells do.

import { columnName } from '../export/xlsx';
import { MAX_COLUMNS, MAX_ROWS, Range, columnIndex } from './model';

/** A cell, a range, whole columns (B:C) or whole rows (2:3); the fixed sides have a $. */
export interface Ref extends Range {
  sheet?: string;
  kind: 'cell' | 'range' | 'columns' | 'rows';
  fixed: { top: boolean; left: boolean; bottom: boolean; right: boolean };
}

type TokenType = 'space' | 'text' | 'error' | 'ref' | 'number' | 'function' | 'name' | 'operator' | 'open' | 'close' | 'comma' | 'unknown';

export interface Token {
  type: TokenType;
  text: string;
  start: number;
  ref?: Ref;
}

const SHEET = String.raw`(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\d_.]*)!`;
const AREA = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7}`;
const RULES: [TokenType, RegExp][] = [
  ['space', /\s+/y],
  ['text', /"(?:[^"]|"")*"/y],
  ['error', /#(?:REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NUM!|NULL!)/y],
  ['ref', new RegExp(`(?:${SHEET})?(?:${AREA})(?![\\p{L}\\d_(.!])`, 'uy')],
  ['number', /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y],
  ['function', /[\p{L}_][\p{L}\d_.]*(?=\s*\()/uy],
  ['name', /[\p{L}_][\p{L}\d_.]*/uy],
  ['operator', /<>|<=|>=|[-+*/^&=<>%]/y],
  ['open', /\(/y],
  ['close', /\)/y],
  ['comma', /[,;]/y],
];

function parseRef(text: string): Ref | null {
  const cut = text.lastIndexOf('!');
  const name = cut < 0 ? undefined : text.slice(0, cut);
  const sheet = name?.startsWith("'") ? name.slice(1, -1).replace(/''/g, "'") : name;
  const ends = text.slice(cut + 1).split(':').map(part => /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(part)!);
  const [a, b = a] = ends;
  const kind = !a[4] ? 'columns' : !a[2] ? 'rows' : ends.length > 1 ? 'range' : 'cell';
  const side = (m: RegExpExecArray): { row: number; column: number; fixedRow: boolean; fixedColumn: boolean } => ({
    row: +m[4] - 1, column: m[2] ? columnIndex(m[2]) : 0, fixedRow: !!(m[2] ? m[3] : m[1]), fixedColumn: !!m[1],
  });
  const [p, q] = [side(a), side(b)];
  const [up, down] = p.row <= q.row ? [p, q] : [q, p];
  const [first, last] = p.column <= q.column ? [p, q] : [q, p];
  const ref: Ref = {
    sheet, kind,
    top: kind === 'columns' ? 0 : up.row, bottom: kind === 'columns' ? MAX_ROWS - 1 : down.row,
    left: kind === 'rows' ? 0 : first.column, right: kind === 'rows' ? MAX_COLUMNS - 1 : last.column,
    fixed: { top: up.fixedRow, bottom: down.fixedRow, left: first.fixedColumn, right: last.fixedColumn },
  };
  return ref.top < 0 || ref.bottom >= MAX_ROWS || ref.right >= MAX_COLUMNS ? null : ref;
}

export const quoteSheet = (name: string): string => (/^[\p{L}_][\p{L}\d_]*$/u.test(name) && !/^[a-z]{1,3}\d+$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

export function refText({ sheet, kind, fixed, top, left, bottom, right }: Ref): string {
  const column = (n: number, f: boolean): string => (f ? '$' : '') + columnName(n);
  const row = (n: number, f: boolean): string => (f ? '$' : '') + (n + 1);
  const at = sheet === undefined ? '' : `${quoteSheet(sheet)}!`;
  if (kind === 'columns') return `${at}${column(left, fixed.left)}:${column(right, fixed.right)}`;
  if (kind === 'rows') return `${at}${row(top, fixed.top)}:${row(bottom, fixed.bottom)}`;
  const first = column(left, fixed.left) + row(top, fixed.top);
  return at + (kind === 'cell' ? first : `${first}:${column(right, fixed.right)}${row(bottom, fixed.bottom)}`);
}

export function tokenize(formula: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  next: while (at < formula.length) {
    for (const [type, rule] of RULES) {
      rule.lastIndex = at;
      const text = rule.exec(formula)?.[0];
      if (!text) continue;
      const ref = type === 'ref' ? parseRef(text) : undefined;
      if (ref === null) continue;
      tokens.push({ type, text, start: at, ...(ref && { ref }) });
      at += text.length;
      continue next;
    }
    tokens.push({ type: 'unknown', text: formula[at], start: at++ });
  }
  return tokens;
}

/** Rewrites the references of a formula; null for one whose cells are gone. */
export function mapRefs(formula: string, change: (ref: Ref) => Ref | null): string {
  return tokenize(formula).map(t => {
    if (!t.ref) return t.text;
    const ref = change(t.ref);
    return ref === t.ref ? t.text : ref ? refText(ref) : '#REF!';
  }).join('');
}

/** What a formula says after it was copied some rows down and columns to the right. */
export function shiftFormula(formula: string, rows: number, columns: number): string {
  if (rows === 0 && columns === 0) return formula;
  return mapRefs(formula, ref => {
    const move = (n: number, fixed: boolean, by: number): number => (fixed ? n : n + by);
    const down = ref.kind === 'columns' ? 0 : rows;
    const across = ref.kind === 'rows' ? 0 : columns;
    const { fixed } = ref;
    const next = { ...ref, top: move(ref.top, fixed.top, down), bottom: move(ref.bottom, fixed.bottom, down), left: move(ref.left, fixed.left, across), right: move(ref.right, fixed.right, across) };
    return next.top < 0 || next.left < 0 || next.bottom >= MAX_ROWS || next.right >= MAX_COLUMNS ? null : next;
  });
}

// ---- the tree ----

export type Node =
  | { k: 'value'; value: number | string | boolean }
  | { k: 'error'; code: string }
  | { k: 'missing' }
  | { k: 'ref'; ref: Ref }
  | { k: 'unary'; op: string; a: Node }
  | { k: 'binary'; op: string; a: Node; b: Node }
  | { k: 'call'; name: string; args: Node[] };

const LEVELS = [['=', '<>', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/'], ['^']];

/** The tree of a formula, or null when it is not one. */
export function parseFormula(formula: string): Node | null {
  const tokens = tokenize(formula).filter(t => t.type !== 'space');
  let at = 0;
  const is = (...texts: string[]): boolean => tokens[at]?.type === 'operator' && texts.includes(tokens[at].text);
  const fail = (): never => {
    throw new SyntaxError(formula);
  };

  const binary = (level: number): Node => {
    if (level === LEVELS.length) return unary();
    let a = binary(level + 1);
    while (is(...LEVELS[level])) a = { k: 'binary', op: tokens[at++].text, a, b: binary(level + 1) };
    return a;
  };
  // a sign binds tighter than a power, as in Excel: -2^2 is 4
  const unary = (): Node => (is('-', '+') ? { k: 'unary', op: tokens[at++].text, a: unary() } : percent());
  const percent = (): Node => {
    let a = primary();
    for (; is('%'); at++) a = { k: 'unary', op: '%', a };
    return a;
  };
  const primary = (): Node => {
    const t = tokens[at++];
    switch (t?.type) {
      case 'number': return { k: 'value', value: +t.text };
      case 'text': return { k: 'value', value: t.text.slice(1, -1).replace(/""/g, '"') };
      case 'error': return { k: 'error', code: t.text };
      case 'ref': return { k: 'ref', ref: t.ref! };
      case 'name': return /^(true|false)$/i.test(t.text) ? { k: 'value', value: /^t/i.test(t.text) } : { k: 'error', code: '#NAME?' };
      case 'open': {
        const a = binary(0);
        return tokens[at++]?.type === 'close' ? a : fail();
      }
      case 'function': {
        const args: Node[] = [];
        at++; // the parenthesis
        if (tokens[at]?.type === 'close') at++;
        else {
          for (;;) {
            args.push(tokens[at]?.type === 'comma' || tokens[at]?.type === 'close' ? { k: 'missing' } : binary(0));
            const type = tokens[at++]?.type;
            if (type === 'close') break;
            if (type !== 'comma') fail();
          }
        }
        return { k: 'call', name: t.text.toUpperCase(), args };
      }
      default: return fail();
    }
  };

  try {
    const tree = binary(0);
    return at === tokens.length ? tree : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

const walk = (node: Node, visit: (n: Node) => void): void => {
  visit(node);
  if (node.k === 'unary') walk(node.a, visit);
  else if (node.k === 'binary') [node.a, node.b].forEach(n => walk(n, visit));
  else if (node.k === 'call') node.args.forEach(n => walk(n, visit));
};

export function refsOf(node: Node): Ref[] {
  const refs: Ref[] = [];
  walk(node, n => n.k === 'ref' && refs.push(n.ref));
  return refs;
}

export function functionsOf(node: Node): string[] {
  const names: string[] = [];
  walk(node, n => n.k === 'call' && names.push(n.name));
  return names;
}

/** As it is kept: functions and references in capitals, commas between the arguments, and the parentheses closed that were left open. */
export function tidyFormula(typed: string): string {
  const tokens = tokenize(typed.trim());
  const open = tokens.filter(t => t.type === 'open').length - tokens.filter(t => t.type === 'close').length;
  return tokens.map(t => (t.type === 'function' ? t.text.toUpperCase() : t.ref ? refText(t.ref) : t.type === 'comma' ? ',' : /^(true|false)$/i.test(t.text) ? t.text.toUpperCase() : t.text)).join('') + ')'.repeat(Math.max(open, 0));
}
