// Copyright (c) 2026 Philipp Orlov

import { CellStyle, Range, Scalar, Sheet, Workbook, createSheet, createWorkbook, parseRange } from '@web-ui-kit/angular/spreadsheet';

const at = (name: string): Range => parseRange(name)!;
const head: CellStyle = { bold: true, fill: '#4472c4', color: '#ffffff', valign: 'middle' };
const title: CellStyle = { bold: true, size: 20, color: '#2f5496' };
const money = '$#,##0.00';

/** Gives a look to cells by their names: 'A1' or 'B2:C9'. */
function look(sheet: Sheet, looks: Record<string, CellStyle>): Sheet {
  for (const [name, style] of Object.entries(looks)) {
    const { top, left, bottom, right } = at(name);
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        const key = String.fromCharCode(65 + c) + (r + 1);
        sheet.cells[key] = { ...sheet.cells[key], style: { ...sheet.cells[key]?.style, ...style } };
      }
    }
  }
  return sheet;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];

function budget(): Sheet {
  const lines: [string, number[]][] = [
    ['Rent', [1450, 1450, 1450, 1450, 1450, 1450]], ['Groceries', [512.4, 478.15, 530.9, 495.2, 541.75, 520.1]], ['Transport', [120, 96.5, 132.25, 118, 125.5, 140]], ['Leisure', [210, 180.75, 265, 320.4, 190, 415.3]], ['Insurance', [85, 85, 85, 85, 85, 85]],
  ];
  const across = [...'BCDEFG'];
  return look(createSheet('Budget', [
    ['Household budget'],
    ['Change any number: the totals and the charts follow.'],
    [],
    [null, ...MONTHS, 'Total'],
    ['Income', 3200, 3200, 3350, 3350, 3350, 3900, '=SUM(B5:G5)'],
    ['Expenses', ...across.map(c => `=SUM(${c}11:${c}15)`), '=SUM(B6:G6)'],
    ['Left over', ...across.map(c => `=${c}5-${c}6`), '=SUM(B7:G7)'],
    ['Saved in total', '=B7', ...across.slice(1).map((c, i) => `=${across[i]}8+${c}7`)],
    [],
    ['Expenses', ...MONTHS, 'Total', 'Share'],
    ...lines.map(([name, values], i): (Scalar | null)[] => [name, ...values, `=SUM(B${i + 11}:G${i + 11})`, `=H${i + 11}/$H$6`]),
  ], {
    widths: { 0: 130 }, hideGridlines: true, frozen: { rows: 4, columns: 1 },
    charts: [
      { id: 'chart1', kind: 'column', range: at('A4:G7'), title: 'By month', x: 20, y: 385, width: 520, height: 280 },
      { id: 'chart2', kind: 'donut', range: at('A11:B15'), title: 'Expenses in January', x: 560, y: 385, width: 320, height: 280 },
    ],
  }), {
    A1: title, A2: { italic: true, color: '#7f7f7f' }, 'A4:H4': head, 'A10:I10': head, 'B4:H4': { align: 'right' }, 'B10:I10': { align: 'right' }, 'B5:H8': { format: '#,##0.00;[Red]-#,##0.00' }, 'B11:H15': { format: '#,##0.00' }, 'I11:I15': { format: '0.0%' },
    'A7:H7': { bold: true, fill: '#e2efd9', borders: { top: '#000000' } }, 'A8:G8': { color: '#7f7f7f' },
  });
}

function sales(): Sheet {
  const regionNames = ['North', 'South', 'East', 'West'];
  const items: [string, number][] = [['Pencil', 1.2], ['Notebook', 3.9], ['Binder', 6.5], ['Desk lamp', 34], ['Chair', 129]];
  const rows = Array.from({ length: 120 }, (_, i): Scalar[] => {
    const [item, price] = items[(i * 7) % items.length];
    // the days of 2026: 46023 is January 1
    return [46023 + i * 3, regionNames[(i * 5 + Math.floor(i / 7)) % 4], item, ((i * 37) % 23) + 2, price, `=D${i + 4}*E${i + 4}`];
  });
  return look(createSheet('Sales', [['Shown by the filter', null, null, '=SUBTOTAL(9,D4:D123)', null, '=SUBTOTAL(9,F4:F123)'], [], ['Date', 'Region', 'Item', 'Units', 'Price', 'Amount'], ...rows], {
    frozen: { rows: 3, columns: 0 }, widths: { 0: 110, 2: 110, 5: 110 }, filter: { range: at('A3:F123'), shown: {} },
  }), { 'A1:F1': { bold: true, fill: '#e2efd9' }, F1: { format: money }, 'A3:F3': head, 'A4:A123': { format: 'mmm d, yyyy', align: 'left' }, 'E4:F123': { format: money } });
}

function regions(): Sheet {
  const names = ['North', 'South', 'East', 'West'];
  return look(createSheet('Regions', [['Region', 'Units', 'Amount'], ...names.map((name, i) => [name, `=SUMIF(Sales!B:B,A${i + 2},Sales!D:D)`, `=SUMIF(Sales!B:B,A${i + 2},Sales!F:F)`]), ['All', '=SUM(B2:B5)', '=SUM(C2:C5)']], {
    widths: { 2: 110 }, charts: [{ id: 'chart1', kind: 'bar', range: at('A1:B5'), title: 'Units by region', labels: true, x: 320, y: 10, width: 420, height: 260 }, { id: 'chart2', kind: 'pie', range: at('A2:B5'), x: 320, y: 290, width: 420, height: 260 }],
  }), { 'A1:C1': head, 'B1:C1': { align: 'right' }, 'C2:C6': { format: money }, 'A6:C6': { bold: true, borders: { top: '#000000' } } });
}

function formulas(): Sheet {
  const examples: [string, string, string?][] = [
    ['Text', 'UPPER("numbers")&" & "&PROPER("letters")'], ['Rounding', 'ROUND(2.345,2)'], ['A test', 'IF(SUM(Budget!B7:G7)>5000,"on track","save more")'], ['Look up a price', 'XLOOKUP("Binder",Sales!C4:C123,Sales!E4:E123)', money], ['Count by two criteria', 'COUNTIFS(Sales!B:B,"North",Sales!D:D,">10")'],
    ['Largest sale', 'MAX(Sales!F4:F123)', money], ['Payment of a loan', 'PMT(4.5%/12,30*12,-250000)', money], ['Days until New Year', 'DATE(YEAR(TODAY())+1,1,1)-TODAY()', '0'], ['Last day of this month', 'EOMONTH(TODAY(),0)', 'dddd, mmmm d, yyyy'], ['Median units', 'MEDIAN(Sales!D4:D123)'], ['Caught error', 'IFERROR(1/0,"not possible")'], ['Error', '1/0'],
  ];
  const sheet = createSheet('Formulas', [['What it does', 'Formula', 'Result']], { widths: { 0: 180, 1: 400, 2: 220 }, frozen: { rows: 1, columns: 0 } });
  examples.forEach(([name, formula, format], i) => {
    sheet.cells[`A${i + 2}`] = { value: name };
    sheet.cells[`B${i + 2}`] = { value: '=' + formula, style: { font: 'Courier New', color: '#2f5496' } };
    sheet.cells[`C${i + 2}`] = { formula, style: { align: 'left', ...(format && { format }) } };
  });
  return look(sheet, { 'A1:C1': head });
}

function looks(): Sheet {
  const formats: [string, Scalar, string][] = [['Thousands', 1234567.891, '#,##0.00'], ['Euro', 1234.5, '€#,##0.00'], ['Percentage', 0.4567, '0.0%'], ['Scientific', 0.000123, '0.00E+00'], ['Negative in red', -42, '0;[Red]-0'], ['In millions', 45678901, '0.0,,"M"'], ['Date', 46023, 'mmmm d, yyyy'], ['Time', 0.77, 'h:mm AM/PM']];
  return look(createSheet('Looks', [
    ['Merged over four columns'], [], ['Number formats', null, null, 'Text'], ...formats.map(([name, value], i): (Scalar | null)[] => [name, value, null, ['Bold', 'Italic', 'Underlined', 'Struck out', 'Large', 'This text wraps onto as many lines as it needs, and the row grows with it.', 'Borders', 'Another font'][i]]),
  ], { merges: [at('A1:D1')], widths: { 0: 140, 1: 150, 3: 190 }, heights: { 0: 44 } }), {
    'A1:D1': { ...title, align: 'center', valign: 'middle', fill: '#d9e2f3' }, 'A3:B3': { bold: true }, D3: { bold: true }, ...Object.fromEntries(formats.map(([, , format], i) => [`B${i + 4}`, { format }])),
    D4: { bold: true }, D5: { italic: true }, D6: { underline: true }, D7: { strike: true }, D8: { size: 18, color: '#c00000' }, D9: { wrap: true, fill: '#fff2cc' }, D10: { borders: { top: '#c00000', right: '#c00000', bottom: '#c00000', left: '#c00000' } }, D11: { font: 'Georgia' },
  });
}

/** Shows what the spreadsheet can do: every entry of the help has its sheet here. */
export const sampleWorkbook = (): Workbook => createWorkbook([budget(), sales(), regions(), formulas(), looks()]);
