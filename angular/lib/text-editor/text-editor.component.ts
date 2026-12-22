// Copyright (c) 2026 Philipp Orlov

import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ConfirmDialogComponent } from '@web-ui-kit/angular/dialogs';
import { ComboComponent, SelectComponent } from '@web-ui-kit/angular/forms';
import { downloadBytes } from '@web-ui-kit/core/dom';
import {
  Align,
  Banner,
  Command,
  DOCX_MIME,
  HIGHLIGHTS,
  ListPreset,
  PAPER,
  SelectionInfo,
  TableEdit,
  WordDocument,
  WordEditor,
  applyFormat,
  applyTextStyle,
  clearFormatting,
  countText,
  createDocument,
  editTable,
  findAll,
  indent,
  insertPageBreak,
  insertRule,
  insertTable,
  isCollapsed,
  linkSelection,
  readDocx,
  removeList,
  replaceMatches,
  restartNumbering,
  safeLink,
  selectedFragment,
  selectionInfo,
  setBanner,
  setLink,
  setPage,
  setStyle,
  setTableBorder,
  shadeCells,
  sizeCells,
  startState,
  toPlainText,
  toggleList,
  toggleText,
  updateImage,
  writeDocx,
} from '@web-ui-kit/core/word';

import { ColorsComponent, FILL_COLORS, TEXT_COLORS } from './colors.component';
import { Field, FieldsData, FieldsDialogComponent } from './fields-dialog.component';
import { NumberComponent } from './number.component';

export interface WordFile {
  name: string;
  bytes: Uint8Array;
}

/** `pages`: a toolbar and the Format and Document panels beside the page, as in Apple Pages. `word`: a ribbon with tabs, as in Microsoft Word. */
export type TextEditorControls = 'pages' | 'word';

/** A button of the ribbon, the toolbar or a panel. */
interface Tool {
  icon: string;
  label: string;
  run: () => void;
  on?: () => boolean;
  off?: () => boolean;
}

type Tab = 'home' | 'insert' | 'layout' | 'table';
type FormatTab = 'table' | 'cell' | 'image' | 'text';

type MarginSide = 'Top' | 'Bottom' | 'Left' | 'Right';

const INCH = 72;
const inches = (points: number): string => String(Math.round((points / INCH) * 100) / 100);
const MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
const keys = (rest: string): string => (MAC ? `⌘${rest.replace('Shift+', '⇧').replace('Alt+', '⌥')}` : `Ctrl+${rest}`);

/**
 * A word processor on pages of paper, in the manner of Apple Pages or Microsoft Word: text and paragraph formatting, styles, lists, tables,
 * pictures, links, headers and footers, find and replace. Opens and saves .docx files in the browser; no server is needed.
 *
 * The element fills its box: give it a height. The document is plain data (`WordDocument`) and binds both ways.
 */
@Component({
  selector: 'ui-text-editor',
  imports: [ColorsComponent, ComboComponent, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, NgTemplateOutlet, NumberComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './text-editor.component.html',
  styleUrl: './text-editor.component.scss',
  host: { '(keydown)': 'shortcut($event)' },
})
export class TextEditorComponent {
  /** The document; it is never changed in place, every edit sets a new one. */
  readonly document = model<WordDocument>(createDocument());
  /** The name that the file is saved under. */
  readonly fileName = model('Document.docx');
  /** The set of controls around the pages. */
  readonly controls = input<TextEditorControls>('pages');
  /** Shows the pages without the means to change them. */
  readonly readonly = input(false);
  /** What Save does with the finished file. The default downloads it; an application may send it to a server. A rejection is shown to the person. */
  readonly save = input<(file: WordFile) => void | Promise<void>>(file => downloadBytes(file.name, file.bytes, DOCX_MIME));
  /** A file was opened; `warnings` name the kinds of content in it that the editor does not keep. */
  readonly opened = output<{ name: string; warnings: string[] }>();

  protected readonly tab = signal<Tab>('home');
  /** The panel beside the page, with the Pages controls. */
  protected readonly panel = signal<'format' | 'document' | null>('format');
  protected readonly textTab = signal<'style' | 'layout'>('style');
  protected readonly documentTab = signal<'document' | 'section'>('document');
  /** What the Format panel can show depends on the selection; the choice is kept for the next table. */
  protected readonly formatTabs = computed((): FormatTab[] => (this.info().image ? ['image', 'text'] : this.info().table ? ['table', 'cell', 'text'] : ['text']));
  private readonly chosenTab = signal<FormatTab>('table');
  protected readonly formatTab = computed(() => (this.formatTabs().includes(this.chosenTab()) ? this.chosenTab() : this.formatTabs()[0]));
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly losses = signal<string[]>([]);
  protected readonly zooms = [25, 50, 75, 100, 125, 150, 200, 300, 400];
  /** A percentage, or what the page is to fit into: then it follows the size of the window and of the paper. */
  protected readonly zoomChoice = signal<number | 'width' | 'page'>(100);
  /** The room for the pages, in pixels. */
  private readonly room = signal({ width: 0, height: 0 });
  protected readonly zoom = computed(() => {
    const choice = this.zoomChoice();
    if (typeof choice === 'number') return choice;
    const { page } = this.document();
    const { width, height } = this.room();
    const across = (width * INCH) / 96 / page.width;
    const fit = choice === 'width' ? across : Math.min(across, (height * INCH) / 96 / page.height);
    return Math.min(Math.max(Math.floor(fit * 100), 25), 400);
  });
  protected readonly spellcheck = signal(true);
  protected readonly pages = signal(1);
  protected readonly history = signal({ undo: false, redo: false });
  /** What the ribbon shows as pressed. */
  protected readonly info = signal<SelectionInfo>(selectionInfo(startState(createDocument())));
  /** The document as it was opened or last saved. */
  private readonly kept = signal<WordDocument | null>(null);
  protected readonly unsaved = computed(() => this.kept() !== null && this.kept() !== this.document());
  protected readonly count = computed(() => countText(this.document()));

  protected readonly finding = signal(false);
  protected readonly query = signal('');
  protected readonly replacement = signal('');
  protected readonly matchCase = signal(false);
  protected readonly wholeWords = signal(false);
  protected readonly matchIndex = signal(0);
  protected readonly matches = computed(() => (this.finding() ? findAll(this.document(), this.query(), { matchCase: this.matchCase(), wholeWords: this.wholeWords() }) : []));

  protected readonly highlightColors = Object.values(HIGHLIGHTS);
  protected readonly textColors = TEXT_COLORS;
  protected readonly fillColors = FILL_COLORS;
  protected readonly marginSides: MarginSide[] = ['Top', 'Bottom', 'Left', 'Right'];
  protected readonly banners = [{ where: 'header', title: 'Header' }, { where: 'footer', title: 'Footer' }] as const;
  protected readonly bannerPlaces = ['Left', 'Center', 'Right'];
  protected readonly paperNames = Object.keys(PAPER) as (keyof typeof PAPER)[];
  protected readonly tableSizes = Array.from({ length: 48 }, (_, i) => ({ rows: Math.floor(i / 8) + 1, columns: (i % 8) + 1 }));
  protected readonly tableSize = signal({ rows: 0, columns: 0 });
  protected readonly lineHeights = [1, 1.08, 1.15, 1.5, 2, 2.5, 3];
  protected readonly bulletPresets: { preset: ListPreset; label: string }[] = [
    { preset: 'bullet', label: '•  ◦  ▪' }, { preset: 'dash', label: '–  Dashes' }, { preset: 'check', label: '✓  Check marks' },
  ];
  protected readonly numberPresets: { preset: ListPreset; label: string }[] = [
    { preset: 'number', label: '1.  a.  i.' }, { preset: 'parenthesis', label: '1)  a)  i)' }, { preset: 'letter', label: 'A.  1.  a.' },
    { preset: 'roman', label: 'I.  A.  1.' }, { preset: 'outline', label: '1.  1.1  1.1.1' },
  ];
  protected readonly sizes = ['8', '9', '10', '11', '12', '14', '16', '18', '20', '24', '28', '36', '48', '72'];
  protected readonly fonts = computed(() => {
    const known = ['Arial', 'Calibri', 'Calibri Light', 'Cambria', 'Consolas', 'Courier New', 'Garamond', 'Georgia', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
    const own = Object.values(this.document().styles).flatMap(s => s.text.font ?? []);
    return [...new Set([...known, ...own])].sort();
  });
  /** The fonts to choose from, with the one in use. */
  protected readonly fontChoices = computed(() => [...new Set([...this.fonts(), ...(this.info().text.font ? [this.info().text.font!] : [])])]);
  protected readonly styles = computed(() => Object.entries(this.document().styles).map(([value, { name }]) => ({ value, label: name.charAt(0).toUpperCase() + name.slice(1) })));

  protected readonly textTools: Tool[] = [
    this.mark('format_bold', 'Bold', 'bold', 'B'),
    this.mark('format_italic', 'Italic', 'italic', 'I'),
    this.mark('format_underlined', 'Underline', 'underline', 'U'),
    this.mark('strikethrough_s', 'Strikethrough', 'strike', 'Shift+X'),
    this.script('subscript', 'Subscript', 'sub'),
    this.script('superscript', 'Superscript', 'super'),
    { icon: 'format_clear', label: 'Clear formatting', run: () => this.run(clearFormatting) },
  ];
  protected readonly alignTools: Tool[] = [
    this.align('format_align_left', 'Align left', 'left', 'L'),
    this.align('format_align_center', 'Center', 'center', 'E'),
    this.align('format_align_right', 'Align right', 'right', 'R'),
    this.align('format_align_justify', 'Justify', 'justify', 'J'),
  ];
  protected readonly indentTools: Tool[] = [
    { icon: 'format_indent_decrease', label: 'Decrease indent', run: () => this.run(s => indent(s, -1)) },
    { icon: 'format_indent_increase', label: 'Increase indent', run: () => this.run(s => indent(s, 1)) },
  ];
  protected readonly orientationTools: Tool[] = [
    { icon: 'crop_portrait', label: 'Portrait', run: () => this.landscape(false), on: () => this.document().page.width <= this.document().page.height },
    { icon: 'crop_landscape', label: 'Landscape', run: () => this.landscape(true), on: () => this.document().page.width > this.document().page.height },
  ];
  protected readonly tableTools: Tool[][] = [
    [
      this.table('keyboard_arrow_up', 'Insert row above', 'rowAbove'), this.table('keyboard_arrow_down', 'Insert row below', 'rowBelow'),
      this.table('keyboard_arrow_left', 'Insert column left', 'columnLeft'), this.table('keyboard_arrow_right', 'Insert column right', 'columnRight'),
    ],
    [
      { ...this.table('call_merge', 'Merge cells', 'merge'), off: () => !this.severalCells() },
      { ...this.table('call_split', 'Split cell', 'split'), off: () => !this.info().table?.merged },
      this.table('view_column', 'Columns of equal width', 'evenColumns'),
      { ...this.table('table_rows', 'Repeat heading row on every page', 'headerRow'), on: () => !!this.info().table?.table.rows[0].header },
    ],
  ];
  /** Where the menu of a right click in a table opens. */
  protected readonly menuPlace = signal({ x: 0, y: 0 });
  protected readonly deleteTools = [
    { edit: 'deleteRows', label: 'Delete rows' }, { edit: 'deleteColumns', label: 'Delete columns' }, { edit: 'deleteTable', label: 'Delete table' },
  ] as const;

  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly findField = viewChild<ElementRef<HTMLInputElement>>('findField');
  private readonly tableTrigger = viewChild.required('tableTrigger', { read: MatMenuTrigger });
  private readonly dialog = inject(MatDialog);
  /** Made once the pages' element is there. */
  private readonly editor = signal<WordEditor | null>(null);
  private resizes?: ResizeObserver;

  constructor() {
    afterNextRender(() => {
      const editor = new WordEditor(this.canvas().nativeElement, {
        document: this.document(),
        onUpdate: () => this.update(),
        onFile: file => void this.openFile(file),
        onTableMenu: (x, y) => this.openTableMenu(x, y),
      });
      // the content box: without the space around the pages
      this.resizes = new ResizeObserver(([{ contentRect: { width, height } }]) => this.room.set({ width, height }));
      this.resizes.observe(this.canvas().nativeElement);
      this.kept.set(this.document());
      this.editor.set(editor);
      this.update();
    });
    inject(DestroyRef).onDestroy(() => {
      this.resizes?.disconnect();
      this.editor()?.dispose();
    });
    effect(() => {
      const editor = this.editor();
      const document = this.document();
      if (!editor || editor.document === document) return;
      // set from outside: another document, not an edit of this one
      untracked(() => {
        editor.setDocument(document);
        this.kept.set(document);
        this.losses.set([]);
        this.problem.set(null);
      });
    });
    effect(() => this.editor()?.setEditable(!this.readonly()));
    effect(() => this.editor()?.setZoom(this.zoom() / 100));
    effect(() => this.editor()?.setSpellcheck(this.spellcheck()));
    effect(() => this.editor()?.highlight(this.matches(), this.matchIndex()));
  }

  // ---- for the application ----

  /** Shows a Word file. Rejects, with a sentence for the person, when it cannot be read; the document then stays. */
  async open(data: Blob | Uint8Array, name?: string): Promise<void> {
    const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    const { document, warnings } = await readDocx(bytes);
    this.editor()?.setDocument(document);
    this.document.set(document);
    this.kept.set(document);
    this.losses.set(warnings);
    this.problem.set(null);
    if (name) this.fileName.set(name);
    this.opened.emit({ name: this.fileName(), warnings });
  }

  /** The document as the bytes of a .docx file. */
  toDocx(): Promise<Uint8Array> {
    return writeDocx(this.document());
  }

  // ---- files ----

  protected async newFile(): Promise<void> {
    if (!(await this.mayDiscard())) return;
    this.document.set(createDocument());
    this.fileName.set('Document.docx');
    this.losses.set([]);
    this.problem.set(null);
    this.editor()?.focus();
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

  protected async saveFile(): Promise<void> {
    // what is still being typed into a field belongs to the file
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    await this.work(async () => {
      const document = this.document();
      await this.save()({ name: /\.docx$/i.test(this.fileName()) ? this.fileName() : `${this.fileName() || 'Document'}.docx`, bytes: await writeDocx(document) });
      this.kept.set(document);
    });
  }

  protected print(): void {
    this.editor()?.print();
  }

  protected pickPicture(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = '';
    if (file) void this.work(async () => this.editor()?.insertPicture(file, file.name.replace(/\.\w+$/, '')));
    this.editor()?.focus();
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
    if (!this.unsaved()) return true;
    const data = { title: 'Discard changes?', message: `The changes to ${this.fileName()} are not saved.`, action: 'Discard' };
    return new Promise(resolve => this.dialog.open(ConfirmDialogComponent, { data }).afterClosed().subscribe(yes => resolve(yes === true)));
  }

  /** The keys that open something around the text; those of the text are the editor's. */
  protected shortcut(event: KeyboardEvent): void {
    if (!(MAC ? event.metaKey : event.ctrlKey) || event.shiftKey || event.altKey) return;
    const action = { f: () => this.openFind(), k: () => this.editLink(), s: () => this.saveFile() }[event.key.toLowerCase()];
    if (!action || (this.readonly() && event.key.toLowerCase() !== 'f')) return;
    event.preventDefault();
    void action();
  }

  // ---- edits ----

  protected run(command: Command): void {
    this.editor()?.run(command);
    this.focusSoon();
  }

  /** For a field that is still being used: the focus stays in it. */
  protected apply(command: Command): void {
    this.editor()?.run(command);
  }

  protected undo(): void {
    this.editor()?.undo();
    this.focusSoon();
  }

  protected redo(): void {
    this.editor()?.redo();
    this.focusSoon();
  }

  /** After a menu or a list has given the focus back to its button. */
  protected focusSoon(): void {
    setTimeout(() => this.editor()?.focus());
  }

  /** A press on a button must not take the selection out of the text; but it does end the typing in a field, which then takes effect. */
  protected keepFocus(event: Event): void {
    if (!(document.activeElement instanceof HTMLInputElement) && !(event.target as Element).closest('input, select, mat-select, .find')) event.preventDefault();
  }

  protected setTextStyle = (style: Parameters<typeof applyTextStyle>[1]): void => this.run(s => applyTextStyle(s, style));
  protected setFormat = (format: Parameters<typeof applyFormat>[1]): void => this.run(s => applyFormat(s, format));

  protected setSize(value: string): void {
    const size = Math.round(parseFloat(value) * 2) / 2;
    if (size >= 1 && size <= 400) this.setTextStyle({ size });
  }

  protected sizeText(size: number): void {
    this.apply(s => applyTextStyle(s, { size: Math.round(size * 2) / 2 }));
  }

  protected setStyle(style: string): void {
    this.run(s => setStyle(s, style));
  }

  protected list(preset: ListPreset): void {
    this.run(s => toggleList(s, preset));
  }

  protected isBullet(): boolean {
    return this.bulletPresets.some(p => p.preset === this.info().list);
  }

  protected isNumber(): boolean {
    return this.numberPresets.some(p => p.preset === this.info().list);
  }

  /** From the Pages list of bullets and numbers; '' is none. */
  protected chooseList(preset: string): void {
    this.run(s => (preset ? toggleList(s, preset as ListPreset) : removeList(s)));
  }

  protected restartNumbering(): void {
    this.run(restartNumbering);
  }

  protected format(format: Parameters<typeof applyFormat>[1]): void {
    this.apply(s => applyFormat(s, format));
  }

  protected toggleSpace(side: 'spaceBefore' | 'spaceAfter'): void {
    this.setFormat({ [side]: this.info().format[side] ? 0 : 8 });
  }

  protected insertTable(rows: number, columns: number): void {
    this.run(s => insertTable(s, rows, columns));
  }

  protected pageBreak(): void {
    this.run(insertPageBreak);
  }

  protected rule(): void {
    this.run(insertRule);
  }

  private openTableMenu(x: number, y: number): void {
    this.menuPlace.set({ x, y });
    // the menu opens where its trigger is, once that has moved
    setTimeout(() => this.tableTrigger().openMenu());
  }

  protected editTable(edit: TableEdit): void {
    this.run(s => editTable(s, edit));
  }

  protected rowHeight(): number | undefined {
    const place = this.info().table;
    return place?.table.rows[place.rect.top].height;
  }

  protected sizeCells(size: { width?: number; height?: number }): void {
    this.apply(s => sizeCells(s, size));
  }

  protected shade(color: string | undefined): void {
    this.run(s => shadeCells(s, color));
  }

  protected border(color: string | undefined): void {
    this.run(s => setTableBorder(s, color));
  }

  // ---- page ----

  protected paper(name: keyof typeof PAPER): void {
    const { page } = this.document();
    const { width, height } = PAPER[name];
    this.run(s => setPage(s, { ...page, ...(page.width > page.height ? { width: height, height: width } : { width, height }) }));
  }

  protected isPaper(name: keyof typeof PAPER): boolean {
    const { width, height } = this.document().page;
    return Math.abs(Math.min(width, height) - PAPER[name].width) < 1 && Math.abs(Math.max(width, height) - PAPER[name].height) < 1;
  }

  protected knownPaper(): boolean {
    return this.paperNames.some(name => this.isPaper(name));
  }

  protected landscape(on: boolean): void {
    const { page } = this.document();
    if (page.width > page.height !== on) this.run(s => setPage(s, { ...page, width: page.height, height: page.width }));
  }

  protected margins(vertical: number, horizontal: number): void {
    const { page } = this.document();
    this.run(s => setPage(s, { ...page, marginTop: vertical * INCH, marginBottom: vertical * INCH, marginLeft: horizontal * INCH, marginRight: horizontal * INCH }));
  }

  protected margin(side: MarginSide): number {
    return this.document().page[`margin${side}`];
  }

  /** An inch has to be left for the text. */
  protected widestMargin(side: MarginSide): number {
    const { page } = this.document();
    const across = side === 'Left' || side === 'Right';
    const other = this.margin(({ Left: 'Right', Right: 'Left', Top: 'Bottom', Bottom: 'Top' } as const)[side]);
    return Math.max((across ? page.width : page.height) - other - INCH, 0);
  }

  protected setMargin(side: MarginSide, value: number): void {
    this.apply(s => setPage(s, { ...s.doc.page, [`margin${side}`]: value }));
  }

  protected async customMargins(): Promise<void> {
    const { page } = this.document();
    const sides = ['Top', 'Bottom', 'Left', 'Right'] as const;
    const values = await this.ask({
      title: 'Margins',
      action: 'Set',
      hint: 'In inches.',
      fields: sides.map(side => ({ key: side, label: side, type: 'number', value: inches(page[`margin${side}`]) })),
      check: v => {
        const [top, bottom, left, right] = sides.map(side => parseFloat(v[side]) * INCH);
        if (![top, bottom, left, right].every(n => n >= 0)) return 'Enter a number of 0 or more for each margin.';
        return page.width - left - right < INCH || page.height - top - bottom < INCH ? 'These margins leave less than an inch for the text.' : null;
      },
    });
    if (!values) return;
    const margin = Object.fromEntries(sides.map(side => [`margin${side}`, parseFloat(values[side]) * INCH]));
    this.run(s => setPage(s, { ...page, ...margin }));
  }

  protected async banner(where: 'header' | 'footer'): Promise<void> {
    const parts = bannerParts(this.document()[where]);
    const values = await this.ask({
      title: where === 'header' ? 'Header' : 'Footer',
      action: 'Set',
      hint: '{page} stands for the page number and {pages} for the number of pages. Leave all empty for none.',
      fields: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']].map(([key, label], i) => ({ key, label, value: parts[i] })),
    });
    if (values) this.run(s => setBanner(s, where, bannerOf(values['left'], values['center'], values['right'])));
  }

  protected bannerPart(where: 'header' | 'footer', part: number): string {
    return bannerParts(this.document()[where])[part];
  }

  protected setBannerPart(where: 'header' | 'footer', part: number, value: string): void {
    const parts = bannerParts(this.document()[where]);
    parts[part] = value;
    this.apply(s => setBanner(s, where, bannerOf(...parts)));
  }

  // ---- links and pictures ----

  /** The height follows the width, and the width the height. */
  protected sizePicture(size: { width?: number; height?: number }): void {
    const image = this.info().image;
    if (!image) return;
    const by = size.width ? size.width / image.width : size.height! / image.height;
    this.apply(s => updateImage(s, { width: image.width * by, height: image.height * by }));
  }

  protected describePicture(alt: string): void {
    this.apply(s => updateImage(s, { alt: alt || undefined }));
  }

  protected async editLink(): Promise<void> {
    const editor = this.editor();
    if (!editor || this.readonly()) return;
    const state = editor.current;
    const selection = linkSelection(state);
    const nothing = isCollapsed(selection);
    const old = selectionInfo({ doc: state.doc, selection }).text.link ?? '';
    const fields: Field[] = [{ key: 'link', label: 'Address', value: old }];
    if (nothing) fields.unshift({ key: 'label', label: 'Text to show', value: '' });
    const values = await this.ask({
      title: 'Link',
      action: old ? 'Change' : 'Insert',
      hint: old ? 'Leave the address empty to remove the link.' : `A web address or an e-mail address. ${keys('click')} in the text follows a link.`,
      fields,
      check: v => (safeLink(v['link']) || (old && !v['link'].trim()) ? null : 'Enter a web address, such as https://example.com, or an e-mail address.'),
    });
    if (values) this.run(s => setLink(s, safeLink(values['link']), values['label'] || values['link']));
  }

  protected async editPicture(): Promise<void> {
    const image = this.info().image;
    if (!image) return;
    const values = await this.ask({
      title: 'Picture',
      action: 'Set',
      hint: 'In inches. The height follows the width.',
      fields: [{ key: 'width', label: 'Width', type: 'number', value: inches(image.width) }, { key: 'alt', label: 'Description, for those who cannot see it', value: image.alt ?? '' }],
      check: v => (parseFloat(v['width']) > 0 ? null : 'Enter a width of more than 0.'),
    });
    if (!values) return;
    // an unchanged width is rounded to what the field showed: keep the exact one
    const width = values['width'] === inches(image.width) ? image.width : parseFloat(values['width']) * INCH;
    this.run(s => updateImage(s, { width, height: (image.height * width) / image.width, alt: values['alt'] || undefined }));
  }

  private ask(data: FieldsData): Promise<Record<string, string> | undefined> {
    return new Promise(resolve =>
      this.dialog
        .open<FieldsDialogComponent, FieldsData, Record<string, string>>(FieldsDialogComponent, { data, restoreFocus: false })
        .afterClosed()
        .subscribe(values => {
          this.focusSoon();
          resolve(values);
        }),
    );
  }

  // ---- find and replace ----

  protected openFind(): void {
    const editor = this.editor();
    if (!editor) return;
    const selected = toPlainText(selectedFragment(editor.current));
    if (selected && !selected.includes('\n')) this.query.set(selected);
    this.matchIndex.set(0);
    this.finding.set(true);
    setTimeout(() => this.findField()?.nativeElement.select());
  }

  protected closeFind(): void {
    this.finding.set(false);
    this.editor()?.focus();
  }

  protected search(): void {
    this.matchIndex.set(0);
    this.showMatch();
  }

  protected step(by: 1 | -1): void {
    const n = this.matches().length;
    if (n > 0) this.matchIndex.update(i => (i + by + n) % n);
    this.showMatch();
  }

  protected replaceOne(): void {
    const match = this.matches()[this.matchIndex()];
    if (!match) return;
    this.editor()?.run(s => replaceMatches(s, [match], this.replacement()));
    // the replacement may itself hold a match: go on after it
    const end = match.from + this.replacement().length;
    const next = this.matches().findIndex(m => m.path.join() === match.path.join() ? m.from >= end : m.path.some((v, i) => v > match.path[i] && m.path.slice(0, i).join() === match.path.slice(0, i).join()));
    this.matchIndex.set(Math.max(next, 0));
    this.showMatch();
  }

  protected replaceAll(): void {
    this.editor()?.run(s => replaceMatches(s, this.matches(), this.replacement()));
    this.matchIndex.set(0);
  }

  private showMatch(): void {
    const match = this.matches()[this.matchIndex()];
    if (match) this.editor()?.showMatch(match);
  }

  protected setZoom(zoom: number | 'width' | 'page'): void {
    this.zoomChoice.set(zoom);
    this.focusSoon();
  }

  // ---- the panels of the Pages controls ----

  protected togglePanel(panel: 'format' | 'document'): void {
    this.panel.update(shown => (shown === panel ? null : panel));
  }

  protected chooseTab(tab: FormatTab): void {
    this.chosenTab.set(tab);
  }

  /** A style's name is written in the style itself. */
  protected look(style: string | undefined): Record<string, string> {
    const { text } = this.document().styles[style ?? ''] ?? { text: {} };
    return {
      'font-family': `"${text.font ?? ''}", sans-serif`,
      'font-size': `${Math.min(text.size ?? 11, 20) + 2}px`,
      'font-weight': text.bold ? 'bold' : 'normal',
      'font-style': text.italic ? 'italic' : 'normal',
    };
  }

  protected styleName(): string {
    return this.styles().find(s => s.value === this.info().style)?.label ?? 'Several styles';
  }

  // ---- state ----

  private update(): void {
    const editor = this.editor();
    if (!editor) return;
    this.document.set(editor.document);
    this.info.set(selectionInfo(editor.current));
    this.pages.set(editor.pages);
    this.history.set({ undo: editor.canUndo, redo: editor.canRedo });
    if (this.tab() === 'table' && !this.info().table) this.tab.set('home');
  }

  protected severalCells(): boolean {
    const rect = this.info().table?.rect;
    return !!rect && (rect.top !== rect.bottom || rect.left !== rect.right);
  }

  private mark(icon: string, label: string, key: 'bold' | 'italic' | 'underline' | 'strike', shortcut: string): Tool {
    return { icon, label: `${label} (${keys(shortcut)})`, run: () => this.run(s => toggleText(s, key)), on: () => !!this.info().text[key] };
  }

  private script(icon: string, label: string, script: 'sub' | 'super'): Tool {
    const on = (): boolean => this.info().text.script === script;
    return { icon, label, on, run: () => this.setTextStyle({ script: on() ? undefined : script }) };
  }

  private align(icon: string, label: string, align: Align, shortcut: string): Tool {
    return { icon, label: `${label} (${keys('Shift+' + shortcut)})`, run: () => this.setFormat({ align }), on: () => (this.info().format.align ?? 'left') === align };
  }

  private table(icon: string, label: string, edit: TableEdit): Tool {
    return { icon, label, run: () => this.editTable(edit) };
  }
}

/** Left, center and right of a header or footer. */
function bannerParts(banner: Banner | undefined): [string, string, string] {
  const parts = banner?.text.split('\t') ?? [];
  if (parts.length > 1) return [parts[0], parts[1], parts.slice(2).join(' ')];
  const [text = ''] = parts;
  return banner?.align === 'center' ? ['', text, ''] : banner?.align === 'right' ? ['', '', text] : [text, '', ''];
}

function bannerOf(left: string, center: string, right: string): Banner {
  if (!center && !right) return { text: left };
  if (!left && !right) return { text: center, align: 'center' };
  return !left && !center ? { text: right, align: 'right' } : { text: [left, center, right].join('\t') };
}
