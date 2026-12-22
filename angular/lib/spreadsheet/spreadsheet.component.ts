// Copyright (c) 2026 Philipp Orlov

import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ConfirmDialogComponent } from '@web-ui-kit/angular/dialogs';
import { ColorsComponent, FILL_COLORS, FieldsData, FieldsDialogComponent, NumberComponent, TEXT_COLORS } from '@web-ui-kit/angular/editor-controls';
import { ComboComponent, SelectComponent } from '@web-ui-kit/angular/forms';
import { downloadBytes } from '@web-ui-kit/core/dom';
import {
  Axis,
  BorderSides,
  COLUMN_WIDTH,
  CellStyle,
  DEFAULT_FONT,
  DEFAULT_SIZE,
  FUNCTIONS,
  FunctionGroup,
  GridView,
  MAX_COLUMNS,
  MAX_ROWS,
  ROW_HEIGHT,
  Range,
  SheetChart,
  SheetChartKind,
  SheetCommand,
  Workbook,
  XLSX_MIME,
  addChart,
  addSheet,
  applyStyle,
  calculatorOf,
  changeDecimals,
  clear,
  createWorkbook,
  deleteChart,
  deleteLines,
  deleteSheet,
  duplicateSheet,
  enter,
  filterColumn,
  filterTexts,
  findCells,
  formatCell,
  freeze,
  hasTitles,
  insertLines,
  isDateFormat,
  mergeCells,
  moveSheet,
  parseRange,
  rangeName,
  readXlsx,
  regionAt,
  renameSheet,
  replaceCells,
  resizeLines,
  setBorders,
  setFilter,
  sheetNameProblem,
  showGridlines,
  showLines,
  sortRows,
  styleAt,
  summary,
  tokenize,
  totalFormula,
  unmergeCells,
  updateChart,
  writeXlsx,
} from '@web-ui-kit/core/sheet';

export interface SpreadsheetFile {
  name: string;
  bytes: Uint8Array;
}

/** `numbers`: a toolbar and the Format and Organize panels beside the cells, as in Apple Numbers. `excel`: a ribbon with tabs, as in Microsoft Excel. */
export type SpreadsheetControls = 'numbers' | 'excel';

/** A button of the ribbon, the toolbar, a panel or a menu. */
interface Tool {
  icon: string;
  label: string;
  run: () => void;
  on?: () => boolean;
  off?: () => boolean;
}

type Tab = 'home' | 'insert' | 'data' | 'view' | 'chart';
type FormatTab = 'cell' | 'text' | 'table';

const MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
const keys = (rest: string): string => (MAC ? `⌘${rest}` : `Ctrl+${rest}`);
const CURRENCIES = ['$', '€', '£', '¥'];

/**
 * A spreadsheet in the manner of Apple Numbers or Microsoft Excel: formulas with about 140 functions, number formats, looks,
 * merged cells, frozen rows and columns, sorting, filters, charts, several sheets, find and replace. Opens and saves .xlsx
 * files in the browser; no server is needed.
 *
 * The element fills its box: give it a height. The workbook is plain data (`Workbook`) and binds both ways.
 */
@Component({
  selector: 'ui-spreadsheet',
  imports: [ColorsComponent, ComboComponent, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, NgTemplateOutlet, NumberComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './spreadsheet.component.html',
  styleUrl: './spreadsheet.component.scss',
  host: { '(keydown)': 'shortcut($event)' },
})
export class SpreadsheetComponent {
  /** The workbook; it is never changed in place, every edit sets a new one. */
  readonly workbook = model<Workbook>(createWorkbook());
  /** The name that the file is saved under. */
  readonly fileName = model('Workbook.xlsx');
  /** The set of controls around the cells. */
  readonly controls = input<SpreadsheetControls>('numbers');
  /** Shows the cells without the means to change them. */
  readonly readonly = input(false);
  /** What Save does with the finished file. The default downloads it; an application may send it to a server. A rejection is shown to the person. */
  readonly save = input<(file: SpreadsheetFile) => void | Promise<void>>(file => downloadBytes(file.name, file.bytes, XLSX_MIME));
  /** A file was opened; `warnings` name the kinds of content in it that the spreadsheet does not keep. */
  readonly opened = output<{ name: string; warnings: string[] }>();

  protected readonly tab = signal<Tab>('home');
  /** The panel beside the cells, with the Numbers controls. */
  protected readonly panel = signal<'format' | 'organize' | null>('format');
  protected readonly formatTab = signal<FormatTab>('cell');
  protected readonly formatTabs: FormatTab[] = ['table', 'cell', 'text'];
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly losses = signal<string[]>([]);
  protected readonly zooms = [50, 75, 100, 125, 150, 200, 300];
  protected readonly zoom = signal(100);

  /** What the grid tells: the sheet, the selection, the chart and the text of the active cell. */
  protected readonly state = signal({
    sheet: 0, chart: undefined as SheetChart | undefined, history: { undo: false, redo: false },
    selection: { row: 0, column: 0, range: { top: 0, left: 0, bottom: 0, right: 0 } as Range },
  });
  protected readonly sheet = computed(() => this.workbook().sheets[Math.min(this.state().sheet, this.workbook().sheets.length - 1)]);
  protected readonly chart = computed(() => this.state().chart);
  protected readonly style = computed((): CellStyle => {
    const { row, column } = this.state().selection;
    return styleAt(this.sheet(), row, column) ?? {};
  });
  /** 'B3', 'A1:C5', 'A:C' or '2:4'. */
  protected readonly place = computed(() => {
    const { row, column, range } = this.state().selection;
    if (this.chart()) return 'Chart';
    if (range.bottom === MAX_ROWS - 1) return rangeName({ ...range, top: 0, bottom: 0 }).replace(/\d+/g, '').replace(/^([A-Z]+)$/, '$1:$1');
    if (range.right === MAX_COLUMNS - 1) return `${range.top + 1}:${range.bottom + 1}`;
    const merged = this.sheet().merges?.some(m => m.top === range.top && m.left === range.left && m.bottom === range.bottom && m.right === range.right);
    return rangeName(merged ? { top: row, bottom: row, left: column, right: column } : range);
  });
  protected readonly isMerged = computed(() => {
    const { row, column } = this.state().selection;
    return !!this.sheet().merges?.some(m => m.top === row && m.left === column);
  });
  protected readonly summary = computed(() => {
    const { sum, average, ...rest } = summary(this.workbook(), this.state().sheet, this.state().selection.range);
    // sums and averages look like the numbers that they come from
    const { format } = this.style();
    const text = (n: number): string => formatCell(n, format && !isDateFormat(format) && format !== '@' ? format : '#,##0.##').text.replace(/\.$/, '');
    return { ...rest, sum: text(sum), average: text(average), min: text(rest.min), max: text(rest.max) };
  });

  /** The workbook as it was opened or last saved. */
  private readonly kept = signal<Workbook | null>(null);
  protected readonly unsaved = computed(() => this.kept() !== null && this.kept() !== this.workbook());

  protected readonly finding = signal(false);
  protected readonly query = signal('');
  protected readonly replacement = signal('');
  protected readonly matchCase = signal(false);
  protected readonly wholeCells = signal(false);
  protected readonly matchIndex = signal(-1);
  protected readonly matches = computed(() => (this.finding() ? findCells(this.workbook(), this.query(), { matchCase: this.matchCase(), wholeCells: this.wholeCells() }) : []));

  protected readonly textColors = TEXT_COLORS;
  protected readonly fillColors = FILL_COLORS;
  protected readonly borderColor = signal('#000000');
  protected readonly fonts = ['Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Helvetica Neue', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
  protected readonly sizes = ['8', '9', '10', '11', '12', '14', '16', '18', '20', '24', '28', '36', '48', '72'];
  protected readonly normal = { font: DEFAULT_FONT, size: DEFAULT_SIZE, width: COLUMN_WIDTH, height: ROW_HEIGHT };
  protected readonly functionGroups = (['Math', 'Statistics', 'Logic', 'Lookup', 'Text', 'Date', 'Finance', 'Information'] as FunctionGroup[]).map(group => ({
    group, functions: Object.entries(FUNCTIONS).filter(([, f]) => f.group === group).map(([name, { about }]) => ({ name, about })).sort((a, b) => a.name.localeCompare(b.name)),
  }));
  protected readonly totals = [{ name: 'SUM', label: 'Sum' }, { name: 'AVERAGE', label: 'Average' }, { name: 'COUNT', label: 'Count' }, { name: 'MAX', label: 'Maximum' }, { name: 'MIN', label: 'Minimum' }];
  protected readonly chartKinds: { kind: SheetChartKind; label: string; icon: string }[] = [
    { kind: 'column', label: 'Column', icon: 'bar_chart' }, { kind: 'bar', label: 'Bar', icon: 'align_horizontal_left' }, { kind: 'line', label: 'Line', icon: 'show_chart' },
    { kind: 'area', label: 'Area', icon: 'area_chart' }, { kind: 'pie', label: 'Pie', icon: 'pie_chart' }, { kind: 'donut', label: 'Donut', icon: 'donut_large' },
  ];

  protected readonly formats = [
    { value: '', label: 'Automatic' }, { value: '#,##0.00', label: 'Number' }, { value: '$#,##0.00', label: 'Currency' }, { value: '0%', label: 'Percentage' }, { value: 'yyyy-mm-dd', label: 'Date' }, { value: 'h:mm AM/PM', label: 'Time' },
    { value: 'yyyy-mm-dd h:mm', label: 'Date and time' }, { value: '0.00E+00', label: 'Scientific' }, { value: '@', label: 'Text' }, { value: 'custom', label: 'Custom' },
  ];
  protected readonly dateFormats = ['yyyy-mm-dd', 'm/d/yyyy', 'd.m.yyyy', 'mmm d, yyyy', 'mmmm d, yyyy', 'dddd, mmmm d, yyyy', 'mmm yyyy'].map(value => ({ value, label: formatCell(46023, value).text }));
  /** The entry of the format list for the active cell. */
  protected readonly formatKind = computed(() => {
    const code = this.style().format;
    if (!code) return '';
    const digits = code.split(';')[0].replace(/\.0+/, '');
    const same = this.formats.find(f => f.value === code);
    if (same) return same.value;
    if (this.dateFormats.some(f => f.value === code)) return 'yyyy-mm-dd';
    if (digits === '#,##0' || digits === '0') return '#,##0.00';
    if (CURRENCIES.some(c => digits === c + '#,##0')) return '$#,##0.00';
    if (digits === '0%') return '0%';
    return digits === '0E+00' ? '0.00E+00' : 'custom';
  });
  protected readonly currency = computed(() => CURRENCIES.find(c => this.style().format?.startsWith(c)));
  protected readonly currencies = CURRENCIES;

  // ---- the buttons ----

  protected readonly textTools: Tool[] = (['bold', 'italic', 'underline', 'strike'] as const).map(key => ({
    icon: { bold: 'format_bold', italic: 'format_italic', underline: 'format_underlined', strike: 'strikethrough_s' }[key],
    label: { bold: `Bold (${keys('B')})`, italic: `Italic (${keys('I')})`, underline: `Underline (${keys('U')})`, strike: 'Strikethrough' }[key],
    run: () => this.toggleStyle(key), on: () => !!this.style()[key],
  }));
  protected readonly alignTools: Tool[] = (['left', 'center', 'right'] as const).map(align => ({
    icon: 'format_align_' + align, label: { left: 'Align left', center: 'Align center', right: 'Align right' }[align], on: () => this.style().align === align,
    run: () => this.setStyle({ align: this.style().align === align ? undefined : align }),
  }));
  protected readonly valignTools: Tool[] = ([['top', 'Align top'], ['middle', 'Align middle'], [undefined, 'Align bottom']] as const).map(([valign, label]) => ({
    icon: `vertical_align_${valign === 'middle' ? 'center' : valign ?? 'bottom'}`, label, on: () => this.style().valign === valign, run: () => this.setStyle({ valign }),
  }));
  protected readonly wrapTool: Tool = { icon: 'wrap_text', label: 'Wrap text', on: () => !!this.style().wrap, run: () => this.toggleStyle('wrap') };
  protected readonly mergeTool: Tool = { icon: 'merge', label: 'Merge cells', on: () => this.isMerged(), run: () => this.merge() };
  protected readonly numberTools: Tool[] = [
    { icon: 'attach_money', label: 'Currency', run: () => this.setStyle({ format: '$#,##0.00' }) },
    { icon: 'percent', label: 'Percentage', run: () => this.setStyle({ format: '0%' }) },
    { icon: 'exposure_neg_1', label: 'Fewer decimals', run: () => this.decimals(-1) },
    { icon: 'exposure_plus_1', label: 'More decimals', run: () => this.decimals(1) },
  ];
  protected readonly borderTools: Tool[] = ([['all', 'border_all', 'All borders'], ['outside', 'border_outer', 'Outside borders'], ['inside', 'border_inner', 'Inside borders'], ['top', 'border_top', 'Top border'], ['bottom', 'border_bottom', 'Bottom border'], ['left', 'border_left', 'Left border'], ['right', 'border_right', 'Right border'], ['none', 'border_clear', 'No borders']] as [BorderSides, string, string][])
    .map(([sides, icon, label]) => ({ icon, label, run: () => this.run((b, s, { range }) => setBorders(b, s, range, sides, this.borderColor())) }));

  protected readonly rowTools: Tool[] = [
    { icon: 'add', label: 'Insert rows above', run: () => this.insert('row', false) },
    { icon: 'add', label: 'Insert rows below', run: () => this.insert('row', true) },
    { icon: 'delete', label: 'Delete rows', run: () => this.remove('row') },
  ];
  protected readonly columnTools: Tool[] = [
    { icon: 'add', label: 'Insert columns before', run: () => this.insert('column', false) },
    { icon: 'add', label: 'Insert columns after', run: () => this.insert('column', true) },
    { icon: 'delete', label: 'Delete columns', run: () => this.remove('column') },
  ];
  protected readonly sizeTools: Record<Axis, Tool[]> = {
    row: [{ icon: 'height', label: 'Fit row height', run: () => this.fit('row') }, { icon: 'visibility_off', label: 'Hide rows', run: () => this.hide('row') }, { icon: 'visibility', label: 'Show hidden rows', run: () => this.unhide('row') }],
    column: [{ icon: 'swap_horiz', label: 'Fit column width', run: () => this.fit('column') }, { icon: 'visibility_off', label: 'Hide columns', run: () => this.hide('column') }, { icon: 'visibility', label: 'Show hidden columns', run: () => this.unhide('column') }],
  };
  protected readonly clipTools: Tool[] = [
    { icon: 'content_cut', label: `Cut (${keys('X')})`, run: () => this.view()?.copy(true) },
    { icon: 'content_copy', label: `Copy (${keys('C')})`, run: () => this.view()?.copy() },
    { icon: 'content_paste', label: `Paste (${keys('V')})`, run: () => void this.view()?.paste() },
    { icon: '123', label: 'Paste results only', run: () => void this.view()?.paste('values') },
    { icon: 'format_paint', label: 'Paste look only', run: () => void this.view()?.paste('style') },
  ];
  protected readonly sortTools: Tool[] = [
    { icon: 'arrow_upward', label: 'Sort ascending', run: () => this.sort(false) },
    { icon: 'arrow_downward', label: 'Sort descending', run: () => this.sort(true) },
  ];
  protected readonly clearTools: Tool[] = [
    { icon: 'backspace', label: 'Clear contents', run: () => this.run((b, s, { range }) => clear(b, s, range)) },
    { icon: 'format_clear', label: 'Clear look', run: () => this.run((b, s, { range }) => clear(b, s, range, 'style')) },
  ];
  protected readonly sheetTools: Tool[] = [
    { icon: 'edit', label: 'Rename', run: () => this.renameSheet(this.state().sheet) },
    { icon: 'content_copy', label: 'Duplicate', run: () => this.editSheets((b, s) => duplicateSheet(b, s), 1) },
    { icon: 'chevron_left', label: 'Move left', off: () => this.state().sheet === 0, run: () => this.editSheets((b, s) => moveSheet(b, s, s - 1), -1) },
    { icon: 'chevron_right', label: 'Move right', off: () => this.state().sheet === this.workbook().sheets.length - 1, run: () => this.editSheets((b, s) => moveSheet(b, s, s + 1), 1) },
    { icon: 'delete', label: 'Delete', off: () => this.workbook().sheets.length === 1, run: () => void this.deleteSheet() },
  ];
  protected readonly freezeTools: Tool[] = [
    { icon: 'table_rows', label: 'Freeze first row', on: () => this.sheet().frozen?.rows === 1 && !this.sheet().frozen?.columns, run: () => this.run((b, s) => freeze(b, s, 1, 0)) },
    { icon: 'view_column', label: 'Freeze first column', on: () => this.sheet().frozen?.columns === 1 && !this.sheet().frozen?.rows, run: () => this.run((b, s) => freeze(b, s, 0, 1)) },
    { icon: 'grid_on', label: 'Freeze above and left of the cell', run: () => this.run((b, s, { row, column }) => freeze(b, s, row, column)) },
    { icon: 'lock_open', label: 'Unfreeze', off: () => !this.sheet().frozen, run: () => this.run((b, s) => freeze(b, s, 0, 0)) },
  ];

  protected readonly menuPlace = signal({ x: 0, y: 0 });
  protected readonly menuGroups = signal<Tool[][]>([]);
  /** The column whose filter menu is open, with all its texts and those that are shown. */
  protected readonly filterMenu = signal<{ column: number; texts: string[]; shown: Set<string> } | null>(null);
  protected readonly filterQuery = signal('');
  protected readonly filterList = computed(() => (this.filterMenu()?.texts ?? []).filter(t => t.toLowerCase().includes(this.filterQuery().toLowerCase())).slice(0, 500));

  protected readonly filterAll = computed(() => this.filterList().every(t => this.filterMenu()!.shown.has(t)));

  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly bar = viewChild<ElementRef<HTMLTextAreaElement>>('bar');
  private readonly findField = viewChild<ElementRef<HTMLInputElement>>('findField');
  private readonly menuTrigger = viewChild.required('menuTrigger', { read: MatMenuTrigger });
  private readonly filterTrigger = viewChild.required('filterTrigger', { read: MatMenuTrigger });
  private readonly dialog = inject(MatDialog);
  /** Made once its element is there. */
  private readonly view = signal<GridView | null>(null);

  constructor() {
    afterNextRender(() => {
      const view = new GridView(this.canvas().nativeElement, {
        workbook: this.workbook(),
        changed: workbook => this.workbook.set(workbook),
        updated: () => this.update(),
        refused: message => this.problem.set(message),
        menuAsked: (where, x, y) => this.openMenu(where, x, y),
        filterClicked: (column, x, y) => this.openFilter(column, x, y),
      });
      this.kept.set(this.workbook());
      this.view.set(view);
      this.update();
    });
    inject(DestroyRef).onDestroy(() => this.view()?.destroy());
    effect(() => {
      const view = this.view();
      const workbook = this.workbook();
      if (!view || view.workbook === workbook) return;
      // set from outside: another workbook, not an edit of this one
      untracked(() => {
        view.setWorkbook(workbook);
        this.kept.set(workbook);
        this.losses.set([]);
        this.problem.set(null);
      });
    });
    // untracked, for the grid answers with its state, which must not run these again
    const tell = <T>(value: () => T, use: (view: GridView, value: T) => void): void => void effect(() => {
      const [view, v] = [this.view(), value()];
      if (view) untracked(() => use(view, v));
    });
    tell(() => !this.readonly(), (view, editable) => view.setEditable(editable));
    tell(() => this.zoom() / 100, (view, factor) => view.setZoom(factor));
    tell(() => this.bar()?.nativeElement ?? null, (view, bar) => view.setBar(bar));
    tell(() => (this.finding() ? this.query() : ''), (view, words) => view.setFound(words));
  }

  private update(): void {
    const view = this.view();
    if (!view) return;
    const old = this.state();
    if (old.selection === view.selection && old.sheet === view.sheet && old.chart === view.chart && old.history.undo === view.history.undo && old.history.redo === view.history.redo) return;
    const before = old.chart;
    this.state.set({ sheet: view.sheet, chart: view.chart, history: view.history, selection: view.selection });
    // the controls of a chart come with it
    if (view.chart && !before) this.tab.set('chart');
    else if (!view.chart && this.tab() === 'chart') this.tab.set('home');
  }

  // ---- for the application ----

  /** Shows an Excel file. Rejects, with a sentence for the person, when it cannot be read; the workbook then stays. */
  async open(data: Blob | Uint8Array, name?: string): Promise<void> {
    const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    const { workbook, warnings } = await readXlsx(bytes);
    this.view()?.setWorkbook(workbook);
    this.workbook.set(workbook);
    this.kept.set(workbook);
    this.losses.set(warnings);
    this.problem.set(null);
    if (name) this.fileName.set(name);
    this.opened.emit({ name: this.fileName(), warnings });
  }

  /** The workbook as the bytes of an .xlsx file. */
  toXlsx(): Promise<Uint8Array> {
    return writeXlsx(this.workbook());
  }

  /** Selects a sheet by its name, or cells such as 'B3', 'A1:C5' or 'Sheet 2!B3', and brings them in sight. False when there is no such place. */
  goTo(place: string): boolean {
    const view = this.view();
    const named = this.workbook().sheets.findIndex(s => s.name === place);
    if (named >= 0) {
      view?.setSheet(named);
      return true;
    }
    const tokens = tokenize(place.trim());
    const ref = tokens.length === 1 ? tokens[0].ref : undefined;
    const sheet = ref?.sheet === undefined ? this.state().sheet : this.workbook().sheets.findIndex(s => s.name.toLowerCase() === ref.sheet!.toLowerCase());
    if (!ref || sheet < 0) return false;
    view?.select({ top: ref.top, left: ref.left, bottom: ref.bottom, right: ref.right }, sheet);
    return true;
  }

  // ---- files ----

  protected async newFile(): Promise<void> {
    if (!(await this.mayDiscard())) return;
    this.workbook.set(createWorkbook());
    this.fileName.set('Workbook.xlsx');
    this.losses.set([]);
    this.problem.set(null);
    this.view()?.focus();
  }

  protected pickFile(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = ''; // so that choosing the same file again still fires a change
    if (file) void this.openFile(file);
  }

  protected async openFile(file: File): Promise<void> {
    if (this.readonly() || !(await this.mayDiscard())) return;
    await this.work(() => this.open(file, file.name));
  }

  protected dropFile(event: DragEvent): void {
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    void this.openFile(file);
  }

  protected async saveFile(): Promise<void> {
    // what is still being typed belongs to the file
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    if (!this.view()?.commit()) return;
    await this.work(async () => {
      const workbook = this.workbook();
      await this.save()({ name: /\.xlsx$/i.test(this.fileName()) ? this.fileName() : `${this.fileName() || 'Workbook'}.xlsx`, bytes: await writeXlsx(workbook) });
      this.kept.set(workbook);
    });
  }

  protected print(): void {
    this.view()?.print();
  }

  private async work(job: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.problem.set(null);
    try {
      await job();
    } catch (error) {
      this.problem.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async mayDiscard(): Promise<boolean> {
    if (!this.view()?.commit()) return false;
    return !this.unsaved() || this.confirm('Discard changes?', `The changes to ${this.fileName()} are not saved.`, 'Discard');
  }

  private confirm(title: string, message: string, action: string): Promise<boolean> {
    return new Promise(resolve => this.dialog.open(ConfirmDialogComponent, { data: { title, message, action } }).afterClosed().subscribe(yes => resolve(yes === true)));
  }

  /** The keys of the controls; those of the cells are the grid's. */
  protected shortcut(event: KeyboardEvent): void {
    if (!(MAC ? event.metaKey : event.ctrlKey) || event.shiftKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const inGrid = this.canvas().nativeElement.contains(event.target as Node);
    const styles = { b: 'bold', i: 'italic', u: 'underline' } as const;
    const action = key === 'f' ? () => this.openFind() : this.readonly() ? undefined : key === 's' ? () => this.saveFile() : inGrid && key in styles ? () => this.toggleStyle(styles[key as keyof typeof styles]) : undefined;
    if (!action) return;
    event.preventDefault();
    void action();
  }

  // ---- edits ----

  /** An edit from a button: the keyboard goes back to the cells. */
  protected run(command: SheetCommand): void {
    this.apply(command);
    this.view()?.focus();
  }

  /** An edit from a field of a panel, which keeps the keyboard. */
  protected apply(command: SheetCommand): boolean {
    this.problem.set(null);
    return this.view()?.run(command) ?? false;
  }

  /** A click on a button leaves the keyboard in the cells; one that leaves a field takes over what was typed there. */
  protected keepFocus(event: Event): void {
    if (!(document.activeElement instanceof HTMLInputElement) && !(event.target as Element).closest('input, select, textarea, mat-select, .find')) event.preventDefault();
  }

  protected undo(): void {
    this.view()?.undo();
    this.view()?.focus();
  }
  protected redo(): void {
    this.view()?.redo();
    this.view()?.focus();
  }

  protected setStyle = (style: Partial<CellStyle>): void => this.run((b, s, { range }) => applyStyle(b, s, range, style));
  protected toggleStyle(key: 'bold' | 'italic' | 'underline' | 'strike' | 'wrap'): void {
    this.setStyle({ [key]: !this.style()[key] });
  }

  protected setSize(value: string): void {
    const size = Math.round(parseFloat(value) * 2) / 2;
    if (size >= 1 && size <= 400 && size !== (this.style().size ?? DEFAULT_SIZE)) this.setStyle({ size: size === DEFAULT_SIZE ? undefined : size });
  }
  protected setFont(font: string): void {
    if (font && font !== (this.style().font ?? DEFAULT_FONT)) this.setStyle({ font: font === DEFAULT_FONT ? undefined : font });
  }

  protected setFormatKind(format: string): void {
    if (format === this.formatKind()) return;
    // custom begins with what there is
    this.setStyle({ format: format === 'custom' ? this.style().format ?? '#,##0.00;[Red]-#,##0.00' : format || undefined });
  }
  protected setFormat(format: string): void {
    this.apply((b, s, { range }) => applyStyle(b, s, range, { format: format.trim() || undefined }));
  }
  protected setCurrency(currency: string): void {
    this.setFormat((this.style().format ?? '').replace(this.currency() ?? '$', () => currency));
  }
  protected get thousands(): boolean {
    return !!this.style().format?.includes('#,##0');
  }
  protected toggleThousands(): void {
    const format = this.style().format ?? '';
    this.setFormat(this.thousands ? format.replaceAll('#,##0', '0') : format.replace(/0/g, (zero, at: number) => (at === format.indexOf('0') ? '#,##0' : zero)));
  }
  protected decimals(by: 1 | -1): void {
    this.run((b, s, { row, column, range }) => {
      const value = calculatorOf(b).value(s, row, column);
      return applyStyle(b, s, range, { format: changeDecimals(styleAt(b.sheets[s], row, column)?.format, by, typeof value === 'number' ? value : undefined) });
    });
  }

  protected merge(): void {
    this.run((b, s, { range }) => (this.isMerged() ? unmergeCells(b, s, range) : mergeCells(b, s, range)));
    const { row, column } = this.state().selection;
    this.view()?.select({ top: row, bottom: row, left: column, right: column });
  }

  /** The selected rows or columns, without the endless rest of a whole one. */
  private lines(axis: Axis): { first: number; last: number } {
    const { range } = this.state().selection;
    const [first, last] = axis === 'row' ? [range.top, range.bottom] : [range.left, range.right];
    return last === (axis === 'row' ? MAX_ROWS : MAX_COLUMNS) - 1 ? { first, last: first } : { first, last };
  }
  protected insert(axis: Axis, after: boolean): void {
    const { first, last } = this.lines(axis);
    this.run((b, s) => insertLines(b, s, axis, after ? last + 1 : first, last - first + 1));
  }
  protected remove(axis: Axis): void {
    const { first, last } = this.lines(axis);
    this.run((b, s) => deleteLines(b, s, axis, first, last));
  }
  protected fit(axis: Axis): void {
    const { first, last } = this.lines(axis);
    this.view()?.fitLines(axis, first, last);
    this.view()?.focus();
  }
  protected hide(axis: Axis): void {
    const { first, last } = this.lines(axis);
    this.run((b, s) => resizeLines(b, s, axis, first, last, 0));
  }
  /** Shows what is hidden in the selection and right beside it. */
  protected unhide(axis: Axis): void {
    const { first, last } = this.lines(axis);
    const sizes = this.sheet()[axis === 'row' ? 'heights' : 'widths'] ?? {};
    let [from, to] = [first, last];
    while (sizes[from - 1] === 0) from--;
    while (sizes[to + 1] === 0) to++;
    this.run((b, s) => showLines(b, s, axis, from, to));
  }
  protected lineSize(axis: Axis): number {
    const { row, column } = this.state().selection;
    const sheet = this.sheet();
    return axis === 'row' ? sheet.heights?.[row] ?? sheet.rowHeight ?? ROW_HEIGHT : sheet.widths?.[column] ?? sheet.columnWidth ?? COLUMN_WIDTH;
  }
  protected setLineSize(axis: Axis, size: number): void {
    const { first, last } = this.lines(axis);
    this.apply((b, s) => resizeLines(b, s, axis, first, last, size));
  }

  protected setFrozen(rows: number, columns: number): void {
    this.apply((b, s) => freeze(b, s, Math.round(rows), Math.round(columns)));
  }
  protected toggleGridlines(): void {
    this.run((b, s) => showGridlines(b, s, !!b.sheets[s].hideGridlines));
  }

  /** What a sort, a filter or a chart is about: the selection, or the cells around one cell. */
  private region(book: Workbook, sheet: number, range: Range): Range {
    const { row, column } = this.state().selection;
    return range.left === range.right || (range.top === range.bottom && range.right !== MAX_COLUMNS - 1) || this.isMerged() ? regionAt(book.sheets[sheet], row, column) : range;
  }

  protected sort(descending: boolean, column = this.state().selection.column, range?: Range): void {
    const before = this.workbook();
    this.run((b, s, selection) => {
      const area = range ?? this.region(b, s, selection.range);
      return sortRows(b, s, area, column, descending, range ? true : hasTitles(b, s, area));
    });
    if (this.workbook() === before) this.problem.set('Nothing was sorted: the rows are in this order, or merged cells are in the way.');
  }

  protected total(name: string): void {
    this.run((b, s, { row, column, range }) => {
      // the numbers are selected: the total comes under each column
      if (range.bottom > range.top && range.bottom < MAX_ROWS - 1) {
        const empty = Array.from({ length: range.right - range.left + 1 }, (_, i) => b.sheets[s].cells[rangeName({ top: range.bottom, bottom: range.bottom, left: range.left + i, right: range.left + i })]).every(c => c?.value === undefined && c?.formula === undefined);
        const at = range.bottom + (empty ? 0 : 1);
        return enter(b, s, { top: at, bottom: at, left: range.left, right: range.right }, `=${name}(${rangeName({ top: range.top, bottom: at - 1, left: range.left, right: range.left })})`);
      }
      const formula = totalFormula(b, s, row, column, name);
      return formula.endsWith('()') ? null : enter(b, s, { top: row, bottom: row, left: column, right: column }, '=' + formula);
    });
  }
  protected insertFunction(name: string): void {
    this.view()?.insertFunction(name);
  }

  // ---- filters ----

  protected toggleFilter(): void {
    this.run((b, s, { range }) => {
      if (b.sheets[s].filter) return setFilter(b, s, undefined);
      const area = this.region(b, s, range);
      return area.top === area.bottom ? null : setFilter(b, s, { range: { ...area, bottom: Math.min(area.bottom, regionAt(b.sheets[s], area.top, area.left).bottom) }, shown: {} });
    });
    if (!this.sheet().filter && !this.readonly()) this.problem.set(null);
  }

  private openFilter(column: number, x: number, y: number): void {
    const { filter } = this.sheet();
    if (!filter || this.readonly()) return;
    const texts = filterTexts(this.workbook(), this.state().sheet, filter, column);
    this.filterQuery.set('');
    this.filterMenu.set({ column, texts, shown: new Set(filter.shown[column] ?? texts) });
    this.menuPlace.set({ x, y });
    // the menu opens where its trigger is, once that has moved
    setTimeout(() => this.filterTrigger().openMenu());
  }

  /** Shows or hides the rows with a text; without a text, all of the list. */
  protected filterText(text?: string): void {
    const menu = this.filterMenu();
    if (!menu) return;
    const shown = new Set(menu.shown);
    const texts = text === undefined ? this.filterList() : [text];
    const add = texts.some(t => !shown.has(t));
    for (const t of texts) {
      if (add) shown.add(t);
      else shown.delete(t);
    }
    this.filterMenu.set({ ...menu, shown });
    this.apply((b, s) => filterColumn(b, s, menu.column, shown.size === menu.texts.length ? undefined : menu.texts.filter(t => shown.has(t))));
  }
  protected sortFiltered(descending: boolean): void {
    this.sort(descending, this.filterMenu()!.column, this.sheet().filter!.range);
  }

  // ---- charts ----

  protected insertChart(kind: SheetChartKind): void {
    let id: string | undefined;
    this.apply((b, s, { range }) => {
      const area = this.region(b, s, range);
      const right = Math.min(area.right, 200);
      const offset = (end: number, size: (i: number) => number): number => Array.from({ length: end }, (_, i) => size(i)).reduce((x, y) => x + y, 0);
      const sheet = b.sheets[s];
      const x = offset(right + 1, i => sheet.widths?.[i] ?? sheet.columnWidth ?? COLUMN_WIDTH) + 20;
      const y = offset(Math.min(area.top, 100000), i => sheet.heights?.[i] ?? sheet.rowHeight ?? ROW_HEIGHT) + 10;
      const added = addChart(b, s, { kind, range: area, x, y, width: 460, height: 280 });
      ({ id } = added);
      return added.book;
    });
    if (id) this.view()?.selectChart(id);
    this.view()?.focus();
  }
  protected setChart(change: Partial<SheetChart>): void {
    const { id } = this.chart()!;
    this.apply((b, s) => updateChart(b, s, id, change));
  }
  protected setChartRange(field: HTMLInputElement): void {
    const range = parseRange(field.value);
    if (range) this.setChart({ range });
    else field.value = rangeName(this.chart()!.range);
  }
  protected removeChart(): void {
    const { id } = this.chart()!;
    this.run((b, s) => deleteChart(b, s, id));
  }
  protected readonly rangeText = rangeName;

  // ---- sheets ----

  protected showSheet(index: number): void {
    this.view()?.setSheet(index);
    if (!this.view()?.editing) this.view()?.focus();
  }
  /** An edit of the sheets, after which another one is shown: so many places on. */
  private editSheets(command: SheetCommand, by: number): void {
    const { sheet } = this.state();
    if (this.apply(command)) this.view()?.setSheet(sheet + by);
    this.view()?.focus();
  }
  protected addSheet(): void {
    const { length } = this.workbook().sheets;
    this.editSheets(b => addSheet(b), length - this.state().sheet);
  }
  protected renameSheet(index: number): void {
    if (this.readonly()) return;
    const data: FieldsData = { title: 'Rename sheet', action: 'Rename', fields: [{ key: 'name', label: 'Name', value: this.workbook().sheets[index].name }], check: ({ name }) => sheetNameProblem(this.workbook(), index, name) };
    this.dialog.open(FieldsDialogComponent, { data }).afterClosed().subscribe((values?: Record<string, string>) => {
      if (values) this.run(b => renameSheet(b, index, values['name']));
    });
  }
  private async deleteSheet(): Promise<void> {
    const { name, cells } = this.sheet();
    if (Object.keys(cells).length && !(await this.confirm('Delete sheet?', `${name} and its cells will be deleted.`, 'Delete'))) return;
    this.editSheets((b, s) => deleteSheet(b, s), this.state().sheet > 0 ? -1 : 0);
  }
  protected openSheetMenu(index: number, event: MouseEvent): void {
    event.preventDefault();
    if (this.readonly()) return;
    this.showSheet(index);
    this.showMenu([this.sheetTools], event.clientX, event.clientY);
  }

  // ---- menus ----

  private openMenu(where: 'cells' | 'rows' | 'columns' | 'chart', x: number, y: number): void {
    const lines = { cells: [this.rowTools, this.columnTools], rows: [this.rowTools, this.sizeTools.row], columns: [this.columnTools, this.sizeTools.column] };
    this.showMenu(where === 'chart' ? [[{ icon: 'delete', label: 'Delete chart', run: () => this.removeChart() }]] : [this.clipTools, ...lines[where], this.sortTools, this.clearTools], x, y);
  }
  private showMenu(groups: Tool[][], x: number, y: number): void {
    this.menuGroups.set(groups);
    this.menuPlace.set({ x, y });
    setTimeout(() => this.menuTrigger().openMenu());
  }

  protected togglePanel(panel: 'format' | 'organize'): void {
    this.panel.update(p => (p === panel ? null : panel));
  }

  /** The name box: goes to cells. */
  protected goToTyped(field: HTMLInputElement): void {
    if (this.goTo(field.value)) this.view()?.focus();
    field.value = this.place();
  }

  // ---- find and replace ----

  protected openFind(): void {
    this.finding.set(true);
    setTimeout(() => {
      this.findField()?.nativeElement.focus();
      this.findField()?.nativeElement.select();
    });
  }
  protected closeFind(): void {
    this.finding.set(false);
    this.matchIndex.set(-1);
    this.view()?.focus();
  }
  protected search(): void {
    this.matchIndex.set(-1);
    this.step(1);
  }
  protected step(by: 1 | -1): void {
    const matches = this.matches();
    if (!matches.length) return;
    const index = (Math.max(this.matchIndex(), by < 0 ? 0 : -1) + by + matches.length) % matches.length;
    this.matchIndex.set(index);
    const { sheet, row, column } = matches[index];
    this.view()?.select({ top: row, bottom: row, left: column, right: column }, sheet);
  }
  protected replaceOne(): void {
    const match = this.matches()[this.matchIndex()];
    if (!match) return this.step(1);
    const before = this.matches().length;
    if (!this.apply(b => replaceCells(b, [match], this.query(), this.replacement(), { matchCase: this.matchCase(), wholeCells: this.wholeCells() }))) return this.step(1);
    // the next one has moved up to this place
    if (this.matches().length < before) this.matchIndex.update(i => i - 1);
    this.step(1);
  }
  protected replaceAll(): void {
    this.apply(b => replaceCells(b, this.matches(), this.query(), this.replacement(), { matchCase: this.matchCase(), wholeCells: this.wholeCells() }));
    this.matchIndex.set(-1);
  }
}
