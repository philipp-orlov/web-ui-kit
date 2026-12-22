// Copyright (c) 2026 Philipp Orlov

import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { GridView, calculatorOf, createSheet, usedRange } from '@web-ui-kit/core/sheet';
import type { ChartElement } from '@web-ui-kit/core/slides';

type Rows = ChartElement['rows'];

/** The numbers of a chart in a grid of cells. Closes with them. */
@Component({
  selector: 'ui-presentation-chart-data-dialog',
  imports: [MatButtonModule, MatDialogModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Chart data</h2>
    <mat-dialog-content>
      <p>The first row names the series, the first column the categories. Formulas work too.</p>
      <div #grid class="grid"></div>
      @if (problem()) {
        <p class="problem" role="alert">{{ problem() }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button type="button" (click)="apply()">Apply</button>
    </mat-dialog-actions>
  `,
  styles: `
    p {
      margin: 0 0 8px;
    }
    .grid {
      height: 320px;
      border: 1px solid var(--mat-sys-outline-variant);
    }
    .problem {
      margin: 8px 0 0;
      color: var(--mat-sys-error);
    }
  `,
})
export class ChartDataDialogComponent {
  protected readonly problem = signal<string | null>(null);
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('grid');
  private readonly dialog = inject<MatDialogRef<ChartDataDialogComponent, Rows>>(MatDialogRef);
  private view: GridView | null = null;

  constructor() {
    const rows = inject<Rows>(MAT_DIALOG_DATA);
    afterNextRender(() => {
      this.view = new GridView(this.host().nativeElement, { workbook: { sheets: [createSheet('Data', rows)] }, refused: message => this.problem.set(message) });
      this.view.focus();
    });
    inject(DestroyRef).onDestroy(() => this.view?.destroy());
  }

  protected apply(): void {
    if (!this.view?.commit()) return;
    const { workbook } = this.view;
    const used = usedRange(workbook.sheets[0]);
    if (!used || used.bottom < 1 || used.right < 1) return this.problem.set('A chart needs a row of names, a column of names, and numbers.');
    const calculator = calculatorOf(workbook);
    this.dialog.close(Array.from({ length: used.bottom + 1 }, (_, r) => Array.from({ length: used.right + 1 }, (_, c) => {
      const value = calculator.value(0, r, c);
      return typeof value === 'number' && r > 0 && c > 0 ? value : value === null ? null : r === 0 || c === 0 ? calculator.text(0, r, c) : null;
    })));
  }
}
