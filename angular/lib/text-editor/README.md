# text-editor

A small word processor in the manner of Apple Pages or Microsoft Word. It reads and writes `.docx` files in the browser, with no server and
no third-party library.

```html
<ui-text-editor style="height: 100vh" [(document)]="document" [(fileName)]="name" (opened)="onOpened($event)" />
```

```ts
import { TextEditorComponent, createDocument, paragraph, text } from '@web-ui-kit/angular/text-editor';

document = signal(createDocument([
  paragraph('Report', 'Title'),
  paragraph([text('All is '), text('well', { bold: true }), text('.')]),
]));
```

The element fills its box: give it a height. The icons need the Material Icons font, as the other components do.

| Member | What it does |
| --- | --- |
| `document` (two-way) | The document, a `WordDocument`. It is plain data: keep it as JSON if you like. Every edit sets a new object. |
| `fileName` (two-way) | The name that the file is saved under. |
| `controls` | `'pages'` (the default) or `'word'`. See below. |
| `readonly` | Shows the pages without the controls. Text can be selected, copied and searched. |
| `save` | What Save does with `{ name, bytes }`. The default downloads the file. Return a promise to send it to a server; a rejection is shown. |
| `opened` | A file was opened. `warnings` name the content that the editor does not keep. |
| `open(data, name?)` | Shows a `.docx` file (a `Blob` or bytes). Rejects with a sentence for the person. |
| `toDocx()` | The document as the bytes of a `.docx` file. |

## Controls

```html
<ui-text-editor controls="word" />
```

| `controls` | What stands around the pages |
| --- | --- |
| `'pages'` | As in Apple Pages: a toolbar, and a panel beside the page. **Format** has Style and Layout for text, and tabs for the selected table, cell or picture. **Document** has Document (paper, orientation, margins) and Section (header, footer, page numbers). A second click on the button hides the panel. |
| `'word'` | As in Microsoft Word: a ribbon with the tabs Home, Insert, Layout and Table. |

Both edit the same document in the same way, and can be exchanged at any time.

## What it can do

- Text: font, size, bold, italic, underline, strikethrough, subscript, superscript, color, highlight, links.
- Paragraphs: styles, alignment, indents, line spacing, space before and after, shading, a line across the page.
- Lists: bullets, numbers and outline numbers on nine levels.
- Tables: merged cells, shading, borders, heading rows, and the mouse as in Word (below).
- Pictures: inserted, pasted or dropped, resized by dragging, with a description.
- Pages: paper size, orientation, margins, page breaks, header and footer with page numbers, print (or PDF).
- Zoom: a slider, and a menu with 25% to 400%, Fit width and Fit page. A fitted page follows the size of the window.
- Find and replace, undo and redo, copy and paste with Word and web pages, the browser's spell checker.

| Keys (⌘ on a Mac) | |
| --- | --- |
| Ctrl+B, I, U; Ctrl+Shift+X | Bold, italic, underline; strikethrough |
| Ctrl+Shift+L, E, R, J | Align left, center, right, justify |
| Ctrl+Alt+1 to 4; Ctrl+Alt+0 | Headings; body text |
| Ctrl+Shift+7, 8 | Numbers, bullets |
| Tab, Shift+Tab | List level, indent, table cell |
| Ctrl+K, F, S | Link, find, save |

## Tables with the mouse

| To do this | Do this |
| --- | --- |
| Select cells | Drag from one cell to another. The rectangle between them is selected. |
| Select rows or columns | Click beside a row, or right above a column. Drag to select more. |
| Select the whole table | Point at the table, then click the handle at its top left. |
| Move the table | Drag that handle. A blue line shows where the table goes. |
| Change a column or a row | Drag its edge. Double-click the edge of a column to fit its text. |
| Change the whole table | Drag the square at its bottom right. |
| Add a row or a column | Point beside or above the table at a line, then click the plus. |
| Everything else | Right-click in a cell. Hold Shift for the browser's own menu, with its spelling suggestions. |

Backspace deletes whole selected rows, columns or tables. It empties other selected cells, as the Delete key always does.

## What it does not keep

WARNING: Saving over a file that was opened loses the content below. The editor names what it found in a notice, and
`opened` passes the same sentences on.

- Comments, footnotes, endnotes, text boxes, shapes, charts and embedded objects are left out.
- Tracked changes are accepted. Fields, such as a table of contents, become plain text. Equations become plain text.
- A header or footer keeps its text and page numbers, not its formatting or pictures.
- One page setup holds for the whole document. Text columns are joined into one.
- A table inside a table becomes text. A table has one border color.

These details change without a notice: borders of single cells, tab stops, character spacing, the color of paragraph borders,
exact line heights, custom styles for characters and tables (their look is kept, their names are not).

Page breaks on the screen can differ from Word's. A paragraph or a table that does not fit moves to the next page as a whole,
where Word splits it. Printing splits them.

## Using the parts

`@web-ui-kit/core/word` holds everything but the controls, without a framework: the document model, every edit as a function
from one `EditorState` to the next, `readDocx` and `writeDocx`, and `WordEditor`, which puts the pages into any element.

## Demo

`npm run demo` in `angular/` serves a page that shows every feature: http://localhost:4200.
