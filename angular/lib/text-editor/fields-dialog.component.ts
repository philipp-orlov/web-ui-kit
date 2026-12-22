// Copyright (c) 2026 Philipp Orlov

import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { SelectComponent, TextComponent } from '@web-ui-kit/angular/forms';

export interface Field {
  key: string;
  label: string;
  value: string;
  type?: 'number' | 'select';
  options?: string[];
}

export interface FieldsData {
  title: string;
  action: string;
  fields: Field[];
  hint?: string;
  /** Why the values cannot be taken, or null. */
  check?: (values: Record<string, string>) => string | null;
}

/** Asks for a few values: the editor's link, picture, margins, and header and footer dialogs. Closes with them by key. */
@Component({
  selector: 'ui-text-editor-fields-dialog',
  imports: [MatButtonModule, MatDialogModule, SelectComponent, TextComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <form (submit)="submit($event)">
      <mat-dialog-content>
        <div class="fields">
          @for (f of data.fields; track f.key) {
            @if (f.type === 'select') {
              <ui-select [label]="f.label" [options]="f.options ?? []" [value]="values[f.key]" (valueChange)="values[f.key] = $event" />
            } @else {
              <ui-text [label]="f.label" [type]="f.type ?? 'text'" [step]="f.type === 'number' ? 0.05 : null" [min]="f.type === 'number' ? 0 : null" [live]="true" [value]="f.value" (valueChange)="values[f.key] = $event" />
            }
          }
        </div>
        @if (data.hint) {
          <p class="hint">{{ data.hint }}</p>
        }
        @if (problem()) {
          <p class="problem" role="alert">{{ problem() }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button mat-flat-button type="submit">{{ data.action }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .fields {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 320px;
      padding-top: 6px;
    }
    .hint {
      margin: 14px 0 0;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
    .problem {
      margin: 14px 0 0;
      color: var(--mat-sys-error);
    }
  `,
})
export class FieldsDialogComponent {
  protected readonly data = inject<FieldsData>(MAT_DIALOG_DATA);
  protected readonly values: Record<string, string> = Object.fromEntries(this.data.fields.map(f => [f.key, f.value]));
  protected readonly problem = signal<string | null>(null);
  private readonly dialog = inject<MatDialogRef<FieldsDialogComponent, Record<string, string>>>(MatDialogRef);

  protected submit(event: Event): void {
    event.preventDefault();
    this.problem.set(this.data.check?.(this.values) ?? null);
    if (!this.problem()) this.dialog.close(this.values);
  }
}
