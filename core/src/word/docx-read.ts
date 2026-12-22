// Copyright (c) 2026 Philipp Orlov

// A .docx file as a WordDocument. Styles, numbering and theme fonts are worked out into what the document looks like; what
// the model has no place for is named in `warnings`, because saving the document again loses it.

import { readZip } from '../export/zip';
import { HIGHLIGHTS } from './docx-write';
import { compact, inlineLength, plainText, tidy } from './inline';
import { Align, Banner, Block, DEFAULT_STYLES, Inline, ListLevel, NumberFormat, PageSetup, Paragraph, ParagraphFormat, ParagraphStyle, Table, TableCell, TableRow, TextStyle, WordDocument, contentWidth, createDocument, paragraph, safeLink } from './model';
import { fromGrid } from './table';

export interface ReadResult {
  document: WordDocument;
  /** One sentence for each kind of content that was left out or simplified. */
  warnings: string[];
}

// ---- XML by local name: the prefix is the writing program's choice ----

const children = (e: Element | undefined, name?: string): Element[] => (e ? [...e.children].filter(c => !name || c.localName === name) : []);
const child = (e: Element | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((at, name) => children(at, name)[0], e);
const descendants = (e: Element, name: string): Element[] => [...e.getElementsByTagNameNS('*', name)];

function attr(e: Element | undefined, name: string): string | undefined {
  if (!e) return undefined;
  for (const a of e.attributes) if (a.localName === name) return a.value;
  return undefined;
}

const val = (e: Element | undefined): string | undefined => attr(e, 'val');
const number = (value: string | undefined): number | undefined => (value === undefined || !Number.isFinite(parseFloat(value)) ? undefined : parseFloat(value));
const points = (twips: string | undefined): number | undefined => {
  const n = number(twips);
  return n === undefined ? undefined : n / 20;
};
/** <w:b/> is on, <w:b w:val="0"/> is off, and no element says nothing. */
const flag = (e: Element | undefined): boolean | undefined => (e ? !['0', 'false', 'off', 'none'].includes(val(e) ?? '1') : undefined);

function color(value: string | undefined): string | undefined {
  return value && /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : undefined;
}

function shade(e: Element | undefined): string | undefined {
  if (!e) return undefined;
  // a solid pattern shows its own color, the others mostly the fill
  return color(val(e) === 'solid' ? attr(e, 'color') : attr(e, 'fill'));
}

const ALIGN: Record<string, Align> = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' };
const FORMATS = new Set<string>(['bullet', 'decimal', 'lowerLetter', 'upperLetter', 'lowerRoman', 'upperRoman', 'none']);
/** Characters of the Symbol and Wingdings fonts, which other fonts lack, as the ones that look like them. */
const SYMBOLS: Record<string, string> = { b7: '•', a7: '▪', d8: '➢', fc: '✓', a8: '◻', '76': '❖', '6f': '□', fe: '☑', e0: '→', '71': '❑', '2d': '–' };

function symbols(value: string): string {
  return value.replace(/[\u{f000}-\u{f0ff}]/gu, c => SYMBOLS[(c.codePointAt(0)! - 0xf000).toString(16)] ?? '•');
}

/** Word's names of the built-in styles are English in every language, their ids are not. */
const BUILT_IN = new Map(Object.entries(DEFAULT_STYLES).map(([id, s]) => [s.name.toLowerCase(), id]));

interface StyleInfo {
  type: string;
  name: string;
  basedOn?: string;
  element: Element;
}

interface TableLook {
  border?: string;
  /** The shading and the text of the first row and of the banded rows. */
  parts: Record<string, { shading?: string; text?: TextStyle }>;
}

const WARNINGS = {
  tracked: 'Tracked changes were accepted.',
  comments: 'Comments were left out.',
  notes: 'Footnotes and endnotes were left out.',
  drawings: 'Text boxes, shapes, charts or embedded objects were left out.',
  pictures: 'Pictures in a format that browsers do not show were left out.',
  floating: 'Floating pictures were put in the line of text.',
  equations: 'Equations were turned into plain text.',
  fields: 'Fields, such as a table of contents or cross-references, were turned into plain text.',
  sections: 'Only the page size, margins, header and footer of the last section were kept.',
  columns: 'Text columns were joined into one.',
  nested: 'Tables inside tables were turned into text.',
  banner: 'Pictures, tables and formatting in the header or footer were left out.',
  hidden: 'Hidden text was left out.',
  controls: 'Form fields and content controls were turned into plain text.',
} as const;

class DocxReader {
  readonly warnings = new Set<keyof typeof WARNINGS>();
  private readonly styleInfo = new Map<string, StyleInfo>();
  private readonly styleIds = new Map<string, string>();
  private readonly styles: Record<string, ParagraphStyle> = {};
  private readonly lists: Record<string, ListLevel[]> = {};
  private readonly nums = new Map<string, string>();
  private readonly themeFonts: { major?: string; minor?: string } = {};
  private readonly tableLooks = new Map<string, TableLook>();
  private defaults: Element | undefined;
  private relations = new Map<string, { target: string; external: boolean; type: string }>();
  private folder = '';

  constructor(private readonly files: Map<string, Uint8Array>) {}

  read(): WordDocument {
    const start = [...this.readRelations('_rels/.rels').values()].find(r => r.type.endsWith('/officeDocument'))?.target ?? 'word/document.xml';
    const main = start.replace(/^\//, '');
    const root = this.xml(main);
    const body = root && child(root, 'body');
    if (!body) throw new Error('This file is a zip archive, but not a .docx document.');
    this.folder = main.slice(0, main.lastIndexOf('/') + 1);
    this.relations = this.readRelations(this.relsOf(main));
    this.readTheme();
    this.readStyles();
    this.readNumbering();

    const blocks = this.blocks(body);
    const sections = descendants(body, 'sectPr').filter(s => s.parentElement === body || s.parentElement?.localName === 'pPr');
    const section = sections[sections.length - 1];
    if (sections.length > 1) this.warnings.add('sections');
    if (sections.some(s => (number(attr(child(s, 'cols'), 'num')) ?? 1) > 1)) this.warnings.add('columns');
    const header = this.banner(section, 'header');
    const footer = this.banner(section, 'footer');
    const core = this.xml('docProps/core.xml');
    const title = core && descendants(core, 'title')[0]?.textContent?.trim();
    const page = this.page(section);
    for (const b of blocks) if (b.type === 'table') fitTable(b, contentWidth(page));
    return createDocument(blocks, { styles: this.styles, lists: this.lists, page, ...(header && { header }), ...(footer && { footer }), ...(title && { title }) });
  }

  // ---- parts ----

  private xml(name: string): Element | undefined {
    const data = this.files.get(name);
    if (!data) return undefined;
    const utf16 = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8';
    const dom = new DOMParser().parseFromString(new TextDecoder(utf16).decode(data), 'application/xml');
    if (dom.getElementsByTagName('parsererror').length > 0) throw new Error(`The file is damaged: ${name} cannot be read.`);
    return dom.documentElement;
  }

  private relsOf = (part: string): string => part.replace(/([^/]*)$/, '_rels/$1.rels');

  private readRelations(name: string): Map<string, { target: string; external: boolean; type: string }> {
    return new Map(children(this.xml(name)).map(r => [attr(r, 'Id') ?? '', { target: attr(r, 'Target') ?? '', external: attr(r, 'TargetMode') === 'External', type: attr(r, 'Type') ?? '' }]));
  }

  private path(target: string): string {
    if (target.startsWith('/')) return target.slice(1);
    const out: string[] = [];
    for (const step of (this.folder + target).split('/')) {
      if (step === '..') out.pop();
      else if (step !== '.') out.push(step);
    }
    return out.join('/');
  }

  private part(type: string): Element | undefined {
    const found = [...this.relations.values()].find(r => r.type.endsWith(`/${type}`));
    return found && this.xml(this.path(found.target));
  }

  private readTheme(): void {
    const theme = this.part('theme');
    const scheme = theme && descendants(theme, 'fontScheme')[0];
    this.themeFonts.major = attr(child(scheme, 'majorFont', 'latin'), 'typeface') || undefined;
    this.themeFonts.minor = attr(child(scheme, 'minorFont', 'latin'), 'typeface') || undefined;
  }

  private page(section: Element | undefined): PageSetup {
    const size = child(section, 'pgSz');
    const margins = child(section, 'pgMar');
    const margin = (side: string): number => Math.abs(points(attr(margins, side)) ?? 72);
    return {
      width: points(attr(size, 'w')) ?? 612, height: points(attr(size, 'h')) ?? 792,
      marginTop: margin('top'), marginRight: margin('right'), marginBottom: margin('bottom'), marginLeft: margin('left'),
    };
  }

  // ---- styles ----

  private readStyles(): void {
    const root = this.part('styles');
    this.defaults = child(root, 'docDefaults');
    for (const element of children(root, 'style')) {
      const id = attr(element, 'styleId') ?? '';
      const name = val(child(element, 'name')) ?? id;
      const type = attr(element, 'type') ?? 'paragraph';
      this.styleInfo.set(id, { type, name, basedOn: val(child(element, 'basedOn')), element });
      if (type === 'paragraph') this.styleIds.set(id, BUILT_IN.get(name.toLowerCase()) ?? id);
      if (type === 'paragraph' && flag(attrFlag(element, 'default'))) this.styleIds.set('', this.styleIds.get(id)!);
    }
    for (const [id, own] of this.styleIds) {
      if (!id) continue;
      const chain = this.chain(id);
      const format = Object.assign({}, this.format(child(this.defaults, 'pPrDefault', 'pPr')), ...chain.map(s => this.format(child(s.element, 'pPr')))) as ParagraphFormat;
      const text = Object.assign({ font: 'Times New Roman', size: 10 }, this.textStyle(child(this.defaults, 'rPrDefault', 'rPr')), ...chain.map(s => this.textStyle(child(s.element, 'rPr')))) as TextStyle;
      const outline = chain.map(s => number(val(child(s.element, 'pPr', 'outlineLvl')))).filter(n => n !== undefined).pop();
      const { name, element } = this.styleInfo.get(id)!;
      const next = this.styleIds.get(val(child(element, 'next')) ?? '-');
      this.styles[own] = { name, text: withoutFalse(text), format: withoutFalse(format), ...(outline !== undefined && outline < 9 && { outline: outline + 1 }), ...(next && next !== own && { next }) };
    }
  }

  /** A style and those it is based on, the most basic first. */
  private chain(id: string | undefined): StyleInfo[] {
    const out: StyleInfo[] = [];
    for (let at = id === undefined ? undefined : this.styleInfo.get(id); at && !out.includes(at); at = at.basedOn === undefined ? undefined : this.styleInfo.get(at.basedOn)) out.unshift(at);
    return out;
  }

  private font(e: Element | undefined): string | undefined {
    const theme = attr(e, 'asciiTheme') ?? attr(e, 'hAnsiTheme');
    return (theme && (theme.startsWith('major') ? this.themeFonts.major : this.themeFonts.minor)) || attr(e, 'ascii') || attr(e, 'hAnsi') || undefined;
  }

  private textStyle(e: Element | undefined): TextStyle {
    if (!e) return {};
    const caps = flag(child(e, 'caps')) ? 'all' : flag(child(e, 'smallCaps')) ? 'small' : undefined;
    const script = val(child(e, 'vertAlign'));
    const size = number(val(child(e, 'sz')));
    return (
      compact<TextStyle>({
        bold: flag(child(e, 'b')), italic: flag(child(e, 'i')), underline: flag(child(e, 'u')), strike: flag(child(e, 'strike')) ?? flag(child(e, 'dstrike')),
        script: script === 'subscript' ? 'sub' : script === 'superscript' ? 'super' : undefined,
        caps,
        color: color(val(child(e, 'color'))),
        highlight: HIGHLIGHTS[val(child(e, 'highlight')) ?? ''] ?? shade(child(e, 'shd')),
        font: this.font(child(e, 'rFonts')),
        size: size && size / 2,
      }) ?? {}
    );
  }

  private format(e: Element | undefined): ParagraphFormat {
    if (!e) return {};
    const spacing = child(e, 'spacing');
    const ind = child(e, 'ind');
    const line = number(attr(spacing, 'line'));
    const rule = attr(spacing, 'lineRule') ?? 'auto';
    const hanging = points(attr(ind, 'hanging'));
    const bottom = child(e, 'pBdr', 'bottom');
    return (
      compact<ParagraphFormat>({
        align: ALIGN[val(child(e, 'jc')) ?? ''],
        indentLeft: points(attr(ind, 'left') ?? attr(ind, 'start')),
        indentRight: points(attr(ind, 'right') ?? attr(ind, 'end')),
        indentFirst: hanging !== undefined ? -hanging : points(attr(ind, 'firstLine')),
        // 'auto' spacing is that of a web page: 14 points
        spaceBefore: flag(attrFlag(spacing, 'beforeAutospacing')) ? 14 : points(attr(spacing, 'before')),
        spaceAfter: flag(attrFlag(spacing, 'afterAutospacing')) ? 14 : points(attr(spacing, 'after')),
        // an exact height in points is read as if the text were 11 points high
        lineHeight: line === undefined ? undefined : rule === 'auto' ? Math.round(line / 2.4) / 100 : rule === 'exact' ? line / 20 / 13.2 : Math.max(line / 20 / 13.2, 1),
        shading: shade(child(e, 'shd')),
        borderBottom: bottom ? !['nil', 'none'].includes(val(bottom) ?? '') : undefined,
        contextualSpacing: flag(child(e, 'contextualSpacing')),
      }) ?? {}
    );
  }

  // ---- lists ----

  private readNumbering(): void {
    const root = this.part('numbering');
    const abstracts = new Map(children(root, 'abstractNum').map(a => [attr(a, 'abstractNumId') ?? '', a]));
    const level = (e: Element, start?: number): ListLevel => {
      const raw = val(child(e, 'numFmt')) ?? 'decimal';
      const format = (FORMATS.has(raw) ? raw : 'decimal') as NumberFormat;
      const text = val(child(e, 'lvlText')) ?? '';
      const courier = format === 'bullet' && text === 'o';
      const f = this.format(child(e, 'pPr'));
      const from = start ?? number(val(child(e, 'start'))) ?? 1;
      return { format, text: format === 'bullet' ? (courier ? '◦' : symbols(text) || '•') : text, ...(from !== 1 && { start: from }), indent: f.indentLeft ?? 0, hanging: -(f.indentFirst ?? 0) };
    };
    for (const num of children(root, 'num')) {
      const abstractId = val(child(num, 'abstractNumId')) ?? '';
      let abstract = abstracts.get(abstractId);
      const linked = val(child(abstract, 'numStyleLink'));
      if (linked) abstract = [...abstracts.values()].find(a => val(child(a, 'styleLink')) === linked) ?? abstract;
      if (!abstract) continue;
      const overrides = children(num, 'lvlOverride');
      // lists of one definition count on together, unless one starts anew
      const id = overrides.length > 0 ? `${abstractId}.${attr(num, 'numId')}` : abstractId;
      this.nums.set(attr(num, 'numId') ?? '', id);
      const levels: ListLevel[] = [];
      for (const e of children(abstract, 'lvl')) levels[number(attr(e, 'ilvl')) ?? 0] = level(e);
      for (const o of overrides) {
        const at = number(attr(o, 'ilvl')) ?? 0;
        const start = number(val(child(o, 'startOverride')));
        const own = child(o, 'lvl');
        if (own) levels[at] = level(own, start);
        else if (levels[at] && start !== undefined) levels[at] = { ...levels[at], start };
      }
      for (let i = 0; i < levels.length; i++) levels[i] ??= { format: 'none', text: '', indent: 0, hanging: 0 };
      if (levels.length > 0) this.lists[id] = levels;
    }
  }

  // ---- text ----

  private blocks(parent: Element): Block[] {
    const out: Block[] = [];
    for (const e of children(parent)) {
      switch (e.localName) {
        case 'p':
          out.push(...this.paragraph(e));
          break;
        case 'tbl':
          out.push(this.table(e));
          break;
        case 'sdt':
          this.warnings.add('controls');
          out.push(...this.blocks(child(e, 'sdtContent') ?? e));
          break;
        case 'ins':
        case 'moveTo':
        case 'customXml':
        case 'smartTag':
          out.push(...this.blocks(e));
          break;
        case 'altChunk':
          this.warnings.add('drawings');
          break;
      }
    }
    return out;
  }

  /** Several paragraphs, when page breaks stand inside it. */
  private paragraph(e: Element): Paragraph[] {
    const properties = child(e, 'pPr');
    const named = val(child(properties, 'pStyle'));
    const style = this.styleIds.get(named ?? '') ?? this.styleIds.get('') ?? 'Normal';
    const base = this.styles[style] ?? DEFAULT_STYLES[style] ?? DEFAULT_STYLES['Normal'];
    const pieces = this.inlines(e, base.text);
    const list = this.list(properties, named);
    const own = this.format(properties);
    const level = list && this.lists[list.id][list.level];
    const inherited: ParagraphFormat = { ...base.format, ...(level && { indentLeft: level.indent, indentFirst: -level.hanging }) };
    const format = compact(Object.fromEntries(Object.entries(own).filter(([k, v]) => (inherited[k as keyof ParagraphFormat] || undefined) !== (v || undefined))) as ParagraphFormat);
    const breakBefore = flag(child(properties, 'pageBreakBefore')) ?? this.chain(named).some(s => flag(child(s.element, 'pPr', 'pageBreakBefore')));
    const out = pieces.map((content, i): Paragraph => ({
      type: 'paragraph',
      style: this.styles[style] || DEFAULT_STYLES[style] ? style : 'Normal',
      ...(format && { format }),
      // a paragraph broken by a page break is still one item of its list
      ...(list && i === (inlineLength(pieces[0]) === 0 ? pieces.length - 1 : 0) && { list }),
      ...((breakBefore || i > 0) && { pageBreakBefore: true }),
      content,
    }));
    // a paragraph that is only a page break: the break belongs to what follows it
    return out.length > 1 && inlineLength(out[0].content) === 0 && !breakBefore ? out.slice(1) : out;
  }

  private list(properties: Element | undefined, style: string | undefined): Paragraph['list'] {
    const from = [...this.chain(style ?? this.defaultStyle()).map(s => child(s.element, 'pPr', 'numPr')), child(properties, 'numPr')];
    const id = from.map(n => val(child(n, 'numId'))).filter(v => v !== undefined).pop();
    const level = from.map(n => number(val(child(n, 'ilvl')))).filter(v => v !== undefined).pop() ?? 0;
    const list = id === undefined || id === '0' ? undefined : this.nums.get(id);
    return list !== undefined && this.lists[list]?.[level] ? { id: list, level } : undefined;
  }

  private defaultStyle(): string | undefined {
    return [...this.styleInfo].find(([, s]) => s.type === 'paragraph' && flag(attrFlag(s.element, 'default')))?.[0];
  }

  /** The content of a paragraph, in pieces between page breaks. */
  private inlines(paragraphElement: Element, base: TextStyle): Inline[][] {
    const pieces: Inline[][] = [[]];
    const add = (run: Inline): void => void pieces[pieces.length - 1].push(run);
    /** The fields that are open: Word writes begin, code, separate, result, end. */
    const fields: { code: string; result: boolean }[] = [];
    let fieldLink: string | null = null;

    const run = (e: Element, link: string | null): void => {
      const properties = child(e, 'rPr');
      if (flag(child(properties, 'vanish')) && !child(e, 'fldChar') && !child(e, 'instrText')) {
        this.warnings.add('hidden');
        return;
      }
      const named = val(child(properties, 'rStyle'));
      const address = link ?? fieldLink;
      const linkLook = address && this.styleInfo.get(named ?? '')?.name.toLowerCase() === 'hyperlink';
      const own: TextStyle = Object.assign({}, ...(linkLook ? [] : this.chain(named).map(s => this.textStyle(child(s.element, 'rPr')))), this.textStyle(properties));
      const style: TextStyle = {};
      for (const [k, v] of Object.entries(own)) if ((v || undefined) !== base[k as keyof TextStyle]) Object.assign(style, { [k]: v });
      if (address) style.link = address;
      const kept = compact(style);
      const text = (value: string): void => add(kept ? { text: value, style: kept } : { text: value });
      const visit = (part: Element): void => {
        const field = fields[fields.length - 1];
        if (part.localName === 'fldChar') {
          const type = attr(part, 'fldCharType');
          if (type === 'begin') fields.push({ code: '', result: false });
          else if (type === 'separate' && field) {
            field.result = true;
            const url = /^\s*HYPERLINK\s+"([^"]+)"/i.exec(field.code)?.[1];
            if (url) fieldLink = safeLink(url);
            else this.warnings.add('fields');
          } else if (type === 'end') {
            fields.pop();
            fieldLink = null;
          }
          return;
        }
        if (part.localName === 'instrText') {
          if (field) field.code += part.textContent ?? '';
          return;
        }
        if (field && !field.result) return;
        switch (part.localName) {
          case 't':
            // line ends in the file are not text
            return text((part.textContent ?? '').replace(/[\r\n]+/g, ' '));
          case 'tab':
          case 'ptab':
            return text('\t');
          case 'cr':
            return text('\n');
          case 'noBreakHyphen':
            return text('\u{2011}');
          case 'softHyphen':
            return text('\u{ad}');
          case 'sym':
            return text(symbols(String.fromCodePoint(0xf000 | (parseInt(attr(part, 'char') ?? '', 16) & 0xfff))));
          case 'br':
            if (attr(part, 'type') === 'page') pieces.push([]);
            else text('\n');
            return;
          case 'drawing':
          case 'pict':
          case 'object':
            return this.picture(part, add);
          case 'AlternateContent': {
            const choice = child(part, 'Choice');
            const chosen = choice && descendants(choice, 'blip').length > 0 ? choice : child(part, 'Fallback');
            if (chosen) children(chosen).forEach(visit);
            else this.warnings.add('drawings');
            return;
          }
          case 'footnoteReference':
          case 'endnoteReference':
            this.warnings.add('notes');
            return;
          case 'commentReference':
            this.warnings.add('comments');
        }
      };
      children(e).forEach(visit);
    };

    const walk = (parent: Element, link: string | null): void => {
      for (const e of children(parent)) {
        switch (e.localName) {
          case 'r':
            run(e, link);
            break;
          case 'hyperlink': {
            const target = this.relations.get(attr(e, 'id') ?? '')?.target;
            walk(e, target ? safeLink(target) : null);
            break;
          }
          case 'fldSimple':
            this.warnings.add('fields');
            walk(e, link);
            break;
          case 'del':
          case 'moveFrom':
            this.warnings.add('tracked');
            break;
          case 'ins':
          case 'moveTo':
            this.warnings.add('tracked');
            walk(e, link);
            break;
          case 'sdt':
            this.warnings.add('controls');
            walk(child(e, 'sdtContent') ?? e, link);
            break;
          case 'smartTag':
          case 'customXml':
          case 'dir':
          case 'bdo':
            walk(e, link);
            break;
          case 'oMath':
          case 'oMathPara':
            this.warnings.add('equations');
            add({ text: descendants(e, 't').map(t => t.textContent ?? '').join('') });
        }
      }
    };
    walk(paragraphElement, null);
    return pieces.map(tidy);
  }

  private picture(e: Element, add: (run: Inline) => void): void {
    const blips = descendants(e, 'blip');
    const old = descendants(e, 'imagedata');
    if (e.localName === 'object' || descendants(e, 'txbxContent').length > 0 || (blips.length === 0 && old.length === 0)) this.warnings.add('drawings');
    if (descendants(e, 'anchor').length > 0) this.warnings.add('floating');
    const extent = descendants(e, 'extent')[0];
    const place = (relation: string | undefined, width: number, height: number, alt: string | undefined): void => {
      const target = this.relations.get(relation ?? '');
      const data = target && !target.external ? this.files.get(this.path(target.target)) : undefined;
      const type = data && imageType(data);
      if (!data || !type) this.warnings.add('pictures');
      else add({ image: `data:image/${type};base64,${base64(data)}`, width, height, ...(alt && { alt }) });
    };
    for (const blip of blips) {
      // in a group every picture has a size of its own
      const own = blips.length > 1 ? descendants(blip.closest('*|pic') ?? e, 'ext').find(x => attr(x, 'cx')) : undefined;
      const size = own ?? extent;
      place(attr(blip, 'embed'), (number(attr(size, 'cx')) ?? 1905000) / 12700, (number(attr(size, 'cy')) ?? 1905000) / 12700, attr(descendants(e, 'docPr')[0], 'descr'));
    }
    if (blips.length === 0) {
      for (const data of old) {
        const css = attr(data.parentElement ?? undefined, 'style') ?? '';
        const size = (name: string): number => {
          const m = new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)(pt|in|px)?`).exec(css);
          return m ? +m[1] * (m[2] === 'in' ? 72 : m[2] === 'px' ? 0.75 : 1) : 150;
        };
        place(attr(data, 'id'), size('width'), size('height'), attr(data.parentElement ?? undefined, 'alt'));
      }
    }
  }

  // ---- tables ----

  private tableLook(id: string | undefined): TableLook {
    const known = this.tableLooks.get(id ?? '');
    if (known) return known;
    const look: TableLook = { parts: {} };
    for (const { element } of this.chain(id)) {
      const borders = child(element, 'tblPr', 'tblBorders');
      if (borders) look.border = borderColor(borders);
      for (const part of children(element, 'tblStylePr')) {
        const type = attr(part, 'type') ?? '';
        const text = compact(this.textStyle(child(part, 'rPr')));
        const shading = shade(child(part, 'tcPr', 'shd'));
        look.parts[type] = { ...look.parts[type], ...(text && { text }), ...(shading && { shading }) };
      }
    }
    this.tableLooks.set(id ?? '', look);
    return look;
  }

  private table(e: Element): Table {
    const properties = child(e, 'tblPr');
    const look = this.tableLook(val(child(properties, 'tblStyle')));
    const rowElements = rowsOf(e);
    const tblLook = child(properties, 'tblLook');
    const bits = parseInt(val(tblLook) ?? '04A0', 16);
    const has = (name: string, bit: number): boolean => (attr(tblLook, name) !== undefined ? flag(attrFlag(tblLook, name))! : (bits & bit) !== 0);
    const firstRow = has('firstRow', 0x20);
    const banded = !has('noHBand', 0x200);

    const cellElements = rowElements.map(row => {
      const before = number(val(child(row, 'trPr', 'gridBefore'))) ?? 0;
      const cells = cellsOf(row).map(tc => ({ tc: tc as Element | undefined, span: Math.max(number(val(child(tc, 'tcPr', 'gridSpan'))) ?? 1, 1) }));
      return before > 0 ? [{ tc: undefined, span: before }, ...cells] : cells;
    });
    const count = Math.max(1, ...cellElements.map(row => row.reduce((n, c) => n + c.span, 0)));
    const grid = children(child(e, 'tblGrid'), 'gridCol').map(c => points(attr(c, 'w')) ?? 0);
    const columns = Array.from({ length: count }, (_, i) => grid[i] || 0);
    // without a grid, the widths the cells ask for
    for (const row of cellElements) {
      let c = 0;
      for (const { tc, span } of row) {
        const width = child(tc, 'tcPr', 'tcW');
        if (span === 1 && !columns[c] && attr(width, 'type') === 'dxa') columns[c] = points(attr(width, 'w')) ?? 0;
        c += span;
      }
    }

    const matrix: TableCell[][] = [];
    cellElements.forEach((row, r) => {
      const line: TableCell[] = [];
      for (const { tc, span } of row) {
        const merge = child(tc, 'tcPr', 'vMerge');
        const above = matrix[r - 1]?.[line.length];
        const continued = merge && val(merge) !== 'restart' && above;
        const part = r === 0 && firstRow ? look.parts['firstRow'] : banded ? look.parts[(r - (firstRow ? 1 : 0)) % 2 === 0 ? 'band1Horz' : 'band2Horz'] : undefined;
        const cell = continued || this.cell(tc, { ...look.parts['wholeTable'], ...part });
        for (let i = 0; i < span; i++) line.push(cell);
      }
      while (line.length < count) line.push({ blocks: [paragraph()] });
      matrix.push(line);
    });
    const own = child(properties, 'tblBorders');
    // the lines may also be given cell by cell
    const cellBorders = rowElements.flatMap(cellsOf).map(tc => child(tc, 'tcPr', 'tcBorders')).filter(b => b !== undefined);
    const border = (own ? borderColor(own) : look.border) ?? cellBorders.map(borderColor).find(b => b);
    const rows: Omit<TableRow, 'cells'>[] = rowElements.map(row => {
      const height = points(val(child(row, 'trPr', 'trHeight')));
      return { ...(flag(child(row, 'trPr', 'tblHeader')) && { header: true }), ...(height && { height }) };
    });
    if (matrix.length === 0) matrix.push(columns.map(() => ({ blocks: [paragraph()] })));
    return fromGrid({ type: 'table', columns, rows: [], ...(border && { border }) }, matrix, columns, rows);
  }

  private cell(tc: Element | undefined, part: { shading?: string; text?: TextStyle }): TableCell {
    const blocks = tc ? this.blocks(tc) : [];
    if (blocks.some(b => b.type === 'table')) this.warnings.add('nested');
    let flat = blocks.flatMap(b => (b.type === 'paragraph' ? [b] : b.rows.flatMap(row => row.cells.flatMap(c => c.blocks))));
    // Word ends a cell that holds a table with an empty paragraph
    if (flat.length > 1 && blocks[blocks.length - 2]?.type === 'table' && inlineLength(flat[flat.length - 1].content) === 0) flat = flat.slice(0, -1);
    if (part.text) flat = flat.map(p => ({ ...p, content: p.content.map(run => ('image' in run ? run : { ...run, style: { ...part.text, ...run.style } })) }));
    const own = child(tc, 'tcPr', 'shd');
    const shading = own ? shade(own) : part.shading;
    return { blocks: flat.length > 0 ? flat : [paragraph()], ...(shading && { shading }) };
  }

  // ---- header and footer ----

  private banner(section: Element | undefined, kind: 'header' | 'footer'): Banner | undefined {
    const references = children(section, `${kind}Reference`);
    const relation = this.relations.get(attr(references.find(r => attr(r, 'type') === 'default') ?? references[0], 'id') ?? '');
    if (!relation) return undefined;
    const name = this.path(relation.target);
    const root = this.xml(name);
    if (!root) return undefined;
    if (references.length > 1 || ['drawing', 'pict', 'tbl'].some(tag => descendants(root, tag).length > 0)) this.warnings.add('banner');
    // page numbers become {page} and {pages} before the text is read
    for (const field of descendants(root, 'fldSimple')) this.numberField(attr(field, 'instr') ?? '', field, field.parentElement!);
    for (const p of descendants(root, 'p')) this.numberFields(p);
    const quiet = new Set(this.warnings);
    const reader = this.blocks(root).filter(b => b.type === 'paragraph');
    this.warnings.clear();
    quiet.forEach(w => this.warnings.add(w));
    const lines = reader.map(p => plainText(p.content).replaceAll('\u{fffc}', ''));
    const text = lines.join('\n').replace(/\n+$/, '').replace(/^\n+/, '');
    if (!text.trim()) return undefined;
    const first = reader[lines.findIndex(l => l.trim())];
    const align = first.format?.align ?? this.styles[first.style]?.format.align;
    return { text, ...(align && align !== 'left' && { align }) };
  }

  /** Puts a run that says {page} in the place of a PAGE field. */
  private numberField(code: string, field: Element, parent: Element): void {
    const name = /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.exec(code)?.[1].toUpperCase();
    if (!name) return;
    const ns = parent.namespaceURI;
    const r = parent.ownerDocument.createElementNS(ns, 'r');
    const t = parent.ownerDocument.createElementNS(ns, 't');
    t.textContent = name === 'PAGE' ? '{page}' : '{pages}';
    r.append(t);
    field.replaceWith(r);
  }

  private numberFields(p: Element): void {
    let open: { runs: Element[]; code: string } | undefined;
    for (const r of descendants(p, 'r')) {
      const type = attr(child(r, 'fldChar'), 'fldCharType');
      if (type === 'begin') open = { runs: [], code: '' };
      if (!open) continue;
      open.runs.push(r);
      open.code += children(r, 'instrText').map(i => i.textContent ?? '').join('');
      if (type !== 'end') continue;
      const [first, ...rest] = open.runs;
      if (/^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(open.code)) {
        rest.forEach(x => x.remove());
        this.numberField(open.code, first, first.parentElement!);
      }
      open = undefined;
    }
  }
}

/** An on/off attribute in the shape that `flag` reads. */
function attrFlag(e: Element | undefined, name: string): Element | undefined {
  const value = attr(e, name);
  if (!e || value === undefined) return undefined;
  const holder = e.ownerDocument.createElementNS(null, 'flag');
  holder.setAttribute('val', value);
  return holder;
}

const withoutFalse = <T extends object>(style: T): T => Object.fromEntries(Object.entries(style).filter(([, v]) => v !== false)) as T;

const rowsOf = (table: Element): Element[] => children(table).flatMap(e => (e.localName === 'tr' ? [e] : ['sdt', 'sdtContent', 'ins', 'customXml'].includes(e.localName) ? rowsOf(e) : []));
const cellsOf = (row: Element): Element[] => children(row).flatMap(e => (e.localName === 'tc' ? [e] : ['sdt', 'sdtContent', 'customXml'].includes(e.localName) ? cellsOf(e) : []));

function borderColor(borders: Element): string | undefined {
  const line = children(borders).find(b => !['nil', 'none'].includes(val(b) ?? 'nil'));
  return line && (color(attr(line, 'color')) ?? '#000000');
}

function fitTable(table: Table, width: number): void {
  const known = table.columns.filter(c => c > 0);
  const total = known.reduce((a, b) => a + b, 0);
  // columns with no width share what is left, or get an average one
  const share = known.length < table.columns.length ? Math.max((width - total) / (table.columns.length - known.length), known.length > 0 ? total / known.length / 2 : 0, 18) : 0;
  table.columns = table.columns.map(c => c || share);
}

function imageType(data: Uint8Array): string | undefined {
  const starts = (...bytes: number[]): boolean => bytes.every((b, i) => data[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (starts(0xff, 0xd8)) return 'jpeg';
  if (starts(0x47, 0x49, 0x46)) return 'gif';
  return starts(0x42, 0x4d) ? 'bmp' : undefined;
}

function base64(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Reads the bytes of a .docx file. Rejects with a sentence for the person when it is none. */
export async function readDocx(data: Uint8Array): Promise<ReadResult> {
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new Error('This is an old .doc file or one with a password. Open it in a word processor and save it as .docx without a password.');
  let files: Map<string, Uint8Array>;
  try {
    files = await readZip(data);
  } catch {
    throw new Error('This is not a .docx file, or it is damaged.');
  }
  const reader = new DocxReader(files);
  const document = reader.read();
  return { document, warnings: [...reader.warnings].map(w => WARNINGS[w]) };
}
