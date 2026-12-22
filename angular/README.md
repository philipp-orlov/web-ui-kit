# @web-ui-kit/angular

Angular 22 / Material 3 components over [@web-ui-kit/core](../core). Standalone, signal-based, OnPush and
zoneless-safe. Colours, type and shapes come from the Material 3 tokens (`--mat-sys-*`), so they follow the app's
theme. Each entry point re-exports the core types it uses, so an app needs one import per component.

| Entry point | Components |
| --- | --- |
| `@web-ui-kit/angular/data-grid` | `ui-data-grid` (grouping, multi-sort, filters, paging, virtual scrolling, resize, reorder, column menu), `gridCell` and `gridGroupHeader` templates. See [lib/data-grid/README.md](lib/data-grid/README.md). |
| `@web-ui-kit/angular/split-layout` | `ui-split`, `ui-split-pane` (VS Code-style panes, maximise). See [lib/split-layout/README.md](lib/split-layout/README.md). |
| `@web-ui-kit/angular/charts` | `ui-sparkline-chart` (theme-aware, redraws on resize, gaps for missing values). |
| `@web-ui-kit/angular/forms` | `ui-select`, `ui-combo`, `ui-date`, `ui-text`, `ui-json-editor`, the `uiAutofocus` directive. |
| `@web-ui-kit/angular/theme` | `ThemeService`, `THEME_STORAGE_KEY`, `ui-theme-toggle`. |
| `@web-ui-kit/angular/dialogs` | `ui-confirm-dialog` (`ConfirmDialogComponent`, opened with `MatDialog`). |
| `@web-ui-kit/angular/hex-dump` | `ui-hex-dump`. |
| `@web-ui-kit/angular/upload` | `ui-upload`: choose or drop files, check them, send them a few at a time, a progress bar for each, the server's answer in words. See [lib/upload/README.md](lib/upload/README.md). |
| `@web-ui-kit/angular/text-editor` | `ui-text-editor`: a word processor, with a panel or a ribbon of controls, that reads and writes `.docx` files. See [lib/text-editor/README.md](lib/text-editor/README.md). |
| `@web-ui-kit/angular/spreadsheet` | `ui-spreadsheet`: a spreadsheet, with a panel or a ribbon of controls, that reads and writes `.xlsx` files. See [lib/spreadsheet/README.md](lib/spreadsheet/README.md). |
| `@web-ui-kit/angular/presentation` | `ui-presentation`: slides with a full-screen show, with a panel or a ribbon of controls, that reads and writes `.pptx` files. See [lib/presentation/README.md](lib/presentation/README.md). |
| `@web-ui-kit/angular/editor-controls` | The controls that these three share: `ui-editor-colors`, `ui-editor-number`, `ui-editor-fields-dialog`. |
| `@web-ui-kit/angular/dewarp-viewer` | `ui-dewarp-viewer` (`DewarpViewer`), `DEWARP_RENDERER_FACTORY`. |
| `@web-ui-kit/angular/utils` | `binarySize` pipe. |
| `@web-ui-kit/angular/styles/theme` (Sass) | `ui.theme(...)` and `ui.globals` mixins. |

```sh
npm install
npx playwright install chromium   # once
npm test        # the specs in headless Chromium (vitest browser mode)
npm run build   # builds core, then ng-packagr into dist/
npm run check   # core specs, core build, Angular specs, Angular build
npm run demo    # the demo page of the text editor, the spreadsheet and the presentation (demo/), on http://localhost:4200
npm run demo:build    # the same page as files to deploy, in demo/dist/browser/
npm run demo:single   # the same page as one file, demo/dist/single/index.html, and that file gzipped
```

Peer dependencies: `@angular/core`, `@angular/common` ^22.1, `@angular/material` and `@angular/cdk` ^22.1 for
the Material components, `@web-ui-kit/core` ^0.1.
