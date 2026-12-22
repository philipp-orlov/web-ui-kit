// Copyright (c) 2026 Philipp Orlov

import { describe, expect, it } from 'vitest';
import { applyTextStyle, editTable, toggleList, toggleText } from '../word/commands';
import {
  DeckState, addElements, addSlide, align, applyLook, arrange, commandText, deleteElements, deleteSlide, distribute, duplicateElements, duplicateSlide, findText, group, hasNumbers, moveSlide,
  newTable, outline, replaceText, selectedElements, setLayout, setNotes, setSlideSize, slideAt, toggleNumbers, ungroup, withGroups,
} from './commands';
import { LISTS, ShapeElement, createSlide, shape, textBox } from './model';
import { LOOKS, createDeck } from './themes';

const start = (): DeckState => ({
  deck: createDeck(d => [createSlide(d, 'title', ['Plan', 'For the year']), createSlide(d, 'obj', ['Steps', 'One\n\tDeeper\nTwo'], [shape('rect', 100, 100, 50, 50, { fill: 'accent1' }), shape('ellipse', 300, 200, 50, 50, { fill: 'accent2' })])]),
  slide: 1, selected: [],
});
const ids = (s: DeckState): string[] => slideAt(s).elements.map(e => e.id);
const pick = (s: DeckState, ...selected: string[]): DeckState => ({ ...s, selected });
const words = (e: unknown): string => (e as ShapeElement).text!.blocks.map(b => b.content.map(r => ('text' in r ? r.text : '')).join('')).join('|');

describe('slides', () => {
  it('are added after the one on the stage, with the places of their layout', () => {
    const next = addSlide(start(), 'twoObj');
    expect(next.slide).toBe(2);
    expect(slideAt(next).elements.map(e => e.role)).toEqual(['title', 'body', 'body']);
    expect(next.deck.slides.map(s => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('are copied, moved and deleted; the last one stays', () => {
    const s = start();
    expect(duplicateSlide(s).deck.slides[2]).toEqual({ ...s.deck.slides[1], id: 's3' });
    expect(moveSlide(s, 1, 0)!.deck.slides.map(x => x.id)).toEqual(['s2', 's1']);
    expect(moveSlide(s, 1, 5)).toBeNull();
    const one = deleteSlide(s)!;
    expect(one.slide).toBe(0);
    expect(deleteSlide(one)).toBeNull();
  });

  it('keep their texts in another layout', () => {
    const cover = setLayout(start(), 'title')!;
    const [title, subtitle] = slideAt(cover).elements;
    expect([title.role, words(title)]).toEqual(['title', 'Steps']);
    expect([subtitle.role, words(subtitle)]).toEqual(['subtitle', 'One|Deeper|Two']);
    expect((subtitle as ShapeElement).text!.blocks.every(b => b.style === 'Subtitle' && !b.list)).toBe(true);
    const back = slideAt(setLayout(cover, 'obj')!).elements[1] as ShapeElement;
    expect(back.text!.blocks.map(b => b.style)).toEqual(['Body', 'Body', 'Body']);
    expect(slideAt(setLayout(start(), 'blank')!).elements.map(words.length ? e => e.type : String)).toHaveLength(4);
  });

  it('take a theme: named colors follow it, places move with it', () => {
    const s = start();
    const next = applyLook(s, LOOKS[2]);
    expect(next.deck.theme.name).toBe(LOOKS[2].theme.name);
    expect((slideAt(next).elements[2] as ShapeElement).fill).toBe('accent1');
    const table = addElements(s, [newTable(s.deck.theme, 2, 2, { x: 0, y: 0, width: 200, height: 60 })]);
    const [e] = selectedElements(applyLook(table, LOOKS[2])).map(x => x.type === 'table' && x.table.rows[0].cells[0].shading);
    expect(e).toBe(LOOKS[2].theme.colors.accent1);
  });

  it('take another size, and shapes keep their proportions', () => {
    const next = setSlideSize(start(), 720, 540)!;
    const [title, , , circle] = slideAt(next).elements;
    expect(title.width).toBe(648);
    expect(circle.width).toBe(circle.height);
    expect(circle.x + circle.width / 2).toBeCloseTo(325 * 0.75);
  });

  it('have numbers, but not the title slides', () => {
    const on = toggleNumbers(start());
    expect(on.deck.slides.map(s => s.elements.filter(e => e.role === 'number').length)).toEqual([0, 1]);
    expect(hasNumbers(toggleNumbers(on).deck)).toBe(false);
  });

  it('have notes', () => {
    const said = setNotes(start(), 'Speak slowly')!;
    expect(slideAt(said).notes).toBe('Speak slowly');
    expect(setNotes(said, 'Speak slowly')).toBeNull();
    expect('notes' in slideAt(setNotes(said, '')!)).toBe(false);
  });
});

describe('elements', () => {
  it('are copied beside themselves', () => {
    const copy = duplicateElements(pick(start(), 'e3'))!;
    expect(copy.selected).toEqual(['e5']);
    expect(selectedElements(copy)[0]).toMatchObject({ x: 112, y: 112 });
    expect(selectedElements(duplicateElements(copy)!)[0]).toMatchObject({ x: 124, y: 124 });
  });

  it('lose their text first when they are places, and then go', () => {
    const empty = deleteElements(pick(start(), 'e1', 'e3'))!;
    expect(ids(empty)).toEqual(['e1', 'e2', 'e4']);
    expect(words(slideAt(empty).elements[0])).toBe('');
    expect(ids(deleteElements(pick(empty, 'e1'))!)).toEqual(['e2', 'e4']);
  });

  it('change their order', () => {
    const s = pick(start(), 'e2');
    expect(ids(arrange(s, 'front')!)).toEqual(['e1', 'e3', 'e4', 'e2']);
    expect(ids(arrange(s, 'forward')!)).toEqual(['e1', 'e3', 'e2', 'e4']);
    expect(ids(arrange(s, 'back')!)).toEqual(['e2', 'e1', 'e3', 'e4']);
    expect(arrange(pick(s, 'e4'), 'forward')).toBeNull();
  });

  it('line up with the slide or with each other', () => {
    expect(selectedElements(align(pick(start(), 'e3'), 'center')!)[0].x).toBe(455);
    expect(selectedElements(align(pick(start(), 'e3', 'e4'), 'bottom')!).map(e => e.y)).toEqual([200, 200]);
    const three = addElements(start(), [shape('rect', 600, 0, 50, 50)]);
    expect(selectedElements(distribute(pick(three, 'e3', 'e4', 'e5'), 'x')!).map(e => e.x)).toEqual([100, 350, 600]);
    expect(distribute(pick(three, 'e3', 'e4'), 'x')).toBeNull();
  });

  it('are grouped, move as one, and are set apart again', () => {
    const one = group(pick(start(), 'e1', 'e3'))!;
    expect(ids(one)).toEqual(['e2', 'e1', 'e3', 'e4']);
    expect(withGroups(slideAt(one), ['e3'])).toEqual(['e1', 'e3']);
    expect(group(pick(one, 'e1', 'e3'))).toBeNull();
    expect(slideAt(ungroup(pick(one, 'e1', 'e3'))!).elements.some(e => e.group)).toBe(false);
    const twice = duplicateElements(pick(one, 'e1', 'e3'))!;
    expect(new Set(slideAt(twice).elements.map(e => e.group))).toEqual(new Set([undefined, 'g1', 'g2']));
  });

  it('have an upright box when they are turned', () => {
    const box = outline(shape('rect', 0, 0, 100, 50, { rotation: 90 }));
    expect([box.x, box.y, box.width, box.height].map(Math.round)).toEqual([25, -25, 50, 100]);
  });
});

describe('text', () => {
  it('takes the commands of the word processor', () => {
    const next = commandText(pick(start(), 'e1', 'e2', 'e3'), s => toggleText(s, 'bold'))!;
    const [title, body] = slideAt(next).elements as ShapeElement[];
    expect(title.text!.blocks[0].content).toEqual([{ text: 'Steps', style: { bold: true } }]);
    expect(body.text!.blocks.map(b => b.style)).toEqual(['Body', 'Body2', 'Body']);
  });

  it('of a table changes in all cells', () => {
    const s = start();
    const table = newTable(s.deck.theme, 2, 2, { x: 0, y: 0, width: 200, height: 60 });
    table.table.rows[1].cells[0].blocks[0].content = [{ text: 'a' }];
    const next = commandText(addElements(s, [table]), x => applyTextStyle(x, { size: 30 }))!;
    const [e] = selectedElements(next);
    expect(e.type === 'table' && e.table.rows[1].cells[0].blocks[0].content).toEqual([{ text: 'a', style: { size: 30 } }]);
  });

  it('has the lists of slides, whatever the word processor makes', () => {
    const bullets = commandText(addElements(start(), [textBox(0, 0, 100, 'a')]), s => toggleList(s, 'bullet'))!;
    expect((selectedElements(bullets)[0] as ShapeElement).text).toMatchObject({ blocks: [{ list: { id: 'bullet', level: 0 } }] });
    const numbers = commandText(bullets, s => toggleList(s, 'number'))!;
    const { text } = selectedElements(numbers)[0] as ShapeElement;
    expect(Object.values(text!.lists!)[0][0]).toEqual({ ...LISTS['number'][0] });
  });

  it('of a table has new cells in the fill of their neighbors', () => {
    const s = start();
    const table = addElements(s, [newTable(s.deck.theme, 2, 2, { x: 0, y: 0, width: 200, height: 60 })]);
    const fills = (state: DeckState): unknown[][] => { const [e] = selectedElements(state); return e.type === 'table' ? e.table.rows.map(r => r.cells.map(c => c.shading)) : []; };
    const [[head], [body]] = fills(table);
    expect(fills(commandText(table, x => editTable(x, 'columnRight'))!)).toEqual([[head, head, head], [body, body, body]]);
    expect(fills(commandText(table, x => editTable(x, 'rowBelow'))!)).toEqual([[head, head], [body, body], [body, body]]);
  });

  it('is found and replaced on all slides', () => {
    const s = addElements(start(), [textBox(0, 0, 100, 'one more')]);
    const found = findText(s.deck, 'one');
    expect(found.map(m => [m.slide, m.id])).toEqual([[1, 'e2'], [1, 'e5']]);
    expect(findText(replaceText(s, found, 'ten')!.deck, 'ten')).toHaveLength(2);
  });
});
