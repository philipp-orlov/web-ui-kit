// Copyright (c) 2026 Philipp Orlov

// The edits of a workbook, as functions: each gives a new workbook, or null when there is nothing to do. Sheets are named by
// their place in the workbook.

import { calculatorOf, compare, CellError, Result, isKnown, styleAt } from './calc';
import { Ref, functionsOf, mapRefs, parseFormula, refsOf, shiftFormula, tidyFormula } from './formula';
import { Borders, Cell, CellStyle, Filter, MAX_COLUMNS, MAX_ROWS, Range, Scalar, Sheet, SheetChart, Workbook, cellName, contains, createSheet, overlaps, placeOf, union, usedRange } from './model';
import { fromSerial, isDateFormat, parseInput, round, toSerial } from './numfmt';

const BAD_SHEET_NAME = /[[\]:*?/\\]/;

function withSheet(book: Workbook, sheet: number, change: Partial<Sheet>): Workbook {
  return { ...book, sheets: book.sheets.map((s, i) => (i === sheet ? { ...s, ...change } : s)) };
}

const isEmpty = (cell: Cell | undefined): boolean => !cell || (cell.value === undefined && cell.formula === undefined && cell.style === undefined);

/** Puts cells into a sheet; undefined and empty ones are taken out. */
function withCells(book: Workbook, sheet: number, changes: Record<string, Cell | undefined>): Workbook {
  const cells = { ...book.sheets[sheet].cells };
  for (const [name, cell] of Object.entries(changes)) {
    if (isEmpty(cell)) delete cells[name];
    else cells[name] = cell!;
  }
  return withSheet(book, sheet, { cells });
}

const tidyStyle = (style: CellStyle): CellStyle | undefined => {
  const out = Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined && v !== false && v !== 'General')) as CellStyle;
  if (out.borders && !Object.values(out.borders).some(Boolean)) delete out.borders;
  return Object.keys(out).length ? out : undefined;
};

/** The names of the cells in a range that hold something, or of all its cells. */
function* names(sheet: Sheet, range: Range, all = false): Generator<string> {
  const size = (range.bottom - range.top + 1) * (range.right - range.left + 1);
  if (all || size < 10000) {
    for (let r = range.top; r <= range.bottom; r++) {
      for (let c = range.left; c <= range.right; c++) {
        const name = cellName(r, c);
        if (all || sheet.cells[name]) yield name;
      }
    }
    return;
  }
  for (const name in sheet.cells) {
    const { row, column } = placeOf(name);
    if (contains(range, row, column)) yield name;
  }
}

const isWholeColumns = (range: Range): boolean => range.top === 0 && range.bottom === MAX_ROWS - 1;
/** The part of a range that needs a look: whole rows and columns end with the cells. */
function clip(sheet: Sheet, range: Range): Range {
  const used = usedRange(sheet) ?? { bottom: 0, right: 0 };
  return {
    ...range,
    bottom: isWholeColumns(range) ? Math.max(used.bottom, range.top) : range.bottom,
    right: range.left === 0 && range.right === MAX_COLUMNS - 1 ? Math.max(used.right, 0) : range.right,
  };
}

// ---- contents ----

/** The format that a formula takes from what it counts with. */
function formulaFormat(book: Workbook, sheet: number, formula: string): string | undefined {
  const tree = parseFormula(formula);
  if (!tree) return undefined;
  const functions = functionsOf(tree);
  if (['TODAY', 'DATE', 'EDATE', 'EOMONTH', 'WORKDAY', 'DATEVALUE'].includes(functions[0]) && tree.k === 'call') return 'yyyy-mm-dd';
  if (functions[0] === 'NOW' && tree.k === 'call') return 'yyyy-mm-dd h:mm';
  if (functions.some(f => !/^(SUM|SUMIFS?|AVERAGE|AVERAGEIFS?|MIN|MAX|MEDIAN|SUBTOTAL|ROUND|ROUNDUP|ROUNDDOWN|LARGE|SMALL|IF|IFERROR)$/.test(f)) || /\/|"/.test(formula)) return undefined;
  const ref = refsOf(tree)[0];
  const from = ref?.sheet === undefined ? sheet : book.sheets.findIndex(s => s.name.toLowerCase() === ref.sheet!.toLowerCase());
  const format = ref && from >= 0 ? styleAt(book.sheets[from], ref.top, ref.left)?.format : undefined;
  // the days between two dates are not a date
  return isDateFormat(format) && formula.includes('-') ? undefined : format;
}

/** The content of a cell from what was typed: a formula after '=', a number, a date, true or false, or text. */
export function typedCell(book: Workbook, sheet: number, row: number, column: number, typed: string): Cell {
  const style = styleAt(book.sheets[sheet], row, column);
  const own = style && { style };
  if (typed === '') return { ...own };
  if (/^[=][^=]/.test(typed.trim())) {
    const formula = tidyFormula(typed.trim().slice(1));
    const format = style?.format ?? formulaFormat(book, sheet, formula);
    return { formula, ...(format ? { style: { ...style, format } } : own) };
  }
  if (style?.format === '@') return { value: typed, ...own };
  const { value, format } = parseInput(typed);
  const kept = style?.format && !(isDateFormat(format) && !isDateFormat(style.format)) ? style.format : format;
  return { value, ...(kept ? { style: { ...style, format: kept } } : own) };
}

/** Types into every cell of a range; references in a formula move along. */
export function enter(book: Workbook, sheet: number, range: Range, typed: string): Workbook | null {
  const changes: Record<string, Cell> = {};
  const first = typedCell(book, sheet, range.top, range.left, typed);
  if (first.formula !== undefined && !parseFormula(first.formula)) return null;
  for (const name of names(book.sheets[sheet], range, true)) {
    const { row, column } = placeOf(name);
    const cell = typedCell(book, sheet, row, column, typed);
    changes[name] = cell.formula === undefined ? cell : { ...cell, formula: shiftFormula(cell.formula, row - range.top, column - range.left) };
  }
  return withCells(book, sheet, changes);
}

/** Takes the contents away and leaves the look, or the other way round. */
export function clear(book: Workbook, sheet: number, range: Range, what: 'contents' | 'style' | 'all' = 'contents'): Workbook | null {
  const changes: Record<string, Cell | undefined> = {};
  for (const name of names(book.sheets[sheet], range)) {
    const { style, ...content } = book.sheets[sheet].cells[name];
    if (what !== 'contents' || content.value !== undefined || content.formula !== undefined) changes[name] = what === 'all' ? undefined : what === 'style' ? content : { style };
  }
  const { columnStyles } = book.sheets[sheet];
  const columns = what !== 'contents' && isWholeColumns(range) && columnStyles ? Object.entries(columnStyles).filter(([c]) => +c < range.left || +c > range.right) : null;
  if (!Object.keys(changes).length && !columns) return null;
  const next = withCells(book, sheet, changes);
  return columns ? withSheet(next, sheet, { columnStyles: Object.fromEntries(columns) }) : next;
}

// ---- looks ----

function restyle(book: Workbook, sheet: number, range: Range, change: (style: CellStyle, row: number, column: number) => CellStyle): Workbook {
  const at = book.sheets[sheet];
  const whole = isWholeColumns(range);
  const area = clip(at, range);
  const changes: Record<string, Cell> = {};
  for (const name of names(at, area, !whole)) {
    const { row, column } = placeOf(name);
    const cell = at.cells[name];
    const style = tidyStyle(change(styleAt(at, row, column) ?? {}, row, column));
    // an empty style of its own keeps a cell plain in a column that has a style
    changes[name] = { ...cell, style: style ?? (at.columnStyles?.[column] ? {} : undefined) };
  }
  const next = withCells(book, sheet, changes);
  if (!whole) return next;
  const columnStyles = { ...at.columnStyles };
  for (let c = range.left; c <= Math.min(range.right, Math.max(area.right, 51)); c++) {
    const style = tidyStyle(change(columnStyles[c] ?? {}, 1, c));
    if (style) columnStyles[c] = style;
    else delete columnStyles[c];
  }
  return withSheet(next, sheet, { columnStyles });
}

/** Changes parts of the look of the cells; a part that is given as undefined goes away. */
export const applyStyle = (book: Workbook, sheet: number, range: Range, style: Partial<CellStyle>): Workbook => restyle(book, sheet, range, old => ({ ...old, ...style }));

export type BorderSides = 'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right' | 'none';

/** Lines around and between the cells of a range. */
export function setBorders(book: Workbook, sheet: number, range: Range, sides: BorderSides, color = '#000000'): Workbook {
  const area = clip(book.sheets[sheet], range);
  const draws = (edge: boolean, side: BorderSides): boolean => sides === 'all' || (edge ? sides === 'outside' || sides === side : sides === 'inside');
  let next = restyle(book, sheet, area, (style, row, column) => {
    if (sides === 'none') return { ...style, borders: undefined };
    const borders: Borders = { ...style.borders };
    if (draws(row === area.top, 'top')) borders.top = color;
    if (draws(row === area.bottom, 'bottom')) borders.bottom = color;
    if (draws(column === area.left, 'left')) borders.left = color;
    if (draws(column === area.right, 'right')) borders.right = color;
    return { ...style, borders };
  });
  if (sides !== 'none') return next;
  // a line can belong to the neighbor
  const erase = (r: Range, side: keyof Borders): void => {
    if (r.top < 0 || r.left < 0) return;
    const cells = Object.fromEntries([...names(next.sheets[sheet], r)].map(n => [n, next.sheets[sheet].cells[n]] as const).filter(([, c]) => c.style?.borders?.[side])
      .map(([n, c]) => [n, { ...c, style: tidyStyle({ ...c.style, borders: { ...c.style!.borders, [side]: undefined } }) }]));
    next = withCells(next, sheet, cells);
  };
  erase({ ...area, top: area.top - 1, bottom: area.top - 1 }, 'bottom');
  erase({ ...area, top: area.bottom + 1, bottom: area.bottom + 1 }, 'top');
  erase({ ...area, left: area.left - 1, right: area.left - 1 }, 'right');
  erase({ ...area, left: area.right + 1, right: area.right + 1 }, 'left');
  return next;
}

/** More or fewer digits behind the point. */
export function changeDecimals(format: string | undefined, by: 1 | -1, value?: Scalar): string {
  if (!format || /^general$/i.test(format)) {
    const digits = typeof value === 'number' ? (String(round(value, 9)).split('.')[1]?.length ?? 0) : 0;
    const next = Math.max(digits + by, 0);
    return next ? `0.${'0'.repeat(next)}` : '0';
  }
  if (isDateFormat(format)) return format;
  return format.split(';').map(part => part.replace(/([#0])(?:\.(0+))?(?![\d#0.,])/, (_, last: string, zeros = '') => {
    const next = Math.max((zeros as string).length + by, 0);
    return last + (next ? '.' + '0'.repeat(next) : '');
  })).join(';');
}

// ---- rows and columns ----

export type Axis = 'row' | 'column';

const TOP = { row: ['top', 'bottom'], column: ['left', 'right'] } as const;
const LIMIT = { row: MAX_ROWS, column: MAX_COLUMNS };

/** Where a stretch of rows lies after rows came (count above 0) or went at a place; null when none of it is left. */
function shiftSpan(first: number, last: number, at: number, count: number, limit: number): [number, number] | null {
  if (count > 0) return first >= limit - count && first >= at ? null : [first >= at ? first + count : first, Math.min(last >= at ? last + count : last, limit - 1)];
  const end = at - count; // the first row that stays
  const move = (n: number): number => (n >= end ? n + count : n);
  const [a, b] = [first >= at && first < end ? end : first, last >= at && last < end ? at - 1 : last];
  return a > b ? null : [move(a), move(b)];
}

function shiftRange<T extends Range>(range: T, axis: Axis, at: number, count: number): T | null {
  const [from, to] = TOP[axis];
  const span = shiftSpan(range[from], range[to], at, count, LIMIT[axis]);
  return span && { ...range, [from]: span[0], [to]: span[1] };
}

const mapFormulas = (sheet: Sheet, change: (formula: string) => string): Sheet => {
  let cells: Sheet['cells'] | null = null;
  for (const name in sheet.cells) {
    const { formula } = sheet.cells[name];
    if (formula === undefined) continue;
    const next = change(formula);
    if (next !== formula) (cells ??= { ...sheet.cells })[name] = { ...sheet.cells[name], formula: next };
  }
  return cells ? { ...sheet, cells } : sheet;
};

function shiftKeys<T>(sizes: Record<number, T> | undefined, at: number, count: number): Record<number, T> | undefined {
  if (!sizes) return undefined;
  return Object.fromEntries(Object.entries(sizes).flatMap(([key, size]) => {
    const span = shiftSpan(+key, +key, at, count, Infinity);
    return span ? [[span[0], size]] : [];
  }));
}

function shiftLines(book: Workbook, sheet: number, axis: Axis, at: number, count: number): Workbook {
  const { name } = book.sheets[sheet];
  const moved = book.sheets.map((s, i) => mapFormulas(s, formula => mapRefs(formula, ref => {
    const here = ref.sheet === undefined ? i === sheet : ref.sheet.toLowerCase() === name.toLowerCase();
    return !here || ref.kind === (axis === 'row' ? 'columns' : 'rows') ? ref : shiftRange(ref, axis, at, count);
  })));
  const old = moved[sheet];
  const cells: Sheet['cells'] = {};
  for (const key in old.cells) {
    const place = placeOf(key);
    const span = shiftSpan(place[axis], place[axis], at, count, LIMIT[axis]);
    if (span) cells[axis === 'row' ? cellName(span[0], place.column) : cellName(place.row, span[0])] = old.cells[key];
  }
  const frozen = old.frozen && { ...old.frozen };
  const side = axis === 'row' ? 'rows' : 'columns';
  if (frozen && at < frozen[side]) frozen[side] = Math.max(at, frozen[side] + count);
  const filterRange = old.filter && shiftRange(old.filter.range, axis, at, count);
  // without its titles a filter has nothing to stand on
  const titles = axis === 'row' && count < 0 && old.filter && old.filter.range.top >= at && old.filter.range.top < at - count;
  const next: Sheet = {
    ...old,
    cells,
    frozen,
    merges: old.merges?.flatMap(m => shiftRange(m, axis, at, count) ?? []).filter(m => m.top !== m.bottom || m.left !== m.right),
    charts: old.charts?.map(c => ({ ...c, range: shiftRange(c.range, axis, at, count) ?? c.range })),
    filter: filterRange && !titles ? { range: filterRange, shown: axis === 'column' ? shiftKeys(old.filter!.shown, at, count)! : old.filter!.shown } : undefined,
    ...(axis === 'row' ? { heights: shiftKeys(old.heights, at, count) } : { widths: shiftKeys(old.widths, at, count), columnStyles: shiftKeys(old.columnStyles, at, count) }),
  };
  return { ...book, sheets: moved.map((s, i) => (i === sheet ? next : s)) };
}

/** New rows or columns before a place, with the look of those before them. */
export function insertLines(book: Workbook, sheet: number, axis: Axis, at: number, count = 1): Workbook {
  const next = shiftLines(book, sheet, axis, at, count);
  if (at === 0) return next;
  const changes: Record<string, Cell> = {};
  const { cells } = next.sheets[sheet];
  for (const name in cells) {
    const { style } = cells[name];
    const place = placeOf(name);
    if (!style || place[axis] !== at - 1) continue;
    for (let i = 0; i < count; i++) changes[axis === 'row' ? cellName(at + i, place.column) : cellName(place.row, at + i)] = { style };
  }
  return withCells(next, sheet, changes);
}

/** Takes rows or columns out; formulas that need their cells show #REF!. */
export const deleteLines = (book: Workbook, sheet: number, axis: Axis, first: number, last = first): Workbook => shiftLines(book, sheet, axis, first, first - last - 1);

/** The size of rows or columns in pixels; 0 hides them, undefined gives the normal size. */
export function resizeLines(book: Workbook, sheet: number, axis: Axis, first: number, last: number, size: number | undefined): Workbook {
  const key = axis === 'row' ? 'heights' : 'widths';
  const sizes = { ...book.sheets[sheet][key] };
  for (let i = first; i <= last; i++) {
    if (size === undefined) delete sizes[i];
    else sizes[i] = Math.max(Math.round(size), 0);
  }
  return withSheet(book, sheet, { [key]: sizes });
}

/** Shows the hidden rows or columns from one place to another again. */
export function showLines(book: Workbook, sheet: number, axis: Axis, first: number, last: number): Workbook | null {
  const key = axis === 'row' ? 'heights' : 'widths';
  const sizes = Object.entries(book.sheets[sheet][key] ?? {});
  const kept = sizes.filter(([i, size]) => size !== 0 || +i < first || +i > last);
  return kept.length === sizes.length ? null : withSheet(book, sheet, { [key]: Object.fromEntries(kept) });
}

/** The first rows and columns stay in sight. */
export const freeze = (book: Workbook, sheet: number, rows: number, columns: number): Workbook => withSheet(book, sheet, { frozen: rows || columns ? { rows, columns } : undefined });
export const showGridlines = (book: Workbook, sheet: number, show: boolean): Workbook => withSheet(book, sheet, { hideGridlines: !show });

// ---- merged cells ----

export function mergeCells(book: Workbook, sheet: number, range: Range): Workbook | null {
  const area = clip(book.sheets[sheet], range);
  if (area.top === area.bottom && area.left === area.right) return null;
  const at = book.sheets[sheet];
  const merges = [...(at.merges ?? []).filter(m => !overlaps(m, area)), area];
  // the first content is kept, as in Excel
  const filled = [...names(at, area)].filter(n => at.cells[n].value !== undefined || at.cells[n].formula !== undefined);
  const corner = cellName(area.top, area.left);
  const style = at.cells[corner]?.style;
  const cells = Object.fromEntries(filled.map(n => [n, { style: at.cells[n].style }] as [string, Cell]));
  cells[corner] = { ...(filled.length ? at.cells[filled[0]] : {}), style: { align: 'center', ...style } };
  return withSheet(withCells(book, sheet, cells), sheet, { merges });
}

export function unmergeCells(book: Workbook, sheet: number, range: Range): Workbook | null {
  const { merges = [] } = book.sheets[sheet];
  const kept = merges.filter(m => !overlaps(m, range));
  return kept.length === merges.length ? null : withSheet(book, sheet, { merges: kept });
}

/** A range made larger until no merged cell is cut. */
export function wholeMerges(sheet: Sheet, range: Range): Range {
  let out = range;
  for (;;) {
    const next = (sheet.merges ?? []).filter(m => overlaps(m, out)).reduce(union, out);
    if (next.top === out.top && next.left === out.left && next.bottom === out.bottom && next.right === out.right) return out;
    out = next;
  }
}

// ---- copy, move and fill ----

/** Copied cells; a clipping stays as it is when the workbook changes. */
export interface Clipping {
  /** Where it comes from. */
  sheet: string;
  range: Range;
  cells: Record<string, Cell>;
  merges: Range[];
}

export function copyCells(book: Workbook, sheet: number, range: Range): Clipping {
  const at = book.sheets[sheet];
  const area = clip(at, range);
  const cells: Clipping['cells'] = {};
  for (const name of names(at, area, true)) {
    const { row, column } = placeOf(name);
    const style = styleAt(at, row, column);
    if (at.cells[name] || style) cells[name] = { ...at.cells[name], ...(style && { style }) };
  }
  return { sheet: at.name, range: area, cells, merges: (at.merges ?? []).filter(m => overlaps(m, area)) };
}

/** The range that a clipping fills at a place: a larger selection is filled with copies when they fit. */
export function pasteRange({ range }: Clipping, into: Range): Range {
  const [rows, columns] = [range.bottom - range.top + 1, range.right - range.left + 1];
  const [r, c] = [into.bottom - into.top + 1, into.right - into.left + 1];
  const height = r % rows === 0 && !isWholeColumns(into) ? r : rows;
  const width = c % columns === 0 && into.right < MAX_COLUMNS - 1 ? c : columns;
  return { top: into.top, left: into.left, bottom: Math.min(into.top + height, MAX_ROWS) - 1, right: Math.min(into.left + width, MAX_COLUMNS) - 1 };
}

export function pasteCells(book: Workbook, sheet: number, clipping: Clipping, into: Range, what: 'all' | 'values' | 'style' = 'all'): Workbook {
  const area = pasteRange(clipping, into);
  const { range } = clipping;
  const [rows, columns] = [range.bottom - range.top + 1, range.right - range.left + 1];
  const source = book.sheets.findIndex(s => s.name === clipping.sheet);
  const changes: Record<string, Cell | undefined> = {};
  const at = book.sheets[sheet];
  // copied while they are read, for the result of a formula is that of the place it comes from
  const results = what === 'values' && source >= 0 ? calculatorOf(book) : null;
  for (const name of names(at, area, true)) {
    const place = placeOf(name);
    const from = { row: range.top + ((place.row - area.top) % rows), column: range.left + ((place.column - area.left) % columns) };
    const cell = clipping.cells[cellName(from.row, from.column)];
    if (what === 'all') changes[name] = cell && { ...cell, ...(cell.formula !== undefined && { formula: shiftFormula(cell.formula, place.row - from.row, place.column - from.column) }) };
    else if (what === 'style') {
      const { style: _, ...content } = at.cells[name] ?? {};
      changes[name] = { ...content, ...(cell?.style && { style: cell.style }) };
    } else {
      const result: Result = cell?.formula === undefined ? cell?.value ?? null : results ? results.value(source, from.row, from.column) : cell.value ?? null;
      const style = at.cells[name]?.style;
      changes[name] = { ...(result === null ? {} : { value: result instanceof CellError ? result.code : result }), ...(style && { style }) };
    }
  }
  const next = withCells(book, sheet, changes);
  if (what !== 'all') return next;
  const merges = (at.merges ?? []).filter(m => !overlaps(m, area));
  for (let r = area.top; r <= area.bottom; r += rows) {
    for (let c = area.left; c <= area.right; c += columns) {
      for (const m of clipping.merges) merges.push({ top: m.top - range.top + r, bottom: m.bottom - range.top + r, left: m.left - range.left + c, right: m.right - range.left + c });
    }
  }
  return withSheet(next, sheet, { merges });
}

/** Rows of text from another program, as if they were typed. */
export function pasteText(book: Workbook, sheet: number, rows: string[][], into: Range): Workbook {
  const changes: Record<string, Cell> = {};
  // one text goes into every selected cell
  const one = rows.length === 1 && rows[0].length === 1;
  const place = (r: number, c: number, text: string): void => {
    if (r < MAX_ROWS && c < MAX_COLUMNS) {
      const cell = typedCell(book, sheet, r, c, text);
      changes[cellName(r, c)] = cell.formula !== undefined && !parseFormula(cell.formula) ? { value: text } : cell;
    }
  };
  const area = clip(book.sheets[sheet], into);
  if (one) for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) place(r, c, rows[0][0]);
  else rows.forEach((row, r) => row.forEach((text, c) => place(into.top + r, into.left + c, text)));
  return withCells(book, sheet, changes);
}

/** Moves cells, also to another sheet; the references to them follow. */
export function moveCells(book: Workbook, sheet: number, range: Range, toSheet: number, row: number, column: number): Workbook | null {
  const from = book.sheets[sheet];
  const area = clip(from, range);
  const [down, across] = [row - area.top, column - area.left];
  if (sheet === toSheet && !down && !across) return null;
  const target = { top: row, left: column, bottom: area.bottom + down, right: area.right + across };
  if (target.top < 0 || target.left < 0 || target.bottom >= MAX_ROWS || target.right >= MAX_COLUMNS) return null;
  const clipping = copyCells(book, sheet, area);
  const destination = book.sheets[toSheet].name;
  const at = (ref: Ref, own: string): string => (ref.sheet ?? own).toLowerCase();
  const inside = (ref: Ref, outer: Range): boolean => ref.top >= outer.top && ref.bottom <= outer.bottom && ref.left >= outer.left && ref.right <= outer.right;
  // "own" is the sheet that the formula was written in, "now" the one that it is in after the move
  const follow = (formula: string, own: string, now: string): string => mapRefs(formula, ref => {
    const sheetName = at(ref, own);
    if (sheetName === from.name.toLowerCase() && inside(ref, area)) {
      const next = { ...ref, top: ref.top + down, bottom: ref.bottom + down, left: ref.left + across, right: ref.right + across };
      return { ...next, sheet: ref.sheet === undefined && destination === now ? undefined : destination };
    }
    return ref.sheet === undefined && own !== now ? { ...ref, sheet: own } : ref;
  });
  let next = clear(book, sheet, area, 'all') ?? book;
  next = withSheet(next, sheet, { merges: (from.merges ?? []).filter(m => !overlaps(m, area)) });
  next = { ...next, sheets: next.sheets.map(s => mapFormulas(s, f => follow(f, s.name, s.name))) };
  const cells = Object.fromEntries([...names(book.sheets[toSheet], target, true)].map(name => {
    const place = placeOf(name);
    const cell = clipping.cells[cellName(place.row - down, place.column - across)];
    return [name, cell?.formula === undefined ? cell : { ...cell, formula: follow(cell.formula, from.name, destination) }];
  }));
  next = withCells(next, toSheet, cells);
  const merges = (next.sheets[toSheet].merges ?? []).filter(m => !overlaps(m, target));
  for (const m of clipping.merges) merges.push({ top: m.top + down, bottom: m.bottom + down, left: m.left + across, right: m.right + across });
  return withSheet(next, toSheet, { merges });
}

const WORDS = [
  ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
];

/** What a row of cells goes on with: the content at a place, which is negative before the first one. */
function series(cells: (Cell | undefined)[]): ((i: number) => Cell) | null {
  const values = cells.map(c => (c?.formula === undefined ? c?.value : undefined));
  const n = values.length;
  if (values.every(v => typeof v === 'number')) {
    const list = values as number[];
    const date = isDateFormat(cells[0]?.style?.format);
    if (n === 1) return date ? i => ({ value: list[0] + i }) : null;
    if (date) {
      const dates = list.map(fromSerial);
      const steps = dates.slice(1).map((d, i) => (d.getUTCFullYear() - dates[i].getUTCFullYear()) * 12 + d.getUTCMonth() - dates[i].getUTCMonth());
      const [first] = dates;
      if (steps[0] !== 0 && steps.every(s => s === steps[0]) && dates.every(d => d.getUTCDate() === first.getUTCDate())) return i => ({ value: toSerial(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + steps[0] * i, first.getUTCDate())) });
    }
    // a straight line through the numbers, as Excel draws it
    const middle = (n - 1) / 2;
    const mean = list.reduce((a, b) => a + b, 0) / n;
    const slope = list.reduce((a, v, i) => a + (i - middle) * (v - mean), 0) / list.reduce((a, _, i) => a + (i - middle) ** 2, 0);
    return i => ({ value: round(mean + slope * (i - middle), 10) });
  }
  if (!values.every(v => typeof v === 'string')) return null;
  const texts = values as string[];
  const words = WORDS.find(w => texts.every(t => w.includes(t)));
  if (words) {
    const step = n > 1 ? words.indexOf(texts[1]) - words.indexOf(texts[0]) : 1;
    return i => ({ value: words[(((words.indexOf(texts[0]) + step * i) % words.length) + words.length) % words.length] });
  }
  // Week 1, Week 2
  const parts = texts.map(t => /^(.*?)(\d{1,9})$/.exec(t));
  if (!parts.every(p => p && p[1] === parts[0]![1])) return null;
  const [start, step] = [+parts[0]![2], n > 1 ? +parts[1]![2] - +parts[0]![2] : 1];
  return i => ({ value: parts[0]![1] + Math.abs(start + step * i) });
}

/** Goes on with a range into the larger one around it: with a series, or with copies whose references move along. */
export function fillCells(book: Workbook, sheet: number, from: Range, to: Range): Workbook | null {
  const at = book.sheets[sheet];
  const down = to.top !== from.top || to.bottom !== from.bottom;
  const [start, end] = down ? [from.top, from.bottom] : [from.left, from.right];
  const [first, last] = down ? [to.top, to.bottom] : [to.left, to.right];
  if (first === start && last === end) return null;
  const n = end - start + 1;
  const changes: Record<string, Cell | undefined> = {};
  for (let line = down ? from.left : from.top; line <= (down ? from.right : from.bottom); line++) {
    const name = (i: number): string => (down ? cellName(i, line) : cellName(line, i));
    const source = Array.from({ length: n }, (_, i) => at.cells[name(start + i)]);
    const next = series(source);
    for (let i = first; i <= last; i++) {
      if (i >= start && i <= end) continue;
      const k = (((i - start) % n) + n) % n;
      const cell = source[k];
      const by = i - (start + k);
      const content = next ? next(i - start) : cell && (cell.formula === undefined ? { value: cell.value } : { formula: shiftFormula(cell.formula, down ? by : 0, down ? 0 : by) });
      changes[name(i)] = content && { ...content, ...(cell?.style && { style: cell.style }) };
    }
  }
  return withCells(book, sheet, changes);
}

// ---- sort and filter ----

/** The range with content around a cell, for a sort or a filter without a selection. */
export function regionAt(sheet: Sheet, row: number, column: number): Range {
  const used = usedRange(sheet);
  let range = { top: row, left: column, bottom: row, right: column };
  const filled = (r: Range): boolean => [...names(sheet, r)].some(n => sheet.cells[n].value !== undefined || sheet.cells[n].formula !== undefined);
  for (let grown = !!used; grown; ) {
    grown = false;
    for (const [side, by] of [['top', -1], ['left', -1], ['bottom', 1], ['right', 1]] as const) {
      const opposite = ({ top: 'bottom', left: 'right', bottom: 'top', right: 'left' } as const)[side];
      const at = range[side] + by;
      if (at >= 0 && at <= (side === 'top' || side === 'bottom' ? used!.bottom : used!.right) && filled({ ...range, [side]: at, [opposite]: at })) {
        range = { ...range, [side]: at };
        grown = true;
      }
    }
  }
  return range;
}

/** Whether the first row looks like titles: text above something that is not. */
export function hasTitles(book: Workbook, sheet: number, range: Range): boolean {
  if (range.top === range.bottom) return false;
  const calculator = calculatorOf(book);
  const { cells } = book.sheets[sheet];
  let different = false;
  for (let c = range.left; c <= range.right; c++) {
    const [a, b] = [calculator.value(sheet, range.top, c), calculator.value(sheet, range.top + 1, c)];
    if (a !== null && typeof a !== 'string') return false;
    if (typeof a === 'string' && typeof b === 'number') different = true;
    if (cells[cellName(range.top, c)]?.style?.bold && !cells[cellName(range.top + 1, c)]?.style?.bold) different = true;
  }
  return different;
}

/** Puts the rows of a range in the order of one column; empty cells come last. */
export function sortRows(book: Workbook, sheet: number, range: Range, column: number, descending = false, titles = hasTitles(book, sheet, clip(book.sheets[sheet], range))): Workbook | null {
  const at = book.sheets[sheet];
  const area = clip(at, range);
  const top = area.top + (titles ? 1 : 0);
  if (top >= area.bottom || at.merges?.some(m => overlaps(m, { ...area, top }) && m.top !== m.bottom)) return null;
  const calculator = calculatorOf(book);
  const rows = Array.from({ length: area.bottom - top + 1 }, (_, i) => ({ row: top + i, value: calculator.value(sheet, top + i, column) }));
  const rank = (v: Result): number => (v === null ? 2 : v instanceof CellError ? 1 : 0);
  rows.sort((a, b) => rank(a.value) - rank(b.value) || (rank(a.value) ? 0 : compare(a.value, b.value) * (descending ? -1 : 1)));
  if (rows.every((r, i) => r.row === top + i)) return null;
  const changes: Record<string, Cell | undefined> = {};
  rows.forEach(({ row }, i) => {
    for (let c = area.left; c <= area.right; c++) {
      const cell = at.cells[cellName(row, c)];
      changes[cellName(top + i, c)] = cell?.formula === undefined ? cell : { ...cell, formula: shiftOwnRow(cell.formula, row, top + i) };
    }
  });
  return withCells(book, sheet, changes);
}

/** In a sorted row, only the references to that same row move with it. */
const shiftOwnRow = (formula: string, from: number, to: number): string => mapRefs(formula, ref => (ref.sheet === undefined && ref.top === from && ref.bottom === from && !ref.fixed.top ? { ...ref, top: to, bottom: to } : ref));

/** The arrows for a filter on the first row of a range, or none. */
export const setFilter = (book: Workbook, sheet: number, filter: Filter | undefined): Workbook => withSheet(book, sheet, { filter });

/** The texts that a filtered column shows; undefined shows all. */
export function filterColumn(book: Workbook, sheet: number, column: number, texts: string[] | undefined): Workbook | null {
  const { filter } = book.sheets[sheet];
  if (!filter) return null;
  const { [column]: _, ...shown } = filter.shown;
  return setFilter(book, sheet, { ...filter, shown: texts ? { ...shown, [column]: texts } : shown });
}

// ---- sheets ----

/** Why a sheet cannot have a name, or null when it can. */
export function sheetNameProblem(book: Workbook, sheet: number, name: string): string | null {
  if (!name.trim()) return 'Type a name.';
  if (name.length > 31) return 'A name has at most 31 characters.';
  if (BAD_SHEET_NAME.test(name) || /^'|'$/.test(name)) return 'A name cannot have any of [ ] : * ? / \\, or an apostrophe at an end.';
  return book.sheets.some((s, i) => i !== sheet && s.name.toLowerCase() === name.trim().toLowerCase()) ? 'Another sheet has this name.' : null;
}

function freeName(book: Workbook, base: string): string {
  const stem = base.replace(/ \d+$/, '').slice(0, 27);
  for (let n = 1; ; n++) if (!book.sheets.some(s => s.name.toLowerCase() === `${stem} ${n}`.toLowerCase())) return `${stem} ${n}`;
}

const insertSheet = (book: Workbook, at: number, sheet: Sheet): Workbook => ({ ...book, sheets: [...book.sheets.slice(0, at), sheet, ...book.sheets.slice(at)] });
export const addSheet = (book: Workbook, after = book.sheets.length - 1): Workbook => insertSheet(book, after + 1, createSheet(freeName(book, 'Sheet')));
export const duplicateSheet = (book: Workbook, sheet: number): Workbook => insertSheet(book, sheet + 1, { ...book.sheets[sheet], name: freeName(book, book.sheets[sheet].name) });

export function moveSheet(book: Workbook, sheet: number, to: number): Workbook | null {
  if (to < 0 || to >= book.sheets.length || to === sheet) return null;
  const rest = book.sheets.filter((_, i) => i !== sheet);
  return { ...book, sheets: [...rest.slice(0, to), book.sheets[sheet], ...rest.slice(to)] };
}

const renameRefs = (book: Workbook, old: string, change: (ref: Ref) => Ref | null): Sheet[] => book.sheets.map(s => mapFormulas(s, f => mapRefs(f, ref => (ref.sheet?.toLowerCase() === old.toLowerCase() ? change(ref) : ref))));

export function renameSheet(book: Workbook, sheet: number, name: string): Workbook | null {
  const old = book.sheets[sheet].name;
  const next = name.trim();
  if (next === old || sheetNameProblem(book, sheet, next)) return null;
  return { ...book, sheets: renameRefs(book, old, ref => ({ ...ref, sheet: next })).map((s, i) => (i === sheet ? { ...s, name: next } : s)) };
}

/** Takes a sheet out, but not the last one. */
export function deleteSheet(book: Workbook, sheet: number): Workbook | null {
  if (book.sheets.length < 2) return null;
  return { ...book, sheets: renameRefs(book, book.sheets[sheet].name, () => null).filter((_, i) => i !== sheet) };
}

// ---- charts ----

export function addChart(book: Workbook, sheet: number, chart: Omit<SheetChart, 'id'>): { book: Workbook; id: string } {
  const { charts = [] } = book.sheets[sheet];
  const id = `chart${1 + Math.max(0, ...charts.map(c => parseInt(c.id.slice(5), 10) || 0))}`;
  return { book: withSheet(book, sheet, { charts: [...charts, { id, ...chart }] }), id };
}

export const updateChart = (book: Workbook, sheet: number, id: string, change: Partial<SheetChart>): Workbook => withSheet(book, sheet, { charts: book.sheets[sheet].charts?.map(c => (c.id === id ? { ...c, ...change } : c)) });
export const deleteChart = (book: Workbook, sheet: number, id: string): Workbook => withSheet(book, sheet, { charts: book.sheets[sheet].charts?.filter(c => c.id !== id) });

// ---- find and replace ----

export interface Place {
  sheet: number;
  row: number;
  column: number;
}

export interface FindOptions {
  matchCase?: boolean;
  wholeCells?: boolean;
}

const finder = (query: string, { matchCase, wholeCells }: FindOptions): RegExp => {
  const body = query.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  return new RegExp(wholeCells ? `^${body}$` : body, matchCase ? 'g' : 'gi');
};

/** The cells of all sheets that show a text, row by row; not those that a filter hides. */
export function findCells(book: Workbook, query: string, options: FindOptions = {}): Place[] {
  if (!query) return [];
  const calculator = calculatorOf(book);
  const pattern = finder(query, options);
  return book.sheets.flatMap((s, sheet) => Object.keys(s.cells).map(name => ({ sheet, ...placeOf(name) }))
    .filter(p => !calculator.filtered(sheet).has(p.row) && calculator.text(sheet, p.row, p.column).search(pattern) >= 0)
    .sort((a, b) => a.row - b.row || a.column - b.column));
}

/** Replaces a text in the contents of cells. In a formula it is replaced in what was typed, not in the result. */
export function replaceCells(book: Workbook, places: Place[], query: string, replacement: string, options: FindOptions = {}): Workbook | null {
  const pattern = finder(query, options);
  let next = book;
  for (const [sheet] of book.sheets.entries()) {
    const changes: Record<string, Cell> = {};
    for (const p of places) {
      if (p.sheet !== sheet) continue;
      const name = cellName(p.row, p.column);
      const cell = book.sheets[sheet].cells[name];
      if (cell.formula !== undefined) {
        const formula = cell.formula.replace(pattern, () => replacement);
        if (formula !== cell.formula && isKnown(formula)) changes[name] = { ...cell, formula };
        continue;
      }
      const old = typeof cell.value === 'number' ? String(cell.value) : cell.value;
      if (typeof old !== 'string') continue;
      const text = old.replace(pattern, () => replacement);
      if (text !== old) changes[name] = { ...cell, value: typeof cell.value === 'number' ? parseInput(text).value : text };
    }
    if (Object.keys(changes).length) next = withCells(next, sheet, changes);
  }
  return next === book ? null : next;
}

// ---- totals ----

/** A formula for the numbers above a cell, or else to its left: SUM(B2:B9). */
export function totalFormula(book: Workbook, sheet: number, row: number, column: number, name = 'SUM'): string {
  const calculator = calculatorOf(book);
  const number = (r: number, c: number): boolean => typeof calculator.value(sheet, r, c) === 'number';
  let r = row;
  while (r > 0 && number(r - 1, column)) r--;
  if (r < row) return `${name}(${cellName(r, column)}:${cellName(row - 1, column)})`;
  let c = column;
  while (c > 0 && number(row, c - 1)) c--;
  return c < column ? `${name}(${cellName(row, c)}:${cellName(row, column - 1)})` : `${name}()`;
}

/** The numbers of a selection, for the status bar. */
export function summary(book: Workbook, sheet: number, range: Range): { count: number; numbers: number; sum: number; average: number; min: number; max: number } {
  const calculator = calculatorOf(book);
  const at = book.sheets[sheet];
  const hidden = calculator.filtered(sheet);
  let [count, numbers, sum, min, max] = [0, 0, 0, Infinity, -Infinity];
  for (const name of names(at, clip(at, range))) {
    const { row, column } = placeOf(name);
    const value = hidden.has(row) ? null : calculator.value(sheet, row, column);
    if (value !== null) count++;
    if (typeof value !== 'number') continue;
    numbers++;
    sum += value;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return { count, numbers, sum: round(sum, 10), average: sum / numbers, min, max };
}

/** The part of the sheet to print or to write as text: all that is used, charts not counted. */
export function rowsOfText(book: Workbook, sheet: number, range = usedRange(book.sheets[sheet])): string[][] {
  if (!range) return [];
  const calculator = calculatorOf(book);
  const area = clip(book.sheets[sheet], range);
  return Array.from({ length: area.bottom - area.top + 1 }, (_, r) => Array.from({ length: area.right - area.left + 1 }, (_, c) => calculator.text(sheet, area.top + r, area.left + c)));
}
