// Copyright (c) 2026 Philipp Orlov

// How the document's styles read in CSS, for the editor, the printed page and copied HTML.

import { ParagraphFormat, TextStyle } from './model';

type Css = Record<string, string>;

/** Quoted, with fonts of the same proportions for a computer that lacks the document's. */
export function cssFont(font: string): string {
  const quoted = `"${font.replace(/["\\\n]/g, '')}"`;
  if (/courier|consolas|mono|menlo/i.test(font)) return `${quoted}, "Liberation Mono", monospace`;
  if (/cambria|times|georgia|garamond|serif|roman|palatino|bookman/i.test(font) && !/sans/i.test(font)) return `${quoted}, Caladea, "Liberation Serif", serif`;
  return `${quoted}, Carlito, "Liberation Sans", Arial, sans-serif`;
}

/** The look of characters. `own` is what a run adds to `base`, its paragraph's style; without `own`, the paragraph's own look. */
export function textCss(base: TextStyle, own?: TextStyle): Css {
  const style = { ...base, ...own };
  const say = own ?? base;
  const css: Css = {};
  if (say.font) css['font-family'] = cssFont(say.font);
  if (say.size && !style.script) css['font-size'] = `${say.size}pt`;
  if (say.color) css['color'] = say.color;
  if (say.bold !== undefined) css['font-weight'] = say.bold ? 'bold' : 'normal';
  if (say.italic !== undefined) css['font-style'] = say.italic ? 'italic' : 'normal';
  if (say.caps) css[say.caps === 'all' ? 'text-transform' : 'font-variant-caps'] = say.caps === 'all' ? 'uppercase' : 'small-caps';
  if (!own) return css;
  // a child cannot undo these, so the paragraph leaves them to its runs
  if (style.highlight) css['background-color'] = style.highlight;
  const lines = [(style.underline || style.link) && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ');
  if (lines) css['text-decoration'] = lines;
  if (style.script) {
    css['vertical-align'] = style.script;
    css['font-size'] = `${(style.size ?? 11) * 0.65}pt`;
    css['line-height'] = '0';
  }
  return css;
}

/** Word's single spacing is the font's own line height, which is about 1.2 times its size. */
const SINGLE = 1.2;

/** Everything but the space above, which depends on the paragraph before. */
export function paragraphCss(format: ParagraphFormat): Css {
  const css: Css = { 'line-height': String(Math.round((format.lineHeight ?? 1) * SINGLE * 1000) / 1000) };
  if (format.align) css['text-align'] = format.align;
  if (format.indentLeft) css['margin-left'] = `${format.indentLeft}pt`;
  if (format.indentRight) css['margin-right'] = `${format.indentRight}pt`;
  if (format.indentFirst) css['text-indent'] = `${format.indentFirst}pt`;
  if (format.shading) css['background-color'] = format.shading;
  if (format.borderBottom) css['border-bottom'] = '1px solid #808080';
  return css;
}

export const cssText = (css: Css): string => Object.entries(css).map(([k, v]) => `${k}: ${v}`).join('; ');

/** The rules the rendered document needs besides its inline styles. */
export const CONTENT_CSS = `
.ui-word-content { color: #000; line-height: 1.2; white-space: pre-wrap; overflow-wrap: break-word; tab-size: 36pt; }
.ui-word-content [data-p] { margin: 0; font-weight: normal; min-height: 1em; }
.ui-word-content [data-marker]::before { content: attr(data-marker); display: inline-block; min-width: var(--hang); text-indent: 0; white-space: pre; }
.ui-word-content a { color: #0563c1; }
.ui-word-content img { vertical-align: bottom; max-width: none; }
.ui-word-content table { border-collapse: collapse; table-layout: fixed; }
.ui-word-content td { vertical-align: top; padding: 0 5.4pt; }
`;
