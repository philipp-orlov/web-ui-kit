// Copyright (c) 2026 Philipp Orlov

import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, model, output, signal, untracked, viewChild, viewChildren } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ConfirmDialogComponent } from '@web-ui-kit/angular/dialogs';
import { ColorsComponent, FILL_COLORS, FieldsData, FieldsDialogComponent, NumberComponent, TEXT_COLORS } from '@web-ui-kit/angular/editor-controls';
import { ComboComponent } from '@web-ui-kit/angular/forms';
import { downloadBytes } from '@web-ui-kit/core/dom';
import {
  Alignment, Arrange, ChartElement, Deck, DeckCommand, DeckEditor, Fill, Gradient, LOOKS, Line, Look, PPTX_MIME, SHAPES, SLOTS, STANDARD, SlideElement, SlideList, Stage, TextBody, Transition, WIDE, addSlide,
  align, applyLook, around, arrange, changeElements, colorOf, createDeck, cropped, deleteSlide, distribute, duplicateElements, duplicateSlide, findText, group, hasNumbers, isGradient, isLine, isPicture, layoutOf, moveSlide,
  newTable, nextLayout, pasteElements, patchCharts, patchElements, patchImages, patchShapes, patchText, present, printDeck, readPptx, replaceText, resetSlide, resized, setBackground, setLayout, setNotes, setSlideSize,
  setTransition, shape, shapeIcon, textBox, toggleHidden, toggleNumbers, ungroup, writePptx,
} from '@web-ui-kit/core/slides';
import {
  Align, Command, TableEdit, TextStyle, applyFormat, applyTextStyle, clearFormatting, editTable, indent, safeLink, setLink, setTableBorder, shadeCells, toggleList, toggleText,
} from '@web-ui-kit/core/word';

import { ChartDataDialogComponent } from './chart-data-dialog.component';

export interface PresentationFile {
  name: string;
  bytes: Uint8Array;
}

/** `panel`: a toolbar and the Format and Slide panels beside the stage. `ribbon`: a ribbon with tabs. */
export type PresentationControls = 'panel' | 'ribbon';

/** A button of the ribbon, the toolbar, a panel or a menu. */
interface Tool {
  icon: string;
  label: string;
  run: () => void;
  on?: () => boolean;
  off?: () => boolean;
}

type Tab = 'home' | 'insert' | 'design' | 'transitions' | 'show' | 'object';
type FormatTab = 'style' | 'text' | 'arrange';
type Colored = 'fill' | 'line' | 'text' | 'highlight' | 'background';

const MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
const keys = (rest: string): string => (MAC ? `⌘${rest}` : `Ctrl+${rest}`);

/**
 * A presentation: slides with text, shapes, pictures, tables and charts, layouts and themes, notes, transitions, a full-screen
 * show, find and replace. Opens and saves .pptx files in the browser; no server is needed.
 *
 * The element fills its box: give it a height. The presentation is plain data (`Deck`) and binds both ways.
 */
@Component({
  selector: 'ui-presentation',
  imports: [ColorsComponent, ComboComponent, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, NgTemplateOutlet, NumberComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './presentation.component.html',
  styleUrl: './presentation.component.scss',
  host: { '(keydown)': 'shortcut($event)' },
})
export class PresentationComponent {
  /** The slides with their theme; it is never changed in place, every edit sets a new one. */
  readonly presentation = model<Deck>(createDeck());
  /** The name that the file is saved under. */
  readonly fileName = model('Presentation.pptx');
  /** The set of controls around the slide. */
  readonly controls = input<PresentationControls>('panel');
  /** Shows the slides without the means to change them. */
  readonly readonly = input(false);
  /** What Save does with the finished file. The default downloads it; an application may send it to a server. A rejection is shown to the person. */
  readonly save = input<(file: PresentationFile) => void | Promise<void>>(file => downloadBytes(file.name, file.bytes, PPTX_MIME));
  /** A file was opened; `warnings` name the kinds of content in it that the presentation does not keep. */
  readonly opened = output<{ name: string; warnings: string[] }>();

  protected readonly tab = signal<Tab>('home');
  protected readonly tabs: { tab: Tab; label: string }[] = [{ tab: 'home', label: 'Home' }, { tab: 'insert', label: 'Insert' }, { tab: 'design', label: 'Design' }, { tab: 'transitions', label: 'Transitions' }, { tab: 'show', label: 'Slide show' }];
  /** The panel beside the stage, with the panel controls. */
  protected readonly panel = signal<'format' | 'slide' | null>('format');
  protected readonly formatTab = signal<FormatTab>('style');
  protected readonly formatTabs: FormatTab[] = ['style', 'text', 'arrange'];
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly losses = signal<string[]>([]);
  protected readonly notesShown = signal(true);
  protected readonly zooms = [25, 50, 75, 100, 125, 150, 200, 300];
  protected readonly zoom = signal<number | 'fit'>('fit');

  /** What the editor of the slides tells. */
  protected readonly state = signal({ deck: this.presentation(), slide: 0, selection: [] as SlideElement[], live: false, undo: false, redo: false, zoom: 1, text: null as DeckEditor['textInfo'] });
  protected readonly slide = computed(() => this.state().deck.slides[this.state().slide]);
  protected readonly layout = computed(() => layoutOf(this.state().deck, this.slide()));
  protected readonly selection = computed(() => this.state().selection);
  protected readonly first = computed((): SlideElement | undefined => this.selection()[0]);
  protected readonly kind = computed(() => (new Set(this.selection().map(e => e.type)).size === 1 ? this.first()!.type : undefined));
  protected readonly shape = computed(() => this.selection().find(e => e.type === 'shape'));
  protected readonly picture = computed(() => { const e = this.first(); return this.selection().length === 1 && e?.type === 'image' ? e : undefined; });
  protected readonly chart = computed(() => { const e = this.first(); return this.selection().length === 1 && e?.type === 'chart' ? e : undefined; });
  protected readonly isLine = computed(() => { const e = this.shape(); return !!e && isLine(e.shape); });
  protected readonly text = computed(() => this.state().text);
  protected readonly objectName = computed(() => (this.selection().length > 1 ? 'Objects' : ({ shape: 'Shape', image: 'Picture', table: 'Table', chart: 'Chart' } as const)[this.first()?.type ?? 'shape']));

  /** The presentation as it was opened or last saved. */
  private readonly kept = signal<Deck | null>(null);
  /** The same after the stage has fitted its texts, which is no edit: where undo ends. */
  private readonly fitted = signal<Deck | null>(null);
  protected readonly unsaved = computed(() => this.kept() !== null && this.kept() !== this.presentation() && this.fitted() !== this.presentation());
  /** The presentation that the editor has: another one was set from outside. */
  private known: Deck | null = null;

  protected readonly finding = signal(false);
  protected readonly query = signal('');
  protected readonly replacement = signal('');
  protected readonly matchCase = signal(false);
  protected readonly matchIndex = signal(-1);
  protected readonly matches = computed(() => (this.finding() && this.query() ? findText(this.state().deck, this.query(), { matchCase: this.matchCase() }) : []));

  // ---- colors ----

  /** The colors of the theme first: chosen for a shape, they follow it. */
  private readonly themeColors = computed(() => SLOTS.map(slot => this.state().deck.theme.colors[slot]));
  protected readonly fillColors = computed(() => [...this.themeColors(), ...FILL_COLORS.slice(1, 7)]);
  protected readonly textColors = computed(() => [...this.themeColors(), ...TEXT_COLORS.slice(0, 6)]);
  private slotOf(color: string | undefined): string | undefined {
    const at = color === undefined ? -1 : this.themeColors().indexOf(color);
    return at < 0 ? color : SLOTS[at];
  }
  protected readonly fill = computed(() => this.shape()?.fill);
  protected readonly gradient = computed((): Gradient | undefined => { const f = this.fill(); return f && isGradient(f) ? f : undefined; });
  protected readonly fillColor = computed(() => (this.kind() === 'table' ? this.text()?.table?.shading : this.flat(this.fill())));
  protected readonly line = computed(() => this.selection().map(e => (e.type === 'shape' || e.type === 'image' ? e.line : undefined)).find(l => !!l));
  protected readonly lineColor = computed(() => (this.first()?.type === 'table' ? this.text()?.table?.table.border : this.flat(this.line()?.color)));
  protected readonly background = computed(() => this.flat(this.slide().background ?? this.layout().background ?? 'background'));
  protected flat(fill: Fill | undefined): string | undefined {
    if (!fill || isPicture(fill)) return undefined;
    return colorOf(this.state().deck.theme, isGradient(fill) ? fill.stops[0].color : fill).slice(0, 7);
  }

  protected readonly looks = LOOKS.map(look => ({ look, name: look.theme.name, colors: look.theme.colors, font: look.theme.headFont, accents: SLOTS.slice(4, 8).map(s => look.theme.colors[s]) }));
  protected readonly fonts = ['Arial', 'Calibri', 'Calibri Light', 'Cambria', 'Courier New', 'Georgia', 'Helvetica Neue', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
  protected readonly sizes = ['10', '12', '14', '16', '18', '20', '24', '28', '32', '36', '40', '44', '54', '60', '72', '96'];
  protected readonly shapeGroups = (['Basic', 'Arrows', 'Stars and callouts', 'Lines'] as const).map(title => ({
    title,
    shapes: [...Object.entries(SHAPES).filter(([, s]) => s.group === title).map(([name, { label }]) => ({ name, label, path: shapeIcon(name), line: title === 'Lines', arrow: false })), ...(title === 'Lines' ? [{ name: 'line', label: 'Line with an arrow', path: 'M0 20L20 0M12 0H20V8', line: true, arrow: true }] : [])],
  }));
  protected readonly chartKinds: { kind: ChartElement['kind']; label: string; icon: string }[] = [
    { kind: 'column', label: 'Column', icon: 'bar_chart' }, { kind: 'bar', label: 'Bar', icon: 'align_horizontal_left' }, { kind: 'line', label: 'Line', icon: 'show_chart' },
    { kind: 'area', label: 'Area', icon: 'area_chart' }, { kind: 'pie', label: 'Pie', icon: 'pie_chart' }, { kind: 'donut', label: 'Donut', icon: 'donut_large' },
  ];
  protected readonly transitions: { value: Transition | undefined; label: string; icon: string }[] = [
    { value: undefined, label: 'None', icon: 'block' }, { value: 'fade', label: 'Fade', icon: 'gradient' }, { value: 'push', label: 'Push', icon: 'keyboard_tab' }, { value: 'wipe', label: 'Wipe', icon: 'splitscreen' }, { value: 'zoom', label: 'Zoom', icon: 'zoom_in' },
  ];
  protected readonly pickRows = Array.from({ length: 6 }, (_, r) => r + 1);
  protected readonly pickColumns = Array.from({ length: 8 }, (_, c) => c + 1);
  protected readonly pick = signal({ rows: 0, columns: 0 });
  protected readonly isWide = computed(() => Math.abs(this.state().deck.width / this.state().deck.height - 16 / 9) < 0.01);
  protected readonly isStandard = computed(() => Math.abs(this.state().deck.width / this.state().deck.height - 4 / 3) < 0.01);
  protected readonly numbers = computed(() => hasNumbers(this.state().deck));

  // ---- the buttons ----

  protected readonly textTools: Tool[] = (['bold', 'italic', 'underline', 'strike'] as const).map(key => ({
    icon: { bold: 'format_bold', italic: 'format_italic', underline: 'format_underlined', strike: 'strikethrough_s' }[key],
    label: { bold: `Bold (${keys('B')})`, italic: `Italic (${keys('I')})`, underline: `Underline (${keys('U')})`, strike: 'Strikethrough' }[key],
    run: () => this.format(s => toggleText(s, key)), on: () => !!this.text()?.text[key], off: () => !this.text(),
  }));
  protected readonly scriptTools: Tool[] = [
    { icon: 'superscript', label: 'Superscript', on: () => this.text()?.text.script === 'super', off: () => !this.text(), run: () => this.setText({ script: this.text()?.text.script === 'super' ? undefined : 'super' }) },
    { icon: 'subscript', label: 'Subscript', on: () => this.text()?.text.script === 'sub', off: () => !this.text(), run: () => this.setText({ script: this.text()?.text.script === 'sub' ? undefined : 'sub' }) },
    { icon: 'format_clear', label: 'Clear formatting', off: () => !this.text(), run: () => this.format(clearFormatting) },
  ];
  protected readonly alignTools: Tool[] = (['left', 'center', 'right', 'justify'] as Align[]).map(value => ({
    icon: 'format_align_' + value, label: { left: 'Align left', center: 'Align center', right: 'Align right', justify: 'Justify' }[value], on: () => (this.text()?.format.align ?? 'left') === value && !!this.text(), off: () => !this.text(),
    run: () => this.format(s => applyFormat(s, { align: value })),
  }));
  protected readonly valignTools: Tool[] = ([[undefined, 'top', 'Text at the top'], ['middle', 'center', 'Text in the middle'], ['bottom', 'bottom', 'Text at the bottom']] as const).map(([valign, icon, label]) => ({
    icon: 'vertical_align_' + icon, label, on: () => !!this.shape()?.text && this.shape()!.text!.valign === valign, off: () => !this.shape()?.text, run: () => this.run(s => patchText(s, { valign })),
  }));
  protected readonly listTools: Tool[] = [
    { icon: 'format_list_bulleted', label: 'Bullets', on: () => this.text()?.list === 'bullet', off: () => !this.text(), run: () => this.format(s => toggleList(s, 'bullet')) },
    { icon: 'format_list_numbered', label: 'Numbers', on: () => this.text()?.list === 'number', off: () => !this.text(), run: () => this.format(s => toggleList(s, 'number')) },
    { icon: 'format_indent_decrease', label: 'Up a level', off: () => !this.text(), run: () => this.format(s => indent(s, -1)) },
    { icon: 'format_indent_increase', label: 'Down a level', off: () => !this.text(), run: () => this.format(s => indent(s, 1)) },
  ];
  private readonly none = (): boolean => this.selection().length === 0;
  protected readonly orderTools: Tool[] = ([['front', 'flip_to_front', 'Bring to front'], ['forward', 'arrow_upward', 'Bring forward'], ['backward', 'arrow_downward', 'Send backward'], ['back', 'flip_to_back', 'Send to back']] as [Arrange, string, string][])
    .map(([to, icon, label]) => ({ icon, label, off: this.none, run: () => this.run(s => arrange(s, to)) }));
  protected readonly placeTools: Tool[] = ([['left', 'align_horizontal_left', 'Align left edges'], ['center', 'align_horizontal_center', 'Align centers'], ['right', 'align_horizontal_right', 'Align right edges'], ['top', 'align_vertical_top', 'Align top edges'], ['middle', 'align_vertical_center', 'Align middles'], ['bottom', 'align_vertical_bottom', 'Align bottom edges']] as [Alignment, string, string][])
    .map(([to, icon, label]) => ({ icon, label, off: this.none, run: () => this.run(s => align(s, to)) }));
  protected readonly spreadTools: Tool[] = [
    { icon: 'horizontal_distribute', label: 'Same room across', off: () => this.selection().length < 3, run: () => this.run(s => distribute(s, 'x')) },
    { icon: 'vertical_distribute', label: 'Same room down', off: () => this.selection().length < 3, run: () => this.run(s => distribute(s, 'y')) },
  ];
  protected readonly groupTools: Tool[] = [
    { icon: 'group_work', label: `Group (${keys('G')})`, off: () => this.selection().length < 2 || new Set(this.selection().map(e => e.group ?? e.id)).size < 2, run: () => this.run(group) },
    { icon: 'workspaces', label: 'Ungroup', off: () => !this.selection().some(e => e.group), run: () => this.run(ungroup) },
  ];
  protected readonly flipTools: Tool[] = [
    { icon: 'flip', label: 'Flip across', off: () => !this.selection().some(e => e.type === 'shape' || e.type === 'image'), run: () => this.flip('flipX') },
    { icon: 'swap_vert', label: 'Flip down', off: () => !this.selection().some(e => e.type === 'shape' || e.type === 'image'), run: () => this.flip('flipY') },
  ];
  protected readonly clipTools: Tool[] = [
    { icon: 'content_cut', label: `Cut (${keys('X')})`, off: this.none, run: () => this.copy(true) },
    { icon: 'content_copy', label: `Copy (${keys('C')})`, off: this.none, run: () => this.copy(false) },
    { icon: 'content_paste', label: `Paste (${keys('V')})`, run: () => void this.view()?.editor.paste() },
    { icon: 'control_point_duplicate', label: `Duplicate (${keys('D')})`, off: this.none, run: () => this.run(duplicateElements) },
    { icon: 'delete', label: 'Delete', off: this.none, run: () => void this.view()?.editor.delete() },
  ];
  protected readonly moreTools: Tool[] = [
    { icon: 'link', label: 'Link…', off: this.none, run: () => this.editLink() },
    { icon: 'description', label: 'Description…', off: () => this.selection().length !== 1, run: () => this.editAlt() },
  ];
  protected readonly slideTools: Tool[] = [
    { icon: 'add', label: 'New slide', run: () => this.newSlide() },
    { icon: 'control_point_duplicate', label: 'Duplicate slide', run: () => this.run(duplicateSlide) },
    { icon: 'visibility_off', label: 'Hide in the show', on: () => !!this.slide().hidden, run: () => this.run(toggleHidden) },
    { icon: 'arrow_upward', label: 'Move up', off: () => this.state().slide === 0, run: () => this.run(s => moveSlide(s, s.slide, s.slide - 1)) },
    { icon: 'arrow_downward', label: 'Move down', off: () => this.state().slide === this.state().deck.slides.length - 1, run: () => this.run(s => moveSlide(s, s.slide, s.slide + 1)) },
    { icon: 'restart_alt', label: 'Reset to the layout', run: () => this.run(resetSlide) },
    { icon: 'delete', label: 'Delete slide', off: () => this.state().deck.slides.length === 1, run: () => this.run(deleteSlide) },
  ];
  protected readonly tableTools: Tool[] = ([
    ['rowAbove', 'add', 'Row above'], ['rowBelow', 'add', 'Row below'], ['columnLeft', 'add', 'Column before'], ['columnRight', 'add', 'Column after'], ['deleteRows', 'delete', 'Delete rows'], ['deleteColumns', 'delete', 'Delete columns'],
    ['merge', 'merge', 'Merge cells'], ['split', 'call_split', 'Split cell'], ['evenColumns', 'view_column', 'Even columns'], ['headerRow', 'table_rows', 'Heading row'],
  ] as [TableEdit, string, string][]).map(([edit, icon, label]) => ({ icon, label, run: () => this.editTable(edit) }));
  protected readonly chartTools: Tool[] = [{ icon: 'edit', label: 'Edit data…', run: () => this.editData() }];

  protected readonly menuPlace = signal({ x: 0, y: 0 });
  protected readonly menuGroups = signal<Tool[][]>([]);

  private readonly stageHost = viewChild.required<ElementRef<HTMLElement>>('stage');
  private readonly listHost = viewChild.required<ElementRef<HTMLElement>>('list');
  private readonly findField = viewChild<ElementRef<HTMLInputElement>>('findField');
  private readonly menuTrigger = viewChild.required('menuTrigger', { read: MatMenuTrigger });
  private readonly menus = viewChildren(MatMenuTrigger);
  private readonly dialog = inject(MatDialog);
  /** Made once its elements are there. */
  private readonly view = signal<{ editor: DeckEditor; stage: Stage; list: SlideList } | null>(null);
  private endShow: (() => void) | null = null;

  constructor() {
    afterNextRender(() => {
      const editor = new DeckEditor({
        deck: this.presentation(),
        changed: deck => {
          this.known = deck;
          this.presentation.set(deck);
        },
        settled: (deck, before) => {
          if (before === this.kept() || before === this.fitted()) this.fitted.set(deck);
        },
        updated: () => this.update(),
        refused: message => this.problem.set(message),
        menuAsked: (where, x, y) => this.openMenu(where, x, y),
        chartOpened: () => this.editData(),
        fileDropped: file => void this.openFile(file),
      });
      this.known = this.presentation();
      this.kept.set(this.known);
      const stage = new Stage(this.stageHost().nativeElement, editor);
      const list = new SlideList(this.listHost().nativeElement, editor);
      this.view.set({ editor, stage, list });
      this.update();
    });
    inject(DestroyRef).onDestroy(() => {
      this.endShow?.();
      this.view()?.stage.dispose();
      this.view()?.list.dispose();
    });
    // a menu of colors or shapes does not take the keyboard by itself, and the stage would act on the keys
    effect(onCleanup => {
      const uses = this.menus().flatMap(trigger => [
        trigger.menuOpened.subscribe(() => setTimeout(() => {
          const panel = document.getElementById(trigger.menu?.panelId ?? '');
          if (!panel?.contains(document.activeElement)) panel?.focus();
        })),
        trigger.menuClosed.subscribe(() => setTimeout(() => {
          const { activeElement } = document;
          if (activeElement === document.body || activeElement?.closest('.mat-mdc-menu-panel')) this.view()?.stage.focus();
        })),
      ]);
      onCleanup(() => uses.forEach(use => use.unsubscribe()));
    });
    // untracked, for the editor answers with its state, which must not run these again
    const tell = <T>(value: () => T, use: (view: { editor: DeckEditor; stage: Stage }, value: T) => void): void => void effect(() => {
      const [view, v] = [this.view(), value()];
      if (view) untracked(() => use(view, v));
    });
    tell(this.presentation, ({ editor }, deck) => {
      if (this.known === deck) return;
      // set from outside: another presentation, not an edit of this one
      this.known = deck;
      this.kept.set(deck);
      this.losses.set([]);
      this.problem.set(null);
      editor.setDeck(deck);
    });
    tell(() => !this.readonly(), ({ editor }, editable) => editor.setEditable(editable));
    tell(this.zoom, ({ stage }, zoom) => stage.setZoom(zoom === 'fit' ? zoom : zoom / 100));
  }

  private update(): void {
    const view = this.view();
    if (!view) return;
    const { editor, stage } = view;
    const before = this.selection().length;
    this.state.set({ deck: editor.deck, slide: editor.current.slide, selection: editor.selection, live: !!editor.live, undo: editor.canUndo, redo: editor.canRedo, zoom: stage.zoom, text: editor.textInfo });
    // the controls of an object come with it
    if (!this.selection().length && this.tab() === 'object') this.tab.set('home');
    else if (!before && this.first() && this.first()!.type !== 'shape') this.tab.set('object');
  }

  // ---- for the application ----

  /** Shows a .pptx file. Rejects, with a sentence for the person, when it cannot be read; the presentation then stays. */
  async open(data: Blob | Uint8Array, name?: string): Promise<void> {
    const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    const { deck, warnings } = await readPptx(bytes);
    this.known = deck;
    this.presentation.set(deck);
    this.kept.set(deck);
    this.view()?.editor.setDeck(deck);
    this.losses.set(warnings);
    this.problem.set(null);
    if (name) this.fileName.set(name);
    this.opened.emit({ name: this.fileName(), warnings });
  }

  /** The presentation as the bytes of a .pptx file. */
  toPptx(): Promise<Uint8Array> {
    return writePptx(this.presentation());
  }

  /** Shows a slide by its number, from 1. False when there is no such slide. */
  goTo(slide: number): boolean {
    if (!Number.isInteger(slide) || slide < 1 || slide > this.presentation().slides.length) return false;
    this.view()?.editor.goTo(slide - 1);
    return true;
  }

  /** Starts the show over the whole screen, from the first slide or from another one, by its number. */
  play(from = 1): void {
    const view = this.view();
    if (!view) return;
    view.editor.end();
    this.endShow = present(view.editor.deck, {
      from: from - 1,
      ended: slide => {
        this.endShow = null;
        view.editor.goTo(slide);
        view.stage.focus();
      },
    });
  }

  // ---- files ----

  protected async newFile(): Promise<void> {
    if (!(await this.mayDiscard())) return;
    this.presentation.set(createDeck());
    this.fileName.set('Presentation.pptx');
    this.view()?.stage.focus();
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
    // what is still being typed in a field belongs to the file
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    await this.work(async () => {
      const [deck, fitted] = [this.presentation(), this.state().deck];
      await this.save()({ name: /\.pptx$/i.test(this.fileName()) ? this.fileName() : `${this.fileName() || 'Presentation'}.pptx`, bytes: await writePptx(deck) });
      this.kept.set(deck);
      this.fitted.set(fitted);
    });
  }

  protected print(): void {
    printDeck(this.state().deck);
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
    this.view()?.editor.end();
    if (!this.unsaved()) return true;
    const data = { title: 'Discard changes?', message: `The changes to ${this.fileName()} are not saved.`, action: 'Discard' };
    return new Promise(resolve => this.dialog.open(ConfirmDialogComponent, { data }).afterClosed().subscribe(yes => resolve(yes === true)));
  }

  /** The keys of the controls; those of the slides are the stage's. */
  protected shortcut(event: KeyboardEvent): void {
    if (!(MAC ? event.metaKey : event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const action = key === 'enter' ? () => this.play(event.shiftKey ? 1 : this.state().slide + 1) : event.shiftKey ? undefined : key === 'f' ? () => this.openFind() : key === 's' && !this.readonly() ? () => this.saveFile() : undefined;
    if (!action) return;
    event.preventDefault();
    void action();
  }

  // ---- edits ----

  /** An edit from a button: the keyboard goes back to the stage. */
  protected run(command: DeckCommand): void {
    this.apply(command);
    this.view()?.stage.focus();
  }

  /** An edit from a field of a panel, which keeps the keyboard. */
  protected apply(command: DeckCommand, kind?: string): void {
    this.problem.set(null);
    this.view()?.editor.run(command, kind);
  }

  protected format(command: Command): void {
    this.view()?.editor.text(command);
    this.view()?.stage.focus();
  }

  /** A click on a button leaves the keyboard on the stage; one that leaves a field takes over what was typed there. */
  protected keepFocus(event: Event): void {
    if (!(document.activeElement instanceof HTMLInputElement) && !(event.target as Element).closest('input, select, textarea, .find')) event.preventDefault();
  }

  protected undo(): void {
    this.view()?.editor.undo();
    this.view()?.stage.focus();
  }
  protected redo(): void {
    this.view()?.editor.redo();
    this.view()?.stage.focus();
  }
  private copy(cut: boolean): void {
    this.view()?.stage.focus();
    document.execCommand(cut ? 'cut' : 'copy');
  }

  protected setText = (style: TextStyle): void => this.format(s => applyTextStyle(s, style));
  protected setFont(font: string): void {
    if (font && font !== this.text()?.text.font) this.setText({ font });
  }
  protected setSize(value: string): void {
    const size = Math.round(parseFloat(value) * 2) / 2;
    if (size >= 1 && size <= 400 && size !== this.text()?.text.size) this.setText({ size });
  }
  protected setSpacing(format: { lineHeight?: number; spaceBefore?: number; spaceAfter?: number }): void {
    this.view()?.editor.text(s => applyFormat(s, format));
  }
  protected setFit(fit: string): void {
    this.apply(s => patchText(s, { fit: (fit || undefined) as TextBody['fit'] }));
  }

  protected setColor(what: Colored, color: string | undefined): void {
    const own = this.slotOf(color);
    switch (what) {
      case 'text':
        return this.setText({ color });
      case 'highlight':
        return this.setText({ highlight: color });
      case 'background':
        return this.run(s => setBackground(s, own));
      case 'fill':
        if (this.kind() === 'table') return this.format(s => shadeCells(s, color));
        return this.run(s => patchShapes(s, { fill: own }));
      case 'line': {
        if (this.kind() === 'table') return this.format(s => setTableBorder(s, color));
        const line = own === undefined ? undefined : { width: 1.5, ...this.line(), color: own };
        return this.setLine(line);
      }
    }
  }
  private setLine(line: Line | undefined): void {
    this.run(s => changeElements(s, e => {
      if (e.type !== 'shape' && e.type !== 'image') return e;
      // a line without a line would be nothing
      if (!line && e.type === 'shape' && isLine(e.shape)) return e;
      const { line: old, ...rest } = e;
      return line ? { ...rest, line: { ...old, ...line } } : rest;
    }));
  }
  protected changeLine(change: Partial<Line>): void {
    const line = this.line();
    if (line) this.setLine({ ...line, ...change });
  }
  protected setFillKind(kind: string): void {
    const color = this.shape()?.fill && !isPicture(this.shape()!.fill!) ? (this.gradient()?.stops[0].color ?? (this.fill() as string)) : 'accent1';
    this.apply(s => patchShapes(s, { fill: kind === 'none' ? undefined : kind === 'color' ? color : { stops: [{ color, at: 0 }, { color: 'accent2', at: 1 }], angle: 45 } }));
  }
  /** The color of the first or the last stop. */
  protected setStop(last: boolean, color: string | undefined): void {
    const g = this.gradient();
    if (!g || !color) return;
    const at = last ? g.stops.length - 1 : 0;
    this.run(s => patchShapes(s, { fill: { ...g, stops: g.stops.map((stop, i) => (i === at ? { ...stop, color: this.slotOf(color)! } : stop)) } }));
  }
  protected setAngle(angle: number): void {
    const g = this.gradient();
    if (g) this.apply(s => patchShapes(s, { fill: { ...g, angle } }));
  }
  protected toggleShadow(): void {
    const shadow = this.selection().some(e => (e.type === 'shape' || e.type === 'image') && e.shadow) ? undefined : true;
    this.apply(s => changeElements(s, e => (e.type === 'shape' || e.type === 'image' ? { ...e, shadow } : e)));
  }
  protected readonly shadow = computed(() => this.selection().some(e => (e.type === 'shape' || e.type === 'image') && e.shadow));
  protected readonly adjusted = computed(() => {
    const e = this.shape();
    const info = e && SHAPES[e.shape]?.adjust;
    return info && { value: Math.round(((e.adjust ?? info.normal) / info.max) * 100), max: info.max };
  });
  protected setAdjust(percent: number): void {
    this.apply(s => patchShapes(s, { adjust: (percent / 100) * this.adjusted()!.max }), 'adjust');
  }
  protected changeShape(name: string): void {
    this.run(s => changeElements(s, e => (e.type === 'shape' && !isLine(e.shape) ? { ...e, shape: name, adjust: undefined, path: undefined } : e)));
  }
  private flip(key: 'flipX' | 'flipY'): void {
    this.run(s => changeElements(s, e => (e.type === 'shape' || e.type === 'image' ? { ...e, [key]: e[key] ? undefined : true } : e)));
  }

  // ---- place and size ----

  protected readonly box = computed(() => {
    const all = this.selection();
    return all.length === 1 ? all[0] : all.length ? around(all) : undefined;
  });
  protected setBox(change: Partial<{ x: number; y: number; width: number; height: number }>): void {
    const box = this.box();
    const [one, ...others] = this.selection();
    if (!box || !one) return;
    if (!others.length) {
      // pictures keep their proportions
      const ratio = one.type === 'image' ? one.height / one.width : 0;
      const next = { x: one.x, y: one.y, width: one.width, height: one.height, ...change };
      if (ratio && change.width) next.height = change.width * ratio;
      if (ratio && change.height) next.width = change.height / ratio;
      const free = change.height && one.type === 'shape' && one.text?.fit === 'grow';
      this.apply(s => changeElements(s, e => { const to = resized(e, next); return free && to.type === 'shape' ? { ...to, text: { ...to.text!, fit: undefined } } : to; }));
    } else this.apply(s => changeElements(s, e => ({ ...e, x: e.x + (change.x ?? box.x) - box.x, y: e.y + (change.y ?? box.y) - box.y })));
  }
  protected setRotation(rotation: number): void {
    this.apply(s => patchElements(s, { rotation: ((rotation % 360) + 360) % 360 || undefined }));
  }

  // ---- pictures ----

  protected readonly cropSides = ['Left', 'Top', 'Right', 'Bottom'];
  protected cropOf(side: number): number {
    return Math.round((this.picture()?.crop?.[side] ?? 0) * 100);
  }
  protected setCrop(side: number, percent: number): void {
    const crop = [...(this.picture()?.crop ?? [0, 0, 0, 0])] as [number, number, number, number];
    crop[side] = percent / 100;
    this.apply(s => changeElements(s, e => (e.type === 'image' ? cropped(e, crop) : e)));
  }
  protected setOpacity(percent: number): void {
    this.apply(s => patchImages(s, { opacity: percent >= 100 ? undefined : percent / 100 }), 'opacity');
  }
  protected setOutline(value: string): void {
    this.apply(s => patchImages(s, { shape: (value || undefined) as 'ellipse' | undefined }));
  }

  // ---- insert ----

  protected newSlide(layout?: string): void {
    this.run(s => addSlide(s, layout ?? nextLayout(s.deck, s.slide)));
  }
  private insert(e: SlideElement): void {
    this.view()?.editor.end();
    this.run(s => pasteElements(s, [e]));
    this.tab.set(e.type === 'shape' ? 'home' : 'object');
  }
  protected insertText(): void {
    const { width, height } = this.state().deck;
    this.insert(textBox(width / 2 - 150, height / 2 - 15, 300, []));
    const [e] = this.selection();
    if (e) this.view()?.editor.edit(e.id);
  }
  protected insertShape({ name, line, arrow }: { name: string; line: boolean; arrow: boolean }): void {
    const { width, height } = this.state().deck;
    if (line) return this.insert(shape(name, width / 2 - 100, height / 2 - (name === 'line' ? 0 : 40), 200, name === 'line' ? 0 : 80, { line: { color: 'text', width: 2, ...(arrow && { end: true }) } }));
    this.insert(shape(name, width / 2 - 80, height / 2 - 60, 160, 120, { fill: 'accent1', text: { blocks: [], valign: 'middle' } }));
  }
  protected insertPictures(event: Event): void {
    const field = event.target as HTMLInputElement;
    const files = [...(field.files ?? [])];
    field.value = '';
    for (const file of files) void this.view()?.stage.insertPicture(file);
  }
  protected insertTable(rows: number, columns: number): void {
    const { width, height, theme } = this.state().deck;
    const [w, h] = [Math.min(columns * 150, width * 0.8), rows * 30];
    this.insert(newTable(theme, rows, columns, { x: (width - w) / 2, y: Math.max((height - h) / 2, 0), width: w, height: h }));
  }
  protected insertChart(kind: ChartElement['kind']): void {
    const { width, height } = this.state().deck;
    const pie = kind === 'pie' || kind === 'donut';
    const rows: ChartElement['rows'] = pie ? [[null, 'Share'], ['First', 45], ['Second', 30], ['Third', 25]] : [[null, 'Series 1', 'Series 2'], ['First', 4, 3], ['Second', 6, 4], ['Third', 5, 7], ['Fourth', 8, 6]];
    this.insert({ id: '', type: 'chart', kind, rows, x: width / 2 - 240, y: height / 2 - 140, width: 480, height: 280 });
  }

  // ---- tables, charts, links ----

  protected editTable(edit: TableEdit): void {
    const { editor } = this.view()!;
    // rows and columns are those around the caret
    if (!editor.live && this.first()) editor.edit(this.first()!.id);
    this.format(s => editTable(s, edit));
  }
  protected setChart(change: Partial<ChartElement>): void {
    this.apply(s => patchCharts(s, change));
  }
  protected editData(): void {
    const chart = this.chart();
    if (!chart) return;
    this.dialog.open(ChartDataDialogComponent, { data: chart.rows, width: '640px', maxWidth: '95vw', autoFocus: false }).afterClosed().subscribe((rows?: ChartElement['rows']) => {
      if (rows) this.run(s => patchCharts(s, { rows }));
    });
  }

  private ask(data: FieldsData, use: (values: Record<string, string>) => void): void {
    this.dialog.open(FieldsDialogComponent, { data }).afterClosed().subscribe((values?: Record<string, string>) => {
      if (values) use(values);
    });
  }
  /** Of the text that is edited, or of the selected elements. */
  protected editLink(): void {
    const live = this.state().live;
    const link = live ? this.text()?.text.link : this.first()?.link;
    this.ask({ title: 'Link', action: 'Apply', fields: [{ key: 'link', label: 'Address', value: link ?? 'https://' }], hint: 'Leave the address empty to take the link away. In the show, a click opens it.', check: ({ link: typed }) => (['', 'https://'].includes(typed.trim()) || safeLink(typed) ? null : 'This is not a web address.') }, ({ link: typed }) => {
      const address = typed.trim() === 'https://' ? null : safeLink(typed);
      if (live) this.format(s => setLink(s, address));
      else this.run(s => patchElements(s, { link: address ?? undefined }));
    });
  }
  private editAlt(): void {
    this.ask({ title: 'Description', action: 'Apply', fields: [{ key: 'alt', label: 'Description', value: this.first()?.alt ?? '' }], hint: 'For people who do not see the object.' }, ({ alt }) => this.run(s => patchElements(s, { alt: alt.trim() || undefined })));
  }

  // ---- slides ----

  protected setLayout(id: string): void {
    this.run(s => setLayout(s, id));
  }
  protected setLook(look: Look): void {
    this.run(s => applyLook(s, look));
  }
  protected setWide(wide: boolean): void {
    const { width, height } = wide ? WIDE : STANDARD;
    this.run(s => setSlideSize(s, width, height));
  }
  protected setTransition(transition: Transition | undefined, all = false): void {
    this.run(s => setTransition(s, transition, all));
  }
  protected backgroundForAll(): void {
    this.run(s => setBackground(s, this.slide().background, true));
  }
  protected toggleHidden(): void {
    this.run(toggleHidden);
  }
  protected toggleNumbers(): void {
    this.run(toggleNumbers);
  }
  protected setNotes(notes: string): void {
    this.apply(s => setNotes(s, notes), 'text of the notes ' + this.slide().id);
  }

  // ---- menus ----

  private openMenu(where: 'element' | 'table' | 'slide' | 'list', x: number, y: number): void {
    const object = [this.clipTools, this.orderTools, this.groupTools.filter(t => !t.off?.()), this.moreTools];
    this.menuGroups.set(where === 'element' ? (this.chart() ? [this.chartTools, ...object] : object) : where === 'table' ? [this.tableTools] : where === 'slide' ? [this.clipTools.slice(2, 3), this.slideTools] : [this.slideTools]);
    this.menuPlace.set({ x, y });
    // the menu opens where its trigger is, once that has moved
    setTimeout(() => this.menuTrigger().openMenu());
  }

  protected togglePanel(panel: 'format' | 'slide'): void {
    this.panel.update(p => (p === panel ? null : panel));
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
    this.view()?.editor.end();
    this.view()?.stage.focus();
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
    const match = matches[index];
    const { editor, stage } = this.view()!;
    editor.goTo(match.slide);
    editor.select([match.id]);
    stage.showMatch(match.id, match);
  }
  protected replaceOne(): void {
    const match = this.matches()[this.matchIndex()];
    if (!match) return this.step(1);
    const before = this.matches().length;
    this.view()?.editor.end();
    this.apply(s => replaceText(s, [match], this.replacement()));
    // the next one has moved up to this place
    if (this.matches().length < before) this.matchIndex.update(i => i - 1);
    this.step(1);
  }
  protected replaceAll(): void {
    this.view()?.editor.end();
    this.apply(s => replaceText(s, this.matches(), this.replacement()));
    this.matchIndex.set(-1);
  }
}
