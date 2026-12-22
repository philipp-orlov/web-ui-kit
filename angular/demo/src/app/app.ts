// Copyright (c) 2026 Philipp Orlov

import { ChangeDetectionStrategy, Component, TemplateRef, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { ThemeToggleComponent } from '@web-ui-kit/angular/theme';
import { TextEditorControls, TextEditorComponent } from '@web-ui-kit/angular/text-editor';

import { FEATURES } from './features';
import { sampleDocument } from './sample-document';

/** The text editor, with a help dialog of what it can do. */
@Component({
  selector: 'app-root',
  imports: [MatButtonModule, MatButtonToggleModule, MatDialogModule, MatSlideToggleModule, ThemeToggleComponent, TextEditorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly features = FEATURES;
  protected readonly document = signal(sampleDocument());
  protected readonly fileName = signal('Sample.docx');
  protected readonly controls = signal<TextEditorControls>('pages');
  protected readonly readonly = signal(false);
  protected readonly message = signal('');
  private readonly editor = viewChild.required(TextEditorComponent);
  private readonly helpDialog = viewChild.required<TemplateRef<unknown>>('helpDialog');
  private readonly dialog = inject(MatDialog);

  protected help(): void {
    this.dialog.open(this.helpDialog(), { width: '720px', maxWidth: '95vw' });
  }

  protected show(title: string): void {
    const headings = [...document.querySelectorAll('.ui-word-content h1')];
    const heading = headings.find(h => h.textContent === title);
    if (heading) heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else this.message.set(`This document has no part named "${title}". Load the sample to see it.`);
  }

  protected loadSample(): void {
    this.document.set(sampleDocument());
    this.fileName.set('Sample.docx');
    this.message.set('');
  }

  /** What a .docx file from another program looks like here, with what the editor says about it. */
  protected async openOther(): Promise<void> {
    const answer = await fetch('from-another-program.docx');
    await this.editor().open(await answer.blob(), 'From another program.docx');
    this.message.set('');
  }

  /** Writes the document as a .docx file, reads that file, and compares. */
  protected async roundTrip(): Promise<void> {
    const before = JSON.stringify(sorted(this.document()));
    const bytes = await this.editor().toDocx();
    await this.editor().open(bytes);
    const same = JSON.stringify(sorted(this.document())) === before;
    this.message.set(`Written as .docx (${Math.round(bytes.length / 1024)} KB) and read back: ${same ? 'nothing changed.' : 'some details changed.'}`);
  }
}

/** With the keys in one order, so that two documents that say the same are the same text; list names are only names. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]));
}
