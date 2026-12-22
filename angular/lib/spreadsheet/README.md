# spreadsheet

A small spreadsheet in the manner of Apple Numbers or Microsoft Excel. It reads and writes `.xlsx` files in the browser, with no
server and no third-party library.

```html
<ui-spreadsheet style="height: 100vh" [(workbook)]="workbook" [(fileName)]="name" (opened)="onOpened($event)" />
```

```ts
import { SpreadsheetComponent, createSheet, createWorkbook } from '@web-ui-kit/angular/spreadsheet';

workbook = signal(createWorkbook([
  createSheet('Stock', [['Item', 'Units'], ['Pens', 3], ['Ink', 1], ['All', '=SUM(B2:B3)']]),
]));
```

The element fills its box: give it a height. The icons need the Material Icons font, as the other components do.

| Member | What it does |
| --- | --- |
| `workbook` (two-way) | The workbook, a `Workbook`. It is plain data: keep it as JSON if you like. Every edit sets a new object. |
| `fileName` (two-way) | The name that the file is saved under. |
| `controls` | `'numbers'` (the default) or `'excel'`. See below. |
| `readonly` | Shows the sheets without the controls. Cells can be selected, copied and searched. |
| `save` | What Save does with `{ name, bytes }`. The default downloads the file. Return a promise to send it to a server; a rejection is shown. |
| `opened` | A file was opened. `warnings` name the content that the spreadsheet does not keep. |
| `open(data, name?)` | Shows an `.xlsx` file (a `Blob` or bytes). Rejects with a sentence for the person. |
| `toXlsx()` | A promise of the workbook as the bytes of an `.xlsx` file. |
| `goTo(place)` | Selects cells, such as `'B7'`, `'A1:C9'` or `'Sales!B2'`. Returns false when there is no such place. |

To read a result in code, call `calculatorOf(workbook).value(sheet, row, column)`. All three numbers start at 0.

## Controls

```html
<ui-spreadsheet controls="excel" />
```

| `controls` | What stands around the cells |
| --- | --- |
| `'numbers'` | As in Apple Numbers: a toolbar, the sheets above the cells, and a panel beside them. **Format** has Table, Cell and Text, or the selected chart. **Organize** has sorting and filters. A second click on the button hides the panel. |
| `'excel'` | As in Microsoft Excel: a ribbon with the tabs Home, Insert, Data, View and Chart, and the sheets below the cells. |

Both edit the same workbook in the same way, and can be exchanged at any time.

## What it can do

- Formulas: more than 140 functions with Excel's names, references to other sheets, whole rows and columns, and help while you type.
- Number formats: numbers, currency, percentages, dates, times, and Excel's format codes. Typed text such as `12%` sets the format.
- Looks: font, size, color, fill, borders, alignment, wrapped text, merged cells.
- Rows and columns: insert, delete, hide, resize, fit; the first ones can stay in sight. The formulas follow.
- Sort, and filter by the values of a column.
- Charts: column, bar, line, area, pie and donut. Excel gets them as real charts.
- Sheets: add, rename, duplicate, move, delete.
- Find and replace in all sheets, undo and redo, zoom, print (or PDF).

| Keys (⌘ on a Mac) | |
| --- | --- |
| Enter, Tab; with Shift | Next cell down, right; up, left |
| F2, or a double click | Change the cell |
| F4 in a formula | Fix the reference with `$` |
| Alt+Enter | New line in the cell |
| Ctrl+Enter | Put the entry in all selected cells |
| Ctrl+arrow; with Shift | To the end of the data; select up to there |
| Shift+Space, Ctrl+Space | Select the rows, the columns |
| Ctrl+D, R | Fill down, right |
| Ctrl+B, I, U | Bold, italic, underline |
| Ctrl+Z, Y, F, S | Undo, redo, find, save |

## With the mouse

| To do this | Do this |
| --- | --- |
| Put cells in a formula | Type `=`, then click a cell or drag over cells, also on another sheet. |
| Go on with numbers, dates or formulas | Drag the square at the corner of the selection. |
| Move cells | Drag the edge of the selection. Formulas follow. |
| Change a column or a row | Drag the edge of its header. Double-click the edge to fit the content. |
| Everything else | Right-click a cell, a header or a sheet's tab. |

## What it does not do

WARNING: Saving over a file that was opened loses the content below. The spreadsheet names what it found in a notice, and
`opened` passes the same sentences on.

- Conditional formatting, data validation, comments, links, pictures, shapes, and the protection of sheets are left out.
- Tables and pivot tables become ordinary cells. Charts of other kinds are left out.
- Thick, dashed and double lines become thin lines.

A formula gives one result: a formula that fills several cells shows only the first. There is one selected range at a time.
Macros are not kept.

## Using the parts

`@web-ui-kit/core/sheet` holds everything but the controls, without a framework: the workbook, the formulas, every edit as a
function from one `Workbook` to the next, `readXlsx` and `writeXlsx`, and `GridView`, which puts the cells into any element.

## Demo

`npm run demo` in `angular/` serves a page with the text editor and the spreadsheet: http://localhost:4200.
