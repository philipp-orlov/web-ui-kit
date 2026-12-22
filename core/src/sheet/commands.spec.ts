// Copyright (c) 2026 Philipp Orlov

import { describe, expect, it } from 'vitest';

import { calculatorOf, filterTexts } from './calc';
import { chartData, chartSvg } from './charts';
import { addChart, addSheet, applyStyle, changeDecimals, clear, copyCells, deleteLines, deleteSheet, duplicateSheet, enter, fillCells, filterColumn, findCells, insertLines, mergeCells, moveCells, pasteCells, pasteText, regionAt, renameSheet, replaceCells, resizeLines, rowsOfText, setBorders, setFilter, sheetNameProblem, sortRows, summary, totalFormula, unmergeCells, wholeMerges } from './commands';
import { sheetHtml } from './look';
import { MAX_ROWS, Range, Scalar, Workbook, createSheet, createWorkbook, parseRange } from './model';

const at = (name: string): Range => parseRange(name)!;
const book = (...rows: (Scalar | null)[][]): Workbook => createWorkbook([createSheet('One', rows)]);
const formula = (b: Workbook | null, name: string, sheet = 0): string | undefined => b!.sheets[sheet].cells[name]?.formula;
const value = (b: Workbook | null, name: string, sheet = 0): unknown => b!.sheets[sheet].cells[name]?.value;

describe('typing', () => {
  it('makes values, formats and formulas', () => {
    let b = enter(book(), 0, at('A1'), '$1,200.50')!;
    b = enter(b, 0, at('A2'), '=sum(a1')!;
    expect(b.sheets[0].cells).toEqual({ A1: { value: 1200.5, style: { format: '$#,##0.00' } }, A2: { formula: 'SUM(A1)', style: { format: '$#,##0.00' } } });
    expect(enter(b, 0, at('A3'), '=1+')).toBeNull();
    expect(enter(b, 0, at('A1'), '')!.sheets[0].cells['A1']).toEqual({ style: { format: '$#,##0.00' } });
  });
  it('fills a range, with references that move', () => expect(['B1', 'B2', 'B3'].map(n => formula(enter(book([1], [2], [3]), 0, at('B1:B3'), '=A1*2'), n))).toEqual(['A1*2', 'A2*2', 'A3*2']));
  it('does not change the workbook that it gets', () => {
    const b = book([1]);
    enter(b, 0, at('A1'), '2');
    expect(value(b, 'A1')).toBe(1);
  });
});

describe('looks', () => {
  it('styles cells, and takes a style back', () => {
    const b = applyStyle(book([1]), 0, at('A1:B1'), { bold: true });
    expect(b.sheets[0].cells).toEqual({ A1: { value: 1, style: { bold: true } }, B1: { style: { bold: true } } });
    expect(applyStyle(b, 0, at('A1:B1'), { bold: false }).sheets[0].cells).toEqual({ A1: { value: 1, style: undefined } });
  });
  it('styles whole columns, for cells to come too', () => {
    let b = applyStyle(book([1]), 0, { top: 0, bottom: MAX_ROWS - 1, left: 0, right: 0 }, { format: '0.00' });
    expect(Object.keys(b.sheets[0].cells)).toEqual(['A1']);
    b = enter(b, 0, at('A9'), '5')!;
    expect(calculatorOf(b).text(0, 8, 0)).toBe('5.00');
    b = applyStyle(b, 0, at('A9'), { format: undefined });
    expect(calculatorOf(b).text(0, 8, 0)).toBe('5');
  });
  it('draws lines outside, and takes them away from the neighbors too', () => {
    const b = setBorders(book(), 0, at('B2:C3'), 'outside', '#ff0000');
    expect(b.sheets[0].cells['B2'].style).toEqual({ borders: { top: '#ff0000', left: '#ff0000' } });
    expect(setBorders(b, 0, at('A1:A5'), 'none').sheets[0].cells['B2'].style).toEqual({ borders: { top: '#ff0000' } });
  });
  it('changes the decimals', () => expect([changeDecimals(undefined, 1, 1.5), changeDecimals('0.00', -1), changeDecimals('0.0', -1), changeDecimals('$#,##0;($#,##0)', 1), changeDecimals('0%', 1)]).toEqual(['0.00', '0.0', '0', '$#,##0.0;($#,##0.0)', '0.0%']));
  it('merges and keeps the first content', () => {
    const b = mergeCells(book([null, 'a'], ['b', 'c']), 0, at('A1:B2'));
    expect(b!.sheets[0].cells).toEqual({ A1: { value: 'a', style: { align: 'center' } } });
    expect(wholeMerges(b!.sheets[0], at('B2:C2'))).toEqual(at('A1:C2'));
    expect(unmergeCells(b!, 0, at('B2'))!.sheets[0].merges).toEqual([]);
  });
});

describe('rows and columns', () => {
  const start = createWorkbook([createSheet('One', [[1], [2], ['=SUM(A1:A2)'], ['=A2']], { heights: { 1: 40 }, merges: [at('B2:C3')] }), createSheet('Two', [['=One!A2'], ['=A2']])]);
  it('come in, and the references follow', () => {
    const b = insertLines(start, 0, 'row', 1);
    expect([formula(b, 'A4'), formula(b, 'A5'), formula(b, 'A1', 1), formula(b, 'A2', 1)]).toEqual(['SUM(A1:A3)', 'A3', 'One!A3', 'A2']);
    expect([b.sheets[0].heights, b.sheets[0].merges]).toEqual([{ 2: 40 }, [at('B3:C4')]]);
  });
  it('go, and leave an error where a cell is gone', () => {
    const b = deleteLines(start, 0, 'row', 1);
    expect([formula(b, 'A2'), formula(b, 'A3'), formula(b, 'A1', 1)]).toEqual(['SUM(A1:A1)', '#REF!', '#REF!']);
    expect([b.sheets[0].heights, b.sheets[0].merges]).toEqual([{}, [at('B2:C2')]]);
  });
  it('keep whole columns whole', () => expect(formula(deleteLines(book([1, '=SUM(A:A)']), 0, 'row', 5), 'B1')).toBe('SUM(A:A)'));
  it('get a size', () => expect(resizeLines(resizeLines(book(), 0, 'column', 1, 2, 50), 0, 'column', 1, 1, undefined).sheets[0].widths).toEqual({ 2: 50 }));
});

describe('copy, move and fill', () => {
  it('copies formulas with their references, and values without', () => {
    const b = book([1, '=A1*2'], [5]);
    const clip = copyCells(b, 0, at('B1'));
    expect(formula(pasteCells(b, 0, clip, at('B2:B3')), 'B3')).toBe('A3*2');
    expect(pasteCells(b, 0, clip, at('C1'), 'values').sheets[0].cells['C1']).toEqual({ value: 2 });
  });
  it('pastes text as if typed', () => expect(pasteText(book(), 0, [['1', 'a'], ['', '=A1']], at('B2')).sheets[0].cells).toEqual({ B2: { value: 1 }, C2: { value: 'a' }, C3: { formula: 'A1' } }));
  it('moves cells, and the references to them follow', () => {
    const b = moveCells(addSheet(book([1, '=A1', '=SUM(A1:A2)'], [2])), 0, at('A1:A2'), 1, 4, 3)!;
    expect([formula(b, 'B1'), formula(b, 'C1'), value(b, 'D5', 1), value(b, 'A1')]).toEqual(["'Sheet 1'!D5", "SUM('Sheet 1'!D5:D6)", 1, undefined]);
    const c = moveCells(addSheet(book([1, '=A1'])), 0, at('B1'), 1, 0, 0)!;
    expect(formula(c, 'A1', 1)).toBe('One!A1');
  });
  it.each<[string, (Scalar | null)[], Scalar[]]>([
    ['numbers', [1, 3], [5, 7]], ['one number', [4], [4, 4]], ['days', ['Mon'], ['Tue', 'Wed']], ['months', ['November', 'December'], ['January', 'February']], ['numbered text', ['Week 1'], ['Week 2', 'Week 3']], ['text', ['a', 'b'], ['a', 'b']],
  ])('goes on with %s', (_, cells, next) => {
    const b = fillCells(book(...cells.map(c => [c])), 0, { ...at('A1'), bottom: cells.length - 1 }, { ...at('A1'), bottom: cells.length + 1 });
    expect([cells.length + 1, cells.length + 2].map(r => value(b, 'A' + r))).toEqual(next);
  });
  it('goes on with dates by the month, upward, and with formulas', () => {
    let b = pasteText(book(), 0, [['2026-01-31'], ['2026-02-28']], at('A5'));
    b = pasteText(b, 0, [['2026-01-15'], ['2026-02-15']], at('B5'));
    b = fillCells(b, 0, at('A5:B6'), at('A5:B7'))!;
    expect([calculatorOf(b).text(0, 6, 0), calculatorOf(b).text(0, 6, 1)]).toEqual(['2026-03-28', '2026-03-15']);
    expect(value(fillCells(book([null], [5], [6]), 0, at('A2:A3'), at('A1:A3')), 'A1')).toBe(4);
    expect(formula(fillCells(book([1, 2], ['=A1+$A$1']), 0, at('A2'), at('A2:B2')), 'B2')).toBe('B1+$A$1');
  });
});

describe('sort and filter', () => {
  const data = book(['Name', 'N'], ['b', 2], ['a', null], ['c', 1]);
  it('sorts below the titles, empty cells last', () => {
    expect(rowsOfText(sortRows(data, 0, at('A1:B4'), 1)!, 0).map(r => r[0])).toEqual(['Name', 'c', 'b', 'a']);
    expect(rowsOfText(sortRows(data, 0, at('A1:B4'), 1, true)!, 0).map(r => r[0])).toEqual(['Name', 'b', 'c', 'a']);
  });
  it('moves the references of a row with it, and leaves those to other rows', () => {
    const b = sortRows(book([2, '=A1*$D$1+D1'], [1, '=A2*$D$1+D1']), 0, at('A1:B2'), 0)!;
    expect([formula(b, 'B1'), formula(b, 'B2')]).toEqual(['A1*$D$1+D1', 'A2*$D$1+D2']);
  });
  it('finds the region around a cell', () => expect(regionAt(book([1, 2], [3, null], [null, null], [9]).sheets[0], 0, 0)).toEqual(at('A1:B2')));
  it('hides what a filter leaves out', () => {
    const b = filterColumn(setFilter(data, 0, { range: at('A1:B4'), shown: {} }), 0, 0, ['a', 'c'])!;
    expect([...calculatorOf(b).filtered(0)]).toEqual([1]);
    expect(filterTexts(b, 0, b.sheets[0].filter!, 0)).toEqual(['a', 'b', 'c']);
    expect(calculatorOf(filterColumn(b, 0, 0, undefined)!).filtered(0).size).toBe(0);
  });
});

describe('sheets', () => {
  const start = createWorkbook([createSheet('One', [['=Two!A1']]), createSheet('Two', [[5]])]);
  it('are renamed in the formulas too', () => {
    expect(formula(renameSheet(start, 1, 'My data'), 'A1')).toBe("'My data'!A1");
    expect([sheetNameProblem(start, 1, 'one'), sheetNameProblem(start, 1, 'a/b'), sheetNameProblem(start, 1, '')].every(Boolean)).toBe(true);
  });
  it('are added, copied and deleted', () => {
    expect(addSheet(start).sheets[2].name).toBe('Sheet 1');
    expect(duplicateSheet(start, 0).sheets.map(s => s.name)).toEqual(['One', 'One 1', 'Two']);
    expect(formula(deleteSheet(start, 1), 'A1')).toBe('#REF!');
    expect(deleteSheet(book(), 0)).toBeNull();
  });
});

describe('the rest', () => {
  it('finds and replaces, not in results', () => {
    const b = book(['cat', 'Catalog', '="c"&"at"'], [12]);
    expect(findCells(b, 'cat').map(p => p.column)).toEqual([0, 1, 2]);
    expect(findCells(b, 'Cat', { matchCase: true })).toHaveLength(1);
    expect(findCells(b, 'cat', { wholeCells: true })).toHaveLength(2);
    const next = replaceCells(b, findCells(b, 'cat'), 'cat', 'dog')!;
    expect(rowsOfText(next, 0)[0]).toEqual(['dog', 'dogalog', 'cat']);
    expect(value(replaceCells(b, findCells(b, '2'), '2', '3'), 'A2')).toBe(13);
  });
  it('adds up what is above', () => expect([totalFormula(book([1], [2]), 0, 2, 0), totalFormula(book([1, 2]), 0, 0, 2)]).toEqual(['SUM(A1:A2)', 'SUM(A1:B1)']));
  it('sums up a selection', () => expect(summary(book([1, 'x'], [3]), 0, at('A1:B9'))).toEqual({ count: 3, numbers: 2, sum: 4, average: 2, min: 1, max: 3 }));
  it('clears', () => expect(clear(applyStyle(book([1]), 0, at('A1'), { bold: true }), 0, at('A1:C3'))!.sheets[0].cells).toEqual({ A1: { style: { bold: true } } }));
  it('draws charts from a range', () => {
    const { book: b, id } = addChart(book([null, 2025, 2026], ['Pens', 1, 2], ['Ink', 3, 4], ['Paper', 5, null]), 0, { kind: 'column', range: at('A1:C4'), title: 'Sales', x: 0, y: 0, width: 400, height: 300 });
    expect(chartData(b, 0, b.sheets[0].charts![0])).toMatchObject({ categories: ['Pens', 'Ink', 'Paper'], series: [{ label: '2025', values: [1, 3, 5] }, { label: '2026', values: [2, 4, null] }] });
    expect(id).toBe('chart1');
    expect(chartSvg(b, 0, b.sheets[0].charts![0])).toContain('Sales');
  });
  it('prints borders over the gridlines, and all of a merged range', () => {
    const b = setBorders(mergeCells(book([1, 2], ['wide']), 0, at('A2:B3'))!, 0, at('B1'), 'left', '#c00000')!;
    const html = sheetHtml(calculatorOf(b), 0);
    expect(html.match(/border-(left|right):1px solid #c00000/g)).toEqual(['border-right:1px solid #c00000', 'border-left:1px solid #c00000']);
    expect(html).toContain('colspan="2" rowspan="2"');
  });
});
