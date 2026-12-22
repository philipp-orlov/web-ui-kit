// Copyright (c) 2026 Philipp Orlov

import { Component, provideZonelessChangeDetection, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { userEvent } from 'vitest/browser';

import { query, settle } from '../../testing/helpers';
import { Deck, PresentationComponent, PresentationControls, PresentationFile, ShapeElement, createDeck, createSlide, readPptx, shape, writePptx } from './index';

@Component({
  imports: [PresentationComponent],
  template: `<div style="width: 1200px; height: 700px"><ui-presentation [controls]="controls()" [(presentation)]="deck" [readonly]="readonly()" [save]="save" (opened)="warnings = $event.warnings" /></div>`,
})
class HostComponent {
  readonly deck = signal<Deck>(createDeck(d => [
    createSlide(d, 'title', ['Plan', 'For the year'], [], { notes: 'Say hello' }),
    createSlide(d, 'titleOnly', ['Shapes'], [shape('rect', 100, 200, 200, 100, { fill: 'accent1', text: 'Box' }), { id: '', type: 'chart', kind: 'column', rows: [[null, 'Units'], ['Pens', 3]], x: 400, y: 200, width: 300, height: 200 }]),
  ]));
  readonly controls = signal<PresentationControls>('panel');
  readonly readonly = signal(false);
  readonly show = viewChild.required(PresentationComponent);
  saved: PresentationFile[] = [];
  warnings: string[] | null = null;
  save = (file: PresentationFile): void => void this.saved.push(file);
}

describe.each<PresentationControls>(['panel', 'ribbon'])('PresentationComponent with the controls of %s', controls => {
  const MOD = /mac/i.test(navigator.platform) ? 'Meta' : 'Control';
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let el: HTMLElement;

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

  const button = (label: string, root: ParentNode = el): HTMLElement => {
    const found = [...root.querySelectorAll<HTMLElement>('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().includes(label));
    if (!found) throw new Error(`no button ${label}`);
    return found;
  };
  const click = async (target: HTMLElement): Promise<void> => {
    await userEvent.click(target);
    await drawn();
  };
  const type = async (keys: string): Promise<void> => {
    await userEvent.keyboard(keys);
    await drawn();
  };
  /** What is drawn of the element that has this text, or of the chart. */
  const part = (words: string): HTMLElement => {
    const found = [...el.querySelectorAll<HTMLElement>('.ui-stage .ui-slide-element')].find(e => e.textContent?.includes(words));
    if (!found) throw new Error(`nothing says ${words}`);
    return found;
  };
  const texts = (slide: number): string[] =>
    host.deck().slides[slide].elements.filter((e): e is ShapeElement => e.type === 'shape').map(e => (e.text?.blocks ?? []).map(b => b.content.map(r => ('text' in r ? r.text : '')).join('')).join('|'));

  it('shows the slide, its notes and the list of slides', () => {
    expect(part('Plan')).toBeTruthy();
    expect(query<HTMLTextAreaElement>(el, '.notes').value).toBe('Say hello');
    expect(el.querySelectorAll('.ui-slide-list-item')).toHaveLength(2);
    expect(query(el, '.status').textContent).toContain('Slide 1 of 2');
  });

  it('takes what is typed into a text, and undoes it', async () => {
    await userEvent.dblClick(part('Plan'));
    await type(`{${MOD}>}a{/${MOD}}Goals{Escape}`);
    expect(texts(0)[0]).toBe('Goals');
    expect(el.querySelector('.unsaved')).not.toBeNull();
    await click(button('Undo'));
    expect(texts(0)[0]).toBe('Plan');
  });

  it('formats the selected shape from the controls', async () => {
    host.show().goTo(2);
    await drawn();
    await click(part('Box'));
    if (controls === 'panel') await click(query(el, '.heads button:nth-child(2)'));
    else await click(button('Home'));
    await click(button('Bold'));
    await click(button('Text at the bottom'));
    const box = host.deck().slides[1].elements[1] as ShapeElement;
    expect(box.text!.blocks[0].content).toEqual([{ text: 'Box', style: { bold: true } }]);
    expect(box.text!.valign).toBe('bottom');
  });

  it('adds a slide, a text box and a theme', async () => {
    if (controls === 'panel') await click(button('Add a slide'));
    else await click(button('New slide'));
    await click([...document.querySelectorAll<HTMLElement>('.mat-mdc-menu-item')].find(b => b.textContent?.includes('Title only'))!);
    expect(host.deck().slides.map(s => layoutKind(s.layout))).toEqual(['title', 'titleOnly', 'titleOnly']);
    if (controls === 'ribbon') await click(button('Insert'));
    await click(button(controls === 'panel' ? 'Insert a text box' : 'Text box'));
    await type('New{Escape}');
    expect(texts(1)).toEqual(['', 'New']);
    await click(button('Design'));
    await click(button('Theme Ink'));
    expect(host.deck().theme.name).toBe('Ink');
    expect(texts(1)).toEqual(['', 'New']);
  });
  const layoutKind = (id: string): string => host.deck().layouts.find(l => l.id === id)!.kind!;

  it('changes the numbers of a chart in a grid', async () => {
    host.show().goTo(2);
    await drawn();
    const chart = part('Pens');
    await userEvent.dblClick(chart);
    await expect.poll(() => document.querySelector('ui-presentation-chart-data-dialog .ui-sheet-input')).not.toBeNull();
    await drawn();
    await type('{ArrowDown}{ArrowRight}=4*5{Enter}');
    await click(button('Apply', document.querySelector('ui-presentation-chart-data-dialog')!));
    await expect.poll(() => host.deck().slides[1].elements[2]).toMatchObject({ rows: [[null, 'Units'], ['Pens', 20]] });
  });

  it('keeps the selection when a menu closes with Escape', async () => {
    host.show().goTo(2);
    await drawn();
    await click(part('Box'));
    if (controls === 'ribbon') await click(button('Shape'));
    await click(button(controls === 'panel' ? 'Fill color' : 'Fill'));
    await expect.poll(() => document.activeElement?.className).toContain('mat-mdc-menu-panel');
    await type('{Escape}');
    await expect.poll(() => el.querySelector('.ui-stage')!.contains(document.activeElement)).toBe(true);
    if (controls === 'panel') expect(el.querySelector('.heads')).not.toBeNull();
    else expect(button('Shape')).toBeTruthy();
  });

  it('finds and replaces on all slides', async () => {
    await click(part('Plan'));
    await type(`{Escape}{${MOD}>}f{/${MOD}}`);
    await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('Find');
    await type('shapes');
    expect(query(el, '.found').textContent).toBe('1 of 1');
    expect(query(el, '.status').textContent).toContain('Slide 2 of 2');
    await userEvent.fill(query(el, 'input[aria-label="Replace with"]'), 'Forms');
    await click(button('Replace all'));
    expect(texts(1)[0]).toBe('Forms');
  });

  it('saves a file that it can open again, and refuses one that is none', async () => {
    await click(button('Save'));
    await expect.poll(() => host.saved.length).toBe(1);
    expect(host.saved[0].name).toBe('Presentation.pptx');
    expect((await readPptx(host.saved[0].bytes)).deck.slides).toEqual(host.deck().slides);
    const other = createDeck(d => [createSlide(d, 'title', ['Other', ''])], 'Ink');
    await host.show().open(await writePptx(other));
    await drawn();
    expect(host.warnings).toEqual([]);
    expect(part('Other')).toBeTruthy();
    expect(el.querySelector('.unsaved')).toBeNull();
    await expect(host.show().open(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    expect(part('Other')).toBeTruthy();
  });

  it('says what a file loses, and is unchanged once all is undone, also with text that was fitted', async () => {
    const long = createDeck(d => [createSlide(d, 'obj', ['Long', Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n')], [], { notes: 'a' })]);
    await host.show().open(await writePptx(long));
    await drawn();
    host.show()['losses'].set(['Comments were left out.']);
    await drawn();
    expect(query(el, '.notice').textContent).toContain('Comments');
    await userEvent.fill(query(el, '.notes'), 'b');
    await drawn();
    expect(el.querySelector('.unsaved')).not.toBeNull();
    await click(button('Undo'));
    expect(el.querySelector('.unsaved')).toBeNull();
    expect(query(el, '.notice').textContent).toContain('Comments');
  });

  it('plays the slides over the screen until Escape', async () => {
    host.show().play();
    await expect.poll(() => document.querySelector('.ui-show')).not.toBeNull();
    await type('{ArrowRight}');
    await type('{Escape}');
    await expect.poll(() => document.querySelector('.ui-show')).toBeNull();
    await drawn();
    expect(query(el, '.status').textContent).toContain('Slide 2 of 2');
  });

  it('cannot be changed when it is only for reading', async () => {
    host.readonly.set(true);
    await drawn();
    expect(el.querySelector('.toolbar, .ribbon, .inspector')).toBeNull();
    await userEvent.click(part('Plan'));
    await type('x');
    expect(texts(0)[0]).toBe('Plan');
  });
});
