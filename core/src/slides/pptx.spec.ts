// Copyright (c) 2026 Philipp Orlov
// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { buildZip, readZip } from '../export/zip';
import { group, newTable, addElements, toggleNumbers, DeckState } from './commands';
import { ChartElement, Deck, ImageElement, LISTS, createSlide, lines, shape, textBox } from './model';
import { readPptx } from './pptx-read';
import { writePptx } from './pptx-write';
import { SHAPES } from './shapes';
import { LOOKS, createDeck } from './themes';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const again = async (deck: Deck): Promise<Deck> => {
  const { deck: read, warnings } = await readPptx(await writePptx(deck));
  expect(warnings).toEqual([]);
  return read;
};
const files = async (deck: Deck): Promise<Map<string, string>> => new Map([...await readZip(await writePptx(deck))].map(([name, data]) => [name, new TextDecoder().decode(data)]));

/** A package with one part changed. */
async function changed(deck: Deck, name: string, change: (xml: string) => string): Promise<Uint8Array> {
  const parts = await readZip(await writePptx(deck));
  return buildZip([...parts].map(([n, data]) => ({ name: n, data: n === name ? change(new TextDecoder().decode(data)) : data })));
}

describe('a .pptx file', () => {
  it('gives back the slides that were written', async () => {
    const chart: ChartElement = { id: '', type: 'chart', x: 500, y: 150, width: 400, height: 300, kind: 'column', rows: [[null, 'A', 'B'], ['Q1', 1, 2.5], ['Q2', 3, null]], title: 'Sales', stacked: true, labels: true };
    const image: ImageElement = { id: '', type: 'image', x: 10, y: 20, width: 100, height: 80, image: PNG, crop: [0.1, 0, 0.2, 0], shape: 'ellipse', opacity: 0.5, alt: 'A dot', line: { color: 'accent3', width: 2 }, flipX: true };
    const deck = createDeck(d => [
      createSlide(d, 'title', ['Hello & <welcome>', 'to all'], [], { transition: 'fade', notes: 'Smile.\n\nWait.' }),
      createSlide(d, 'twoObj', ['Two', 'One\n\tDeeper\n\t\tDeepest\nTwo', '']),
      createSlide(d, 'blank', [], [
        shape('roundRect', 100, 100, 200, 80, { text: 'In a shape', fill: 'accent2', line: { color: '#112233', width: 1.5, dash: 'dash' }, adjust: 0.3, shadow: true, rotation: 30, link: 'https://example.com/' }),
        shape('line', 100, 300, 200, 80, { line: { color: 'text', width: 2, end: true }, flipY: true }),
        shape('ellipse', 400, 10, 50, 50, { fill: { stops: [{ color: 'accent1', at: 0 }, { color: '#ffffff80', at: 1 }], angle: 45 } }),
        shape('custom', 400, 100, 50, 50, { fill: 'text2', path: { width: 100, height: 100, d: 'M0 0L100 0C100 50 50 100 0 100Z' } }),
        image, chart,
      ], { background: { stops: [{ color: '#000000', at: 0 }, { color: 'accent1', at: 1 }], angle: 90 }, hidden: true, transition: 'push' }),
    ]);
    expect((await again(deck)).slides).toEqual(deck.slides);
  });

  it('keeps every theme and its layouts', async () => {
    for (const { theme } of LOOKS) {
      const deck = createDeck(d => d.layouts.map(l => createSlide(d, l.id, ['Title', 'Text'])), theme.name);
      const read = await again(deck);
      expect(read.theme.colors).toEqual(theme.colors);
      expect([read.theme.headFont, read.theme.bodyFont, read.theme.name]).toEqual([theme.headFont, theme.bodyFont, theme.name]);
      expect(read.layouts.map(l => [l.name, l.kind, l.background])).toEqual(deck.layouts.map(l => [l.name, l.kind, l.background]));
      expect(read.layouts.map(l => l.places.map(({ id: _, ...p }) => p))).toEqual(deck.layouts.map(l => l.places.map(({ id: _, ...p }) => ({ ...p, text: { blocks: [], fit: 'shrink', ...(p.text!.valign && { valign: p.text!.valign }) } }))));
      expect(read.layouts.map(l => l.decor.length)).toEqual(deck.layouts.map(l => l.decor.length));
      expect(read.theme.styles.Title.text).toMatchObject(theme.styles.Title.text);
      expect(read.theme.styles.Body2).toEqual(theme.styles.Body2);
      expect(read.slides.flatMap(s => s.elements.flatMap(e => (e.type === 'shape' ? e.text!.blocks : [])))).toEqual(deck.slides.flatMap(s => s.elements.flatMap(e => (e.type === 'shape' ? e.text!.blocks : []))));
    }
  });

  it('keeps the looks of text and its lists', async () => {
    const text = lines('Plain\nCentered');
    text[0].content = [{ text: 'big', style: { size: 40, bold: true, color: '#ff0000', font: 'Georgia' } }, { text: ' and\nlinked ', style: { link: 'https://example.com/a?b=1&c=2' } }, { text: '2', style: { script: 'super', strike: true, underline: true, highlight: '#ffff00' } }];
    text[1].format = { align: 'center', spaceBefore: 12, lineHeight: 1.5 };
    const list = lines('a\nb\nc').map((p, i) => ({ ...p, list: { id: 'number', level: i % 2 } }));
    const own = lines('x\ny').map(p => ({ ...p, list: { id: 'l1', level: 0 } }));
    const deck = createDeck(d => [createSlide(d, 'blank', [], [
      textBox(10, 10, 300, text), textBox(10, 200, 300, list),
      textBox(10, 300, 300, own, { lists: { l1: [{ format: 'upperRoman', text: '%1)', start: 3, indent: 30, hanging: 30 }, ...LISTS['number'].slice(1)] }, valign: 'bottom', inset: [0, 1, 2, 3] }),
    ])]);
    expect((await again(deck)).slides).toEqual(deck.slides);
  });

  it('keeps tables with merged cells, groups and the numbers of the slides', async () => {
    const deck = createDeck(d => [createSlide(d, 'obj', ['A', 'B'])]);
    const table = newTable(deck.theme, 3, 3, { x: 60, y: 200, width: 600, height: 90 });
    table.table.rows[1].cells = [{ ...table.table.rows[1].cells[0], colSpan: 2, rowSpan: 2, blocks: [{ type: 'paragraph', style: 'Cell', content: [{ text: 'wide' }] }] }, table.table.rows[1].cells[2]];
    table.table.rows[2].cells = [table.table.rows[2].cells[2]];
    let s: DeckState = { deck, slide: 0, selected: [] };
    s = addElements(s, [table]);
    s = group(addElements(s, [shape('rect', 0, 0, 10, 10, { fill: 'accent1' }), shape('star5', 50, 0, 10, 10, { fill: 'accent2', rotation: 20 })]))!;
    s = toggleNumbers(s);
    expect((await again(s.deck)).slides).toEqual(s.deck.slides);
  });

  it('knows the names of all shapes', async () => {
    const deck = createDeck(d => [createSlide(d, 'blank', [], Object.keys(SHAPES).map((name, i) => shape(name, i * 10, 0, 50, 40, { line: { color: 'text', width: 1 } })))]);
    expect((await again(deck)).slides).toEqual(deck.slides);
  });

  it('has a workbook in every chart, and only parts that it declares', async () => {
    const deck = createDeck(d => [createSlide(d, 'blank', [], [{ id: '', type: 'chart', x: 0, y: 0, width: 300, height: 200, kind: 'pie', rows: [[null, 'Share'], ['a', 1], ['b', 2]] }])]);
    const parts = await files(deck);
    expect(parts.has('ppt/embeddings/workbook1.xlsx')).toBe(true);
    const types = parts.get('[Content_Types].xml')!;
    for (const name of parts.keys()) if (name !== '[Content_Types].xml') expect(types.includes(`"/${name}"`) || new RegExp(`Extension="${name.split('.').pop()}"`).test(types), name).toBe(true);
    for (const [name, xml] of parts) {
      if (/\.(xml|rels)$/.test(name)) expect(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length, name).toBe(0);
      if (!name.endsWith('.rels')) continue;
      for (const [, target] of xml.matchAll(/Target="\/([^"]+)"/g)) expect(parts.has(target), target).toBe(true);
    }
  });

  it('says what was left out', async () => {
    const deck = createDeck(d => [createSlide(d, 'title', ['A'])]);
    const data = await changed(deck, 'ppt/slides/slide1.xml', xml => xml.replace('</p:sld>', '<p:timing><p:tnLst><p:par><p:cTn id="1"><p:childTnLst><p:set/></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>')
      .replace('</p:spTree>', '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="d"/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="9" cy="9"/></p:xfrm><a:graphic><a:graphicData uri="diagram"/></a:graphic></p:graphicFrame></p:spTree>'));
    const { warnings } = await readPptx(data);
    expect(warnings.sort()).toEqual(['Animations of single objects were left out.', 'Diagrams, equations or embedded objects were left out.']);
  });

  it('puts the shapes of a scaled group where they are seen', async () => {
    const deck = createDeck(d => [createSlide(d, 'blank', [], [shape('rect', 10, 10, 10, 10, { fill: 'accent1', group: 'g1' }), shape('rect', 30, 10, 10, 10, { fill: 'accent1', group: 'g1' })])]);
    const data = await changed(deck, 'ppt/slides/slide1.xml', xml => xml.replace(/(<p:grpSpPr><a:xfrm>)<a:off x="127000" y="127000"\/><a:ext cx="381000" cy="127000"\/>/, '$1<a:off x="0" y="0"/><a:ext cx="762000" cy="254000"/>'));
    expect((await readPptx(data)).deck.slides[0].elements.map(e => [e.x, e.y, e.width, e.height])).toEqual([[0, 0, 20, 20], [40, 0, 20, 20]]);
  });

  it('must be one', async () => {
    await expect(readPptx(new Uint8Array([1, 2, 3]))).rejects.toThrow('This is not a .pptx file.');
    await expect(readPptx(new Uint8Array([0xd0, 0xcf, 0x11]))).rejects.toThrow('old .ppt');
    await expect(readPptx(await buildZip([{ name: 'a.txt', data: 'a' }]))).rejects.toThrow('This is not a .pptx file.');
  });
});
