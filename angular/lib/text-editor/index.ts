// Copyright (c) 2026 Philipp Orlov

export { TextEditorComponent, type TextEditorControls, type WordFile } from './text-editor.component';
// What an application needs to make, read and write documents itself; the rest is in @web-ui-kit/core/word.
export type { Banner, Block, ImageRun, Inline, PageSetup, Paragraph, ParagraphFormat, ParagraphStyle, ReadResult, Table, TextRun, TextStyle, WordDocument } from '@web-ui-kit/core/word';
export { DOCX_MIME, LIST_PRESETS, createDocument, createTable, paragraph, readDocx, text, writeDocx } from '@web-ui-kit/core/word';
