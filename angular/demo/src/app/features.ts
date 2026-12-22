// Copyright (c) 2026 Philipp Orlov

export interface Feature {
  /** In the editor, also the heading of the sample document that shows it. */
  title: string;
  how: string[];
  /** In the spreadsheet, the cells of the sample workbook that show it. */
  place?: string;
  /** In the presentation, the number of the sample slide that shows it. */
  slide?: number;
}

export const EDITOR_FEATURES: Feature[] = [
  { title: 'Text', how: ['Font, size, bold, italic, underline, strikethrough', 'Subscript, superscript, color, highlight', 'Clear formatting'] },
  { title: 'Paragraphs', how: ['Alignment, indents, line spacing, space before and after', 'Shading, and a line across the page'] },
  { title: 'Styles', how: ['Title, headings, quote, code, and the styles of an opened file', 'Ctrl+Alt+1 to 4 for headings, Ctrl+Alt+0 for body text'] },
  { title: 'Lists', how: ['Three kinds of bullets, five of numbers, nine levels', 'Type "* " or "1. " at the start of a paragraph', 'Start the numbers again from any item'] },
  { title: 'Tables', how: ['Choose the size under Table. Then the Format panel or the Table tab', 'Rows, columns, merge, split, shading, borders, heading row', 'Mouse: drag edges, click beside a row or above a column, the plus adds one, the corner handles move and resize', 'Right-click for the table menu', 'Tab goes to the next cell and adds a row at the end'] },
  { title: 'Pictures', how: ['Insert, paste or drop; drag the corner to resize', 'Size and description in the Format panel, or under Insert in the ribbon'] },
  { title: 'Links', how: ['Ctrl+K links the selected text or changes a link'] },
  { title: 'Pages', how: ['Page breaks, header and footer with page numbers', 'Paper size, orientation, margins: the Document panel or the Layout tab', 'Zoom in the status bar: a slider, percentages, Fit width, Fit page', 'Print or save as PDF'] },
  { title: 'Find and replace', how: ['Ctrl+F; match case, whole words, replace all'] },
];

export const PRESENTATION_FEATURES: Feature[] = [
  { title: 'Slides', slide: 1, how: ['Drag a slide in the column to another place; Enter adds one', 'Six layouts: title, content, two columns, section, title only, blank'] },
  { title: 'Text', slide: 2, how: ['Double-click a text to change it, or select a shape and type', 'Lists with levels: Tab and Shift+Tab', 'Text shrinks to fit, or the box grows'] },
  { title: 'Looks of text', slide: 3, how: ['Font, size, color, highlight, alignment, line spacing', 'The Format panel or the Home tab'] },
  { title: 'Shapes', slide: 4, how: ['About 30 shapes, lines and connectors; fill, gradient, border, shadow', 'Drag, size and turn; Shift keeps proportions, Alt copies', 'Align, distribute, group, order'] },
  { title: 'Pictures', slide: 5, how: ['Insert, paste or drop', 'Cut off sides, round corners, opacity, border'] },
  { title: 'Tables', slide: 6, how: ['Rows, columns, merged cells, fills', 'Double-click a cell to type, right-click for the menu'] },
  { title: 'Charts', slide: 7, how: ['Columns, bars, lines, areas, pies and donuts', 'Double-click to edit the numbers in a grid with formulas'] },
  { title: 'Themes', slide: 8, how: ['Six themes; colors, fonts and layouts change together', 'Background, slide size, slide numbers'] },
  { title: 'Slide show', slide: 1, how: ['Play, or Ctrl+Enter: the whole screen, with transitions', 'Arrow keys, Space or a click; B for black; a number and Enter; Esc ends', 'Notes for the speaker under the slide'] },
  { title: 'Find and replace', slide: 2, how: ['Ctrl+F searches all slides, also in tables'] },
];

export const SPREADSHEET_FEATURES: Feature[] = [
  { title: 'Cells', place: 'Budget!B11', how: ['Type to replace, F2 or double-click to change', 'Drag the corner to go on with numbers, dates and formulas; drag the edge to move', 'Copy and paste, also as text with other spreadsheets'] },
  { title: 'Formulas', place: 'Formulas!C2', how: ['Start with =; click cells to put them in, F4 fixes them with $', 'About 140 functions, with help while you type', 'References to other sheets, whole columns and rows'] },
  { title: 'Number formats', place: 'Looks!B4', how: ['Numbers, currency, percentages, dates, times, and format codes such as #,##0.00', 'Type $5, 12% or 2026-01-31 and the cell takes the format'] },
  { title: 'Looks', place: 'Looks!D4', how: ['Font, color, fill, borders, alignment, wrapped text, merged cells', 'The Format panel or the Home tab'] },
  { title: 'Rows and columns', place: 'Sales!A4', how: ['Drag the edge of a header to resize, double-click it to fit', 'Right-click to insert, delete or hide', 'The first rows and columns can stay in sight'] },
  { title: 'Sort and filter', place: 'Sales!B4', how: ['The arrows in the first row sort and choose which rows are shown', 'The Organize panel or the Data tab'] },
  { title: 'Charts', place: 'Regions!A1', how: ['Columns, bars, lines, areas, pies and donuts from the selected cells', 'Drag to move, drag a corner to resize; they follow the numbers'] },
  { title: 'Sheets', place: 'Budget', how: ['The plus adds one; double-click a tab to rename, right-click for more'] },
  { title: 'Find and replace', place: 'Sales', how: ['Ctrl+F searches all sheets; match case, whole cells, replace all'] },
];
