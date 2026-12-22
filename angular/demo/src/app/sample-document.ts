// Copyright (c) 2026 Philipp Orlov

import { Block, Inline, LIST_PRESETS, TextStyle, WordDocument, createDocument, createTable, paragraph, text } from '@web-ui-kit/angular/word-editor';

const h1 = (value: string): Block => paragraph(value, 'Heading1');
const p = (...content: (string | Inline)[]): Block => paragraph(content.map(c => (typeof c === 'string' ? text(c) : c)));
const s = (value: string, style: TextStyle): Inline => text(value, style);
const item = (id: string, level: number, value: string): Block => paragraph(value, 'ListParagraph', { list: { id, level } });

/** A small bar chart, drawn here so that the demo needs no picture file. */
function picture(): string {
  const canvas = Object.assign(document.createElement('canvas'), { width: 720, height: 300 });
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#eef3fb';
  c.fillRect(0, 0, 720, 300);
  [90, 140, 120, 190, 170, 240].forEach((height, i) => {
    c.fillStyle = i === 5 ? '#ed7d31' : '#4472c4';
    c.fillRect(60 + i * 105, 270 - height, 70, height);
  });
  c.fillRect(40, 270, 640, 2);
  return canvas.toDataURL('image/png');
}

function salesTable(): Block {
  const table = createTable(5, 4, 468);
  const rows = [['Region', 'First half', '', 'Total'], ['', 'Q1', 'Q2', ''], ['North', '120', '135', '255'], ['South', '98', '110', '208'], ['All', '218', '245', '463']];
  rows.forEach((row, r) =>
    row.forEach((value, c) => {
      const cell = table.rows[r].cells[c];
      const strong = r < 2 || r === 4;
      cell.blocks = [paragraph(value ? [text(value, strong ? { bold: true, ...(r < 2 && { color: '#ffffff' }) } : undefined)] : [], 'Normal', { format: { spaceAfter: 0, lineHeight: 1, ...(c > 0 && { align: r < 2 ? 'center' : 'right' }) } })];
      if (strong) cell.shading = r < 2 ? '#2f5496' : '#d9e2f3';
    }),
  );
  // "Region" and "Total" reach over two rows, "First half" over two columns
  const [first, second] = table.rows;
  table.rows[0] = { header: true, cells: [{ ...first.cells[0], rowSpan: 2 }, { ...first.cells[1], colSpan: 2 }, { ...first.cells[3], rowSpan: 2 }] };
  table.rows[1] = { header: true, cells: [second.cells[1], second.cells[2]] };
  return table;
}

/** One document that uses everything the editor has; the headings are those of FEATURES. */
export function sampleDocument(): WordDocument {
  return createDocument(
    [
      paragraph('A small word processor', 'Title'),
      paragraph('Everything on these pages can be edited, saved as a Word file and opened again.', 'Subtitle'),

      h1('Text'),
      p(
        'Text can be ', s('bold', { bold: true }), ', ', s('italic', { italic: true }), ', ', s('underlined', { underline: true }), ', ', s('struck out', { strike: true }), ', or ',
        s('all of it', { bold: true, italic: true, underline: true, strike: true }), '. Chemistry needs H', s('2', { script: 'sub' }), 'O, and physics E = mc', s('2', { script: 'super' }), '.',
      ),
      p(
        'It has ', s('colors', { color: '#c00000' }), ' and ', s('highlights', { highlight: '#ffff00' }), ', ', s('other fonts', { font: 'Georgia' }), ', ', s('fixed-width fonts', { font: 'Courier New' }), ', ',
        s('small', { size: 8 }), ' and ', s('large', { size: 20 }), ' sizes, and ', s('small capitals', { caps: 'small' }), ' from the files that hold them.',
      ),

      h1('Paragraphs'),
      p('Paragraphs stand at the left, as this one does.'),
      paragraph('They can be centered,', 'Normal', { format: { align: 'center' } }),
      paragraph('stand at the right,', 'Normal', { format: { align: 'right' } }),
      paragraph('or be justified, so that both edges of the text are straight. A longer paragraph shows this best, because only a full line is stretched to the width of the page, and the last one never is.', 'Normal', { format: { align: 'justify' } }),
      paragraph('This one has an indent, one and a half line spacing and a shaded background. The spacing controls also change the space before and after a paragraph.', 'Normal', { format: { indentLeft: 36, lineHeight: 1.5, shading: '#e2efd9' } }),
      paragraph([], 'Normal', { format: { borderBottom: true } }),

      h1('Styles'),
      p('A style names the look of a paragraph. The headings here use Heading 1.'),
      paragraph('Heading 2 looks like this', 'Heading2'),
      paragraph('And heading 3 like this', 'Heading3'),
      paragraph('A quotation stands apart from the text around it.', 'Quote'),
      paragraph('for (const word of text) count++;', 'Code'),

      h1('Lists'),
      item('1', 0, 'Bullets change with the level'),
      item('1', 1, 'Tab goes one level deeper'),
      item('1', 2, 'and Shift+Tab comes back'),
      item('2', 0, 'Numbers count themselves'),
      item('2', 1, 'Lower levels use letters'),
      item('2', 1, 'and count on their own'),
      item('2', 0, 'Enter on an empty item ends the list'),
      item('3', 0, 'Outline numbers'),
      item('3', 1, 'show every level above'),
      item('3', 2, 'as contracts and manuals do'),

      h1('Tables'),
      p('Cells can be merged and shaded, and heading rows repeat on every printed page. Drag the edge of a column or a row, click beside a row to select it, or right-click in a cell.'),
      salesTable(),
      p(),

      h1('Pictures'),
      p('Click the picture and drag its corner to change its size. A picture can also be pasted or dropped on the page.'),
      paragraph([{ image: picture(), width: 324, height: 135, alt: 'Six bars, the last one the highest' }], 'Normal', { format: { align: 'center' } }),

      h1('Links'),
      p('A link can lead to ', s('a web page', { link: 'https://en.wikipedia.org/wiki/Office_Open_XML' }), ' or to ', s('an e-mail address', { link: 'mailto:someone@example.com' }), '. Hold Ctrl, or ⌘ on a Mac, and click to follow it.'),

      paragraph('Pages', 'Heading1', { pageBreakBefore: true }),
      p('This heading starts a new page. The Document panel, or the Layout tab of the Word controls, sets the paper size, the orientation and the margins. The header and the footer, with the page number and the number of pages, stand on every page.'),

      h1('Find and replace'),
      p('Find the word cat in this line: cat, Cat, concatenate. Match case leaves out the second, and Whole words the last.'),
    ],
    {
      lists: { '1': LIST_PRESETS.bullet, '2': LIST_PRESETS.number, '3': LIST_PRESETS.outline },
      header: { text: 'web-ui-kit\t\tWord editor' },
      footer: { text: 'Page {page} of {pages}', align: 'center' },
      title: 'A small word processor',
    },
  );
}
