# web-ui-kit

**The hard parts of a web application, ready to drop in.** A complete document editor. A real spreadsheet with formulas and
charts. Slides with a full-screen show. A data grid that scrolls 100,000 rows. All of it runs in the browser, on your page, in your theme.

- **Your data stays with you.** Documents, workbooks and slides are opened, edited and saved in the browser. No server, no account,
  no upload.
- **No third-party engine.** The core has no runtime dependencies: the editors, the formula engine, the chart drawing and the
  PDF writer are all in this repository. One optional extra: `hls.js`, only for live camera streams in the dewarp viewer.
- **One look.** Every component takes its colors, type and shapes from your Material 3 theme, light or dark.
- **Pay for what you use.** Each component has its own entry point, so an application bundles only what it imports.
- **Open source.** Apache 2.0.

## See it

```sh
cd core && npm install
cd ../angular && npm install && npm run demo      # http://localhost:4200
```

The demo holds the text editor, the spreadsheet and the presentation. `npm run demo:single` packs it into one `index.html` of
about 800 KB gzipped, which opens from a disk without a server.

## The three big ones

### Text editor: `ui-text-editor`

A word processor in one tag. It shows real pages and reads and writes `.docx` files.

```html
<ui-text-editor style="height: 100vh" [(document)]="document" />
```

- **Writing:** styles, headings, lists on nine levels, links, colors, line spacing, find and replace, undo and redo.
- **Tables with the mouse:** select, add, resize, move, merge and split, with a right-click menu.
- **Pages:** paper size, orientation, margins, headers, footers, page numbers, print or save as PDF.
- **Pictures:** insert, paste or drop them, then drag a corner to resize.

[Read more](angular/lib/text-editor/README.md)

### Spreadsheet: `ui-spreadsheet`

A workbook in one tag. It calculates as you type and reads and writes `.xlsx` files.

```html
<ui-spreadsheet style="height: 100vh" [(workbook)]="workbook" />
```

- **Formulas:** more than 140 functions, references across sheets, and help while you type. Click cells to put them in.
- **Charts:** column, bar, line, area, pie and donut. They follow the numbers and are saved as real charts.
- **Data:** sort, filter, number formats, frozen rows and columns, find and replace in all sheets.
- **Speed:** only the cells in view are drawn, so large sheets stay smooth.

[Read more](angular/lib/spreadsheet/README.md)

### Presentation: `ui-presentation`

Slides in one tag. It edits them, plays them over the whole screen, and reads and writes `.pptx` files.

```html
<ui-presentation style="height: 100vh" [(presentation)]="deck" />
```

- **Design:** six themes and six layouts. Change the theme, and every slide follows with its colors, fonts and charts.
- **On the slide:** text, shapes, connectors, pictures, tables and charts. Drag, size and turn them, with lines that show what is even.
- **Show:** full screen, with transitions, links and keys for the speaker. Notes stand under each slide.
- **From code:** build a presentation from your own data, and save it as a file.

[Read more](angular/lib/presentation/README.md)

### Two sets of controls

All three come with two familiar layouts, and the `controls` input chooses between them:

| Layout | What people see |
| --- | --- |
| Panel (the default) | A slim toolbar, and a panel beside the content that shows what fits the selection. |
| Ribbon | Tabs across the top, with the commands of each tab in a row. |

All three also have a read-only mode, zoom, and a `save` input that sends the finished file wherever you want it. Documents,
workbooks and slides are plain data, so you can build, store and compare them in code.

Each keeps the content that it supports. When it opens a file with anything else, it says what it leaves out before you
save. The full lists are in the three guides above.

## Everything else in the box

| Component | What it gives you |
| --- | --- |
| **Data grid** `ui-data-grid` | Grouping by drag and drop, sorting by several columns, filters, paging, selection, columns that resize and reorder. It draws only the rows in view. It works on rows in memory or page by page from a server. [Read more](angular/lib/data-grid/README.md) |
| **Split panes** `ui-split`, `ui-split-pane` | Resizable, nestable panes for mouse, touch and keyboard. One click makes a pane fill the space, and another brings the layout back. [Read more](angular/lib/split-layout/README.md) |
| **Upload** `ui-upload` | Choose or drop files, check them before they leave, and send them with a progress bar for each. The server's answer appears in words. [Read more](angular/lib/upload/README.md) |
| **Dewarp viewer** `ui-dewarp-viewer` | Turns a fisheye camera's round picture, live or recorded, into flat views: one that you pan, tilt and zoom, a panorama, or four at once. Drawn on the graphics card with WebGL 2. |
| **Sparkline chart** `ui-sparkline-chart` | Compact line charts for dashboards. They follow the theme and cost nothing while idle. |
| **Form fields** `ui-select`, `ui-combo`, `ui-date`, `ui-text`, `ui-json-editor` | Compact fields that match each other, with suggestions, a date picker, and JSON colored as you type. |
| **Hex dump** `ui-hex-dump` | Bytes and text side by side, with colored regions and a highlighted range. It draws only the rows in view. |
| **Theme switch** `ui-theme-toggle` | Light, dark or the system's setting, remembered in the browser. |
| **Confirm dialog** `ui-confirm-dialog` | A clear question with a clear answer. |

The core also works without any component. It writes PDF (with only the font characters used), SVG, XLSX, CSV and ZIP files, draws
report charts, and formats numbers, dates and sizes.

## How it is built

| Package | Folder | What it holds |
| --- | --- | --- |
| `@web-ui-kit/core` | [core/](core/) | All the logic, in plain TypeScript with no framework. |
| `@web-ui-kit/angular` | [angular/](angular/) | The components, for Angular 22 and Material 3: standalone, signal-based, zoneless-safe. |
| `@web-ui-kit/react` | [react/](react/) | Charts, controls, a data grid, split panes and the theme, for React 19. See [react/README.md](react/README.md). |

The rule that keeps the layers apart: **a file in `core/` imports no framework**. Logic that another framework would need too goes
into core, and the Angular and React components call it. The Angular components hold only what is Angular's: inputs, signals, templates, DOM
events and Material.

## Using it from an app

The apps take the built packages as `file:` dependencies:

```json
"@web-ui-kit/core": "file:../../web-ui-kit/core",
"@web-ui-kit/angular": "file:../../web-ui-kit/angular/dist"
```

and an `.npmrc` with `install-links=true`, so that npm **copies** the packages instead of linking them. A linked
package resolves `@angular/*` from its own folder, and two copies of Angular break the app. npm does not copy a
`file:` package again while its version stays the same, so after rebuilding the kit remove the old copy and install:
both apps have `npm run kit` for that (`rm -rf node_modules/@web-ui-kit && npm install`).

Import from an entry point, never from the package root, so an app bundles only what it uses:

```ts
import { DataGridComponent, GridColumn } from '@web-ui-kit/angular/data-grid';
import { buildPdf, tableToXlsx, toCsv } from '@web-ui-kit/core/export';
import { downloadBytes } from '@web-ui-kit/core/dom';
```

Global styles (Material theme following `html[data-theme]`, compact form-field panels):

```scss
@use '@angular/material' as mat;
@use '@web-ui-kit/angular/styles/theme' as ui;

html { @include ui.theme(mat.$azure-palette); }
@include ui.globals;
```

## Build and test

```sh
cd core && npm install && npm test && npm run build      # Node + jsdom specs, then dist/
cd ../react && npm install && npm test && npm run build     # jsdom specs, then dist/
cd ../angular && npm install && npm run check            # core again, the Angular specs in headless Chromium, ng-packagr
```

`angular`'s specs run in a real browser (Vitest browser mode with Playwright): the grid's drag, scroll and
resize specs need layout. `npx playwright install chromium` once, if it is not there.

## Who uses it

- `libsql/tools/sql/ui`: the sql tool's web UI (grid, split panes, forms, theme, hex dump, dialogs; the report engine's
  exporters and chart drawing).
- `gscope/frontend`: the dashboard's sparkline charts and size pipe.
- `vistrel/ui`: the web page of a training (`@web-ui-kit/react`: charts, data grid, split panes, controls).
- `dewarp-viewer-demo`: the demo page of `ui-dewarp-viewer` (`@web-ui-kit/angular/dewarp-viewer` over `@web-ui-kit/core/dewarp`).

## License

Apache 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). The test fonts in `core/testing/fonts` are Liberation Sans
under the SIL Open Font License ([OFL.txt](core/testing/fonts/OFL.txt)).
