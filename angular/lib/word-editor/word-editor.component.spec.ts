import { Component, provideZonelessChangeDetection, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { userEvent } from 'vitest/browser';

import { query, settle } from '../../testing/helpers';
import { WordDocument, WordEditorComponent, WordFile, createDocument, createTable, paragraph, readDocx, writeDocx } from './index';

@Component({
  imports: [WordEditorComponent],
  template: `<div style="height: 700px"><ui-word-editor [(document)]="document" [readonly]="readonly()" [save]="save" (opened)="warnings = $event.warnings" /></div>`,
})
class HostComponent {
  readonly document = signal<WordDocument>(createDocument([paragraph('one two')]));
  readonly readonly = signal(false);
  readonly editor = viewChild.required(WordEditorComponent);
  saved: WordFile[] = [];
  warnings: string[] | null = null;
  save = (file: WordFile): void => void this.saved.push(file);
}

describe('WordEditorComponent', () => {
  const MOD = /mac/i.test(navigator.platform) ? 'Meta' : 'Control';
  let fixture: ComponentFixture<HostComponent>;
  let el: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    fixture = TestBed.createComponent(HostComponent);
    el = fixture.nativeElement;
    await settle();
  });

  const lines = (): string[] => [...el.querySelectorAll('.ui-word-content [data-p]')].map(p => p.textContent ?? '');
  const button = (label: string): HTMLButtonElement => query(el, `button[aria-label^="${label}"]`);
  /** The caret behind the last character. */
  const enter = async (): Promise<void> => {
    query<HTMLElement>(el, '.ui-word-content').focus();
    await userEvent.keyboard(`{${MOD}>}a{/${MOD}}{ArrowRight}`);
  };

  it('takes what is typed into the document', async () => {
    await enter();
    await userEvent.keyboard('!{Enter}next');
    await settle();
    expect(lines()).toEqual(['one two!', 'next']);
    expect(fixture.componentInstance.document().blocks).toEqual([paragraph('one two!'), paragraph('next')]);
    expect(el.querySelector('.unsaved')).not.toBeNull();
  });

  it('formats the selection from the ribbon, shows it there, and takes it back', async () => {
    query<HTMLElement>(el, '.ui-word-content').focus();
    await userEvent.keyboard(`{${MOD}>}a{/${MOD}}`);
    await userEvent.click(button('Bold'));
    await settle();
    expect(getComputedStyle(query(el, '.ui-word-content span')).fontWeight).toBe('700');
    expect(button('Bold').getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(button('Undo'));
    await settle();
    expect(fixture.componentInstance.document().blocks).toEqual([paragraph('one two')]);
  });

  it('starts a new page for what does not fit', async () => {
    fixture.componentInstance.document.set(createDocument(Array.from({ length: 40 }, (_, i) => paragraph(`line ${i}`))));
    await settle();
    expect(el.querySelectorAll('.ui-word-sheet').length).toBe(2);
    expect(query(el, '.pages').textContent).toBe('2 pages');
    const second = el.querySelectorAll('.ui-word-sheet')[1].getBoundingClientRect();
    for (const p of el.querySelectorAll('.ui-word-content p')) {
      const box = p.getBoundingClientRect();
      expect(box.top > second.top + 90 || box.bottom < second.top - 90).toBe(true);
    }
  });

  it('gives Save the finished file, and knows that it is saved', async () => {
    await enter();
    await userEvent.keyboard(`!{${MOD}>}s{/${MOD}}`);
    await vi.waitFor(() => expect(fixture.componentInstance.saved).toHaveLength(1));
    await settle();
    const [file] = fixture.componentInstance.saved;
    expect(file.name).toBe('Document.docx');
    expect((await readDocx(file.bytes)).document.blocks).toEqual([paragraph('one two!')]);
    expect(el.querySelector('.unsaved')).toBeNull();
  });

  it('opens a file, and keeps the document when a file cannot be read', async () => {
    const editor = fixture.componentInstance.editor();
    await editor.open(await writeDocx(createDocument([paragraph('from a file', 'Heading1')])), 'a.docx');
    await settle();
    expect(query(el, '.ui-word-content h1').textContent).toBe('from a file');
    expect(fixture.componentInstance.warnings).toEqual([]);
    expect(query<HTMLInputElement>(el, '.name').value).toBe('a.docx');
    await expect(editor.open(new Uint8Array([1, 2, 3]))).rejects.toThrow('not a .docx file');
    expect(lines()).toEqual(['from a file']);
  });

  it('selects a row from beside the table, and offers the table menu on a right click', async () => {
    const table = createTable(2, 2, 300);
    table.rows.forEach((row, r) => row.cells.forEach((cell, c) => (cell.blocks = [paragraph('abcd'[r * 2 + c])])));
    fixture.componentInstance.document.set(createDocument([table]));
    await settle();
    const row = el.querySelectorAll('.ui-word-content tr')[1].getBoundingClientRect();
    const frame = query<HTMLElement>(el, '.ui-word-frame');
    const at = { clientX: row.left - 20, clientY: row.top + 9, bubbles: true, cancelable: true, pointerId: 1 };
    // there is no real pointer 1 to capture
    vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => undefined);
    frame.dispatchEvent(new PointerEvent('pointermove', at));
    frame.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1 }));
    frame.dispatchEvent(new PointerEvent('pointerup', at));
    expect([...el.querySelectorAll('td.picked')].map(td => td.textContent)).toEqual(['c', 'd']);
    const cell = el.querySelectorAll('.ui-word-content td')[2];
    cell.dispatchEvent(new MouseEvent('contextmenu', { clientX: row.left + 20, clientY: row.top + 9, bubbles: true, cancelable: true }));
    const item = await vi.waitFor(() => [...document.querySelectorAll<HTMLElement>('[mat-menu-item]')].find(i => i.textContent?.includes('Delete rows')) ?? Promise.reject(new Error('no menu')));
    item.click();
    await settle();
    expect(lines()).toEqual(['a', 'b', '']);
  });

  it('finds and replaces', async () => {
    await userEvent.click(button('Find and replace'));
    await userEvent.fill(query<HTMLInputElement>(el, 'input[aria-label="Find"]'), 'O');
    await settle();
    expect(query(el, '.found').textContent).toBe('1 of 2');
    await userEvent.fill(query<HTMLInputElement>(el, 'input[aria-label="Replace with"]'), '0');
    await userEvent.click([...el.querySelectorAll<HTMLElement>('.find button')].find(b => b.textContent === 'Replace all')!);
    await settle();
    expect(lines()).toEqual(['0ne tw0']);
  });

  it('cannot be edited when it is read-only', async () => {
    fixture.componentInstance.readonly.set(true);
    await settle();
    expect(el.querySelector('.ribbon')).toBeNull();
    query<HTMLElement>(el, '.ui-word-content').focus();
    await userEvent.keyboard('x');
    await settle();
    expect(lines()).toEqual(['one two']);
  });
});
