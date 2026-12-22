import { Component, provideZonelessChangeDetection, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { userEvent } from 'vitest/browser';

import { query, settle } from '../../testing/helpers';
import { TextEditorControls, WordDocument, TextEditorComponent, WordFile, createDocument, createTable, paragraph, readDocx, writeDocx } from './index';

@Component({
  imports: [TextEditorComponent],
  template: `<div style="height: 700px"><ui-text-editor [controls]="controls()" [(document)]="document" [readonly]="readonly()" [save]="save" (opened)="warnings = $event.warnings" /></div>`,
})
class HostComponent {
  readonly document = signal<WordDocument>(createDocument([paragraph('one two')]));
  readonly controls = signal<TextEditorControls>('panel');
  readonly readonly = signal(false);
  readonly editor = viewChild.required(TextEditorComponent);
  saved: WordFile[] = [];
  warnings: string[] | null = null;
  save = (file: WordFile): void => void this.saved.push(file);
}

describe.each<TextEditorControls>(['panel', 'ribbon'])('TextEditorComponent with the controls of %s', controls => {
  const MOD = /mac/i.test(navigator.platform) ? 'Meta' : 'Control';
  let fixture: ComponentFixture<HostComponent>;
  let el: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    fixture = TestBed.createComponent(HostComponent);
    el = fixture.nativeElement;
    fixture.componentInstance.controls.set(controls);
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

  it('formats the selection from the controls, shows it there, and takes it back', async () => {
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

  it('zooms to a percentage, and to the width of the window as that changes', async () => {
    const choose = async (label: string): Promise<void> => {
      await userEvent.click(button('Choose the zoom'));
      const item = await vi.waitFor(() => [...document.querySelectorAll<HTMLElement>('[mat-menu-item]')].find(i => i.textContent?.includes(label)) ?? Promise.reject(new Error('no menu')));
      item.click();
      await settle();
    };
    const sheet = (): number => query(el, '.ui-word-sheet').getBoundingClientRect().width;
    await choose('125%');
    expect(sheet()).toBeCloseTo(816 * 1.25, 0);
    const box = query<HTMLElement>(el, 'div');
    const canvas = query<HTMLElement>(el, '.canvas');
    await choose('Fit width');
    for (const width of ['900px', '1100px']) {
      box.style.width = width;
      // within the one percent that is rounded off
      await vi.waitFor(() => {
        expect(canvas.clientWidth - 40 - sheet()).toBeGreaterThanOrEqual(0);
        expect(canvas.clientWidth - 40 - sheet()).toBeLessThan(9);
      });
    }
    await choose('Fit page');
    await vi.waitFor(() => expect(query(el, '.ui-word-sheet').getBoundingClientRect().height).toBeLessThanOrEqual(canvas.clientHeight - 40));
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
    expect(el.querySelector('.ribbon, .toolbar, .inspector')).toBeNull();
    query<HTMLElement>(el, '.ui-word-content').focus();
    await userEvent.keyboard('x');
    await settle();
    expect(lines()).toEqual(['one two']);
  });
});

describe('the panel controls', () => {
  let fixture: ComponentFixture<HostComponent>;
  let el: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    fixture = TestBed.createComponent(HostComponent);
    el = fixture.nativeElement;
    await settle();
  });

  const doc = (): WordDocument => fixture.componentInstance.document();
  const press = async (text: string): Promise<void> => {
    await userEvent.click([...el.querySelectorAll<HTMLElement>('.toolbar button, .inspector button')].find(b => b.textContent?.trim().endsWith(text))!);
    await settle();
  };
  const fill = async (label: string, value: string): Promise<void> => {
    const field = query<HTMLInputElement>(el, `.inspector input[aria-label="${label}"]`);
    await userEvent.fill(field, value);
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };

  it('are the default, and give way to the ribbon', async () => {
    expect(el.querySelector('.toolbar')).not.toBeNull();
    expect(el.querySelector('.ribbon')).toBeNull();
    fixture.componentInstance.controls.set('ribbon');
    await settle();
    expect(el.querySelector('.toolbar, .inspector')).toBeNull();
    expect(el.querySelector('.ribbon')).not.toBeNull();
  });

  it('format the paragraph from the Format panel, and hide it', async () => {
    await fill('Before paragraph', '12');
    await press('Layout');
    await fill('Left', '0.5');
    expect(doc().blocks).toEqual([paragraph('one two', 'Normal', { format: { spaceBefore: 12, indentLeft: 36 } })]);
    await press('Format');
    expect(el.querySelector('.inspector')).toBeNull();
  });

  it('set margins that leave room for the text, and the header, from the Document panel', async () => {
    await press('Document');
    await fill('Left', '20');
    expect(doc().page.marginLeft).toBe(612 - 72 - 72);
    expect(query<HTMLInputElement>(el, '.inspector input[aria-label="Left"]').value).toBe('6.5');
    await press('Section');
    await fill('Header, right', 'Draft');
    await userEvent.click(query<HTMLElement>(el, 'button[aria-label="Insert page number: footer, center"]'));
    await settle();
    expect(doc().header).toEqual({ text: 'Draft', align: 'right' });
    expect(doc().footer).toEqual({ text: '{page}', align: 'center' });
  });

  it('take what is typed in a field when a button is pressed next', async () => {
    await userEvent.fill(query<HTMLInputElement>(el, '.name'), 'letter.docx');
    await press('Save');
    await vi.waitFor(() => expect(fixture.componentInstance.saved).toHaveLength(1));
    expect(fixture.componentInstance.saved[0].name).toBe('letter.docx');
  });

  it('show the table of the selection', async () => {
    fixture.componentInstance.document.set(createDocument([createTable(2, 2, 300)]));
    await settle();
    await fill('Width', '1');
    await fill('Height', '0.5');
    expect(doc().blocks[0]).toMatchObject({ columns: [72, 150], rows: [{ height: 36 }, {}] });
  });
});
