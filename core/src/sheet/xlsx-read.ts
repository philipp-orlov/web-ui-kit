// Copyright (c) 2026 Philipp Orlov

// An Excel file (.xlsx) as a workbook. What the model has no place for is named in `warnings`, because saving the workbook
// again loses it.

import { readZip } from '../export/zip';
import { isKnown } from './calc';
import { parseFormula, shiftFormula, tokenize } from './formula';
import { FUNCTIONS } from './functions';
import { Borders, COLUMN_WIDTH, Cell, CellStyle, DEFAULT_FONT, DEFAULT_SIZE, ROW_HEIGHT, Range, Sheet, SheetChart, SheetChartKind, Workbook, cellName, contains, parseRange, placeOf, union } from './model';
import { isDateFormat } from './numfmt';
import { BUILT_IN_FORMATS } from './xlsx-write';

export interface XlsxReadResult {
  workbook: Workbook;
  /** One sentence for each kind of content that was left out or simplified. */
  warnings: string[];
}

const WARNINGS = {
  names: 'Formulas with names or tables were replaced by their results.',
  functions: 'Some functions are not known here: their formulas keep the last result.',
  arrays: 'Array formulas give only their first result.',
  charts: 'Some charts are of a kind that is not supported and were left out.',
  pictures: 'Pictures and shapes were left out.',
  conditional: 'Conditional formatting was left out.',
  validation: 'Data validation was left out.',
  comments: 'Comments were left out.',
  links: 'Links were left out; their text is kept.',
  tables: 'Tables became ordinary cells.',
  pivots: 'Pivot tables became ordinary cells.',
  filters: 'Filters by a condition were replaced by hidden rows.',
  rich: 'Text with several looks in one cell has one look now.',
  hidden: 'Hidden sheets are shown.',
  borders: 'Thick, dashed and double lines became thin lines.',
  protection: 'The protection of sheets was left out.',
};

// ---- XML by local name: the prefix is the writing program's choice ----

const children = (e: Element | undefined, name?: string): Element[] => (e ? [...e.children].filter(c => !name || c.localName === name) : []);
const child = (e: Element | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((at, name) => children(at, name)[0], e);
const descendants = (e: Element | undefined, name: string): Element[] => (e ? [...e.getElementsByTagNameNS('*', name)] : []);

function attr(e: Element | undefined, name: string): string | undefined {
  if (!e) return undefined;
  for (const a of e.attributes) if (a.localName === name) return a.value;
  return undefined;
}

const number = (value: string | undefined): number | undefined => (value === undefined || !Number.isFinite(parseFloat(value)) ? undefined : parseFloat(value));
const flag = (e: Element | undefined): boolean => !!e && !['0', 'false', 'none'].includes(attr(e, 'val') ?? '1');
const on = (value: string | undefined): boolean => value === '1' || value === 'true';

/** Excel's old palette. */
const INDEXED = ('000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff ' +
  '000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' ');
const THEME = ['ffffff', '000000', 'e7e6e6', '44546a', '4472c4', 'ed7d31', 'a5a5a5', 'ffc000', '5b9bd5', '70ad47', '0563c1', '954f72'];

/** A theme color made lighter (above 0) or darker (below). */
function tinted(hex: string, tint: number): string {
  // on red, green and blue this comes close to what Excel does with the lightness
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)).map(v => Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint).toString(16).padStart(2, '0')).join('');
}

function themeColors(xml: Element | undefined): string[] {
  const scheme = descendants(xml, 'clrScheme')[0];
  const at = (name: string): string | undefined => {
    const e = children(child(scheme, name))[0];
    return (attr(e, 'lastClr') ?? attr(e, 'val'))?.toLowerCase();
  };
  return ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((name, i) => at(name) ?? THEME[i]);
}

function colorOf(e: Element | undefined, theme: string[]): string | undefined {
  const rgb = attr(e, 'rgb');
  const index = number(attr(e, 'indexed'));
  const place = number(attr(e, 'theme'));
  const hex = rgb ? rgb.slice(-6).toLowerCase() : place !== undefined ? theme[place] : index !== undefined ? INDEXED[index] : undefined;
  return hex && /^[0-9a-f]{6}$/.test(hex) ? '#' + tinted(hex, number(attr(e, 'tint')) ?? 0) : undefined;
}

function readStyles(xml: Element | undefined, theme: string[], warn: (what: keyof typeof WARNINGS) => void): CellStyle[] {
  const formats: Record<number, string> = { ...BUILT_IN_FORMATS };
  for (const f of children(child(xml, 'numFmts'))) formats[number(attr(f, 'numFmtId')) ?? 0] = attr(f, 'formatCode') ?? 'General';
  const fonts = children(child(xml, 'fonts')).map((f): CellStyle => {
    const color = colorOf(child(f, 'color'), theme);
    return {
      bold: flag(child(f, 'b')), italic: flag(child(f, 'i')), underline: flag(child(f, 'u')), strike: flag(child(f, 'strike')),
      color: color === '#000000' ? undefined : color, font: attr(child(f, 'name'), 'val'), size: number(attr(child(f, 'sz'), 'val')),
    };
  });
  const fills = children(child(xml, 'fills')).map(f => {
    const pattern = child(f, 'patternFill');
    const kind = attr(pattern, 'patternType');
    return !pattern || !kind || kind === 'none' ? undefined : colorOf(child(pattern, kind === 'solid' ? 'fgColor' : 'bgColor'), theme) ?? colorOf(child(pattern, 'fgColor'), theme);
  });
  const borders = children(child(xml, 'borders')).map(b => {
    const out: Borders = {};
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const e = child(b, side) ?? child(b, side === 'left' ? 'start' : side === 'right' ? 'end' : side);
      const kind = attr(e, 'style');
      if (!kind || kind === 'none') continue;
      if (kind !== 'thin' && kind !== 'hair') warn('borders');
      out[side] = colorOf(child(e, 'color'), theme) ?? '#000000';
    }
    return out;
  });
  return children(child(xml, 'cellXfs')).map(xf => {
    const at = (name: string): number => number(attr(xf, name)) ?? 0;
    const alignment = child(xf, 'alignment');
    const align = attr(alignment, 'horizontal');
    const valign = attr(alignment, 'vertical');
    const font = fonts[at('fontId')] ?? {};
    const lines = borders[at('borderId')];
    const style: CellStyle = {
      ...font,
      font: font.font === DEFAULT_FONT ? undefined : font.font,
      size: font.size === DEFAULT_SIZE ? undefined : font.size,
      fill: fills[at('fillId')],
      align: align === 'centerContinuous' ? 'center' : align === 'left' || align === 'center' || align === 'right' ? align : undefined,
      valign: valign === 'top' ? 'top' : valign === 'center' || valign === 'justify' || valign === 'distributed' ? 'middle' : undefined,
      wrap: on(attr(alignment, 'wrapText')),
      borders: lines && Object.keys(lines).length ? lines : undefined,
      format: formats[at('numFmtId')],
    };
    return Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined && v !== false && v !== 'General'));
  });
}

/** The text of a string item; the pronunciation beside it does not count. */
const textOf = (e: Element | undefined): string => children(e).filter(c => c.localName === 't' || c.localName === 'r').map(c => (c.localName === 't' ? c.textContent ?? '' : child(c, 't')?.textContent ?? '')).join('')
  .replace(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

const KINDS: Record<string, SheetChartKind> = { barChart: 'column', bar3DChart: 'column', lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'donut' };

/** A chart whose numbers lie together on its sheet. */
function readChart(xml: Element | undefined, sheet: string): Omit<SheetChart, 'id' | 'x' | 'y' | 'width' | 'height'> | null {
  const chart = child(xml, 'chart');
  const plots = children(child(chart, 'plotArea')).filter(e => e.localName.endsWith('Chart'));
  const [plot] = plots;
  if (plots.length !== 1 || !KINDS[plot.localName]) return null;
  let range: Range | null = null;
  for (const f of descendants(plot, 'f')) {
    const ref = tokenize(f.textContent ?? '')[0]?.ref;
    if (!ref || (ref.sheet ?? '').toLowerCase() !== sheet.toLowerCase()) return null;
    const { top, left, bottom, right } = ref;
    range = range ? union(range, { top, left, bottom, right }) : { top, left, bottom, right };
  }
  if (!range) return null;
  const grouping = attr(child(plot, 'grouping'), 'val');
  const title = descendants(child(chart, 'title'), 't').map(t => t.textContent ?? '').join('') || undefined;
  return {
    kind: attr(child(plot, 'barDir'), 'val') === 'bar' ? 'bar' : KINDS[plot.localName], range,
    ...(title && { title }), ...(/stacked/i.test(grouping ?? '') && { stacked: true }), ...(descendants(plot, 'showVal').some(flag) && { labels: true }),
  };
}

export async function readXlsx(data: Uint8Array): Promise<XlsxReadResult> {
  // the old format, and the box around a file with a password, begin with these bytes
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new Error('This is an old .xls file, or it has a password. Save it as .xlsx without a password.');
  const files = await readZip(data).catch(() => {
    throw new Error('This is not an .xlsx file.');
  });
  const parse = (path: string | undefined): Element | undefined => {
    const bytes = path === undefined ? undefined : files.get(path);
    if (!bytes) return undefined;
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) throw new Error(`This file is damaged: ${path} cannot be read.`);
    return xml.documentElement;
  };
  const resolve = (base: string, target: string): string => {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/').slice(0, -1);
    for (const p of target.split('/')) {
      if (p === '..') parts.pop();
      else if (p !== '.') parts.push(p);
    }
    return parts.join('/');
  };
  const relations = (path: string): { id: string; type: string; target: string }[] =>
    children(parse(path.replace(/([^/]+)$/, '_rels/$1.rels'))).filter(r => attr(r, 'TargetMode') !== 'External').map(r => ({ id: attr(r, 'Id') ?? '', type: (attr(r, 'Type') ?? '').split('/').pop()!, target: resolve(path, attr(r, 'Target') ?? '') }));

  const root = children(parse('_rels/.rels')).find(r => (attr(r, 'Type') ?? '').endsWith('/officeDocument'));
  const bookPath = resolve('', attr(root, 'Target') ?? 'xl/workbook.xml');
  const book = parse(bookPath);
  if (book?.localName !== 'workbook') throw new Error('This is not an .xlsx file.');

  const found = new Set<keyof typeof WARNINGS>();
  const warn = (what: keyof typeof WARNINGS): void => void found.add(what);
  const links = relations(bookPath);
  const part = (type: string): Element | undefined => parse(links.find(l => l.type === type)?.target);
  const styles = readStyles(part('styles'), themeColors(part('theme')), warn);
  const strings = children(part('sharedStrings'), 'si').map(si => ({ text: textOf(si), rich: children(si, 'r').length > 1 }));
  const later = on(attr(child(book, 'workbookPr'), 'date1904')) ? 1462 : 0;
  const names = new Map(children(child(book, 'definedNames')).map(n => [(attr(n, 'name') ?? '').toLowerCase(), (n.textContent ?? '').trim()]));

  /** The formula as it is kept here, or null when only its result can be kept. */
  const adopt = (text: string): string | null => {
    let known = true;
    const formula = tokenize(text.trim()).map(t => {
      if (t.type === 'function') {
        const bare = t.text.replace(/^_xlfn\.(_xlws\.)?/i, '');
        return bare.toUpperCase() in FUNCTIONS ? bare.toUpperCase() : t.text;
      }
      if (t.type !== 'name' || /^(true|false)$/i.test(t.text)) return t.text;
      const meaning = names.get(t.text.toLowerCase());
      const tokens = meaning === undefined ? [] : tokenize(meaning);
      if (tokens.length === 1 && ['ref', 'number', 'text'].includes(tokens[0].type)) return meaning!;
      known = false;
      return t.text;
    }).join('');
    return known && parseFormula(formula) ? formula : null;
  };

  const sheets = children(child(book, 'sheets')).flatMap((entry): Sheet[] => {
    const path = links.find(l => l.id === attr(entry, 'id'))?.target;
    const xml = parse(path);
    if (xml?.localName !== 'worksheet') return []; // a sheet that is a chart
    if ((attr(entry, 'state') ?? 'visible') !== 'visible') warn('hidden');
    const name = attr(entry, 'name') ?? 'Sheet';
    const sheet: Sheet = { name, cells: {} };

    const normal = child(xml, 'sheetFormatPr');
    const pixels = (width: number): number => Math.round(width * 7 + 5);
    const columnWidth = pixels(number(attr(normal, 'defaultColWidth')) ?? (number(attr(normal, 'baseColWidth')) ?? 8) + 0.43);
    if (columnWidth !== COLUMN_WIDTH) sheet.columnWidth = columnWidth;
    const rowHeight = Math.round((number(attr(normal, 'defaultRowHeight')) ?? 15) / 0.75);
    if (rowHeight !== ROW_HEIGHT) sheet.rowHeight = rowHeight;
    const widths: Record<number, number> = {};
    const columnStyles: Record<number, CellStyle> = {};
    for (const c of children(child(xml, 'cols'))) {
      const [min, max] = [number(attr(c, 'min')) ?? 1, number(attr(c, 'max')) ?? 1];
      const width = number(attr(c, 'width'));
      const style = styles[number(attr(c, 'style')) ?? 0];
      // the rest of a sheet can be one entry with 16,000 columns
      const all = max - min > 500;
      if (all && on(attr(c, 'hidden')) === false && width !== undefined && min === 1) sheet.columnWidth = pixels(width);
      for (let i = min - 1; i < (all ? min + 99 : max); i++) {
        if (on(attr(c, 'hidden'))) widths[i] = 0;
        else if (width !== undefined && pixels(width) !== (sheet.columnWidth ?? COLUMN_WIDTH)) widths[i] = pixels(width);
        if (style && Object.keys(style).length) columnStyles[i] = style;
      }
    }

    const heights: Record<number, number> = {};
    const shared = new Map<string, { formula: string; row: number; column: number }>();
    let row = -1;
    for (const line of children(child(xml, 'sheetData'), 'row')) {
      row = (number(attr(line, 'r')) ?? row + 2) - 1;
      const height = number(attr(line, 'ht'));
      if (on(attr(line, 'hidden'))) heights[row] = 0;
      else if (height !== undefined && on(attr(line, 'customHeight'))) heights[row] = Math.round(height / 0.75);
      let column = -1;
      for (const c of children(line, 'c')) {
        const r = attr(c, 'r');
        column = r ? placeOf(r.toUpperCase()).column : column + 1;
        const style = styles[number(attr(c, 's')) ?? 0] ?? {};
        const cell: Cell = {};
        const v = child(c, 'v')?.textContent ?? undefined;
        const type = attr(c, 't') ?? 'n';
        if (type === 'inlineStr') cell.value = textOf(child(c, 'is'));
        else if (type === 's' && v !== undefined) {
          const item = strings[+v];
          if (item?.rich) warn('rich');
          cell.value = item?.text ?? '';
        } else if (type === 'b' && v !== undefined) cell.value = v === '1';
        else if (type === 'str' || type === 'e' || type === 'd') cell.value = v ?? '';
        else if (v !== undefined && v !== '') cell.value = +v + (isDateFormat(style.format) ? later : 0);

        const f = child(c, 'f');
        if (f) {
          const text = f.textContent ?? '';
          const id = attr(f, 'si');
          const kind = attr(f, 't');
          let formula: string | null | undefined = text ? adopt(text) : undefined;
          if (kind === 'shared' && id !== undefined) {
            if (formula) shared.set(id, { formula, row, column });
            else if (!text && shared.has(id)) {
              const from = shared.get(id)!;
              formula = shiftFormula(from.formula, row - from.row, column - from.column);
            }
          }
          if (kind === 'array' && parseRange(attr(f, 'ref') ?? '') && attr(f, 'ref')!.includes(':')) warn('arrays');
          if (formula) {
            cell.formula = formula;
            if (isKnown(formula)) delete cell.value;
            else warn('functions');
          } else warn('names');
        }
        if (cell.value === '' && cell.formula === undefined) delete cell.value;
        const plain = Object.keys(style).length === 0;
        if (!plain || columnStyles[column]) cell.style = style;
        if (cell.value !== undefined || cell.formula !== undefined || cell.style) sheet.cells[cellName(row, column)] = cell;
      }
    }

    const merges = children(child(xml, 'mergeCells')).flatMap(m => parseRange(attr(m, 'ref') ?? '') ?? []);
    if (merges.length) sheet.merges = merges;
    const view = child(xml, 'sheetViews', 'sheetView');
    if (view && attr(view, 'showGridLines') !== undefined && !on(attr(view, 'showGridLines'))) sheet.hideGridlines = true;
    const pane = child(view, 'pane');
    if (/^frozen/.test(attr(pane, 'state') ?? '')) sheet.frozen = { rows: number(attr(pane, 'ySplit')) ?? 0, columns: number(attr(pane, 'xSplit')) ?? 0 };

    const sheetLinks = path ? relations(path) : [];
    const filters = [child(xml, 'autoFilter'), ...sheetLinks.filter(l => l.type === 'table').map(l => child(parse(l.target), 'autoFilter'))].filter(e => !!e);
    const filterRange = parseRange(attr(filters[0], 'ref') ?? '');
    if (filterRange) {
      sheet.filter = { range: filterRange, shown: {} };
      const columns = children(filters[0], 'filterColumn').filter(c => children(c).length);
      if (columns.some(c => !child(c, 'filters') || descendants(c, 'dateGroupItem').length)) warn('filters');
      else if (columns.length) {
        for (const c of columns) sheet.filter.shown[filterRange.left + (number(attr(c, 'colId')) ?? 0)] = [...children(child(c, 'filters'), 'filter').map(f => attr(f, 'val') ?? ''), ...(on(attr(child(c, 'filters'), 'blank')) ? [''] : [])];
        for (const r in heights) if (heights[r] === 0 && contains(filterRange, +r, filterRange.left)) delete heights[r];
      }
    }
    if (Object.keys(widths).length) sheet.widths = widths;
    if (Object.keys(heights).length) sheet.heights = heights;
    if (Object.keys(columnStyles).length) sheet.columnStyles = columnStyles;

    const drawingPath = sheetLinks.find(l => l.type === 'drawing')?.target;
    const drawing = parse(drawingPath);
    const drawingLinks = drawingPath ? relations(drawingPath) : [];
    const offset = (sizes: Record<number, number>, size: number, index: number): number => Array.from({ length: index }, (_, i) => sizes[i] ?? size).reduce((a, b) => a + b, 0);
    const corner = (e: Element | undefined): { x: number; y: number } => {
      const at = (key: string): number => number(child(e, key)?.textContent ?? undefined) ?? 0;
      return { x: Math.round(offset(widths, sheet.columnWidth ?? COLUMN_WIDTH, at('col')) + at('colOff') / 9525), y: Math.round(offset(heights, sheet.rowHeight ?? ROW_HEIGHT, at('row')) + at('rowOff') / 9525) };
    };
    const charts = children(drawing).flatMap((a): SheetChart[] => {
      const id = attr(descendants(a, 'chart')[0], 'id');
      if (!id) {
        if (descendants(a, 'pic').length || descendants(a, 'sp').length) warn('pictures');
        return [];
      }
      const chart = readChart(parse(drawingLinks.find(l => l.id === id)?.target), name);
      if (!chart) {
        warn('charts');
        return [];
      }
      const pos = child(a, 'pos');
      const { x, y } = pos ? { x: (number(attr(pos, 'x')) ?? 0) / 9525, y: (number(attr(pos, 'y')) ?? 0) / 9525 } : corner(child(a, 'from'));
      const ext = child(a, 'ext');
      const end = corner(child(a, 'to'));
      return [{ id: '', ...chart, x, y, width: ext ? Math.round((number(attr(ext, 'cx')) ?? 0) / 9525) : end.x - x, height: ext ? Math.round((number(attr(ext, 'cy')) ?? 0) / 9525) : end.y - y }];
    }).map((c, i) => ({ ...c, id: `chart${i + 1}` }));
    if (charts.length) sheet.charts = charts;

    if (children(xml, 'conditionalFormatting').length) warn('conditional');
    if (child(xml, 'dataValidations')) warn('validation');
    if (child(xml, 'hyperlinks')) warn('links');
    if (on(attr(child(xml, 'sheetProtection'), 'sheet'))) warn('protection');
    if (sheetLinks.some(l => l.type === 'comments' || l.type === 'threadedComment')) warn('comments');
    if (sheetLinks.some(l => l.type === 'table')) warn('tables');
    if (sheetLinks.some(l => l.type === 'pivotTable')) warn('pivots');
    return [sheet];
  });
  if (!sheets.length) throw new Error('This file has no sheet with cells.');

  return { workbook: { sheets }, warnings: (Object.keys(WARNINGS) as (keyof typeof WARNINGS)[]).filter(k => found.has(k)).map(k => WARNINGS[k]) };
}
