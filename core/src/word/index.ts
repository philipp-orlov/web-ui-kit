// Copyright (c) 2026 Philipp Orlov

// A word processor without a framework: the document as immutable data (model), every edit as a function (commands, table,
// lists, find), Word files (docx-read, docx-write), and the pages on the screen (editor). The Angular component
// `ui-text-editor` in @web-ui-kit/angular/text-editor puts a toolbar around it.
export * from './model';
export * from './position';
export * from './lists';
export * from './table';
export * from './commands';
export * from './find';
export * from './docx-read';
export * from './docx-write';
export * from './html';
export * from './editor';
