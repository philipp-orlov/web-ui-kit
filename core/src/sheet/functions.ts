// Copyright (c) 2026 Philipp Orlov

// The functions of the formulas, with the names, the arguments and the results that Excel gives them.

import { CellError, Context, Matrix, Result, Value, compare, fail, single, toBoolean, toNumber, toText } from './calc';
import { Node } from './formula';
import { Scalar } from './model';
import { formatCell, fromSerial, parseInput, round, toSerial } from './numfmt';

export type FunctionGroup = 'Math' | 'Statistics' | 'Logic' | 'Lookup' | 'Text' | 'Date' | 'Finance' | 'Information';

export interface SheetFunction {
  group: FunctionGroup;
  /** The arguments by name; those in brackets can be left out. */
  args: string;
  about: string;
  run(args: Node[], context: Context): Value;
}

export const FUNCTIONS: Record<string, SheetFunction> = Object.create(null) as Record<string, SheetFunction>;

/** A function that gets its arguments worked out; an argument left out is undefined. */
function add(group: FunctionGroup, name: string, args: string, about: string, run: (args: Value[], context: Context) => Value): void {
  lazy(group, name, args, about, (nodes, context) => run(nodes.map(context.evaluate), context));
}

/** A function that works out only the arguments that it needs. */
function lazy(group: FunctionGroup, name: string, args: string, about: string, run: SheetFunction['run']): void {
  const needed = args ? args.split(', ').filter(a => !/[[…]/.test(a)).length : 0;
  const most = args.includes('…') ? Infinity : args ? args.split(', ').length : 0;
  FUNCTIONS[name] = { group, args, about, run: (nodes, context) => (nodes.length < needed || nodes.length > most ? fail('#VALUE!') : run(nodes, context)) };
}

const all = (v: Value): Result[] => (v instanceof Matrix ? [...v.values()] : [v]);
const matrix = (v: Value): Matrix => (v instanceof Matrix ? v : new Matrix(1, 1, () => v));

/** The numbers among the arguments: in a range only what is a number, else also what can be read as one. */
function numbers(args: Value[]): number[] {
  const out: number[] = [];
  for (const arg of args) {
    if (arg instanceof Matrix) {
      for (const v of arg.values()) {
        if (typeof v === 'number') out.push(v);
        else if (v instanceof CellError) throw v;
      }
    } else out.push(toNumber(arg));
  }
  return out;
}

const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
const mean = (list: number[]): number => (list.length ? sum(list) / list.length : fail('#DIV/0!'));
const least = (list: number[]): number => list.reduce((a, b) => Math.min(a, b), list.length ? Infinity : 0);
const most = (list: number[]): number => list.reduce((a, b) => Math.max(a, b), list.length ? -Infinity : 0);
const finite = (n: number): number => (Number.isFinite(n) ? n : fail('#NUM!'));
const optional = (v: Value | undefined, otherwise: number): number => (v === undefined || v === null ? otherwise : toNumber(v));
const whole = (v: Value | undefined, otherwise = 0): number => Math.trunc(optional(v, otherwise));

function variance(list: number[], less: 0 | 1): number {
  if (list.length <= less) fail('#DIV/0!');
  const m = mean(list);
  return sum(list.map(v => (v - m) ** 2)) / (list.length - less);
}

function percentile(list: number[], k: number): number {
  if (!list.length || k < 0 || k > 1) fail('#NUM!');
  const sorted = [...list].sort((a, b) => a - b);
  const at = (sorted.length - 1) * k;
  const low = Math.floor(at);
  return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]);
}

// ---- math ----

add('Math', 'SUM', 'number, …', 'Adds the numbers.', args => sum(numbers(args)));
add('Math', 'PRODUCT', 'number, …', 'Multiplies the numbers.', args => {
  const list = numbers(args);
  return list.length ? list.reduce((a, b) => a * b, 1) : 0;
});
add('Math', 'SUMIF', 'range, criterion, [sum range]', 'Adds the numbers whose cells meet a criterion, such as ">10".', ([range, criterion, sums]) => sum(chosen(sums ?? range, [range, criterion])));
add('Math', 'SUMIFS', 'sum range, range, criterion, …', 'Adds the numbers whose cells meet several criteria.', ([sums, ...pairs]) => sum(chosen(sums, pairs)));
add('Math', 'SUMPRODUCT', 'range, …', 'Multiplies the ranges cell by cell and adds the products.', args => {
  const list = args.map(matrix);
  if (list.some(m => m.rows !== list[0].rows || m.columns !== list[0].columns)) fail('#VALUE!');
  let total = 0;
  for (let r = 0; r < list[0].rows; r++) {
    for (let c = 0; c < list[0].columns; c++) {
      total += list.reduce((product, m) => {
        const v = m.at(r, c);
        if (v instanceof CellError) throw v;
        return product * (typeof v === 'number' ? v : 0);
      }, 1);
    }
  }
  return total;
});
add('Math', 'SUBTOTAL', 'function number, range, …', 'A total of the rows that a filter shows: 9 adds, 1 averages, 2 and 3 count, 4 is the largest, 5 the smallest.', ([code, ...ranges], context) => {
  const values = ranges.flatMap(r => context.visible(matrix(r)));
  const list = numbers([new Matrix(values.length, 1, r => values[r])]);
  switch (toNumber(code) % 100) {
    case 1: return mean(list);
    case 2: return list.length;
    case 3: return values.filter(v => v !== null).length;
    case 4: return most(list);
    case 5: return least(list);
    case 6: return list.reduce((a, b) => a * b, 1);
    case 7: return Math.sqrt(variance(list, 1));
    case 8: return Math.sqrt(variance(list, 0));
    case 9: return sum(list);
    case 10: return variance(list, 1);
    case 11: return variance(list, 0);
    default: return fail('#VALUE!');
  }
});
const math = (name: string, args: string, about: string, run: (...n: number[]) => number): void => add('Math', name, args, about, list => finite(run(...list.map(toNumber))));
math('ABS', 'number', 'The number without its sign.', Math.abs);
math('SIGN', 'number', '1, 0 or -1, for the sign of a number.', Math.sign);
math('SQRT', 'number', 'The square root.', Math.sqrt);
math('POWER', 'number, power', 'A number raised to a power.', (a, b) => a ** b);
math('EXP', 'number', 'e raised to a power.', Math.exp);
math('LN', 'number', 'The natural logarithm.', Math.log);
math('LOG10', 'number', 'The logarithm to base 10.', Math.log10);
math('LOG', 'number, [base]', 'The logarithm to a base; 10 without one.', (n, base = 10) => (base === 10 ? Math.log10(n) : Math.log(n) / Math.log(base)));
math('MOD', 'number, divisor', 'The rest of a division.', (a, b) => (b === 0 ? fail('#DIV/0!') : round(a - b * Math.floor(a / b), 12)));
math('QUOTIENT', 'number, divisor', 'The whole part of a division.', (a, b) => (b === 0 ? fail('#DIV/0!') : Math.trunc(a / b)));
math('INT', 'number', 'Rounds down to a whole number.', Math.floor);
math('TRUNC', 'number, [digits]', 'Cuts the digits after a place.', (n, d = 0) => Math.sign(n) * cut(Math.abs(n), d, Math.floor));
math('ROUND', 'number, digits', 'Rounds to a number of digits.', (n, d) => round(n, Math.trunc(d)));
math('ROUNDUP', 'number, digits', 'Rounds away from zero.', (n, d) => Math.sign(n) * cut(Math.abs(n), d, Math.ceil));
math('ROUNDDOWN', 'number, digits', 'Rounds toward zero.', (n, d) => Math.sign(n) * cut(Math.abs(n), d, Math.floor));
math('MROUND', 'number, multiple', 'Rounds to the nearest multiple.', (n, m) => (m === 0 ? 0 : n * m < 0 ? fail('#NUM!') : round(Math.round(n / m) * m, 12)));
math('CEILING', 'number, multiple', 'Rounds up to a multiple.', (n, m) => (m === 0 ? 0 : round(Math.ceil(round(n / m, 12)) * m, 12)));
math('FLOOR', 'number, multiple', 'Rounds down to a multiple.', (n, m) => (m === 0 ? fail('#DIV/0!') : round(Math.floor(round(n / m, 12)) * m, 12)));
math('FACT', 'number', 'The factorial.', n => {
  if (n < 0 || n > 170) fail('#NUM!');
  let out = 1;
  for (let i = 2; i <= n; i++) out *= i;
  return out;
});
math('PI', '', 'The number pi.', () => Math.PI);
math('SIN', 'angle', 'The sine of an angle in radians.', Math.sin);
math('COS', 'angle', 'The cosine of an angle in radians.', Math.cos);
math('TAN', 'angle', 'The tangent of an angle in radians.', Math.tan);
math('ASIN', 'number', 'The angle in radians that has this sine.', Math.asin);
math('ACOS', 'number', 'The angle in radians that has this cosine.', Math.acos);
math('ATAN', 'number', 'The angle in radians that has this tangent.', Math.atan);
math('ATAN2', 'x, y', 'The angle in radians of a point.', (x, y) => (x === 0 && y === 0 ? fail('#DIV/0!') : Math.atan2(y, x)));
math('DEGREES', 'angle', 'Radians as degrees.', a => (a * 180) / Math.PI);
math('RADIANS', 'angle', 'Degrees as radians.', a => (a * Math.PI) / 180);
math('RAND', '', 'A random number from 0 to 1, new after every edit.', Math.random);
math('RANDBETWEEN', 'lowest, highest', 'A random whole number, new after every edit.', (a, b) => Math.ceil(a) + Math.floor(Math.random() * (Math.floor(b) - Math.ceil(a) + 1)));

function cut(n: number, digits: number, how: (n: number) => number): number {
  const d = Math.trunc(digits);
  // through text, so that 1.15 × 100 is 115 and not 114.99999999999999
  const scaled = +`${round(n, 14)}e${d}`;
  return Number.isNaN(scaled) ? n : +`${how(scaled)}e${-d}`;
}

// ---- statistics ----

const statistic = (name: string, about: string, run: (list: number[]) => number): void => add('Statistics', name, 'number, …', about, args => run(numbers(args)));
statistic('AVERAGE', 'The average of the numbers.', mean);
statistic('MIN', 'The smallest number.', least);
statistic('MAX', 'The largest number.', most);
statistic('MEDIAN', 'The number in the middle.', list => percentile(list, 0.5));
statistic('MODE', 'The number that comes most often.', list => {
  const counts = new Map<number, number>();
  for (const n of list) counts.set(n, (counts.get(n) ?? 0) + 1);
  const top = most([...counts.values()]);
  return top > 1 ? [...counts].find(([, count]) => count === top)![0] : fail('#N/A');
});
for (const name of ['STDEV', 'STDEV.S']) statistic(name, 'The standard deviation of a sample.', list => Math.sqrt(variance(list, 1)));
for (const name of ['STDEVP', 'STDEV.P']) statistic(name, 'The standard deviation of all the values.', list => Math.sqrt(variance(list, 0)));
for (const name of ['VAR', 'VAR.S']) statistic(name, 'The variance of a sample.', list => variance(list, 1));
for (const name of ['VARP', 'VAR.P']) statistic(name, 'The variance of all the values.', list => variance(list, 0));
add('Statistics', 'COUNT', 'value, …', 'How many numbers there are.', args => args.flatMap(a => (a instanceof Matrix ? all(a).filter(v => typeof v === 'number') : typeof a === 'number' || typeof a === 'boolean' ? [a] : [])).length);
add('Statistics', 'COUNTA', 'value, …', 'How many cells are not empty.', args => args.flatMap(all).filter(v => v !== null).length);
add('Statistics', 'COUNTBLANK', 'range', 'How many cells are empty.', ([range]) => {
  const { ref, rows, columns } = matrix(range);
  const size = ref ? (ref.bottom - ref.top + 1) * (ref.right - ref.left + 1) : rows * columns;
  return size - all(range).filter(v => v !== null && v !== '').length;
});
add('Statistics', 'COUNTIF', 'range, criterion', 'How many cells meet a criterion, such as ">10".', ([range, criterion]) => matching([range, criterion]).length);
add('Statistics', 'COUNTIFS', 'range, criterion, …', 'How many times all the criteria are met.', pairs => matching(pairs).length);
add('Statistics', 'AVERAGEIF', 'range, criterion, [average range]', 'The average of the numbers whose cells meet a criterion.', ([range, criterion, values]) => mean(chosen(values ?? range, [range, criterion])));
add('Statistics', 'AVERAGEIFS', 'average range, range, criterion, …', 'The average of the numbers whose cells meet several criteria.', ([values, ...pairs]) => mean(chosen(values, pairs)));
add('Statistics', 'MINIFS', 'range, criteria range, criterion, …', 'The smallest number whose cells meet the criteria.', ([values, ...pairs]) => least(chosen(values, pairs)));
add('Statistics', 'MAXIFS', 'range, criteria range, criterion, …', 'The largest number whose cells meet the criteria.', ([values, ...pairs]) => most(chosen(values, pairs)));
const ranked = (range: Value, k: Value, order: 1 | -1): number => numbers([range]).sort((a, b) => (a - b) * order)[whole(k) - 1] ?? fail('#NUM!');
add('Statistics', 'LARGE', 'range, k', 'The k-th largest number.', ([range, k]) => ranked(range, k, -1));
add('Statistics', 'SMALL', 'range, k', 'The k-th smallest number.', ([range, k]) => ranked(range, k, 1));
for (const name of ['RANK', 'RANK.EQ']) {
  add('Statistics', name, 'number, range, [ascending]', 'The place of a number among others.', ([number, range, ascending]) => {
    const [n, list] = [toNumber(number), numbers([range])];
    if (!list.includes(n)) fail('#N/A');
    return list.filter(v => (optional(ascending, 0) ? v < n : v > n)).length + 1;
  });
}
for (const name of ['PERCENTILE', 'PERCENTILE.INC']) add('Statistics', name, 'range, k', 'The value below which a part k (0 to 1) of the numbers lies.', ([range, k]) => percentile(numbers([range]), toNumber(k)));
for (const name of ['QUARTILE', 'QUARTILE.INC']) add('Statistics', name, 'range, quarter', 'The value that ends a quarter (0 to 4) of the numbers.', ([range, q]) => percentile(numbers([range]), whole(q) / 4));
add('Statistics', 'CORREL', 'range, range', 'How closely two ranges go together, from -1 to 1.', ([a, b]) => {
  const [x, y] = [all(a), all(b)];
  if (x.length !== y.length) fail('#N/A');
  const pairs = x.map((v, i) => [v, y[i]]).filter((p): p is [number, number] => p.every(v => typeof v === 'number'));
  const [xs, ys] = [pairs.map(p => p[0]), pairs.map(p => p[1])];
  const [mx, my] = [mean(xs), mean(ys)];
  const spread = Math.sqrt(sum(xs.map(v => (v - mx) ** 2)) * sum(ys.map(v => (v - my) ** 2)));
  return spread === 0 ? fail('#DIV/0!') : sum(pairs.map(([p, q]) => (p - mx) * (q - my))) / spread;
});

/** The test that a criterion such as 5, ">=5", "<>x" or "a*" stands for. */
function test(criterion: Value): (v: Result) => boolean {
  const c = single(criterion);
  if (c instanceof CellError) return v => v instanceof CellError && v.code === c.code;
  const [, op, rest] = typeof c === 'string' ? /^(<>|<=|>=|=|<|>)?([^]*)$/.exec(c)! : ['', undefined, c];
  const wanted: Scalar | null = typeof rest === 'string' ? (rest === '' ? null : parseInput(rest).value) : rest;
  let same: (v: Result) => boolean;
  if (wanted === null) same = v => v === null || (v === '' && op === undefined);
  else if (typeof wanted === 'string') {
    const pattern = wildcard(wanted, true);
    same = v => typeof v === 'string' && pattern.test(v);
  } else same = v => (typeof v === 'string' ? parseInput(v).value === wanted : typeof v === typeof wanted && compare(v, wanted) === 0);
  if (op === undefined || op === '=') return same;
  if (op === '<>') return v => !same(v);
  return v => {
    if (v === null || v instanceof CellError || wanted === null || typeof v !== typeof wanted) return false;
    const d = compare(v, wanted);
    return op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0;
  };
}

/** Text with * for any characters, ? for one, and ~ before one that means itself. */
function wildcard(text: string, entire: boolean): RegExp {
  const body = text.replace(/~([*?~])|([*?])|[\\^$.|+()[\]{}]/g, (all, escaped?: string, wild?: string) => (escaped ? '\\' + escaped : wild ? (wild === '*' ? '[^]*' : '[^]') : '\\' + all));
  return new RegExp(entire ? `^${body}$` : body, 'i');
}

/** The places, as row and column in the ranges, where every range meets its criterion. */
function matching(pairs: Value[]): [number, number][] {
  if (pairs.length % 2) fail('#VALUE!');
  const tests = pairs.flatMap((p, i) => (i % 2 ? [] : [{ range: matrix(p), ok: test(pairs[i + 1]) }]));
  // what is empty at the end can meet a criterion too: <>x
  const size = (m: Matrix): [number, number] => (m.ref && m.ref.kind !== 'columns' && m.ref.kind !== 'rows' ? [m.ref.bottom - m.ref.top + 1, m.ref.right - m.ref.left + 1] : [m.rows, m.columns]);
  const [rows, columns] = size(tests[0].range);
  if (tests.some(t => t.range.ref && (size(t.range)[0] !== rows && t.range.ref.kind !== 'columns'))) fail('#VALUE!');
  const out: [number, number][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) if (tests.every(t => t.ok(t.range.at(r, c)))) out.push([r, c]);
  return out;
}

function chosen(values: Value, pairs: Value[]): number[] {
  const m = matrix(values);
  return matching(pairs).map(([r, c]) => {
    const v = m.at(r, c);
    if (v instanceof CellError) throw v;
    return v;
  }).filter(v => typeof v === 'number');
}

// ---- logic ----

const rescue = (node: Node, instead: Node, context: Context, codes: (code: string) => boolean): Value => {
  try {
    const v = context.evaluate(node);
    const one = single(v);
    return one instanceof CellError && codes(one.code) ? context.evaluate(instead) : v;
  } catch (error) {
    if (error instanceof CellError && codes(error.code)) return context.evaluate(instead);
    throw error;
  }
};
lazy('Logic', 'IF', 'test, value if true, [value if false]', 'One value when a test holds, and another when it does not.', ([ask, yes, no], context) => (toBoolean(context.evaluate(ask)) ? context.evaluate(yes) : no ? context.evaluate(no) : false));
lazy('Logic', 'IFS', 'test, value, …', 'The value of the first test that holds.', (nodes, context) => {
  for (let i = 0; i + 1 < nodes.length; i += 2) if (toBoolean(context.evaluate(nodes[i]))) return context.evaluate(nodes[i + 1]);
  return fail('#N/A');
});
lazy('Logic', 'SWITCH', 'value, case, result, …', 'The result of the case that a value equals; the last argument is for no case.', ([value, ...cases], context) => {
  const v = single(context.evaluate(value));
  for (let i = 0; i + 1 < cases.length; i += 2) if (compare(v, single(context.evaluate(cases[i]))) === 0) return context.evaluate(cases[i + 1]);
  return cases.length % 2 ? context.evaluate(cases[cases.length - 1]) : fail('#N/A');
});
lazy('Logic', 'IFERROR', 'value, value if error', 'A value, or another one when it is an error.', ([value, instead], context) => rescue(value, instead, context, () => true));
lazy('Logic', 'IFNA', 'value, value if #N/A', 'A value, or another one when it is #N/A.', ([value, instead], context) => rescue(value, instead, context, code => code === '#N/A'));
const truths = (args: Value[]): boolean[] => args.flatMap(a => (a instanceof Matrix ? all(a).filter(v => v !== null && typeof v !== 'string') : [a])).map(toBoolean);
add('Logic', 'AND', 'test, …', 'TRUE when all the tests hold.', args => truths(args).every(Boolean));
add('Logic', 'OR', 'test, …', 'TRUE when one of the tests holds.', args => truths(args).some(Boolean));
add('Logic', 'XOR', 'test, …', 'TRUE when an odd number of the tests hold.', args => truths(args).filter(Boolean).length % 2 === 1);
add('Logic', 'NOT', 'test', 'TRUE for FALSE, and FALSE for TRUE.', ([v]) => !toBoolean(v));
add('Logic', 'TRUE', '', 'The value TRUE.', () => true);
add('Logic', 'FALSE', '', 'The value FALSE.', () => false);

// ---- lookup ----

const area = (m: Matrix, row: number, column: number, rows: number, columns: number): Value => (rows === 1 && columns === 1 ? m.at(row, column) : new Matrix(rows, columns, (r, c) => (r < rows && c < columns ? m.at(row + r, column + c) : null)));

/** The place of a value in a list: mode 0 the same, 1 the last not above it, -1 the first run not below it. */
function find(wanted: Result, list: Result[], mode: number): number {
  if (wanted instanceof CellError) throw wanted;
  if (mode === 0) {
    const pattern = typeof wanted === 'string' && /[*?~]/.test(wanted) ? wildcard(wanted, true) : null;
    return list.findIndex(v => (pattern ? typeof v === 'string' && pattern.test(v) : v !== null && typeof v === typeof (wanted ?? 0) && compare(v, wanted) === 0));
  }
  let at = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (typeof v !== typeof (wanted ?? 0) || v instanceof CellError) continue;
    if (compare(v, wanted) * mode > 0) break;
    at = i;
  }
  return at;
}

const row = (m: Matrix, r: number): Result[] => Array.from({ length: m.columns }, (_, c) => m.at(r, c));
const column = (m: Matrix, c: number): Result[] => Array.from({ length: m.rows }, (_, r) => m.at(r, c));
const found = (i: number): number => (i < 0 ? fail('#N/A') : i);
const width = (m: Matrix): number => (m.ref ? m.ref.right - m.ref.left + 1 : m.columns);
const height = (m: Matrix): number => (m.ref ? m.ref.bottom - m.ref.top + 1 : m.rows);

add('Lookup', 'VLOOKUP', 'value, table, column, [approximate]', 'Looks for a value in the first column of a table and gives the cell of another column. Give FALSE to find only the same value.', ([value, table, index, near]) => {
  const m = matrix(table);
  const c = whole(index);
  if (c < 1) fail('#VALUE!');
  if (c > width(m)) fail('#REF!');
  return m.at(found(find(single(value), column(m, 0), near === undefined || toBoolean(near) ? 1 : 0)), c - 1) ?? 0;
});
add('Lookup', 'HLOOKUP', 'value, table, row, [approximate]', 'Looks for a value in the first row of a table and gives the cell of another row.', ([value, table, index, near]) => {
  const m = matrix(table);
  const r = whole(index);
  if (r < 1) fail('#VALUE!');
  if (r > height(m)) fail('#REF!');
  return m.at(r - 1, found(find(single(value), row(m, 0), near === undefined || toBoolean(near) ? 1 : 0))) ?? 0;
});
lazy('Lookup', 'XLOOKUP', 'value, lookup range, result range, [if not found], [match mode], [search mode]', 'Looks for a value in one range and gives the cell at the same place of another. Mode 0 finds the same value, -1 or 1 also the next smaller or larger, 2 uses * and ?.', (nodes, context) => {
  const [value, where, results, , mode, search] = nodes.map((n, i) => (i === 3 ? null : context.evaluate(n)));
  const [m, out] = [matrix(where), matrix(results)];
  const down = m.columns === 1;
  const list = down ? column(m, 0) : row(m, 0);
  const wanted = single(value);
  if (wanted instanceof CellError) throw wanted;
  const order = list.map((_, i) => i);
  if (optional(search, 1) < 0) order.reverse();
  const kind = optional(mode, 0);
  const pattern = kind === 2 ? wildcard(toText(wanted), true) : null;
  let at = order.find(i => (pattern ? typeof list[i] === 'string' && pattern.test(list[i]) : list[i] !== null && !(list[i] instanceof CellError) && compare(list[i], wanted) === 0)) ?? -1;
  if (at < 0 && (kind === 1 || kind === -1)) {
    for (const i of order) {
      const v = list[i];
      if (typeof v !== typeof (wanted ?? 0) || v instanceof CellError || compare(v, wanted) * kind < 0) continue;
      if (at < 0 || compare(v, list[at]) * kind < 0) at = i;
    }
  }
  if (at < 0) return nodes[3] && nodes[3].k !== 'missing' ? context.evaluate(nodes[3]) : fail('#N/A');
  return down ? area(out, at, 0, 1, out.columns) : area(out, 0, at, out.rows, 1);
});
add('Lookup', 'INDEX', 'range, row, [column]', 'The cell at a row and a column of a range.', ([range, r, c]) => {
  const m = matrix(range);
  let [i, j] = [whole(r), whole(c)];
  if (c === undefined && height(m) === 1) [i, j] = [1, i];
  if (i < 0 || j < 0) fail('#VALUE!');
  if (i > height(m) || j > width(m)) fail('#REF!');
  if (c === undefined && width(m) === 1) j = 1;
  return area(m, Math.max(i - 1, 0), Math.max(j - 1, 0), i ? 1 : m.rows, j ? 1 : m.columns);
});
add('Lookup', 'MATCH', 'value, range, [match type]', 'The place of a value in a row or a column. Give 0 to find only the same value.', ([value, range, mode]) => {
  const m = matrix(range);
  return found(find(single(value), m.columns === 1 ? column(m, 0) : row(m, 0), Math.sign(optional(mode, 1)))) + 1;
});
lazy('Lookup', 'CHOOSE', 'number, value, …', 'The first, second or later value, by number.', ([index, ...values], context) => context.evaluate(values[whole(context.evaluate(index)) - 1] ?? fail('#VALUE!')));
add('Lookup', 'ROW', '[cell]', 'The number of a row; of this one without a cell.', ([cell], context) => (cell === undefined ? context.row : cell instanceof Matrix && cell.ref ? cell.ref.top : fail('#VALUE!')) + 1);
add('Lookup', 'COLUMN', '[cell]', 'The number of a column; of this one without a cell.', ([cell], context) => (cell === undefined ? context.column : cell instanceof Matrix && cell.ref ? cell.ref.left : fail('#VALUE!')) + 1);
add('Lookup', 'ROWS', 'range', 'How many rows a range has.', ([range]) => height(matrix(range)));
add('Lookup', 'COLUMNS', 'range', 'How many columns a range has.', ([range]) => width(matrix(range)));

// ---- text ----

const join = (args: Value[]): string => args.flatMap(all).map(toText).join('');
add('Text', 'CONCAT', 'text, …', 'Joins texts and ranges.', join);
add('Text', 'CONCATENATE', 'text, …', 'Joins texts.', args => args.map(toText).join(''));
add('Text', 'TEXTJOIN', 'between, skip empty, text, …', 'Joins texts with a text between them.', ([between, skip, ...texts]) => texts.flatMap(all).map(toText).filter(t => t !== '' || !toBoolean(skip)).join(toText(between)));
const count = (v: Value | undefined, otherwise: number): number => {
  const n = whole(v, otherwise);
  return n < 0 ? fail('#VALUE!') : n;
};
add('Text', 'LEFT', 'text, [characters]', 'The first characters.', ([t, n]) => toText(t).slice(0, count(n, 1)));
add('Text', 'RIGHT', 'text, [characters]', 'The last characters.', ([t, n]) => {
  const text = toText(t);
  return text.slice(Math.max(text.length - count(n, 1), 0));
});
add('Text', 'MID', 'text, start, characters', 'Characters from the middle.', ([t, start, n]) => (whole(start) < 1 ? fail('#VALUE!') : toText(t).slice(whole(start) - 1, whole(start) - 1 + count(n, 0))));
add('Text', 'LEN', 'text', 'How many characters a text has.', ([t]) => toText(t).length);
add('Text', 'LOWER', 'text', 'Small letters.', ([t]) => toText(t).toLowerCase());
add('Text', 'UPPER', 'text', 'Capital letters.', ([t]) => toText(t).toUpperCase());
add('Text', 'PROPER', 'text', 'A capital at the start of each word.', ([t]) => toText(t).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, before: string, c: string) => before + c.toUpperCase()));
add('Text', 'TRIM', 'text', 'Removes spaces, but for single ones between words.', ([t]) => toText(t).replace(/ +/g, ' ').replace(/^ | $/g, ''));
add('Text', 'SUBSTITUTE', 'text, old, new, [which]', 'Replaces a part of a text, everywhere or at one of the places.', ([t, old, next, which]) => {
  const [text, from, to] = [toText(t), toText(old), toText(next)];
  if (from === '') return text;
  const parts = text.split(from);
  if (which === undefined) return parts.join(to);
  const n = whole(which);
  return n < 1 ? fail('#VALUE!') : n >= parts.length ? text : parts.slice(0, n).join(from) + to + parts.slice(n).join(from);
});
add('Text', 'REPLACE', 'text, start, characters, new', 'Replaces the characters at a place.', ([t, start, n, next]) => {
  const [text, at] = [toText(t), whole(start) - 1];
  return at < 0 ? fail('#VALUE!') : text.slice(0, at) + toText(next) + text.slice(at + count(n, 0));
});
const seek = (at: number): number => (at < 0 ? fail('#VALUE!') : at + 1);
add('Text', 'FIND', 'part, text, [start]', 'The place of a part in a text; capitals count.', ([part, t, start]) => seek(toText(t).indexOf(toText(part), whole(start, 1) - 1)));
add('Text', 'SEARCH', 'part, text, [start]', 'The place of a part in a text; * and ? stand for others.', ([part, t, start]) => {
  const from = whole(start, 1) - 1;
  const at = toText(t).slice(from).search(wildcard(toText(part), false));
  return seek(at < 0 ? -1 : at + from);
});
add('Text', 'REPT', 'text, times', 'Repeats a text.', ([t, n]) => (toText(t).length * count(n, 0) > 32767 ? fail('#VALUE!') : toText(t).repeat(count(n, 0))));
add('Text', 'TEXT', 'value, format', 'A value in a number format, such as "0.00" or "mmm yyyy".', ([v, format]) => {
  const one = single(v);
  return one instanceof CellError ? fail(one.code) : formatCell(one ?? 0, toText(format)).text;
});
add('Text', 'VALUE', 'text', 'The number that a text shows.', ([t]) => toNumber(t));
add('Text', 'EXACT', 'text, text', 'TRUE when two texts are the same, capitals too.', ([a, b]) => toText(a) === toText(b));
add('Text', 'CHAR', 'number', 'The character of a number.', ([n]) => String.fromCodePoint(Math.min(Math.max(whole(n), 1), 0x10ffff)));
add('Text', 'CODE', 'text', 'The number of the first character.', ([t]) => toText(t).codePointAt(0) ?? fail('#VALUE!'));

// ---- dates ----

const dateOf = (v: Value): Date => fromSerial(toNumber(v) < 0 ? fail('#NUM!') : toNumber(v));
const serial = (y: number, month: number, day: number): number => toSerial(Date.UTC(y, month, day));
/** Some months later; at the end of a shorter month when the day is not there. */
function months(v: Value, by: number, end = false): number {
  const d = dateOf(v);
  const last = serial(d.getUTCFullYear(), d.getUTCMonth() + by + 1, 0);
  return end ? last : Math.min(serial(d.getUTCFullYear(), d.getUTCMonth() + by, 1) + d.getUTCDate() - 1, last);
}
const dayOfWeek = (day: number): number => (Math.floor(day) + 6) % 7; // Sunday is 0
const working = (day: number, holidays: Set<number>): boolean => dayOfWeek(day) % 6 !== 0 && !holidays.has(day);
const freeDays = (v: Value | undefined): Set<number> => new Set(v === undefined ? [] : numbers([v]).map(Math.floor));

add('Date', 'TODAY', '', 'The date of today.', (_, context) => Math.floor(context.now));
add('Date', 'NOW', '', 'The date and the time.', (_, context) => context.now);
add('Date', 'DATE', 'year, month, day', 'A date from its parts.', ([y, m, d]) => {
  const n = whole(y);
  const day = serial(n < 1900 ? n + 1900 : n, whole(m) - 1, whole(d));
  return day < 0 ? fail('#NUM!') : day;
});
add('Date', 'TIME', 'hour, minute, second', 'A time from its parts.', ([h, m, s]) => (((whole(h) * 3600 + whole(m) * 60 + whole(s)) / 86400) % 1));
add('Date', 'DATEVALUE', 'text', 'The date that a text shows.', ([t]) => Math.floor(toNumber(t)));
const part = (name: string, argument: string, about: string, run: (d: Date) => number): void => add('Date', name, argument, about, ([v]) => run(dateOf(v)));
part('YEAR', 'date', 'The year of a date.', d => d.getUTCFullYear());
part('MONTH', 'date', 'The month of a date, from 1 to 12.', d => d.getUTCMonth() + 1);
part('DAY', 'date', 'The day of the month.', d => d.getUTCDate());
part('HOUR', 'time', 'The hour of a time.', d => d.getUTCHours());
part('MINUTE', 'time', 'The minute of a time.', d => d.getUTCMinutes());
part('SECOND', 'time', 'The second of a time.', d => d.getUTCSeconds());
add('Date', 'WEEKDAY', 'date, [type]', 'The day of the week: 1 is Sunday, or Monday with type 2.', ([v, type]) => {
  const day = dayOfWeek(toNumber(v));
  const kind = whole(type, 1);
  return kind === 1 ? day + 1 : kind === 2 ? ((day + 6) % 7) + 1 : kind === 3 ? (day + 6) % 7 : fail('#NUM!');
});
add('Date', 'ISOWEEKNUM', 'date', 'The number of the week; the first one has the first Thursday of the year.', ([v]) => {
  const day = Math.floor(toNumber(v));
  const thursday = day - ((dayOfWeek(day) + 6) % 7) + 3;
  return Math.floor((thursday - serial(fromSerial(thursday).getUTCFullYear(), 0, 1)) / 7) + 1;
});
add('Date', 'EDATE', 'date, months', 'The same day some months later.', ([v, n]) => months(v, whole(n)));
add('Date', 'EOMONTH', 'date, months', 'The last day of a month, some months later.', ([v, n]) => months(v, whole(n), true));
add('Date', 'DAYS', 'end, start', 'How many days lie between two dates.', ([end, start]) => Math.floor(toNumber(end)) - Math.floor(toNumber(start)));
add('Date', 'DATEDIF', 'start, end, unit', 'The full years ("Y"), months ("M") or days ("D") between two dates.', ([start, end, unit]) => {
  if (toNumber(start) > toNumber(end)) fail('#NUM!');
  const [a, b] = [dateOf(start), dateOf(end)];
  const total = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
  switch (toText(unit).toUpperCase()) {
    case 'Y': return Math.floor(total / 12);
    case 'M': return total;
    case 'YM': return total % 12;
    case 'D': return Math.floor(toNumber(end)) - Math.floor(toNumber(start));
    default: return fail('#NUM!');
  }
});
add('Date', 'NETWORKDAYS', 'start, end, [holidays]', 'How many days from Monday to Friday there are, with both ends.', ([start, end, holidays]) => {
  const [a, b, free] = [Math.floor(toNumber(start)), Math.floor(toNumber(end)), freeDays(holidays)];
  let n = 0;
  for (let day = Math.min(a, b); day <= Math.max(a, b); day++) if (working(day, free)) n++;
  return a <= b ? n : -n;
});
add('Date', 'WORKDAY', 'start, days, [holidays]', 'The date some working days later.', ([start, days, holidays]) => {
  const free = freeDays(holidays);
  let [day, left] = [Math.floor(toNumber(start)), whole(days)];
  const step = Math.sign(left);
  while (left !== 0) if (working((day += step), free)) left -= step;
  return day;
});

// ---- finance ----

/** The factor that a payment of 1 in every period grows to. */
const growth = (rate: number, periods: number): number => (rate === 0 ? periods : ((1 + rate) ** periods - 1) / rate);
const money = (name: string, args: string, about: string, run: (...n: number[]) => number): void => add('Finance', name, args, about, list => finite(run(...list.map(v => optional(v, 0)))));
money('PMT', 'rate, periods, present value, [future value], [at start]', 'The payment of a loan in each period.', (rate, n, pv, fv = 0, start = 0) => -(pv * (1 + rate) ** n + fv) / (growth(rate, n) * (1 + rate * start)));
money('FV', 'rate, periods, payment, [present value], [at start]', 'What an investment is worth at the end.', (rate, n, pmt, pv = 0, start = 0) => -(pv * (1 + rate) ** n + pmt * (1 + rate * start) * growth(rate, n)));
money('PV', 'rate, periods, payment, [future value], [at start]', 'What payments to come are worth today.', (rate, n, pmt, fv = 0, start = 0) => -(fv + pmt * (1 + rate * start) * growth(rate, n)) / (1 + rate) ** n);
money('NPER', 'rate, payment, present value, [future value], [at start]', 'How many periods a loan takes.', (rate, pmt, pv, fv = 0, start = 0) => {
  const p = pmt * (1 + rate * start);
  return rate === 0 ? -(pv + fv) / pmt : Math.log((p - fv * rate) / (p + pv * rate)) / Math.log(1 + rate);
});
const present = (rate: number, flows: number[]): number => flows.reduce((total, flow, i) => total + flow / (1 + rate) ** i, 0);
/** The rate at which a value is 0, by halving. */
function solve(f: (rate: number) => number): number {
  let [low, high] = [-0.99, 0.1];
  while (f(low) * f(high) > 0) if ((high *= 2) > 1e6) fail('#NUM!');
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2;
    if (f(low) * f(middle) <= 0) high = middle;
    else low = middle;
  }
  return round((low + high) / 2, 12);
}
add('Finance', 'RATE', 'periods, payment, present value, [future value], [at start]', 'The interest rate of a loan in each period.', args => {
  const [n, pmt, pv, fv = 0, start = 0] = args.map(v => optional(v, 0));
  return solve(rate => pv * (1 + rate) ** n + pmt * (1 + rate * start) * growth(rate, n) + fv);
});
add('Finance', 'NPV', 'rate, value, …', 'What payments at the end of each period are worth today.', ([rate, ...values]) => present(toNumber(rate), numbers(values)) / (1 + toNumber(rate)));
add('Finance', 'IRR', 'values, [guess]', 'The rate of return of payments; the first is mostly negative.', ([values]) => {
  const flows = numbers([values]);
  return flows.some(v => v > 0) && flows.some(v => v < 0) ? solve(rate => present(rate, flows)) : fail('#NUM!');
});

// ---- information ----

const about = (name: string, text: string, run: (v: Result) => boolean): void => {
  lazy('Information', name, 'value', text, ([node], context) => {
    try {
      return run(single(context.evaluate(node)));
    } catch (error) {
      if (error instanceof CellError) return run(error);
      throw error;
    }
  });
};
about('ISBLANK', 'TRUE for an empty cell.', v => v === null);
about('ISNUMBER', 'TRUE for a number.', v => typeof v === 'number');
about('ISTEXT', 'TRUE for text.', v => typeof v === 'string');
about('ISLOGICAL', 'TRUE for TRUE or FALSE.', v => typeof v === 'boolean');
about('ISERROR', 'TRUE for an error.', v => v instanceof CellError);
about('ISERR', 'TRUE for an error that is not #N/A.', v => v instanceof CellError && v.code !== '#N/A');
about('ISNA', 'TRUE for #N/A.', v => v instanceof CellError && v.code === '#N/A');
add('Information', 'ISEVEN', 'number', 'TRUE for an even number.', ([n]) => Math.trunc(toNumber(n)) % 2 === 0);
add('Information', 'ISODD', 'number', 'TRUE for an odd number.', ([n]) => Math.trunc(toNumber(n)) % 2 !== 0);
add('Information', 'NA', '', 'The error #N/A.', () => fail('#N/A'));
