// Copyright (c) 2026 Philipp Orlov

import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

/** A number of the inspector. A length in inches is given and taken in points. Empty when the selection has several. */
@Component({
  selector: 'ui-editor-number',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label>
      {{ label() }}
      <span class="box">
        <input #field type="number" [attr.aria-label]="label()" [value]="shown()" [min]="min() / factor()" [max]="max() / factor()" [step]="unit() === 'in' ? 0.1 : 1" [placeholder]="placeholder()" (change)="commit(field)" />
        {{ unit() }}
      </span>
    </label>
  `,
  styles: `
    label {
      display: flex;
      flex-direction: column;
      gap: 2px;
      color: var(--mat-sys-on-surface-variant);
      font-size: 11px;
    }
    .box {
      display: flex;
      align-items: center;
      gap: 2px;
      box-sizing: border-box;
      height: 26px;
      padding: 0 6px;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 6px;
      background: var(--mat-sys-surface);
    }
    .box:focus-within {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: -1px;
    }
    input {
      flex: 1;
      width: 0;
      min-width: 0;
      padding: 0;
      border: 0;
      outline: 0;
      background: none;
      color: var(--mat-sys-on-surface);
      font: inherit;
      font-size: 12px;
    }
  `,
})
export class NumberComponent {
  readonly label = input.required<string>();
  readonly value = input<number>();
  readonly unit = input<'in' | 'pt' | 'px' | ''>('pt');
  readonly min = input(0);
  readonly max = input(1584); // 22 inches, the largest page Word has
  readonly placeholder = input('');
  readonly valueChange = output<number>();

  protected readonly factor = computed(() => (this.unit() === 'in' ? 72 : 1));
  protected readonly shown = computed(() => {
    const value = this.value();
    return value === undefined ? '' : String(Math.round((value / this.factor()) * 100) / 100);
  });

  protected commit(field: HTMLInputElement): void {
    const typed = parseFloat(field.value) * this.factor();
    if (Number.isNaN(typed)) {
      field.value = this.shown();
      return;
    }
    const value = Math.min(Math.max(typed, this.min()), this.max());
    field.value = String(Math.round((value / this.factor()) * 100) / 100);
    this.valueChange.emit(value);
  }
}
