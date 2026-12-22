// Copyright (c) 2026 Philipp Orlov

import { ChartElement, Deck, SlideElement, createDeck, createSlide, lines, newTable, shape, textBox } from '@web-ui-kit/angular/presentation';

/** A picture made on the spot: hills in the evening. */
function picture(): string {
  const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 640 });
  const c = canvas.getContext('2d')!;
  const sky = c.createLinearGradient(0, 0, 0, 640);
  sky.addColorStop(0, '#1b2a49');
  sky.addColorStop(0.6, '#e4572e');
  sky.addColorStop(1, '#f3a712');
  c.fillStyle = sky;
  c.fillRect(0, 0, 960, 640);
  c.fillStyle = '#ffe9b0';
  c.beginPath();
  c.arc(640, 380, 60, 0, 2 * Math.PI);
  c.fill();
  ['#7a3b5e', '#4a2b52', '#221b3a'].forEach((color, i) => {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, 640);
    for (let x = 0; x <= 960; x += 8) c.lineTo(x, 400 + i * 70 + Math.sin(x / (110 - i * 20) + i * 2) * (46 - i * 8) + Math.sin(x / 37 + i) * 8);
    c.lineTo(960, 640);
    c.fill();
  });
  return canvas.toDataURL('image/jpeg', 0.85);
}

const chart = (kind: ChartElement['kind'], x: number, width: number, rest: Partial<ChartElement> = {}): ChartElement => ({
  id: '', type: 'chart', kind, x, y: 126, width, height: 350, rows: [[null, 'Online', 'Shops', 'Partners'], ['2023', 42, 60, 12], ['2024', 58, 57, 19], ['2025', 77, 55, 31], ['2026', 96, 52, 44]], ...rest,
});

/** Slides that show what `ui-presentation` can do. */
export function sampleDeck(): Deck {
  const deck = createDeck(d => {
    const text = lines('Bold, italic, underlined, struck out, H2O, E = mc2, a highlight, and a link');
    text[0].content = [
      { text: 'Bold', style: { bold: true } }, { text: ', ' }, { text: 'italic', style: { italic: true } }, { text: ', ' }, { text: 'underlined', style: { underline: true } }, { text: ', ' }, { text: 'struck out', style: { strike: true } }, { text: ', H' }, { text: '2', style: { script: 'sub' } }, { text: 'O, E = mc' }, { text: '2', style: { script: 'super' } },
      { text: ', a ' }, { text: 'highlight', style: { highlight: '#ffe599' } }, { text: ', ' }, { text: 'color', style: { color: '#e15759' } }, { text: ', and a ' }, { text: 'link', style: { link: 'https://github.com/philipp-orlov/web-ui-kit' } }, { text: '.' },
    ];
    const steps = lines('Double-click a text to change it\nTab goes a level down\nNumbers count by themselves').map((p, i) => ({ ...p, list: { id: 'number', level: i === 1 ? 1 : 0 } }));
    const flow = ['Idea', 'Draft', 'Review', 'Show'].map((name, i): SlideElement => shape(i ? 'chevron' : 'homePlate', 60 + i * 208, 140, 224, 84, { fill: `accent${i + 1}`, text: name, adjust: 0.35 }));
    const table = newTable(createDeck().theme, 5, 4, { x: 60, y: 140, width: 840, height: 220 });
    const cells = [['Plan', 'Slides', 'Storage', 'Price'], ['Free', '20', '1 GB', '$0'], ['Team', 'No limit', '100 GB', '$8'], ['Company', 'No limit', '1 TB', '$15'], ['All plans have themes, charts and the slide show']];
    table.table.rows.forEach((row, r) => row.cells.forEach((cell, c) => { if (cells[r][c]) cell.blocks[0].content = [{ text: cells[r][c], ...(c === 0 && r > 0 && r < 4 && { style: { bold: true } }) }]; }));
    table.table.rows[4].cells = [{ ...table.table.rows[4].cells[0], colSpan: 4 }];
    return [
      createSlide(d, 'title', ['Slides in your page', 'A tour of the presentation component'], [], { transition: 'fade', notes: 'Welcome everybody.\nThe arrow keys go through the slides, Escape ends the show.' }),
      createSlide(d, 'obj', ['Text', 'Double-click a text and type\nLists have levels\n\tTab goes down, Shift+Tab goes up\n\t\tand further down\nText that does not fit gets smaller by itself\nThe layout says where the text stands and how it looks'], [], { transition: 'push' }),
      createSlide(d, 'titleOnly', ['Looks of text'], [textBox(48, 130, 864, text), textBox(48, 230, 420, steps), textBox(500, 230, 412, lines('Aligned to the right,\nwith more room between the lines').map(p => ({ ...p, format: { align: 'right' as const, lineHeight: 1.6 } })))]),
      createSlide(d, 'titleOnly', ['Shapes'], [
        ...flow.map(e => ({ ...e, group: 'g1' })),
        shape('roundRect', 60, 270, 200, 110, { fill: { stops: [{ color: 'accent1', at: 0 }, { color: 'accent6', at: 1 }], angle: 45 }, text: 'Gradient', shadow: true }),
        shape('ellipse', 380, 270, 200, 110, { fill: 'background2', line: { color: 'accent1', width: 3, dash: 'dash' } }),
        shape('star5', 720, 262, 130, 126, { fill: 'accent2', rotation: 12 }),
        shape('line', 262, 325, 116, 0, { line: { color: 'text2', width: 2.5, end: true } }), shape('bentConnector3', 582, 325, 140, 80, { line: { color: 'text2', width: 2.5, end: true } }),
        textBox(60, 420, 660, 'Drag to move, drag a handle to size or turn. Guides show when edges and centers line up.'),
      ], { transition: 'wipe' }),
      createSlide(d, 'twoObj', ['Pictures', 'Insert, paste or drop a picture\nCut off its sides\nRound it, frame it, let it shine through', null], [
        { id: '', type: 'image', image: picture(), x: 500, y: 126, width: 400, height: 267, shape: 'roundRect', shadow: true, alt: 'Hills in the evening' },
      ]),
      createSlide(d, 'titleOnly', ['Tables'], [table, textBox(60, 420, 840, 'Double-click a cell to type. Drag its edges, right-click for rows, columns and merged cells.')]),
      createSlide(d, 'titleOnly', ['Charts'], [chart('column', 48, 520, { title: 'Sales by year', labels: true }), chart('donut', 590, 330, { title: 'Sales in 2026', rows: [[null, '2026'], ['Online', 96], ['Shops', 52], ['Partners', 44]] })], { transition: 'zoom', notes: 'Double-click a chart to change its numbers.' }),
      createSlide(d, 'secHead', ['Your turn', 'Choose another theme in the Design panel: all slides follow'], [], { transition: 'fade' }),
    ];
  });
  return { ...deck, title: 'Slides in your page' };
}
