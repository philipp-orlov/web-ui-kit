// Copyright (c) 2026 Philipp Orlov

import { describe, expect, it } from 'vitest';

import { CellError, calculatorOf } from './calc';
import { mapRefs, parseFormula, shiftFormula, tidyFormula } from './formula';
import { Scalar, createSheet, createWorkbook } from './model';
import { editText, formatCell, parseInput, round } from './numfmt';

const DATA = [
  ['Region', 'Item', 'Units', 'Price'],
  ['North', 'Pens', 10, 1.5],
  ['South', 'Pens', 20, 1.5],
  ['North', 'Paper', 30, 4],
  ['South', 'Ink', null, 12],
];

/** The result of a formula in F1 beside the data; an error as its code. */
function calc(formula: string, rows: (Scalar | null)[][] = DATA): unknown {
  const sheet = createSheet('Data', rows);
  sheet.cells['F1'] = { formula };
  const v = calculatorOf(createWorkbook([sheet, createSheet('My sheet', [[7], ["it's"]])])).value(0, 0, 5);
  return v instanceof CellError ? v.code : typeof v === 'number' ? round(v, 6) : v;
}

describe('formulas', () => {
  it.each<[string, unknown]>([
    ['1+2*3', 7], ['(1+2)*3', 9], ['-2^2', 4], ['2^3^2', 64], ['50%*8', 4], ['"a"&1&TRUE', 'a1TRUE'], ['1=1', true], ['"A"="a"', true], ['"b">"a"', true], ['2<"1"', true],
    ['0.1+0.2=0.3', true], ['0.3-0.1-0.2', 0], ['1/0', '#DIV/0!'], ['"x"+1', '#VALUE!'], ['"3"+1', 4], ['NOPE(1)', '#NAME?'], ['nothing', '#NAME?'], ['1+', '#NAME?'], ['1e3', 1000],
    ['D2*2', 3], ['$C$2+C3', 30], ["'My sheet'!A1", 7], ['Missing!A1', '#REF!'], ['#REF!+1', '#REF!'], ['Z99', 0],
  ])('%s is %s', (formula, result) => expect(calc(formula)).toEqual(result));

  it.each<[string, unknown]>([
    ['SUM(C2:C5)', 60], ['SUM(C:C)', 60], ['SUM(2:2)', 11.5], ['SUM(C2:C3,5,"6")', 41], ['AVERAGE(C2:C5)', 20], ['COUNT(C1:C5)', 3], ['COUNTA(C1:C5)', 4], ['COUNTBLANK(C1:C10)', 6], ['MIN(D2:D5)', 1.5], ['MAX(D2:D5)', 12],
    ['MEDIAN(1,2,3,10)', 2.5], ['STDEV(2,4,4,4,5,5,7,9)', 2.13809], ['STDEV.P(2,4,4,4,5,5,7,9)', 2], ['LARGE(D2:D5,2)', 4], ['RANK(4,D2:D5)', 2], ['PERCENTILE(C2:C4,0.25)', 15],
    ['SUMIF(A2:A5,"North",C2:C5)', 40], ['SUMIF(C2:C5,">=20")', 50], ['SUMIFS(C2:C5,A2:A5,"South",B2:B5,"P*")', 20], ['COUNTIF(B:B,"p*")', 3], ['COUNTIF(B2:B5,"<>Pens")', 2], ['AVERAGEIF(A2:A5,"North",D2:D5)', 2.75], ['MAXIFS(D2:D5,A2:A5,"North")', 4],
    ['SUMPRODUCT(C2:C5,D2:D5)', 165], ['SUMPRODUCT((A2:A5="North")*C2:C5)', 40], ['ROUND(2.345,2)', 2.35], ['ROUND(-2.5,0)', -3], ['ROUND(1234,-2)', 1200], ['ROUNDUP(1.01,1)', 1.1], ['ROUNDDOWN(1.15,2)', 1.15], ['MOD(-3,2)', 1], ['INT(-1.5)', -2], ['CEILING(7,5)', 10],
    ['IF(C2>5,"many","few")', 'many'], ['IF(FALSE,1/0)', false], ['IFERROR(1/0,"none")', 'none'], ['IFS(C2>50,"a",C2>5,"b")', 'b'], ['SWITCH(2,1,"one",2,"two","more")', 'two'], ['AND(TRUE,1)', true], ['OR(C2:C5)', true], ['NOT(0)', true],
    ['VLOOKUP("Paper",B2:D5,3,FALSE)', 4], ['VLOOKUP("None",B2:D5,3,FALSE)', '#N/A'], ['VLOOKUP(25,C2:D4,2)', 1.5], ['INDEX(B2:D5,2,3)', 1.5], ['MATCH("ink",B2:B5,0)', 4], ['INDEX(D2:D5,MATCH("Paper",B2:B5,0))', 4], ['XLOOKUP("Ink",B2:B5,D2:D5)', 12], ['XLOOKUP("x",B2:B5,D2:D5,"no")', 'no'], ['CHOOSE(2,"a","b")', 'b'], ['ROWS(A:A)', 1048576], ['SUM(INDEX(C2:D5,0,2))', 19],
    ['LEFT("Hello",2)', 'He'], ['MID("Hello",2,3)', 'ell'], ['RIGHT("Hello",0)', ''], ['UPPER("a")&PROPER("two words")', 'ATwo Words'], ['TRIM("  a   b ")', 'a b'], ['SUBSTITUTE("a-b-c","-","+",2)', 'a-b+c'], ['FIND("l","Hello")', 3], ['SEARCH("L?O","Hello")', 3], ['TEXTJOIN(", ",TRUE,B2:B5)', 'Pens, Pens, Paper, Ink'], ['TEXT(1234.5,"#,##0.00")', '1,234.50'], ['TEXT(DATE(2026,3,5),"mmm d")', 'Mar 5'], ['VALUE("12%")', 0.12], ['LEN(1/4)', 4],
    ['DATE(2026,1,1)', 46023], ['YEAR(DATE(2026,14,1))', 2027], ['DAY(EOMONTH(DATE(2024,1,31),1))', 29], ['MONTH(EDATE(DATE(2024,1,31),1))', 2], ['WEEKDAY(DATE(2026,12,20))', 1], ['ISOWEEKNUM(DATE(2027,1,1))', 53], ['DATEDIF(DATE(2020,5,10),DATE(2026,5,9),"Y")', 5], ['NETWORKDAYS(DATE(2026,12,21),DATE(2026,12,27))', 5], ['WORKDAY(DATE(2026,12,25),1)-DATE(2026,12,25)', 3], ['HOUR(TIME(13,30,0))', 13],
    ['PMT(0.05/12,360,-200000)', 1073.643246], ['FV(0.1,2,0,-100)', 121], ['NPV(0.1,110,121)', 200], ['IRR(A1:A3)', '#NUM!'], ['ISERROR(1/0)', true], ['ISBLANK(C5)', true], ['ISNUMBER(C2)', true],
    ['SUM()', '#VALUE!'], ['ROUND(1,2,3)', '#VALUE!'],
  ])('%s is %s', (formula, result) => expect(calc(formula)).toEqual(result));

  it('finds the rate of return', () => expect(calc('IRR(A1:A3)', [[-100], [60], [60]])).toBeCloseTo(0.130662, 5));

  it('works through long chains, and stops at a circle', () => {
    const chain = createSheet('Chain', [[1], ...Array.from({ length: 20000 }, (_, i) => [`=A${i + 1}+1`])]);
    expect(calculatorOf(createWorkbook([chain])).value(0, 20000, 0)).toBe(20001);
    const circle = calculatorOf(createWorkbook([createSheet('Circle', [['=B1', '=C1', '=A1', '=A1+1', '=E1']])]));
    expect([0, 1, 2, 3, 4].map(c => circle.text(0, 0, c))).toEqual(Array(5).fill('#CYCLE!'));
  });

  it('keeps the last result of what it does not know', () => {
    const book = createWorkbook([{ name: 'A', cells: { A1: { formula: 'CUBEVALUE("x")', value: 5 }, B1: { formula: 'A1*2' } } }]);
    expect([0, 1].map(c => calculatorOf(book).value(0, 0, c))).toEqual([5, 10]);
  });

  it('counts only the rows that a filter shows in SUBTOTAL', () => {
    const sheet = createSheet('A', [['x', 'n'], ['a', 1], ['b', 2], ['a', 3], [null, '=SUBTOTAL(9,B2:B4)'], [null, '=SUM(B2:B4)']], { filter: { range: { top: 0, left: 0, bottom: 3, right: 1 }, shown: { 0: ['a'] } } });
    const calculator = calculatorOf(createWorkbook([sheet]));
    expect([calculator.value(0, 4, 1), calculator.value(0, 5, 1)]).toEqual([4, 6]);
    expect([...calculator.filtered(0)]).toEqual([2]);
  });
});

describe('the text of formulas', () => {
  it('is tidied', () => {
    expect(tidyFormula('sum(a1:b2;$c3')).toBe('SUM(A1:B2,$C3)');
    expect(tidyFormula('if(true,"sum(a1","b")')).toBe('IF(TRUE,"sum(a1","b")');
  });
  it('moves the references that are not fixed', () => {
    expect(shiftFormula("A1+$A1+A$1+$A$1+'My sheet'!B2:C3+SUM(B:B)", 1, 2)).toBe("C2+$A2+C$1+$A$1+'My sheet'!D3:E4+SUM(D:D)");
    expect(shiftFormula('A1+B2', -1, 0)).toBe('#REF!+B1');
    expect(shiftFormula('LOG10(A1)&"A1"', 1, 0)).toBe('LOG10(A2)&"A1"');
  });
  it('is left alone where nothing changes', () => expect(mapRefs(' a1 + 2', r => r)).toBe(' a1 + 2'));
  it('is refused when it is not a formula', () => expect(['1+', '(1', 'SUM(1,,2)+', ')', '"a'].map(parseFormula)).toEqual([null, null, null, null, null]));
});

describe('number formats', () => {
  it.each<[Scalar, string, string]>([
    [1234.5, '#,##0.00', '1,234.50'], [-1234.5, '#,##0.00', '-1,234.50'], [-5, '#,##0;(#,##0)', '(5)'], [-5, '#,##0;[Red]-#,##0', '-5'], [0, '0;-0;"none"', 'none'], [0.256, '0.0%', '25.6%'], [1.005, '0.00', '1.01'],
    [1234567, '0.0,,"M"', '1.2M'], [12345, '0.00E+00', '1.23E+04'], [5, '"No. "000', 'No. 005'], [5, '$#,##0.00', '$5.00'], [5, '[$€-407]#,##0.00', '€5.00'], [5, '#,##0.00_);(#,##0.00)', '5.00 '], [-0.001, '0.00', '0.00'], [0, '#,##0', '0'],
    [46023, 'yyyy-mm-dd', '2026-01-01'], [46023, 'm/d/yy', '1/1/26'], [46023, 'dddd, mmmm d, yyyy', 'Thursday, January 1, 2026'], [46023.5625, 'yyyy-mm-dd h:mm AM/PM', '2026-01-01 1:30 PM'], [0.5, 'hh:mm:ss', '12:00:00'], [1.5, '[h]:mm', '36:00'], [0.0021, 'mm:ss', '03:01'],
    [0.1 + 0.2, 'General', '0.3'], [1e20, 'General', '1E+20'], [1 / 3, 'General', '0.33333333333'], [true, 'General', 'TRUE'], ['x', '0;0;0;"<"@">"', '<x>'], ['x', '0.00', 'x'],
  ])('%s in %s is %s', (value, code, text) => expect(formatCell(value, code).text).toBe(text));

  it('knows the color of a part', () => expect(formatCell(-1, '0;[Red]-0')).toEqual({ text: '-1', color: '#ff0000' }));

  it.each<[string, Scalar, string | undefined]>([
    ['12', 12, undefined], ['1,234.50', 1234.5, '#,##0.00'], ['-3', -3, undefined], ['$5', 5, '$#,##0'], ['-$5.5', -5.5, '$#,##0.00'], ['12.5%', 0.125, '0.0%'], ['1e3', 1000, '0.00E+00'], ['true', true, undefined], ['2026-01-01', 46023, 'yyyy-mm-dd'], ['1/2/2026', 46024, 'yyyy-mm-dd'],
    ['Jan 1, 2026', 46023, 'yyyy-mm-dd'], ['1 Jan 2026', 46023, 'yyyy-mm-dd'], ['2026-02-30', '2026-02-30', undefined], ['13:30', 0.5625, 'h:mm'], ['1:30 PM', 0.5625, 'h:mm AM/PM'], ["'12", '12', undefined], ['1-2', '1-2', undefined], ['.', '.', undefined], ['1,23', '1,23', undefined], [' text ', ' text ', undefined],
  ])('reads %s', (typed, value, format) => expect(parseInput(typed)).toEqual({ value, ...(format ? { format } : { format: undefined }) }));

  it('gives a value back as it can be typed', () => {
    expect([editText(0.125, '0%'), editText(46023, 'd mmm'), editText('12'), editText('text'), editText(1.23456789012), editText(true)]).toEqual(['12.5%', '2026-01-01', "'12", 'text', '1.23456789012', 'TRUE']);
  });
});
