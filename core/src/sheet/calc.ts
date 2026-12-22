// Copyright (c) 2026 Philipp Orlov

// The results of the formulas, worked out when they are asked for: a calculator belongs to one workbook, keeps what it has
// found, and is dropped with the workbook at the next edit. References are known before a formula runs, so that a long
// chain needs no deep recursion, and a circle is found.

import { Node, Ref, functionsOf, parseFormula, refsOf } from './formula';
import { FUNCTIONS } from './functions';
import { Cell, CellStyle, Filter, Scalar, Sheet, Workbook, cellName, placeOf, usedRange } from './model';
import { formatCell, nowSerial, parseInput } from './numfmt';

/** #N/A, #DIV/0! and the like. */
export class CellError {
  constructor(readonly code: string) {}
}

export type Result = Scalar | null | CellError;

/** The values of a range, or of a calculation with one. Beyond its edges it is empty. */
export class Matrix {
  constructor(readonly rows: number, readonly columns: number, readonly at: (row: number, column: number) => Result, /** For a range of cells: where it is, all of it. */ readonly ref?: Ref) {}
  *values(): Generator<Result> {
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.columns; c++) yield this.at(r, c);
  }
}

export type Value = Result | Matrix;

/** What a function can ask about its place. */
export interface Context {
  row: number;
  column: number;
  now: number;
  evaluate(node: Node): Value;
  /** For SUBTOTAL: the values that a filter leaves, without other subtotals. */
  visible(matrix: Matrix): Result[];
}

// ---- values as what a function needs; an error is thrown, and caught at the cell or by IFERROR ----

export const fail = (code: string): never => {
  throw new CellError(code);
};

export const single = (v: Value): Result => (v instanceof Matrix ? v.at(0, 0) : v);

export function toNumber(value: Value): number {
  const v = single(value);
  if (v instanceof CellError) throw v;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null) return 0;
  const parsed = parseInput(v).value;
  return typeof parsed === 'number' ? parsed : fail('#VALUE!');
}

export function toText(value: Value): string {
  const v = single(value);
  if (v instanceof CellError) throw v;
  return formatCell(v).text;
}

export function toBoolean(value: Value): boolean {
  const v = single(value);
  if (v instanceof CellError) throw v;
  if (typeof v !== 'string') return !!v;
  return /^true$/i.test(v) || (/^false$/i.test(v) ? false : fail('#VALUE!'));
}

/** Less than 0, 0 or more, in Excel's order: numbers, text, FALSE, TRUE. */
export function compare(a: Result, b: Result): number {
  if (a instanceof CellError) throw a;
  if (b instanceof CellError) throw b;
  const empty = (other: Result): Scalar => (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0);
  const [x, y] = [a ?? empty(b), b ?? empty(a)];
  const rank = (v: Scalar): number => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === 'string') return x.toLowerCase() === (y as string).toLowerCase() ? 0 : x.localeCompare(y as string, undefined, { sensitivity: 'accent' });
  if (x === y) return 0;
  // the last bits do not count: 0.1 + 0.2 is 0.3
  return Number((+x).toPrecision(15)) === Number((+y).toPrecision(15)) ? 0 : +x - +y;
}

function operate(op: string, a: Result, b: Result): Result {
  switch (op) {
    case '&': return toText(a) + toText(b);
    case '=': return compare(a, b) === 0;
    case '<>': return compare(a, b) !== 0;
    case '<': return compare(a, b) < 0;
    case '>': return compare(a, b) > 0;
    case '<=': return compare(a, b) <= 0;
    case '>=': return compare(a, b) >= 0;
  }
  const [x, y] = [toNumber(a), toNumber(b)];
  let result: number;
  switch (op) {
    case '+':
    case '-':
      result = op === '+' ? x + y : x - y;
      if (Math.abs(result) < Math.abs(x) * 1e-15) result = 0; // 0.3 - 0.1 - 0.2
      break;
    case '*': result = x * y; break;
    case '/': result = y === 0 ? fail('#DIV/0!') : x / y; break;
    default: result = x === 0 && y === 0 ? fail('#NUM!') : x ** y;
  }
  return Number.isFinite(result) ? result : fail('#NUM!');
}

const attempt = (run: () => Result): Result => {
  try {
    return run();
  } catch (error) {
    if (error instanceof CellError) return error;
    throw error;
  }
};

/** One value at a time, over ranges too; a single row, column or value goes with all of the other side. */
function broadcast(a: Value, b: Value, run: (x: Result, y: Result) => Result): Value {
  if (!(a instanceof Matrix) && !(b instanceof Matrix)) return run(a, b);
  const size = (v: Value): [number, number] => (v instanceof Matrix ? [v.rows, v.columns] : [1, 1]);
  const pick = (v: Value, r: number, c: number): Result => (v instanceof Matrix ? v.at(v.rows === 1 ? 0 : r, v.columns === 1 ? 0 : c) : v);
  const [[r, c], [s, d]] = [size(a), size(b)];
  return new Matrix(Math.max(r, s), Math.max(c, d), (row, column) => attempt(() => run(pick(a, row, column), pick(b, row, column))));
}

// ---- the workbook as the calculator reads it ----

interface Entry {
  cell: Cell;
  tree?: Node | null;
}

/** The cells by column and row, and how many formulas each column has. */
interface Lookup {
  columns: Entry[][];
  formulas: number[];
}

const lookups = new WeakMap<Sheet['cells'], Lookup>();
const trees = new Map<string, Node | null>();

function treeOf(formula: string): Node | null {
  let tree = trees.get(formula);
  if (tree === undefined) {
    if (trees.size > 50000) trees.clear();
    trees.set(formula, (tree = parseFormula(formula)));
  }
  return tree;
}

/** Whether the calculator can work a formula out: it is well-formed and has only functions that it knows. */
export const isKnown = (formula: string): boolean => {
  const tree = treeOf(formula);
  return !!tree && functionsOf(tree).every(name => name in FUNCTIONS);
};

function lookupOf(cells: Sheet['cells']): Lookup {
  let lookup = lookups.get(cells);
  if (lookup) return lookup;
  lookup = { columns: [], formulas: [] };
  for (const name in cells) {
    const { row, column } = placeOf(name);
    const cell = cells[name];
    const entry: Entry = { cell };
    if (cell.formula !== undefined) {
      entry.tree = isKnown(cell.formula) ? treeOf(cell.formula) : null;
      lookup.formulas[column] = (lookup.formulas[column] ?? 0) + 1;
    }
    (lookup.columns[column] ??= [])[row] = entry;
  }
  lookups.set(cells, lookup);
  return lookup;
}

const CYCLE = new CellError('#CYCLE!');
const REF = new CellError('#REF!');

interface Step {
  sheet: number;
  row: number;
  column: number;
  opened?: boolean;
}

export class Calculator {
  /** The results of formulas: by sheet, column and row; undefined while not known. */
  private readonly results: (Result | undefined)[][][];
  private readonly open = new Set<string>();
  private readonly hidden = new Map<number, Set<number>>();
  private readonly sheetIndex: Map<string, number>;
  private readonly now = nowSerial();

  constructor(readonly book: Workbook) {
    this.results = book.sheets.map(() => []);
    this.sheetIndex = new Map(book.sheets.map((s, i) => [s.name.toLowerCase(), i]));
  }

  /** What a cell holds or its formula gives; '#CYCLE!' for one that depends on itself. */
  value(sheet: number, row: number, column: number): Result {
    const known = this.peek(sheet, row, column);
    if (known !== undefined) return known;
    const steps: Step[] = [{ sheet, row, column }];
    while (steps.length) {
      const step = steps[steps.length - 1];
      const key = `${step.sheet}:${step.row}:${step.column}`;
      if (this.peek(step.sheet, step.row, step.column) !== undefined && !step.opened) steps.pop();
      else if (step.opened) {
        const result = this.run(step);
        ((this.results[step.sheet][step.column] ??= []))[step.row] = result;
        this.open.delete(key);
        steps.pop();
      } else {
        step.opened = true;
        this.open.add(key);
        const { tree } = lookupOf(this.book.sheets[step.sheet].cells).columns[step.column][step.row];
        for (const ref of refsOf(tree!)) this.need(ref, step.sheet, steps);
      }
    }
    return this.peek(sheet, row, column)!;
  }

  /** The rows that the filter of a sheet hides. */
  filtered(sheet: number): Set<number> {
    let rows = this.hidden.get(sheet);
    if (rows) return rows;
    this.hidden.set(sheet, (rows = new Set()));
    const filter = this.book.sheets[sheet].filter;
    if (!filter) return rows;
    const columns = Object.entries(filter.shown).map(([c, texts]) => [+c, new Set(texts)] as const);
    if (columns.length) for (let r = filter.range.top + 1; r <= filter.range.bottom; r++) if (columns.some(([c, texts]) => !texts.has(this.text(sheet, r, c)))) rows.add(r);
    return rows;
  }

  /** A cell as it is shown. */
  text(sheet: number, row: number, column: number): string {
    return this.shown(sheet, row, column).text;
  }

  shown(sheet: number, row: number, column: number): { text: string; color?: string } {
    const value = this.value(sheet, row, column);
    return value instanceof CellError ? { text: value.code } : formatCell(value, styleAt(this.book.sheets[sheet], row, column)?.format);
  }

  /** The value when no work is needed for it. */
  private peek(sheet: number, row: number, column: number): Result | undefined {
    const entry = lookupOf(this.book.sheets[sheet].cells).columns[column]?.[row];
    if (!entry) return null;
    const { cell, tree } = entry;
    if (cell.formula === undefined) return cell.value ?? null;
    if (!tree) {
      // the last result that the file had, for what cannot be worked out here
      if (cell.value === undefined) return new CellError('#NAME?');
      return typeof cell.value === 'string' && /^#[A-Z/0]+[?!]?$/.test(cell.value) ? new CellError(cell.value) : cell.value;
    }
    return this.results[sheet][column]?.[row];
  }

  /** Puts the formulas under a reference on the list of what comes first. */
  private need(ref: Ref, from: number, steps: Step[]): void {
    const sheet = this.sheetOf(ref, from);
    if (sheet === undefined) return;
    const { formulas, columns } = lookupOf(this.book.sheets[sheet].cells);
    for (let c = ref.left; c <= Math.min(ref.right, formulas.length - 1); c++) {
      if (!formulas[c]) continue;
      const entries = columns[c];
      for (let r = ref.top; r <= Math.min(ref.bottom, entries.length - 1); r++) {
        if (entries[r]?.tree && this.results[sheet][c]?.[r] === undefined && !this.open.has(`${sheet}:${r}:${c}`)) steps.push({ sheet, row: r, column: c });
      }
    }
  }

  private sheetOf(ref: Ref, from: number): number | undefined {
    return ref.sheet === undefined ? from : this.sheetIndex.get(ref.sheet.toLowerCase());
  }

  private run({ sheet, row, column }: Step): Result {
    const { tree } = lookupOf(this.book.sheets[sheet].cells).columns[column][row];
    const context: Context = {
      row, column, now: this.now,
      evaluate: node => this.evaluate(node, sheet, context),
      visible: matrix => {
        const { ref } = matrix;
        if (!ref) return [...matrix.values()];
        const at = this.sheetOf(ref, sheet)!;
        const hidden = this.filtered(at);
        const { columns } = lookupOf(this.book.sheets[at].cells);
        const out: Result[] = [];
        for (let r = 0; r < matrix.rows; r++) {
          if (hidden.has(ref.top + r)) continue;
          for (let c = 0; c < matrix.columns; c++) if (!/^SUBTOTAL\(/i.test(columns[ref.left + c]?.[ref.top + r]?.cell.formula ?? '')) out.push(matrix.at(r, c));
        }
        return out;
      },
    };
    return attempt(() => {
      const result = single(this.evaluate(tree!, sheet, context));
      return result ?? 0; // =A1 of an empty cell
    });
  }

  private evaluate(node: Node, sheet: number, context: Context): Value {
    switch (node.k) {
      case 'value': return node.value;
      case 'error': return fail(node.code);
      case 'missing': return null;
      case 'ref': return this.read(node.ref, sheet);
      case 'unary': {
        const sign = node.op === '-' ? -1 : 1;
        return broadcast(this.evaluate(node.a, sheet, context), null, a => (node.op === '%' ? toNumber(a) / 100 : sign > 0 ? a : -toNumber(a)));
      }
      case 'binary': return broadcast(this.evaluate(node.a, sheet, context), this.evaluate(node.b, sheet, context), (a, b) => operate(node.op, a, b));
      case 'call': return FUNCTIONS[node.name].run(node.args, context);
    }
  }

  private read(ref: Ref, from: number): Value {
    const sheet = this.sheetOf(ref, from);
    if (sheet === undefined) throw REF;
    const get = (row: number, column: number): Result => {
      const known = this.peek(sheet, row, column);
      return known === undefined ? CYCLE : known;
    };
    // whole columns end where the cells do
    const end = usedRange(this.book.sheets[sheet]) ?? { bottom: 0, right: 0 };
    const rows = Math.max(Math.min(ref.bottom, end.bottom) - ref.top + 1, 1);
    const columns = Math.max(Math.min(ref.right, end.right) - ref.left + 1, 1);
    return new Matrix(rows, columns, (r, c) => (r < 0 || c < 0 || ref.top + r > ref.bottom || ref.left + c > ref.right ? null : get(ref.top + r, ref.left + c)), ref);
  }
}

const calculators = new WeakMap<Workbook, Calculator>();

/** The calculator of a workbook, with the results that it has so far. */
export function calculatorOf(book: Workbook): Calculator {
  let calculator = calculators.get(book);
  if (!calculator) calculators.set(book, (calculator = new Calculator(book)));
  return calculator;
}

/** The style of a cell: its own, or that of its column. */
export const styleAt = (sheet: Sheet, row: number, column: number): CellStyle | undefined => sheet.cells[cellName(row, column)]?.style ?? sheet.columnStyles?.[column];

/** The texts that a filtered column has, for its menu. */
export function filterTexts(book: Workbook, sheet: number, filter: Filter, column: number): string[] {
  const calculator = calculatorOf(book);
  const seen = new Map<string, Result>();
  for (let r = filter.range.top + 1; r <= filter.range.bottom; r++) {
    const text = calculator.text(sheet, r, column);
    if (!seen.has(text)) seen.set(text, calculator.value(sheet, r, column));
  }
  const order = (v: Result): Result => (v instanceof CellError ? v.code : v);
  return [...seen].sort(([, a], [, b]) => compare(order(a), order(b))).map(([text]) => text);
}
