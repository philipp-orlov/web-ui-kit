// Copyright (c) 2026 Philipp Orlov

export { SpreadsheetComponent, type SpreadsheetControls, type SpreadsheetFile } from './spreadsheet.component';
// What an application needs to make, read and write workbooks itself; the rest is in @web-ui-kit/core/sheet.
export type { Borders, Cell, CellStyle, Filter, Range, Scalar, Sheet, SheetChart, SheetChartKind, Workbook, XlsxReadResult } from '@web-ui-kit/core/sheet';
export { XLSX_MIME, calculatorOf, createSheet, createWorkbook, parseRange, readXlsx, writeXlsx } from '@web-ui-kit/core/sheet';
