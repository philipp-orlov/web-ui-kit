// Copyright (c) 2026 Philipp Orlov

// The document a word processor edits, as plain immutable data: every edit makes a new document that shares the parts it
// did not touch. It can be kept as JSON. Lengths are in points (1/72 inch), colors are '#rrggbb'.

export type Align = 'left' | 'center' | 'right' | 'justify';

/** How characters look. A missing key means "as the paragraph's style says". */
export interface TextStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  script?: 'sub' | 'super';
  caps?: 'all' | 'small';
  color?: string;
  highlight?: string;
  font?: string;
  size?: number;
  /** Where a click leads: an http(s), mailto or tel address. */
  link?: string;
}

/** Text of one style. '\n' is a line break inside the paragraph, '\t' a tab. */
export interface TextRun {
  text: string;
  style?: TextStyle;
}

/** A picture in the line of text; it counts as one character. */
export interface ImageRun {
  /** A data URL: PNG, JPEG, GIF or BMP, the kinds Word shows everywhere. */
  image: string;
  width: number;
  height: number;
  alt?: string;
}

export type Inline = TextRun | ImageRun;

export interface ParagraphFormat {
  align?: Align;
  indentLeft?: number;
  indentRight?: number;
  /** The first line relative to the others; negative for a hanging indent. */
  indentFirst?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  /** A multiple of single spacing. */
  lineHeight?: number;
  shading?: string;
  /** A line under the paragraph; an empty paragraph with one is a horizontal rule. */
  borderBottom?: boolean;
  /** No space between neighbors of the same style (the items of a list). */
  contextualSpacing?: boolean;
}

export interface Paragraph {
  type: 'paragraph';
  /** A key of WordDocument.styles. */
  style: string;
  format?: ParagraphFormat;
  /** `id` is a key of WordDocument.lists: paragraphs with one id are counted together. */
  list?: { id: string; level: number };
  pageBreakBefore?: boolean;
  content: Inline[];
}

export interface TableCell {
  blocks: Paragraph[];
  colSpan?: number;
  rowSpan?: number;
  shading?: string;
}

export interface TableRow {
  /** The cells that start in this row; one covered by a cell above is not listed. */
  cells: TableCell[];
  /** A heading row, repeated on every page the table runs over. */
  header?: boolean;
  /** The least height; the text makes the row higher when it needs more. */
  height?: number;
}

export interface Table {
  type: 'table';
  /** The width of each column. */
  columns: number[];
  rows: TableRow[];
  /** The color of the lines around the cells; no lines without it. */
  border?: string;
}

export type Block = Paragraph | Table;

/** A named paragraph style, complete in itself: it is based on no other. */
export interface ParagraphStyle {
  name: string;
  text: TextStyle;
  format: ParagraphFormat;
  /** The heading level, 1 to 9. */
  outline?: number;
  /** The style of the paragraph that Enter starts after this one. */
  next?: string;
}

export type NumberFormat = 'bullet' | 'decimal' | 'lowerLetter' | 'upperLetter' | 'lowerRoman' | 'upperRoman' | 'none';

export interface ListLevel {
  format: NumberFormat;
  /** The bullet, or the number with %1 to %9 standing for the counts of the levels: '%1.' or '%1.%2'. */
  text: string;
  start?: number;
  /** Where the text begins, and how far the marker hangs to the left of it. */
  indent: number;
  hanging: number;
}

export interface PageSetup {
  width: number;
  height: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
}

/** The text at the top or the bottom of every page; {page} and {pages} stand for the numbers, tabs separate left, center and right. */
export interface Banner {
  text: string;
  align?: Align;
}

export interface WordDocument {
  blocks: Block[];
  styles: Record<string, ParagraphStyle>;
  lists: Record<string, ListLevel[]>;
  page: PageSetup;
  header?: Banner;
  footer?: Banner;
  title?: string;
}

const BODY: TextStyle = { font: 'Calibri', size: 11 };
const HEAD: TextStyle = { font: 'Calibri Light', color: '#2f5496' };
const SPACED: ParagraphFormat = { spaceAfter: 8, lineHeight: 1.08 };

const heading = (outline: number, size: number, text: TextStyle, spaceBefore: number): ParagraphStyle => ({
  name: `heading ${outline}`,
  text: { ...HEAD, size, ...text },
  format: { spaceBefore, lineHeight: 1.08 },
  outline,
  next: 'Normal',
});

/** The styles every document has; one read from a file keeps its own versions of them. */
export const DEFAULT_STYLES: Readonly<Record<string, ParagraphStyle>> = {
  Normal: { name: 'Normal', text: BODY, format: SPACED },
  Title: { name: 'Title', text: { font: 'Calibri Light', size: 28 }, format: { spaceAfter: 4 }, next: 'Normal' },
  Subtitle: { name: 'Subtitle', text: { ...BODY, size: 13, color: '#5a5a5a' }, format: SPACED, next: 'Normal' },
  Heading1: heading(1, 16, {}, 12),
  Heading2: heading(2, 13, {}, 8),
  Heading3: heading(3, 12, { color: '#1f3763' }, 8),
  Heading4: heading(4, 11, { italic: true }, 6),
  Quote: {
    name: 'Quote',
    text: { ...BODY, italic: true, color: '#404040' },
    format: { ...SPACED, align: 'center', spaceBefore: 10, indentLeft: 43, indentRight: 43 },
    next: 'Normal',
  },
  Code: { name: 'Code', text: { font: 'Courier New', size: 10 }, format: { shading: '#f2f2f2', contextualSpacing: true, spaceAfter: 8 } },
  ListParagraph: { name: 'List Paragraph', text: BODY, format: { ...SPACED, indentLeft: 36, contextualSpacing: true } },
};

/** Paper sizes, portrait. */
export const PAPER = {
  Letter: { width: 612, height: 792 },
  Legal: { width: 612, height: 1008 },
  A3: { width: 841.9, height: 1190.55 },
  A4: { width: 595.3, height: 841.9 },
  A5: { width: 419.55, height: 595.3 },
} as const;

export function text(value: string, style?: TextStyle): TextRun {
  return style ? { text: value, style } : { text: value };
}

/** A paragraph from text or runs, for building documents in code. */
export function paragraph(content: string | Inline[] = [], style = 'Normal', rest: Partial<Omit<Paragraph, 'type' | 'content' | 'style'>> = {}): Paragraph {
  return { type: 'paragraph', style, ...rest, content: typeof content === 'string' ? (content ? [text(content)] : []) : content };
}

export function createDocument(blocks: Block[] = [], rest: Partial<Omit<WordDocument, 'blocks'>> = {}): WordDocument {
  return {
    lists: {},
    page: { ...PAPER.Letter, marginTop: 72, marginRight: 72, marginBottom: 72, marginLeft: 72 },
    ...rest,
    styles: { ...DEFAULT_STYLES, ...rest.styles },
    blocks: normalizeBlocks(blocks),
  };
}

/** The caret needs a paragraph after every table, and Word joins two tables that touch. */
export function normalizeBlocks(blocks: Block[]): Block[] {
  if (blocks.length > 0 && blocks.every((b, i) => b.type !== 'table' || blocks[i + 1]?.type === 'paragraph')) return blocks;
  const out: Block[] = [];
  blocks.forEach((b, i) => {
    out.push(b);
    if (b.type === 'table' && blocks[i + 1]?.type !== 'paragraph') out.push(paragraph());
  });
  return out.length > 0 ? out : [paragraph()];
}

export const isImage = (run: Inline): run is ImageRun => 'image' in run;

export const styleOf = (doc: WordDocument, p: Paragraph): ParagraphStyle => doc.styles[p.style] ?? doc.styles['Normal'] ?? DEFAULT_STYLES['Normal'];

/** What a paragraph looks like in the end: its style, the indents of its list level, then its own format. */
export function effectiveFormat(doc: WordDocument, p: Paragraph): ParagraphFormat {
  const level = p.list && doc.lists[p.list.id]?.[p.list.level];
  return { ...styleOf(doc, p).format, ...(level && { indentLeft: level.indent, indentFirst: -level.hanging }), ...p.format };
}

/** Width of the text area. */
export const contentWidth = (page: PageSetup): number => page.width - page.marginLeft - page.marginRight;

const LINK = /^(https?:|mailto:|tel:)/i;

/** An address that is safe to follow, or null: a javascript: address from a pasted page or a file must not become a link. */
export function safeLink(address: string): string | null {
  const url = address.trim();
  if (LINK.test(url)) return url;
  if (/^[^\s@:/]+@[^\s@/]+\.[^\s@/]+$/.test(url)) return `mailto:${url}`;
  return /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(url) ? `https://${url}` : null;
}
