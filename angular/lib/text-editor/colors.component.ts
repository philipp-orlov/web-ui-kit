// Copyright (c) 2026 Philipp Orlov

import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** The colors of a menu: none, a palette, and any other through the browser's color field. */
@Component({
  selector: 'ui-text-editor-colors',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // a menu closes on Tab, and these are more than one stop
  host: { '(keydown.tab)': '$event.stopPropagation()', '(keydown.shift.tab)': '$event.stopPropagation()' },
  template: `
    <button type="button" class="none" (click)="pick.emit(undefined)">{{ none() }}</button>
    <div class="palette">
      @for (color of colors(); track color) {
        <button type="button" class="swatch" [style.background-color]="color" [attr.aria-label]="color" [title]="color" (click)="pick.emit(color)"></button>
      }
    </div>
    <label (click)="$event.stopPropagation()">Other color <input type="color" [value]="value() ?? '#000000'" (change)="pick.emit($any($event.target).value)" /></label>
  `,
  styles: `
    :host {
      display: block;
      padding: 4px 12px 8px;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface);
    }
    .none {
      width: 100%;
      padding: 6px;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 4px;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .palette {
      display: grid;
      grid-template-columns: repeat(8, 22px);
      gap: 4px;
      margin: 8px 0;
    }
    .swatch {
      height: 22px;
      padding: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 3px;
      cursor: pointer;
    }
    .none:hover,
    .swatch:hover {
      border-color: var(--mat-sys-on-surface);
    }
    label {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
  `,
})
export class ColorsComponent {
  readonly colors = input.required<readonly string[]>();
  readonly none = input('Automatic');
  readonly value = input<string>();
  /** Undefined for none. */
  readonly pick = output<string | undefined>();
}

export const TEXT_COLORS: readonly string[] = [
  '#000000', '#404040', '#7f7f7f', '#bfbfbf', '#c00000', '#ff0000', '#ed7d31', '#ffc000',
  '#ffff00', '#92d050', '#00b050', '#00b0f0', '#0070c0', '#2f5496', '#002060', '#7030a0',
];
export const FILL_COLORS: readonly string[] = [
  '#ffffff', '#f2f2f2', '#d9d9d9', '#a6a6a6', '#d9e2f3', '#b4c6e7', '#8eaadb', '#4472c4',
  '#fbe4d5', '#f7caac', '#fff2cc', '#ffe599', '#e2efd9', '#c5e0b3', '#deeaf6', '#bdd6ee',
];
