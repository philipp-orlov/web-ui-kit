// Copyright (c) 2026 Philipp Orlov

// A spreadsheet without a framework: the workbook as immutable data (model), its formulas (formula, calc, functions) and
// number formats (numfmt), every edit as a function (commands), charts, Excel files (xlsx-read, xlsx-write), and the grid on the
// screen (grid-view, look). The Angular component `ui-spreadsheet` in @web-ui-kit/angular/spreadsheet puts a toolbar around it.
export * from './model';
export * from './calc';
export * from './functions';
export * from './formula';
export * from './numfmt';
export * from './commands';
export * from './charts';
export * from './xlsx-read';
export * from './xlsx-write';
export * from './grid-view';
