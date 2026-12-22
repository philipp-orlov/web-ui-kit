// Copyright (c) 2026 Philipp Orlov

// A WordDocument as a .docx file (WordprocessingML), packed with the ZIP writer. The order of the elements inside a
// property list is part of the format: Word calls a file with another order damaged.

import { ZipEntry, buildZip } from '../export/zip';
import { Banner, Block, ImageRun, Inline, Paragraph, ParagraphFormat, ParagraphStyle, Table, TextStyle, WordDocument, contentWidth, isImage, paragraph } from './model';
import { leaves } from './position';
import { tableGrid } from './table';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;

const esc = (s: string): string => s.replace(/[\u{0}-\u{8}\u{b}\u{c}\u{e}-\u{1f}\u{fffe}\u{ffff}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Twentieths of a point, Word's unit for almost everything. */
const twips = (points: number): number => Math.round(points * 20);
const hex = (color: string): string => color.replace('#', '').toUpperCase();
const flag = (name: string, on: boolean | undefined): string => (on === undefined ? '' : on ? `<w:${name}/>` : `<w:${name} w:val="0"/>`);

/** The only colors w:highlight knows; any other is written as shading behind the text. */
export const HIGHLIGHTS: Readonly<Record<string, string>> = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080',
  darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff',
};

function runProperties(s: TextStyle, linked = false): string {
  const font = s.font && esc(s.font);
  const named = Object.keys(HIGHLIGHTS).find(k => HIGHLIGHTS[k] === s.highlight);
  return [
    linked ? '<w:rStyle w:val="Hyperlink"/>' : '',
    font ? `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>` : '',
    flag('b', s.bold), flag('bCs', s.bold),
    flag('i', s.italic), flag('iCs', s.italic),
    s.caps === 'all' ? '<w:caps/>' : s.caps === 'small' ? '<w:smallCaps/>' : '',
    flag('strike', s.strike),
    s.color ? `<w:color w:val="${hex(s.color)}"/>` : '',
    s.size ? `<w:sz w:val="${Math.round(s.size * 2)}"/><w:szCs w:val="${Math.round(s.size * 2)}"/>` : '',
    named ? `<w:highlight w:val="${named}"/>` : '',
    s.underline === undefined ? '' : `<w:u w:val="${s.underline ? 'single' : 'none'}"/>`,
    s.highlight && !named ? `<w:shd w:val="clear" w:color="auto" w:fill="${hex(s.highlight)}"/>` : '',
    s.script ? `<w:vertAlign w:val="${s.script}script"/>` : '',
  ].join('');
}

interface Extra {
  style?: string;
  list?: { id: number; level: number };
  pageBreakBefore?: boolean;
  outline?: number;
  tabs?: number;
}

function paragraphProperties(f: ParagraphFormat, x: Extra = {}): string {
  const indents = [
    f.indentLeft !== undefined && `w:left="${twips(f.indentLeft)}"`,
    f.indentRight !== undefined && `w:right="${twips(f.indentRight)}"`,
    f.indentFirst !== undefined && (f.indentFirst < 0 ? `w:hanging="${twips(-f.indentFirst)}"` : `w:firstLine="${twips(f.indentFirst)}"`),
  ].filter(Boolean);
  const spaces = [
    f.spaceBefore !== undefined && `w:before="${twips(f.spaceBefore)}"`,
    f.spaceAfter !== undefined && `w:after="${twips(f.spaceAfter)}"`,
    f.lineHeight !== undefined && `w:line="${Math.round(f.lineHeight * 240)}" w:lineRule="auto"`,
  ].filter(Boolean);
  return [
    x.style ? `<w:pStyle w:val="${esc(x.style)}"/>` : '',
    x.outline ? '<w:keepNext/>' : '',
    x.pageBreakBefore ? '<w:pageBreakBefore/>' : '',
    x.list ? `<w:numPr><w:ilvl w:val="${x.list.level}"/><w:numId w:val="${x.list.id}"/></w:numPr>` : '',
    f.borderBottom === undefined ? '' : `<w:pBdr><w:bottom w:val="${f.borderBottom ? 'single' : 'nil'}" w:sz="6" w:space="1" w:color="808080"/></w:pBdr>`,
    f.shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${hex(f.shading)}"/>` : '',
    x.tabs ? `<w:tabs><w:tab w:val="center" w:pos="${twips(x.tabs / 2)}"/><w:tab w:val="right" w:pos="${twips(x.tabs)}"/></w:tabs>` : '',
    spaces.length > 0 ? `<w:spacing ${spaces.join(' ')}/>` : '',
    indents.length > 0 ? `<w:ind ${indents.join(' ')}/>` : '',
    flag('contextualSpacing', f.contextualSpacing),
    f.align ? `<w:jc w:val="${f.align === 'justify' ? 'both' : f.align}"/>` : '',
    x.outline ? `<w:outlineLvl w:val="${x.outline - 1}"/>` : '',
  ].join('');
}

/** Text with its tabs and line breaks as the elements that stand for them. */
const textXml = (value: string): string =>
  value
    .split(/([\n\t])/)
    .map(part => (part === '\n' ? '<w:br/>' : part === '\t' ? '<w:tab/>' : part ? `<w:t xml:space="preserve">${esc(part)}</w:t>` : ''))
    .join('');

const run = (content: string, properties = ''): string => `<w:r>${properties && `<w:rPr>${properties}</w:rPr>`}${content}</w:r>`;

class DocxWriter {
  private readonly relations: string[] = [];
  private readonly media = new Map<string, { id: string; name: string; bytes: Uint8Array }>();
  private readonly links = new Map<string, string>();
  private readonly listIds: Map<string, number>;
  private pictures = 0;

  constructor(private readonly doc: WordDocument) {
    // only the lists in use: an editor's undo and paste leave others behind
    const used = new Set([...leaves(doc)].map(l => l.paragraph.list?.id));
    this.listIds = new Map(Object.keys(doc.lists).filter(id => used.has(id)).map((id, i) => [id, i + 1]));
  }

  entries(): ZipEntry[] {
    const { doc } = this;
    this.relate('styles', 'styles.xml');
    this.relate('settings', 'settings.xml');
    this.relate('numbering', 'numbering.xml');
    const banners = (['header', 'footer'] as const).flatMap(kind => {
      const banner = doc[kind];
      return banner?.text ? [{ kind, id: this.relate(kind, `${kind}1.xml`), xml: this.banner(kind, banner) }] : [];
    });
    const body = doc.blocks.map(b => this.block(b)).join('');
    const { page } = doc;
    const section = [
      ...banners.map(b => `<w:${b.kind}Reference w:type="default" r:id="${b.id}"/>`),
      `<w:pgSz w:w="${twips(page.width)}" w:h="${twips(page.height)}"${page.width > page.height ? ' w:orient="landscape"' : ''}/>`,
      `<w:pgMar w:top="${twips(page.marginTop)}" w:right="${twips(page.marginRight)}" w:bottom="${twips(page.marginBottom)}" w:left="${twips(page.marginLeft)}" w:header="${twips(Math.min(36, page.marginTop / 2))}" w:footer="${twips(Math.min(36, page.marginBottom / 2))}" w:gutter="0"/>`,
    ].join('');
    const document = `${XML}<w:document ${NS}><w:body>${body}<w:sectPr>${section}</w:sectPr></w:body></w:document>`;
    const types = [
      ['document', 'document.main'], ['styles', 'styles'], ['settings', 'settings'], ['numbering', 'numbering'], ...banners.map(b => [`${b.kind}1`, b.kind]),
    ].map(([part, type]) => `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`);
    return [
      {
        name: '[Content_Types].xml',
        data: `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${['png', 'jpeg', 'gif', 'bmp'].map(e => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('')}${types.join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
      },
      {
        name: '_rels/.rels',
        data: `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
      },
      {
        name: 'docProps/core.xml',
        data: `${XML}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(doc.title ?? '')}</dc:title></cp:coreProperties>`,
      },
      { name: 'word/document.xml', data: document },
      { name: 'word/_rels/document.xml.rels', data: `${XML}<Relationships xmlns="${PACKAGE}/relationships">${this.relations.join('')}</Relationships>` },
      { name: 'word/styles.xml', data: this.styles() },
      { name: 'word/numbering.xml', data: this.numbering() },
      {
        name: 'word/settings.xml',
        data: `${XML}<w:settings ${NS}><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
      },
      ...banners.map(b => ({ name: `word/${b.kind}1.xml`, data: b.xml })),
      ...[...this.media.values()].map(m => ({ name: `word/media/${m.name}`, data: m.bytes })),
    ];
  }

  private relate(type: string, target: string, external = false): string {
    const id = `rId${this.relations.length + 1}`;
    this.relations.push(`<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`);
    return id;
  }

  private block(block: Block): string {
    return block.type === 'paragraph' ? this.paragraph(block) : this.table(block);
  }

  private paragraph(p: Paragraph): string {
    const number = p.list && this.listIds.get(p.list.id);
    const properties = paragraphProperties(p.format ?? {}, { style: p.style, pageBreakBefore: p.pageBreakBefore, list: number && p.list ? { id: number, level: p.list.level } : undefined });
    return `<w:p><w:pPr>${properties}</w:pPr>${this.inlines(p.content)}</w:p>`;
  }

  private inlines(content: Inline[]): string {
    let xml = '';
    for (let i = 0; i < content.length; i++) {
      const item = content[i];
      const link = isImage(item) ? undefined : item.style?.link;
      if (!link) {
        xml += this.inline(item);
        continue;
      }
      let inner = '';
      let end = i;
      for (let next = content[end]; next && !isImage(next) && next.style?.link === link; next = content[++end]) inner += this.inline(next);
      if (!this.links.has(link)) this.links.set(link, this.relate('hyperlink', link, true));
      xml += `<w:hyperlink r:id="${this.links.get(link)}">${inner}</w:hyperlink>`;
      i = end - 1;
    }
    return xml;
  }

  private inline(item: Inline): string {
    return isImage(item) ? this.picture(item) : run(textXml(item.text), runProperties(item.style ?? {}, !!item.style?.link));
  }

  private picture(image: ImageRun): string {
    let part = this.media.get(image.image);
    if (!part) {
      const [, type, data] = /^data:image\/(png|jpeg|gif|bmp);base64,(.*)$/is.exec(image.image) ?? [];
      if (!type) return run(textXml(image.alt ?? ''));
      const name = `image${this.media.size + 1}.${type.toLowerCase()}`;
      part = { name, id: this.relate('image', `media/${name}`), bytes: Uint8Array.from(atob(data.replace(/\s/g, '')), c => c.charCodeAt(0)) };
      this.media.set(image.image, part);
    }
    // English Metric Units: 12700 to the point
    const [cx, cy] = [image.width, image.height].map(v => Math.max(Math.round(v * 12700), 1));
    const n = ++this.pictures;
    const alt = image.alt ? ` descr="${esc(image.alt)}"` : '';
    return run(
      `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"${alt}/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${part.name}"${alt}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${part.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`,
    );
  }

  private table(table: Table): string {
    const { matrix } = tableGrid(table);
    const width = (from: number, count: number): number => twips(table.columns.slice(from, from + count).reduce((a, b) => a + b, 0));
    const side = (name: string): string => (table.border ? `<w:${name} w:val="single" w:sz="4" w:space="0" w:color="${hex(table.border)}"/>` : `<w:${name} w:val="nil"/>`);
    const rows = matrix.map((line, r) => {
      let cells = '';
      for (let c = 0; c < line.length; ) {
        const cell = line[c];
        let span = 1;
        while (line[c + span] === cell) span++;
        const above = matrix[r - 1]?.[c] === cell;
        const below = matrix[r + 1]?.[c] === cell;
        const properties = [
          `<w:tcW w:w="${width(c, span)}" w:type="dxa"/>`,
          span > 1 ? `<w:gridSpan w:val="${span}"/>` : '',
          above ? '<w:vMerge/>' : below ? '<w:vMerge w:val="restart"/>' : '',
          cell.shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${hex(cell.shading)}"/>` : '',
        ].join('');
        cells += `<w:tc><w:tcPr>${properties}</w:tcPr>${above ? '<w:p/>' : (cell.blocks.length > 0 ? cell.blocks : [paragraph()]).map(p => this.paragraph(p)).join('')}</w:tc>`;
        c += span;
      }
      const { height, header } = table.rows[r];
      const rowProperties = `${height ? `<w:trHeight w:val="${twips(height)}" w:hRule="atLeast"/>` : ''}${header ? '<w:tblHeader/>' : ''}`;
      return `<w:tr>${rowProperties && `<w:trPr>${rowProperties}</w:trPr>`}${cells}</w:tr>`;
    });
    const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${width(0, table.columns.length)}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${table.columns.map(w => `<w:gridCol w:w="${twips(w)}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`;
  }

  private banner(kind: 'header' | 'footer', banner: Banner): string {
    const field = (name: string): string => `<w:fldSimple w:instr=" ${name} ">${run('<w:t>1</w:t>')}</w:fldSimple>`;
    const lines = banner.text.split('\n').map(line => {
      const parts = line.split(/(\{pages?\})/).map(part => (part === '{page}' ? field('PAGE') : part === '{pages}' ? field('NUMPAGES') : part && run(textXml(part))));
      const tabs = line.includes('\t') ? contentWidth(this.doc.page) : undefined;
      return `<w:p><w:pPr>${paragraphProperties({ align: tabs ? undefined : banner.align, spaceAfter: 0 }, { tabs })}</w:pPr>${parts.join('')}</w:p>`;
    });
    const tag = kind === 'header' ? 'hdr' : 'ftr';
    return `${XML}<w:${tag} ${NS}>${lines.join('')}</w:${tag}>`;
  }

  private styles(): string {
    const { styles } = this.doc;
    const one = (id: string, s: ParagraphStyle): string =>
      `<w:style w:type="paragraph"${id === 'Normal' ? ' w:default="1"' : ''} w:styleId="${esc(id)}"><w:name w:val="${esc(s.name)}"/>${s.next && styles[s.next] ? `<w:next w:val="${esc(s.next)}"/>` : ''}<w:qFormat/><w:pPr>${paragraphProperties(s.format, { outline: s.outline })}</w:pPr><w:rPr>${runProperties(s.text)}</w:rPr></w:style>`;
    return `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${runProperties({ font: 'Calibri', size: 11 })}</w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>${Object.entries(styles).map(([id, s]) => one(id, s)).join('')}<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;
  }

  private numbering(): string {
    const lists = [...this.listIds].map(([id, n]) => ({ n, levels: this.doc.lists[id] }));
    const abstract = lists.map(({ n, levels }) => {
      const body = levels.slice(0, 9).map(
        (l, i) =>
          `<w:lvl w:ilvl="${i}"><w:start w:val="${l.start ?? 1}"/><w:numFmt w:val="${l.format}"/><w:lvlText w:val="${esc(l.text)}"/><w:lvlJc w:val="left"/><w:pPr>${paragraphProperties({ indentLeft: l.indent, indentFirst: -l.hanging })}</w:pPr></w:lvl>`,
      );
      return `<w:abstractNum w:abstractNumId="${n}"><w:multiLevelType w:val="multilevel"/>${body.join('')}</w:abstractNum>`;
    });
    return `${XML}<w:numbering ${NS}>${abstract.join('')}${lists.map(({ n }) => `<w:num w:numId="${n}"><w:abstractNumId w:val="${n}"/></w:num>`).join('')}</w:numbering>`;
  }
}

/** The bytes of a .docx file. */
export async function writeDocx(doc: WordDocument): Promise<Uint8Array> {
  return buildZip(new DocxWriter(doc).entries());
}
