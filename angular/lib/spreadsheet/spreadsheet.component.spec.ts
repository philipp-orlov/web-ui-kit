// Copyright (c) 2026 Philipp Orlov

import { Component, provideZonelessChangeDetection, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { userEvent } from 'vitest/browser';

import { query, settle } from '../../testing/helpers';
import { SpreadsheetComponent, SpreadsheetControls, SpreadsheetFile, Workbook, createSheet, createWorkbook, parseRange, readXlsx, writeXlsx } from './index';

@Component({
  imports: [SpreadsheetComponent],
  template: `<div style="width: 1200px; height: 700px"><ui-spreadsheet [controls]="controls()" [(workbook)]="workbook" [readonly]="readonly()" [save]="save" (opened)="warnings = $event.warnings" /></div>`,
})
class HostComponent {
  readonly workbook = signal<Workbook>(createWorkbook([createSheet('Data', [['Name', 'Units'], ['Pens', 3], ['Ink', 1], ['Paper', 2], [null, '=SUM(B2:B4)']]), createSheet('Other', [['=Data!B5*2']])]));
  readonly controls = signal<SpreadsheetControls>('numbers');
  readonly readonly = signal(false);
  readonly sheet = viewChild.required(SpreadsheetComponent);
  saved: SpreadsheetFile[] = [];
  warnings: string[] | null = null;
  save = (file: SpreadsheetFile): void => void this.saved.push(file);
}

describe.each<SpreadsheetControls>(['numbers', 'excel'])('SpreadsheetComponent with the controls of %s', controls => {
  const MOD = /mac/i.test(navigator.platform) ? 'Meta' : 'Control';
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let el: HTMLElement;

  /** The grid draws in the next frame. */
  const drawn = async (): Promise<void> => {
    await settle();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await settle();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    host.controls.set(controls);
    await drawn();
  });

  const shown = (name: string): string => el.querySelector(`[data-cell="${name}"]`)?.textContent ?? '';
  const bar = (): HTMLTextAreaElement => query(el, 'textarea[aria-label="Formula"]');
  const button = (label: string, root: ParentNode = el): HTMLElement => {
    const found = [...root.querySelectorAll<HTMLElement>('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().startsWith(label));
    if (!found) throw new Error(`no button ${label}`);
    return found;
  };
  const item = (label: string): HTMLElement => {
    const found = [...document.querySelectorAll<HTMLElement>('.mat-mdc-menu-item')].find(b => b.textContent?.includes(label));
    if (!found) throw new Error(`no menu item ${label}`);
    return found;
  };
  /** Selects cells and gives them the keyboard. */
  const go = async (place: string): Promise<void> => {
    host.sheet().goTo(place);
    query<HTMLElement>(el, '.ui-sheet-input').focus();
    await drawn();
  };
  const type = async (keys: string): Promise<void> => {
    await userEvent.keyboard(keys);
    await drawn();
  };

  it('shows the results, and takes what is typed', async () => {
    expect([shown('A2'), shown('B5')]).toEqual(['Pens', '6']);
    await go('B2');
    await type('10{Enter}');
    expect([shown('B2'), shown('B5')]).toEqual(['10', '13']);
    expect(host.workbook().sheets[0].cells['B2']).toEqual({ value: 10 });
    expect(query<HTMLInputElement>(el, '.place').value).toBe('B3');
    expect(el.querySelector('.unsaved')).not.toBeNull();
    await userEvent.click(button('Undo'));
    await drawn();
    expect(shown('B5')).toBe('6');
  });

  it('goes back with Enter to the column where Tab began', async () => {
    await go('A7');
    await type('1{Tab}2{Tab}3{Enter}');
    expect(query<HTMLInputElement>(el, '.place').value).toBe('A8');
    expect(shown('C7')).toBe('3');
  });

  it('completes a function, and gives a reference to the arrow keys', async () => {
    await go('B6');
    await type('=su');
    expect(query(el, '.ui-sheet-help .on').textContent).toContain('SUBSTITUTE');
    await type('m{Tab}{ArrowUp}{Enter}');
    expect(host.workbook().sheets[0].cells['B6']).toEqual({ formula: 'SUM(B5)' });
    await go('B6');
    expect(bar().value).toBe('=SUM(B5)');
  });

  it('is edited in the formula bar, and goes on one cell further', async () => {
    await go('B2');
    // the controls are told about the selection more than once: the keys still count once
    await go('B3');
    await userEvent.click(bar());
    await userEvent.keyboard(`{${MOD}>}a{/${MOD}}7{Enter}`);
    await drawn();
    expect(shown('B3')).toBe('7');
    expect(query<HTMLInputElement>(el, '.place').value).toBe('B4');
  });

  it('keeps an incomplete formula open and says why', async () => {
    await go('C1');
    await type('=1+{Enter}');
    expect(query(el, '.notice.error').textContent).toContain('not a complete formula');
    expect(host.workbook().sheets[0].cells['C1']).toBeUndefined();
    await type('{Escape}');
    expect(el.querySelector('.notice.error')).toBeNull();
  });

  it('formats the selection from the controls', async () => {
    await go('B2:B4');
    if (controls === 'numbers') await userEvent.click(button('text'));
    await userEvent.click(button('Bold'));
    await drawn();
    expect(host.workbook().sheets[0].cells['B4']).toEqual({ value: 2, style: { bold: true } });
    expect(button('Bold').getAttribute('aria-pressed')).toBe('true');
    if (controls === 'numbers') await userEvent.click(button('cell'));
    await userEvent.click(button('More decimals'));
    await drawn();
    expect(shown('B2')).toBe('3.0');
  });

  it('sums up the selection in the status bar', async () => {
    await go('B2:B4');
    expect([query(el, '.sum').textContent, query(el, '.count').textContent]).toEqual(['Sum: 6', 'Count: 3']);
  });

  it('fills with the corner of the selection', async () => {
    host.workbook.set(createWorkbook([createSheet('A', [[1], [2]])]));
    await drawn();
    await go('A1:A2');
    const corner = query(el, '[data-grab="fill"]').getBoundingClientRect();
    const to = (type: string, y: number): boolean => query(el, '[data-grab="fill"], .ui-sheet-view').dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: corner.left + 4, clientY: corner.top + y }));
    query(el, '[data-grab="fill"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: corner.left + 4, clientY: corner.top + 4 }));
    to('pointermove', 40);
    to('pointerup', 40);
    await drawn();
    expect([shown('A3'), shown('A4')]).toEqual(['3', '4']);
  });

  it('sorts and filters', async () => {
    await go('B2');
    if (controls === 'numbers') await userEvent.click(button('filter_listOrganize'));
    else await userEvent.click(button('Data'));
    await userEvent.click(button(controls === 'numbers' ? 'Add filter' : 'filter_alt'));
    await drawn();
    query<HTMLElement>(el, '[data-filter="0"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
    await vi.waitFor(() => expect(document.querySelectorAll('.filter-list label').length).toBeGreaterThan(3));
    const pens = [...document.querySelectorAll<HTMLElement>('.filter-list label')].find(l => l.textContent?.includes('Pens'))!;
    await userEvent.click(pens);
    await drawn();
    expect([shown('A2'), shown('A3')]).toEqual(['', 'Ink']);
    await userEvent.click(item('Sort descending'));
    await drawn();
    expect(host.workbook().sheets[0].filter?.shown).toEqual({ 0: expect.not.arrayContaining(['Pens']) });
  });

  it('makes a chart, and shows its controls', async () => {
    await go('A1:B4');
    if (controls === 'numbers') await userEvent.click(button('insert_chartChart'));
    else await userEvent.click(button('Insert'));
    if (controls === 'numbers') await userEvent.click(item('Column'));
    else await userEvent.click(button('bar_chart'));
    await drawn();
    expect(host.workbook().sheets[0].charts).toMatchObject([{ kind: 'column', range: parseRange('A1:B4') }]);
    expect(el.querySelector('.ui-sheet-chart.on svg')).not.toBeNull();
    await userEvent.fill(query<HTMLInputElement>(el, 'input[aria-label="Title"]'), 'Stock');
    await userEvent.keyboard('{Enter}');
    await drawn();
    expect(query(el, '.ui-sheet-chart svg').textContent).toContain('Stock');
  });

  it('adds, renames and shows sheets', async () => {
    await userEvent.click(button('Other', query(el, '.sheets')));
    await drawn();
    expect(shown('A1')).toBe('12');
    await userEvent.click(button('Add a sheet'));
    await drawn();
    expect(host.workbook().sheets.map(s => s.name)).toEqual(['Data', 'Other', 'Sheet 1']);
    await userEvent.dblClick(button('Data', query(el, '.sheets')));
    await vi.waitFor(() => expect(document.querySelector('ui-editor-fields-dialog input')).not.toBeNull());
    await userEvent.fill(query<HTMLInputElement>(document.body, 'ui-editor-fields-dialog input'), 'My data');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(host.workbook().sheets[0].name).toBe('My data'));
    expect(host.workbook().sheets[1].cells['A1'].formula).toBe("'My data'!B5*2");
  });

  it('gives Save the finished file with what is still being typed, and knows that it is saved', async () => {
    await go('A6');
    await userEvent.keyboard('last');
    await userEvent.keyboard(`{${MOD}>}s{/${MOD}}`);
    await vi.waitFor(() => expect(host.saved).toHaveLength(1));
    await drawn();
    expect(host.saved[0].name).toBe('Workbook.xlsx');
    expect((await readXlsx(host.saved[0].bytes)).workbook).toEqual(host.workbook());
    expect(host.workbook().sheets[0].cells['A6']).toEqual({ value: 'last' });
    expect(el.querySelector('.unsaved')).toBeNull();
  });

  it('opens a file, and keeps the workbook when a file cannot be read', async () => {
    await host.sheet().open(await writeXlsx(createWorkbook([createSheet('From a file', [['hello']])])), 'a.xlsx');
    await drawn();
    expect([shown('A1'), host.warnings, query<HTMLInputElement>(el, '.name').value]).toEqual(['hello', [], 'a.xlsx']);
    await expect(host.sheet().open(new Uint8Array([1, 2, 3]))).rejects.toThrow('not an .xlsx file');
    expect(shown('A1')).toBe('hello');
  });

  it('finds in all sheets', async () => {
    await go('A1');
    await userEvent.keyboard(`{${MOD}>}f{/${MOD}}`);
    await vi.waitFor(() => expect(el.querySelector('input[aria-label="Find"]')).not.toBeNull());
    await userEvent.fill(query<HTMLInputElement>(el, 'input[aria-label="Find"]'), '12');
    await drawn();
    expect(query(el, '.found').textContent).toBe('1 of 1');
    expect(query(el, '.sheets [aria-selected="true"]').textContent).toBe('Other');
  });

  it('changes nothing when it is read only', async () => {
    host.readonly.set(true);
    await drawn();
    expect(el.querySelector('.toolbar, .ribbon, .inspector')).toBeNull();
    const before = host.workbook();
    await go('B2');
    await type('5{Enter}{Delete}');
    expect(host.workbook()).toBe(before);
    expect(shown('B2')).toBe('3');
  });
});
