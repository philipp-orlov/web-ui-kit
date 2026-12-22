// Copyright (c) 2026 Philipp Orlov

export interface Feature {
  /** Also the heading of the sample document that shows it. */
  title: string;
  how: string[];
}

export const FEATURES: Feature[] = [
  { title: 'Text', how: ['Font, size, bold, italic, underline, strikethrough', 'Subscript, superscript, color, highlight', 'Clear formatting'] },
  { title: 'Paragraphs', how: ['Alignment, indents, line spacing, space before and after', 'Shading, and a line across the page'] },
  { title: 'Styles', how: ['Title, headings, quote, code, and the styles of an opened file', 'Ctrl+Alt+1 to 4 for headings, Ctrl+Alt+0 for body text'] },
  { title: 'Lists', how: ['Three kinds of bullets, five of numbers, nine levels', 'Type "* " or "1. " at the start of a paragraph', 'Start the numbers again from any item'] },
  { title: 'Tables', how: ['Choose the size under Table. Then the Format panel (Pages) or the Table tab (Word)', 'Rows, columns, merge, split, shading, borders, heading row', 'Mouse: drag edges, click beside a row or above a column, the plus adds one, the corner handles move and resize', 'Right-click for the table menu', 'Tab goes to the next cell and adds a row at the end'] },
  { title: 'Pictures', how: ['Insert, paste or drop; drag the corner to resize', 'Size and description in the Format panel (Pages) or under Insert (Word)'] },
  { title: 'Links', how: ['Ctrl+K links the selected text or changes a link'] },
  { title: 'Pages', how: ['Page breaks, header and footer with page numbers', 'Paper size, orientation, margins: the Document panel (Pages) or the Layout tab (Word)', 'Zoom in the status bar: a slider, percentages, Fit width, Fit page', 'Print or save as PDF'] },
  { title: 'Find and replace', how: ['Ctrl+F; match case, whole words, replace all'] },
];
