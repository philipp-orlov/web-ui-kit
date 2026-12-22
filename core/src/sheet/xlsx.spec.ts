// Copyright (c) 2026 Philipp Orlov

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { buildZip, readZip } from '../export/zip';
import { calculatorOf } from './calc';
import { Range, Workbook, createSheet, createWorkbook, parseRange } from './model';
import { readXlsx } from './xlsx-read';
import { writeXlsx } from './xlsx-write';

const at = (name: string): Range => parseRange(name)!;

/** A file as another program writes it, with shared strings and one sheet. */
const foreign = (sheet: string, workbook = '', extra: { name: string; data: string }[] = [], links = ''): Promise<Uint8Array> => {
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const link = (id: string, type: string, target: string): string => `<Relationship Id="${id}" Type="${rel}/${type}" Target="${target}"/>`;
  return buildZip([
    { name: '_rels/.rels', data: `<Relationships>${link('rId1', 'officeDocument', '/xl/workbook.xml')}</Relationships>` },
    { name: 'xl/workbook.xml', data: `<x:workbook xmlns:x="m" xmlns:r="${rel}"><x:sheets><x:sheet name="Data" sheetId="1" r:id="rId1"/></x:sheets>${workbook}</x:workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<Relationships>${link('rId1', 'worksheet', 'worksheets/sheet1.xml')}${link('rId2', 'sharedStrings', 'sharedStrings.xml')}${link('rId3', 'styles', 'styles.xml')}</Relationships>` },
    { name: 'xl/sharedStrings.xml', data: '<sst><si><t>plain</t></si><si><r><t>two </t></r><r><rPr><b/></rPr><t>looks</t></r></si></sst>' },
    { name: 'xl/styles.xml', data: '<styleSheet><fonts><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color theme="4" tint="0.5"/><name val="Arial"/></font></fonts><fills><fill/><fill/><fill><patternFill patternType="solid"><fgColor indexed="13"/></patternFill></fill></fills><borders><border/></borders><cellXfs><xf/><xf fontId="1" fillId="2" numFmtId="14"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', data: `<worksheet xmlns:r="${rel}">${sheet}</worksheet>` },
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: `<Relationships>${links}</Relationships>` },
    ...extra,
  ]);
};

describe('Excel files', () => {
  it('give back what was written', async () => {
    const book: Workbook = createWorkbook([
      createSheet("It's data", [['Item & more', 'N'], ['a', 1], ['b', 2.5], ['a', '=SUM(B2:B3)'], [true, '=XLOOKUP("a",A2:A4,B2:B4)'], [' spaced ', '=1/0'], [46023]], {
        widths: { 0: 180, 3: 0 }, heights: { 0: 40, 8: 0 }, merges: [at('D1:E2')], frozen: { rows: 1, columns: 0 }, filter: { range: at('A1:B4'), shown: { 0: ['a'] } }, hideGridlines: true, columnStyles: { 2: { format: '0.00' } },
        charts: [{ id: 'chart1', kind: 'column', range: at('A1:B4'), title: 'Items', stacked: true, labels: true, x: 200, y: 100, width: 400, height: 250 }, { id: 'chart2', kind: 'donut', range: at('A1:B4'), x: 10, y: 300, width: 300, height: 250 }],
      }),
      createSheet('Two', [["='It''s data'!B2"]]),
    ]);
    const cells = book.sheets[0].cells;
    cells['A1'].style = { bold: true, italic: true, underline: true, strike: true, color: '#ff0000', fill: '#ffff00', font: 'Arial', size: 14, align: 'center', valign: 'middle', wrap: true, borders: { top: '#00ff00', left: '#000000' } };
    cells['A7'].style = { format: 'yyyy-mm-dd' };
    cells['B3'].style = { format: '"<"0.0">"' };
    const { workbook, warnings } = await readXlsx(await writeXlsx(book));
    expect(warnings).toEqual([]);
    expect(workbook).toEqual(book);
  });

  it('have the results beside the formulas, and the mark of young functions', async () => {
    const zip = await readZip(await writeXlsx(createWorkbook([createSheet('A', [['=IFS(TRUE,"x")', '=1+1', '=A1=1', '=NA()']])])));
    const xml = new TextDecoder().decode(zip.get('xl/worksheets/sheet1.xml'));
    expect(xml).toContain('t="str"><f>_xlfn.IFS(TRUE,&quot;x&quot;)</f><v>x</v>');
    expect(xml).toContain('<f>1+1</f><v>2</v>');
    expect(xml).toContain('t="e"><f>NA()</f><v>#N/A</v>');
  });

  it('of other programs are read: strings, looks, shared formulas and names', async () => {
    const { workbook, warnings } = await readXlsx(await foreign(
      '<cols><col min="2" max="2" width="20" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" s="1"><v>46023</v></c></row>' +
      '<row r="2"><c><v>5</v></c><c><f t="shared" si="0" ref="B2:B3">A2*rate</f><v>1</v></c></row><row r="3"><c><v>6</v></c><c><f t="shared" si="0"/><v>1</v></c><c><f>SUM(Table1[N])</f><v>11</v></c><c><f>_xlfn.LET(1)</f><v>3</v></c></row></sheetData>',
      '<x:definedNames><x:definedName name="Rate">Data!$A$2</x:definedName></x:definedNames>',
    ));
    const [sheet] = workbook.sheets;
    expect(sheet.cells).toMatchObject({ A1: { value: 'plain' }, B1: { value: 'two looks' }, B2: { formula: 'A2*Data!$A$2' }, B3: { formula: 'A3*Data!$A$2' }, C3: { value: 11 }, D3: { formula: '_xlfn.LET(1)', value: 3 } });
    expect(sheet.cells['C1'].style).toEqual({ bold: true, size: 14, font: 'Arial', color: '#a2b9e2', fill: '#ffff00', align: 'center', valign: 'middle', wrap: true, format: 'm/d/yyyy' });
    expect(calculatorOf(workbook).text(0, 2, 1)).toBe('30');
    expect(sheet.widths).toEqual({ 1: 145 });
    expect(warnings).toEqual(['Formulas with names or tables were replaced by their results.', 'Some functions are not known here: their formulas keep the last result.', 'Text with several looks in one cell has one look now.']);
  });

  it('say what is lost', async () => {
    const { workbook, warnings } = await readXlsx(await foreign('<sheetData><row r="2" hidden="1"><c><v>1</v></c></row></sheetData><autoFilter ref="A1:A3"><filterColumn colId="0"><customFilters><customFilter operator="greaterThan" val="2"/></customFilters></filterColumn></autoFilter><conditionalFormatting/><dataValidations/>'));
    expect(workbook.sheets[0]).toMatchObject({ heights: { 1: 0 }, filter: { shown: {} } });
    expect(warnings).toHaveLength(3);
  });

  it('are refused when they are something else', async () => {
    await expect(readXlsx(new Uint8Array([1, 2, 3]))).rejects.toThrow('not an .xlsx file');
    await expect(readXlsx(await buildZip([{ name: 'a.txt', data: 'a' }]))).rejects.toThrow('not an .xlsx file');
    await expect(readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).rejects.toThrow('password');
  });
});
