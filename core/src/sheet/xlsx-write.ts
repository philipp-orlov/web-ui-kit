// Copyright (c) 2026 Philipp Orlov

// A workbook as an Excel file (.xlsx), with formulas, their last results, looks, filters and charts.

import { PALETTE } from '../charts/chart';
import { XLSX_MAX_TEXT, argb, columnName } from '../export/xlsx';
import { ZipEntry, buildZip } from '../export/zip';
import { CellError, Calculator, calculatorOf, styleAt } from './calc';
import { ChartLayout, chartLayout } from './charts';
import { quoteSheet, tokenize } from './formula';
import { COLUMN_WIDTH, CellStyle, DEFAULT_FONT, DEFAULT_SIZE, ROW_HEIGHT, Range, Sheet, SheetChart, Workbook, placeOf, rangeName, usedRange } from './model';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const EMU = 9525; // in a pixel

const esc = (s: string): string => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Functions younger than the file format carry a mark in the file. */
export const NEW_FUNCTIONS = new Set(['CONCAT', 'DAYS', 'IFNA', 'IFS', 'ISOWEEKNUM', 'MAXIFS', 'MINIFS', 'PERCENTILE.INC', 'QUARTILE.INC', 'RANK.EQ', 'STDEV.P', 'STDEV.S', 'SWITCH', 'TEXTJOIN', 'VAR.P', 'VAR.S', 'XLOOKUP', 'XOR']);
const fileFormula = (formula: string): string => tokenize(formula).map(t => (t.type === 'function' && NEW_FUNCTIONS.has(t.text) ? '_xlfn.' + t.text : t.text)).join('');

/** The formats that Excel knows by number. */
export const BUILT_IN_FORMATS: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy',
  18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
};

class Styles {
  private readonly fonts: string[] = [];
  private readonly fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private readonly borders: string[] = [];
  private readonly formats: string[] = [];
  private readonly xfs: string[] = [];
  private readonly known = new Map<string, number>();
  constructor() {
    this.of({});
  }

  of(style: CellStyle): number {
    const key = JSON.stringify(style);
    let id = this.known.get(key);
    if (id === undefined) this.known.set(key, (id = this.xfs.push(this.xf(style)) - 1));
    return id;
  }

  private pick(list: string[], xml: string): number {
    const at = list.indexOf(xml);
    return at >= 0 ? at : list.push(xml) - 1;
  }

  private xf({ bold, italic, underline, strike, color, fill, font = DEFAULT_FONT, size = DEFAULT_SIZE, align, valign, wrap, borders, format }: CellStyle): string {
    const on = (flag: boolean | undefined, tag: string): string => (flag ? `<${tag}/>` : '');
    const f = this.pick(this.fonts, `<font>${on(bold, 'b')}${on(italic, 'i')}${on(strike, 'strike')}${on(underline, 'u')}<sz val="${size}"/><color rgb="FF${argb(color ?? '#000000')}"/><name val="${esc(font)}"/><family val="2"/></font>`);
    const l = fill ? this.pick(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${argb(fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (name: 'left' | 'right' | 'top' | 'bottom'): string => (borders?.[name] ? `<${name} style="thin"><color rgb="FF${argb(borders[name], '000000')}"/></${name}>` : `<${name}/>`);
    const b = this.pick(this.borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`);
    const builtIn = Object.entries(BUILT_IN_FORMATS).find(([, code]) => code === (format ?? 'General'))?.[0];
    const n = builtIn ?? 164 + this.pick(this.formats, format!);
    const alignment = align || valign || wrap ? `<alignment${align ? ` horizontal="${align}"` : ''}${valign ? ` vertical="${valign === 'middle' ? 'center' : 'top'}"` : ''}${wrap ? ' wrapText="1"' : ''}/>` : '';
    return `<xf numFmtId="${n}" fontId="${f}" fillId="${l}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${alignment ? ` applyAlignment="1">${alignment}</xf>` : '/>'}`;
  }

  xml(): string {
    const list = (name: string, items: string[]): string => (items.length ? `<${name} count="${items.length}">${items.join('')}</${name}>` : '');
    return `${XML}<styleSheet xmlns="${NS}">${list('numFmts', this.formats.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(code)}"/>`))}${list('fonts', this.fonts)}${list('fills', this.fills)}${list('borders', this.borders)}` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

/** Excel counts widths in digits of 7 pixels, with 5 pixels around them. */
const digits = (pixels: number): string => (Math.max(pixels - 5, 0) / 7).toFixed(4).replace(/\.?0+$/, '');
const points = (pixels: number): number => pixels * 0.75;

function cellXml(calculator: Calculator, styles: Styles, sheet: number, name: string): string {
  const at = calculator.book.sheets[sheet];
  const { formula, value } = at.cells[name];
  const { row, column } = placeOf(name);
  const start = `<c r="${name}" s="${styles.of(styleAt(at, row, column) ?? {})}"`;
  if (formula === undefined) {
    if (value === undefined || value === '') return start + '/>';
    if (typeof value === 'boolean') return `${start} t="b"><v>${+value}</v></c>`;
    if (typeof value === 'number') return `${start}><v>${value}</v></c>`;
    return `${start} t="inlineStr"><is><t xml:space="preserve">${esc(value.slice(0, XLSX_MAX_TEXT))}</t></is></c>`;
  }
  const result = calculator.value(sheet, row, column);
  const code = result instanceof CellError ? result.code.replace('#CYCLE!', '#REF!') : null;
  const [type, text] = code ? [' t="e"', code] : typeof result === 'string' ? [' t="str"', result] : typeof result === 'boolean' ? [' t="b"', +result] : ['', result];
  return `${start}${type}><f>${esc(fileFormula(formula))}</f><v>${esc(String(text))}</v></c>`;
}

function sheetXml(calculator: Calculator, styles: Styles, sheet: number, drawing: boolean): string {
  const at = calculator.book.sheets[sheet];
  const used = usedRange(at);
  const rows = new Map<number, [number, string][]>();
  for (const name in at.cells) {
    const { row, column } = placeOf(name);
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row)!.push([column, name]);
  }
  const hidden = calculator.filtered(sheet);
  const lines = [...new Set([...rows.keys(), ...Object.keys(at.heights ?? {}).map(Number), ...hidden])].sort((a, b) => a - b);
  const data = lines.map(r => {
    const height = at.heights?.[r];
    const size = height === 0 || hidden.has(r) ? ' hidden="1"' : height ? ` ht="${points(height)}" customHeight="1"` : '';
    return `<row r="${r + 1}"${size}>${(rows.get(r) ?? []).sort((a, b) => a[0] - b[0]).map(([, name]) => cellXml(calculator, styles, sheet, name)).join('')}</row>`;
  }).join('');
  const width = at.columnWidth ?? COLUMN_WIDTH;
  const columns = [...new Set([...Object.keys(at.widths ?? {}), ...Object.keys(at.columnStyles ?? {})].map(Number))].sort((a, b) => a - b).map(c => {
    const own = at.widths?.[c];
    const style = at.columnStyles?.[c];
    return `<col min="${c + 1}" max="${c + 1}" width="${digits(own || width)}"${style ? ` style="${styles.of(style)}"` : ''}${own === 0 ? ' hidden="1"' : ''}${own ? ' customWidth="1"' : ''}/>`;
  }).join('');
  const { frozen, filter, merges = [] } = at;
  const pane = frozen
    ? `<pane${frozen.columns ? ` xSplit="${frozen.columns}"` : ''}${frozen.rows ? ` ySplit="${frozen.rows}"` : ''} topLeftCell="${columnName(frozen.columns)}${frozen.rows + 1}" activePane="${frozen.rows && frozen.columns ? 'bottomRight' : frozen.rows ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
    : '';
  const filterXml = filter
    ? `<autoFilter ref="${rangeName(filter.range)}">${Object.entries(filter.shown).map(([c, texts]) => `<filterColumn colId="${+c - filter.range.left}"><filters${texts.includes('') ? ' blank="1"' : ''}>${texts.filter(Boolean).map(t => `<filter val="${esc(t)}"/>`).join('')}</filters></filterColumn>`).join('')}</autoFilter>`
    : '';
  return `${XML}<worksheet xmlns="${NS}" xmlns:r="${REL}">${hidden.size ? '<sheetPr filterMode="1"/>' : ''}<dimension ref="${used ? rangeName(used) : 'A1'}"/>` +
    `<sheetViews><sheetView${at.hideGridlines ? ' showGridLines="0"' : ''}${sheet === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultColWidth="${digits(width)}" defaultRowHeight="${points(at.rowHeight ?? ROW_HEIGHT)}" customHeight="1"/>${columns ? `<cols>${columns}</cols>` : ''}<sheetData>${data}</sheetData>${filterXml}` +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${rangeName(m)}"/>`).join('')}</mergeCells>` : '') +
    `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${drawing ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

// ---- charts ----

const absolute = (sheet: Sheet, r: Range): string => {
  const cell = (row: number, column: number): string => `$${columnName(column)}$${row + 1}`;
  return `${quoteSheet(sheet.name)}!${cell(r.top, r.left)}${r.top === r.bottom && r.left === r.right ? '' : ':' + cell(r.bottom, r.right)}`;
};

/** The drawing part of a chart; slides use it too. */
export function chartXml(calculator: Calculator, sheet: number, chart: SheetChart): string {
  const at = calculator.book.sheets[sheet];
  const layout: ChartLayout = chartLayout(calculator.book, sheet, chart);
  const pie = chart.kind === 'pie' || chart.kind === 'donut';
  const cache = (r: Range, number: boolean): string => {
    const points: string[] = [];
    let count = 0;
    for (let row = r.top; row <= r.bottom; row++) {
      for (let column = r.left; column <= r.right; column++, count++) {
        const v = calculator.value(sheet, row, column);
        if (number ? typeof v === 'number' : v !== null) points.push(`<c:pt idx="${count}"><c:v>${number ? v : esc(calculator.text(sheet, row, column))}</c:v></c:pt>`);
      }
    }
    return number ? `<c:numRef><c:f>${esc(absolute(at, r))}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${count}"/>${points.join('')}</c:numCache></c:numRef>` : `<c:strRef><c:f>${esc(absolute(at, r))}</c:f><c:strCache><c:ptCount val="${count}"/>${points.join('')}</c:strCache></c:strRef>`;
  };
  const solid = (i: number): string => `<a:solidFill><a:srgbClr val="${argb(PALETTE[i % PALETTE.length])}"/></a:solidFill>`;
  const labels = chart.labels ? `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>` : '';
  const series = (pie ? layout.series.slice(0, 1) : layout.series).map((s, i) => {
    const look = pie
      ? Array.from({ length: Math.max(s.values.bottom - s.values.top, s.values.right - s.values.left) + 1 }, (_, p) => `<c:dPt><c:idx val="${p}"/><c:bubble3D val="0"/><c:spPr>${solid(p)}</c:spPr></c:dPt>`).join('')
      : '';
    const shape = pie ? '' : `<c:spPr>${chart.kind === 'line' ? `<a:ln w="28575">${solid(i)}</a:ln>` : solid(i)}</c:spPr>`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${s.name ? `<c:tx>${cache(s.name, false)}</c:tx>` : ''}${shape}${chart.kind === 'column' || chart.kind === 'bar' ? '<c:invertIfNegative val="0"/>' : ''}${look}${labels}` +
      `${layout.categories ? `<c:cat>${cache(layout.categories, false)}</c:cat>` : ''}<c:val>${cache(s.values, true)}</c:val>${chart.kind === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  }).join('');
  const grouping = chart.stacked && chart.kind !== 'line' ? 'stacked' : chart.kind === 'column' || chart.kind === 'bar' ? 'clustered' : 'standard';
  const axes = '<c:axId val="111111111"/><c:axId val="222222222"/>';
  const plot = {
    column: `<c:barChart><c:barDir val="col"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/>${chart.stacked ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`,
    bar: `<c:barChart><c:barDir val="bar"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/>${chart.stacked ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`,
    line: `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`,
    area: `<c:areaChart><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}${axes}</c:areaChart>`,
    pie: `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`,
    donut: `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`,
  }[chart.kind];
  const lying = chart.kind === 'bar';
  const axisXml = pie ? '' :
    `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="${lying ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${lying ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:crossAx val="222222222"/><c:crosses val="autoZero"/></c:catAx>` +
    `<c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${lying ? 'b' : 'l'}"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E5E7EB"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111111111"/><c:crosses val="${lying ? 'max' : 'autoZero'}"/></c:valAx>`;
  const title = chart.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1200" b="1"/><a:t>${esc(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '';
  return `${XML}<c:chartSpace xmlns:c="${DRAWING}/chart" xmlns:a="${DRAWING}/main" xmlns:r="${REL}"><c:chart>${title}<c:autoTitleDeleted val="${title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}${axisXml}</c:plotArea>` +
    `${layout.series.length > 1 || pie ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

/** The column (or row) at a place in pixels, and how far it is into it. */
function anchor(sizes: Record<number, number> | undefined, normal: number, at: number): [number, number] {
  let i = 0;
  for (;; i++) {
    const size = sizes?.[i] ?? normal;
    if (at < size) return [i, at];
    at -= size;
  }
}

function drawingXml(sheet: Sheet): string {
  const anchors = sheet.charts!.map((c, i) => {
    const [column, x] = anchor(sheet.widths, sheet.columnWidth ?? COLUMN_WIDTH, c.x);
    const [row, y] = anchor(sheet.heights, sheet.rowHeight ?? ROW_HEIGHT, c.y);
    return `<xdr:oneCellAnchor><xdr:from><xdr:col>${column}</xdr:col><xdr:colOff>${Math.round(x * EMU)}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${Math.round(y * EMU)}</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round(c.width * EMU)}" cy="${Math.round(c.height * EMU)}"/>` +
      `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
      `<a:graphic><a:graphicData uri="${DRAWING}/chart"><c:chart xmlns:c="${DRAWING}/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`;
  });
  return `${XML}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main" xmlns:r="${REL}">${anchors.join('')}</xdr:wsDr>`;
}

// ---- the package ----

export async function writeXlsx(book: Workbook, now = new Date()): Promise<Uint8Array> {
  const calculator = calculatorOf(book);
  const styles = new Styles();
  const parts: ZipEntry[] = [];
  const types: [part: string, type: string][] = [['/xl/workbook.xml', 'spreadsheetml.sheet.main'], ['/xl/styles.xml', 'spreadsheetml.styles']];
  const relations = (list: [type: string, target: string][]): string => `${XML}<Relationships xmlns="${PACKAGE}/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
  let chartCount = 0;
  book.sheets.forEach((sheet, i) => {
    const n = i + 1;
    const charts = sheet.charts ?? [];
    parts.push({ name: `xl/worksheets/sheet${n}.xml`, data: sheetXml(calculator, styles, i, charts.length > 0) });
    types.push([`/xl/worksheets/sheet${n}.xml`, 'spreadsheetml.worksheet']);
    if (!charts.length) return;
    parts.push({ name: `xl/worksheets/_rels/sheet${n}.xml.rels`, data: relations([['drawing', `../drawings/drawing${n}.xml`]]) }, { name: `xl/drawings/drawing${n}.xml`, data: drawingXml(sheet) });
    types.push([`/xl/drawings/drawing${n}.xml`, 'drawing']);
    const targets = charts.map((c): [string, string] => {
      const name = `chart${++chartCount}.xml`;
      parts.push({ name: `xl/charts/${name}`, data: chartXml(calculator, i, c) });
      types.push([`/xl/charts/${name}`, 'drawingml.chart']);
      return ['chart', `../charts/${name}`];
    });
    parts.push({ name: `xl/drawings/_rels/drawing${n}.xml.rels`, data: relations(targets) });
  });
  const sheets = book.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('');
  return buildZip([
    { name: '[Content_Types].xml', data: `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.map(([part, type]) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: relations([['officeDocument', 'xl/workbook.xml']]) },
    { name: 'xl/workbook.xml', data: `${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets}</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: relations([...book.sheets.map((_, i): [string, string] => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']]) },
    ...parts,
    { name: 'xl/styles.xml', data: styles.xml() }, // the sheets add to the styles, so these come last
  ], now);
}
