// Copyright (c) 2026 Philipp Orlov

import { ChangeDetectionStrategy, Component, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { PresentationComponent, PresentationControls } from '@web-ui-kit/angular/presentation';
import { SpreadsheetComponent, SpreadsheetControls } from '@web-ui-kit/angular/spreadsheet';
import { TextEditorComponent, TextEditorControls } from '@web-ui-kit/angular/text-editor';
import { ThemeToggleComponent } from '@web-ui-kit/angular/theme';

import { EDITOR_FEATURES, Feature, PRESENTATION_FEATURES, SPREADSHEET_FEATURES } from './features';
import { sampleDocument } from './sample-document';
import { sampleDeck } from './sample-presentation';
import { sampleWorkbook } from './sample-workbook';

type AppName = 'editor' | 'spreadsheet' | 'presentation';

const HELP = {
  editor: { title: 'Editor', files: '.docx', features: EDITOR_FEATURES },
  spreadsheet: { title: 'Spreadsheet', files: '.xlsx', features: SPREADSHEET_FEATURES },
  presentation: { title: 'Presentation', files: '.pptx', features: PRESENTATION_FEATURES },
};

/** The text editor, the spreadsheet and the presentation, with a help dialog of what each can do. */
@Component({
  selector: 'app-root',
  imports: [MatButtonModule, MatButtonToggleModule, MatDialogModule, MatSlideToggleModule, PresentationComponent, SpreadsheetComponent, ThemeToggleComponent, TextEditorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly app = signal<AppName>('editor');
  /** The others are made when they are first shown. Then all stay, with what was done in them. */
  protected readonly sheetShown = signal(false);
  protected readonly slidesShown = signal(false);
  protected readonly document = signal(sampleDocument());
  protected readonly documentName = signal('Sample.docx');
  protected readonly documentControls = signal<TextEditorControls>('panel');
  protected readonly workbook = signal(sampleWorkbook());
  protected readonly workbookName = signal('Sample.xlsx');
  protected readonly workbookControls = signal<SpreadsheetControls>('panel');
  protected readonly deck = signal(sampleDeck());
  protected readonly deckName = signal('Sample.pptx');
  protected readonly deckControls = signal<PresentationControls>('panel');
  protected readonly readonly = signal(false);
  protected readonly message = signal('');
  protected readonly help = computed(() => HELP[this.app()]);
  private readonly editor = viewChild.required(TextEditorComponent);
  private readonly spreadsheet = viewChild(SpreadsheetComponent);
  private readonly slides = viewChild(PresentationComponent);
  private readonly helpDialog = viewChild.required<TemplateRef<unknown>>('helpDialog');
  private readonly dialog = inject(MatDialog);

  protected choose(app: AppName): void {
    this.app.set(app);
    if (app === 'spreadsheet') this.sheetShown.set(true);
    if (app === 'presentation') this.slidesShown.set(true);
    this.message.set('');
  }

  protected openHelp(): void {
    this.dialog.open(this.helpDialog(), { width: '720px', maxWidth: '95vw' });
  }

  protected show({ title, place, slide }: Feature): void {
    this.message.set('');
    if (slide) {
      if (!this.slides()?.goTo(slide)) this.message.set(`This presentation has no slide ${slide}. Load the sample to see it.`);
      return;
    }
    if (place) {
      if (!this.spreadsheet()?.goTo(place)) this.message.set(`This workbook has no cells ${place}. Load the sample to see them.`);
      return;
    }
    const headings = [...document.querySelectorAll('.ui-word-content h1')];
    const heading = headings.find(h => h.textContent === title);
    if (heading) heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else this.message.set(`This document has no part named "${title}". Load the sample to see it.`);
  }

  protected loadSample(): void {
    if (this.app() === 'editor') {
      this.document.set(sampleDocument());
      this.documentName.set('Sample.docx');
    } else if (this.app() === 'spreadsheet') {
      this.workbook.set(sampleWorkbook());
      this.workbookName.set('Sample.xlsx');
    } else {
      this.deck.set(sampleDeck());
      this.deckName.set('Sample.pptx');
    }
    this.message.set('');
  }

  /** What a file from another program looks like here, with what the component says about it. */
  protected async openOther(): Promise<void> {
    if (this.app() === 'editor') await this.editor().open(await (await fetch('from-another-program.docx')).blob(), 'From another program.docx');
    else if (this.app() === 'presentation') await this.slides()!.open(await (await fetch('from-another-program.pptx')).blob(), 'From another program.pptx');
    else await this.spreadsheet()!.open(await (await fetch('from-another-program.xlsx')).blob(), 'From another program.xlsx');
    this.message.set('');
  }

  /** Writes a file, reads that file, and compares. */
  protected async roundTrip(): Promise<void> {
    const { component, content, write } = {
      editor: { component: this.editor(), content: this.document, write: () => this.editor().toDocx() },
      spreadsheet: { component: this.spreadsheet()!, content: this.workbook, write: () => this.spreadsheet()!.toXlsx() },
      // the theme of a file says more than that of the sample
      presentation: { component: this.slides()!, content: () => this.deck().slides, write: () => this.slides()!.toPptx() },
    }[this.app()];
    const text = (): string => JSON.stringify(sorted(content()));
    const before = text();
    const bytes = await write();
    await component.open(bytes);
    this.message.set(`Written as ${this.help().files} (${Math.round(bytes.length / 1024)} KB) and read back: ${text() === before ? 'nothing changed.' : 'some details changed.'}`);
  }
}

/** With the keys in one order, so that two documents that say the same are the same text; list names are only names. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]));
}
