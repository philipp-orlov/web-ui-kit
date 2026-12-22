// Copyright (c) 2026 Philipp Orlov

// Copied text as HTML that other programs understand, and pasted HTML (a web page, Word, Google Docs) as blocks.

import { cssText, paragraphCss, textCss } from './css';
import { compact, inlineLength, plainText, textRun, tidy } from './inline';
import { LIST_PRESETS, ListPreset, presetOf } from './lists';
import { Block, Inline, ListLevel, Paragraph, Table, TableCell, TextStyle, WordDocument, isImage, paragraph, safeLink, styleOf } from './model';
import { Fragment } from './commands';
import { fromGrid, tableGrid } from './table';

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inlineHtml(doc: WordDocument, p: Paragraph): string {
  const base = styleOf(doc, p).text;
  return p.content
    .map(run => {
      if (isImage(run)) return `<img src="${escapeHtml(run.image)}" alt="${escapeHtml(run.alt ?? '')}" width="${Math.round(run.width / 0.75)}" height="${Math.round(run.height / 0.75)}">`;
      const css = cssText({ ...textCss(base, run.style ?? {}), 'white-space': 'pre-wrap' });
      const html = `<span style="${escapeHtml(css)}">${escapeHtml(run.text).replace(/\n/g, '<br>')}</span>`;
      return run.style?.link ? `<a href="${escapeHtml(run.style.link)}">${html}</a>` : html;
    })
    .join('');
}

const LIST_TYPE: Record<string, string> = { lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' };

function blocksHtml(doc: WordDocument, lists: Record<string, ListLevel[]>, blocks: readonly Block[]): string {
  const open: { id: string; tag: string }[] = [];
  let html = '';
  const close = (depth: number): void => {
    while (open.length > depth) html += `</li></${open.pop()!.tag}>`;
  };
  for (const block of blocks) {
    const list = block.type === 'paragraph' ? block.list : undefined;
    if (block.type === 'table') {
      close(0);
      const rows = block.rows.map(row => `<tr>${row.cells.map(cell => cellHtml(doc, lists, block, cell)).join('')}</tr>`);
      html += `<table style="border-collapse: collapse"${block.border ? ` data-border="${escapeHtml(block.border)}"` : ''}><colgroup>${block.columns.map(w => `<col style="width: ${w}pt">`).join('')}</colgroup>${rows.join('')}</table>`;
    } else if (list && lists[list.id]) {
      close(list.level + 1);
      if (open.length > 0 && open[open.length - 1].id !== list.id) close(open.length - 1);
      if (open.length === list.level + 1) html += '</li><li>';
      while (open.length < list.level + 1) {
        const { format } = lists[list.id][open.length];
        const tag = format === 'bullet' ? 'ul' : 'ol';
        open.push({ id: list.id, tag });
        const preset = presetOf(lists[list.id]);
        html += `<${tag}${preset && open.length === 1 ? ` data-word-list="${preset}"` : ''}${LIST_TYPE[format] ? ` type="${LIST_TYPE[format]}"` : ''}><li>`;
      }
      html += inlineHtml(doc, block);
    } else {
      close(0);
      const { outline, text } = styleOf(doc, block);
      const tag = outline ? `h${Math.min(outline, 6)}` : 'p';
      const css = cssText({ ...textCss(text), ...paragraphCss({ ...styleOf(doc, block).format, ...block.format }) });
      html += `<${tag} data-word-style="${escapeHtml(block.style)}" style="${escapeHtml(css)}">${inlineHtml(doc, block) || '<br>'}</${tag}>`;
    }
  }
  close(0);
  return html;
}

function cellHtml(doc: WordDocument, lists: Record<string, ListLevel[]>, table: Table, cell: TableCell): string {
  const css = [table.border && `border: 1px solid ${table.border}`, cell.shading && `background-color: ${cell.shading}`, 'padding: 0 5.4pt'].filter(Boolean).join('; ');
  return `<td${cell.colSpan ? ` colspan="${cell.colSpan}"` : ''}${cell.rowSpan ? ` rowspan="${cell.rowSpan}"` : ''} style="${escapeHtml(css)}">${blocksHtml(doc, lists, cell.blocks)}</td>`;
}

/** Part of one paragraph is copied as text only, so that it takes on the paragraph it is pasted into. */
export function toHtml(doc: WordDocument, { blocks, lists }: Fragment): string {
  const [first] = blocks;
  if (blocks.length === 1 && first.type === 'paragraph') return inlineHtml(doc, first);
  return blocksHtml(doc, lists, blocks);
}

export function toPlainText({ blocks }: Fragment): string {
  const line = (p: Paragraph): string => plainText(p.content.filter(r => !isImage(r)));
  return blocks
    .map(b => (b.type === 'paragraph' ? line(b) : b.rows.map(row => row.cells.map(cell => cell.blocks.map(line).join(' ')).join('\t')).join('\n')))
    .join('\n');
}

export function fromPlainText(value: string): Fragment {
  return { blocks: value.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => paragraph(line)), lists: {} };
}

/** '#rrggbb' of a CSS color as the browser writes it; undefined for a transparent one and for names. */
export function hexColor(css: string): string | undefined {
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(css.trim());
  if (hex) return `#${hex[1].length === 3 ? [...hex[1]].map(c => c + c).join('') : hex[1]}`.toLowerCase();
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(css.trim());
  if (!rgb || rgb[4] === '0') return undefined;
  return `#${rgb.slice(1, 4).map(n => Number(n).toString(16).padStart(2, '0')).join('')}`;
}

/** The kinds of picture a Word file can hold. */
export const PICTURE_URL = /^data:image\/(png|jpeg|gif|bmp);base64,[a-z0-9+/=\s]+$/i;

const TAG_STYLE: Record<string, TextStyle> = {
  B: { bold: true }, STRONG: { bold: true }, I: { italic: true }, EM: { italic: true }, U: { underline: true }, INS: { underline: true },
  S: { strike: true }, STRIKE: { strike: true }, DEL: { strike: true }, SUB: { script: 'sub' }, SUP: { script: 'super' }, MARK: { highlight: '#ffff00' },
  CODE: { font: 'Courier New' }, KBD: { font: 'Courier New' },
};
const BLOCK_STYLE: Record<string, string> = { H1: 'Heading1', H2: 'Heading2', H3: 'Heading3', H4: 'Heading4', H5: 'Heading4', H6: 'Heading4', BLOCKQUOTE: 'Quote', PRE: 'Code' };
const BLOCKS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'DL', 'DT', 'DD', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'FIGURE', 'FIGCAPTION', 'ADDRESS', 'FORM', 'BODY', ...Object.keys(BLOCK_STYLE)]);
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'TEMPLATE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'SVG', 'SELECT', 'TEXTAREA', 'BUTTON']);

function points(css: string): number | undefined {
  const m = /^([\d.]+)(px|pt)$/.exec(css);
  return m ? Math.round(+m[1] * (m[2] === 'px' ? 0.75 : 1) * 2) / 2 : undefined;
}

function cssStyle(element: HTMLElement): TextStyle {
  const s = element.style;
  const line = s.textDecorationLine || s.textDecoration;
  const weight = s.fontWeight;
  return (
    compact<TextStyle>({
      bold: weight ? weight === 'bold' || weight === 'bolder' || +weight >= 600 : undefined,
      italic: s.fontStyle ? s.fontStyle === 'italic' || s.fontStyle === 'oblique' : undefined,
      underline: line ? line.includes('underline') : undefined,
      strike: line ? line.includes('line-through') : undefined,
      script: s.verticalAlign === 'sub' || s.verticalAlign === 'super' ? s.verticalAlign : undefined,
      color: hexColor(s.color),
      highlight: hexColor(s.backgroundColor),
      font: s.fontFamily.split(',')[0].replace(/["']/g, '').trim() || undefined,
      size: points(s.fontSize),
    }) ?? {}
  );
}

interface Place {
  text: TextStyle;
  style: string;
  pre: boolean;
  align?: Paragraph['format'];
  list?: { id: string; level: number };
  /** In a cell, where no table goes. */
  cell: boolean;
}

/** `width` is that of the text area, which a pasted table fills. */
export function fromHtml(html: string, width: number): Fragment {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  const lists: Record<string, ListLevel[]> = {};
  let out: Block[] = [];
  let current: Paragraph | null = null;

  const finish = (): void => {
    if (!current) return;
    const content = tidy(current.content);
    const last = content[content.length - 1];
    // the space or line break before the end of a block does not show in a browser
    if (last && !isImage(last) && current.style !== 'Code') content[content.length - 1] = textRun(last.text.replace(/(\n| +)$/, ''), last.style);
    current.content = tidy(content);
    out.push(current);
    current = null;
  };
  const add = (run: Inline, at: Place): void => {
    current ??= paragraph([], at.style, { ...(at.align && { format: at.align }), ...(at.list && { list: at.list }) });
    // "not bold" matters only inside something bold, and that is settled by now
    current.content.push(isImage(run) ? run : textRun(run.text, Object.fromEntries(Object.entries(run.style ?? {}).filter(([, v]) => v !== false))));
  };
  const newList = (preset: ListPreset): string => {
    const id = String(Object.keys(lists).length + 1);
    lists[id] = LIST_PRESETS[preset];
    return id;
  };

  const readTable = (element: HTMLTableElement, at: Place): void => {
    const outer = out;
    const rows = [...element.rows].map(row => ({
      cells: [...row.cells].map((td): TableCell => {
        out = [];
        walk(td, { ...at, cell: true, list: undefined, text: td.tagName === 'TH' ? { ...at.text, bold: true } : at.text });
        finish();
        const shading = hexColor(td.style.backgroundColor || td.getAttribute('bgcolor') || '');
        return {
          blocks: out.length > 0 ? (out as Paragraph[]) : [paragraph()],
          colSpan: td.colSpan, rowSpan: Math.min(td.rowSpan || 1, element.rows.length), ...(shading && { shading }),
        };
      }),
    }));
    out = outer;
    // rows may differ in length: the widest one counts
    const taken: number[] = [];
    rows.forEach((row, r) => row.cells.forEach(cell => { for (let i = 0; i < cell.rowSpan!; i++) taken[r + i] = (taken[r + i] ?? 0) + cell.colSpan!; }));
    const count = Math.min(Math.max(...taken, 0), 63); // Word's limit
    if (count === 0) return;
    const given = [...element.querySelectorAll(':scope > colgroup > col')].map(col => /^([\d.]+)pt$/.exec((col as HTMLElement).style.width)?.[1]);
    const columns = Array.from({ length: count }, (_, i) => (given.length === count && +(given[i] ?? 0)) || width / count);
    const table: Table = { type: 'table', columns, rows, border: element.dataset['border'] ? hexColor(element.dataset['border']) : '#808080' };
    out.push(fromGrid(table, tableGrid(table).matrix));
  };

  const walk = (node: Node, at: Place): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      let value = (node as Text).data.replace(/\u{a0}/gu, ' ');
      if (!at.pre) {
        value = value.replace(/[ \t\r\n]+/g, ' ');
        const before = current ? plainText(current.content) : '';
        if (!before || /[ \n]$/.test(before)) value = value.replace(/^ /, '');
      }
      if (value) add(textRun(value, at.text), at);
      return;
    }
    if (!(node instanceof HTMLElement)) {
      return;
    }
    const tag = node.tagName;
    const office = node.getAttribute('style') ?? '';
    // Word marks the bullet it copies as text with mso-list: Ignore
    if (SKIPPED.has(tag) || /mso-list:\s*ignore/i.test(office) || node.style.display === 'none') return;
    if (tag === 'BR') return add(textRun('\n', at.text), at);
    if (tag === 'IMG') {
      const { src } = node as HTMLImageElement;
      const w = +(node.getAttribute('width') ?? 0) || parseFloat(node.style.width) || 200;
      const h = +(node.getAttribute('height') ?? 0) || parseFloat(node.style.height) || 150;
      if (PICTURE_URL.test(src)) add({ image: src, width: w * 0.75, height: h * 0.75, ...(node.getAttribute('alt') && { alt: node.getAttribute('alt')! }) }, at);
      return;
    }
    if (tag === 'HR') {
      finish();
      out.push(paragraph([], 'Normal', { format: { borderBottom: true } }));
      return;
    }
    if (tag === 'TABLE') {
      finish();
      if (!at.cell) return readTable(node as HTMLTableElement, at);
    }
    const link = tag === 'A' ? safeLink(node.getAttribute('href') ?? '') : null;
    const block = BLOCKS.has(tag) || ['TABLE', 'TR', 'TD', 'TH'].includes(tag);
    const css = cssStyle(node);
    const style = node.dataset['wordStyle'] ?? BLOCK_STYLE[tag] ?? at.style;
    const inner: Place = {
      ...at,
      style,
      pre: node.style.whiteSpace ? node.style.whiteSpace.startsWith('pre') || node.style.whiteSpace === 'break-spaces' : at.pre || tag === 'PRE',
      // our own blocks carry the look of their style as CSS; it is not the text's own
      text: node.dataset['wordStyle'] || (tag === 'PRE' && !css.font) ? at.text : { ...at.text, ...TAG_STYLE[tag], ...(block ? { ...css, highlight: at.text.highlight } : css), ...(link && { link }) },
    };
    if (link) {
      // the usual look of a link comes with it
      delete inner.text.underline;
      if (inner.text.color === '#0563c1' || inner.text.color === '#0000ee') delete inner.text.color;
    }
    if (!block) {
      if (at.text.link && css.underline) delete inner.text.underline;
      node.childNodes.forEach(child => walk(child, inner));
      return;
    }
    finish();
    const align = node.style.textAlign || node.getAttribute('align') || '';
    if (['left', 'center', 'right', 'justify'].includes(align) && !(align === 'left' && !at.align)) inner.align = { align: align as 'left' };
    if (node.dataset['wordStyle'] && node.style.borderBottomStyle === 'solid') inner.align = { ...inner.align, borderBottom: true };
    const office_ = /mso-list:\s*l(\d+)\s+level(\d)/i.exec(office);
    if (office_) {
      const marker = [...node.querySelectorAll<HTMLElement>('[style*="mso-list"]')].map(e => e.textContent ?? '').join('');
      const id = `mso${office_[1]}`;
      lists[id] ??= LIST_PRESETS[/[0-9a-z][.)]/i.test(marker) ? 'number' : 'bullet'];
      inner.list = { id, level: +office_[2] - 1 };
      inner.style = 'ListParagraph';
    } else if (tag === 'UL' || tag === 'OL') {
      const type = node.getAttribute('type') ?? '';
      const own = node.dataset['wordList'] ?? '';
      const preset = Object.hasOwn(LIST_PRESETS, own) ? (own as ListPreset) : tag === 'UL' ? 'bullet' : ({ A: 'letter', I: 'roman' } as Record<string, ListPreset>)[type] ?? 'number';
      inner.list = at.list ? { id: at.list.id, level: Math.min(at.list.level + 1, 8) } : { id: newList(preset), level: 0 };
      inner.style = 'ListParagraph';
      node.childNodes.forEach(child => walk(child, inner));
      finish();
      return;
    }
    const empty = out.length;
    node.childNodes.forEach(child => walk(child, inner));
    // <p><br></p> is an empty paragraph; a <div> with nothing in it is not there
    if (!current && out.length === empty && (tag === 'P' || node.dataset['wordStyle'])) add(textRun(''), inner);
    finish();
  };
  walk(body, { text: {}, style: 'Normal', pre: false, cell: false });
  finish();
  return { blocks: out.map(b => (b.type === 'paragraph' && inlineLength(b.content) === 0 ? { ...b, content: [] } : b)), lists };
}
