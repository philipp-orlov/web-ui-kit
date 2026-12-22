// Copyright (c) 2026 Philipp Orlov

import { ChangeDetectionStrategy, Component, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { SpreadsheetComponent, SpreadsheetControls } from '@web-ui-kit/angular/spreadsheet';
import { TextEditorComponent, TextEditorControls } from '@web-ui-kit/angular/text-editor';
import { ThemeToggleComponent } from '@web-ui-kit/angular/theme';

import { EDITOR_FEATURES, Feature, SPREADSHEET_FEATURES } from './features';
import { sampleDocument } from './sample-document';
import { sampleWorkbook } from './sample-workbook';

type AppName = 'editor' | 'spreadsheet';

/** The text editor and the spreadsheet, with a help dialog of what each can do. */
@Component({
  selector: 'app-root',
  imports: [MatButtonModule, MatButtonToggleModule, MatDialogModule, MatSlideToggleModule, SpreadsheetComponent, ThemeToggleComponent, TextEditorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly app = signal<AppName>('editor');
  /** The spreadsheet is made when it is first shown. Then both stay, with what was done in them. */
  protected readonly sheetShown = signal(false);
  protected readonly document = signal(sampleDocument());
  protected readonly documentName = signal('Sample.docx');
  protected readonly documentControls = signal<TextEditorControls>('pages');
  protected readonly workbook = signal(sampleWorkbook());
  protected readonly workbookName = signal('Sample.xlsx');
  protected readonly workbookControls = signal<SpreadsheetControls>('numbers');
  protected readonly readonly = signal(false);
  protected readonly message = signal('');
  protected readonly help = computed(() => (this.app() === 'editor' ? { title: 'Editor', files: 'Word', features: EDITOR_FEATURES } : { title: 'Spreadsheet', files: 'Excel', features: SPREADSHEET_FEATURES }));
  private readonly editor = viewChild.required(TextEditorComponent);
  private readonly spreadsheet = viewChild(SpreadsheetComponent);
  private readonly helpDialog = viewChild.required<TemplateRef<unknown>>('helpDialog');
  private readonly dialog = inject(MatDialog);

  protected choose(app: AppName): void {
    this.app.set(app);
    if (app === 'spreadsheet') this.sheetShown.set(true);
    this.message.set('');
  }

  protected openHelp(): void {
    this.dialog.open(this.helpDialog(), { width: '720px', maxWidth: '95vw' });
  }

  protected show({ title, place }: Feature): void {
    this.message.set('');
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
    } else {
      this.workbook.set(sampleWorkbook());
      this.workbookName.set('Sample.xlsx');
    }
    this.message.set('');
  }

  /** What a file from another program looks like here, with what the component says about it. */
  protected async openOther(): Promise<void> {
    if (this.app() === 'editor') await this.editor().open(await (await fetch('from-another-program.docx')).blob(), 'From another program.docx');
    else await this.spreadsheet()!.open(await (await fetch('from-another-program.xlsx')).blob(), 'From another program.xlsx');
    this.message.set('');
  }

  /** Writes a file, reads that file, and compares. */
  protected async roundTrip(): Promise<void> {
    const editor = this.app() === 'editor';
    const content = (): string => JSON.stringify(sorted(editor ? this.document() : this.workbook()));
    const before = content();
    const bytes = editor ? await this.editor().toDocx() : await this.spreadsheet()!.toXlsx();
    await (editor ? this.editor() : this.spreadsheet()!).open(bytes);
    this.message.set(`Written as ${editor ? '.docx' : '.xlsx'} (${Math.round(bytes.length / 1024)} KB) and read back: ${content() === before ? 'nothing changed.' : 'some details changed.'}`);
  }
}

/** With the keys in one order, so that two documents that say the same are the same text; list names are only names. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]));
}
