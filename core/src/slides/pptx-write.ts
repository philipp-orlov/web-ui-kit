// Copyright (c) 2026 Philipp Orlov

// A presentation as a .pptx file: one master with the theme, the layouts, the slides with their notes, pictures and charts.

import { PALETTE } from '../charts/chart';
import { ZipEntry, buildZip } from '../export/zip';
import { decodeDataUri } from '../export/image';
import { calculatorOf } from '../sheet/calc';
import type { SheetChart, Workbook } from '../sheet/model';
import { XLSX_MIME, chartXml, writeXlsx } from '../sheet/xlsx-write';
import { ListLevel, Paragraph, ParagraphFormat, TextStyle, isImage } from '../word/model';
import { tableGrid } from '../word/table';
import { around } from './commands';
import { ChartElement, Color, Deck, Fill, INSET, LISTS, Layout, Line, LookOf, NUMBER, ShapeElement, Slide, SlideElement, Slot, StyleName, TableElement, TextBody, Theme, Transition, bodyStyle, isGradient, isHex, isPicture, layoutOf, styleFor } from './model';
import { SHAPES, isLine } from './shapes';
import { lookOf } from './text';

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const NS = `xmlns:a="${DRAWING}/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;

const esc = (s: string): string => s.replace(/[\u{0}-\u{8}\u{b}\u{c}\u{e}-\u{1f}\u{fffe}\u{ffff}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const emu = (points: number): number => Math.round(points * 12700);
const degrees = (value: number): number => Math.round((((value % 360) + 360) % 360) * 60000);

const SCHEME: Record<Slot, string> = { text: 'tx1', background: 'bg1', text2: 'tx2', background2: 'bg2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6' };

function colorXml(color: Color): string {
  if (!isHex(color)) return `<a:schemeClr val="${SCHEME[color as Slot] ?? 'tx1'}"/>`;
  const alpha = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1;
  return `<a:srgbClr val="${color.slice(1, 7).toUpperCase()}"${alpha < 1 ? `><a:alpha val="${Math.round(alpha * 100000)}"/></a:srgbClr>` : '/>'}`;
}
const solid = (color: Color): string => `<a:solidFill>${colorXml(color)}</a:solidFill>`;

function lineXml(line: Line | undefined): string {
  if (!line) return '<a:ln><a:noFill/></a:ln>';
  const head = (name: string, on?: boolean): string => (on ? `<a:${name} type="triangle"/>` : '');
  return `<a:ln w="${emu(line.width)}">${solid(line.color)}${line.dash ? `<a:prstDash val="${line.dash === 'dash' ? 'dash' : 'sysDot'}"/>` : ''}${head('headEnd', line.start)}${head('tailEnd', line.end)}</a:ln>`;
}

// ---- text ----

interface Context {
  theme: Theme;
  layout?: Layout;
  link: (address: string) => string;
}

/** The properties of characters: all of them, or what `own` changes. */
function characters(name: string, own: TextStyle, { theme, link }: Pick<Context, 'theme' | 'link'>, element = 'a:rPr'): string {
  const at: string[] = [];
  if (element !== 'a:defRPr') at.push('lang="en-US"');
  if (own.size) at.push(`sz="${Math.round(own.size * 100)}"`);
  if (own.bold !== undefined) at.push(`b="${own.bold ? 1 : 0}"`);
  if (own.italic !== undefined) at.push(`i="${own.italic ? 1 : 0}"`);
  if (own.underline !== undefined) at.push(`u="${own.underline ? 'sng' : 'none'}"`);
  if (own.strike !== undefined) at.push(`strike="${own.strike ? 'sngStrike' : 'noStrike'}"`);
  if (own.caps) at.push(`cap="${own.caps}"`);
  if (own.script) at.push(`baseline="${own.script === 'super' ? 30000 : -25000}"`);
  const font = own.font && (own.font === theme.headFont && name === 'Title' ? '+mj-lt' : own.font === theme.bodyFont && name !== 'Title' ? '+mn-lt' : esc(own.font));
  const inside = (own.color ? solid(own.color) : '') + (own.highlight ? `<a:highlight>${colorXml(own.highlight)}</a:highlight>` : '') + (font ? `<a:latin typeface="${font}"/>${font.startsWith('+') ? `<a:ea typeface="${font.replace('lt', 'ea')}"/><a:cs typeface="${font.replace('lt', 'cs')}"/>` : `<a:cs typeface="${font}"/>`}` : '') +
    (own.link ? `<a:hlinkClick r:id="${link(own.link)}"/>` : '');
  return `<${element}${at.length ? ' ' + at.join(' ') : ''}${inside ? `>${inside}</${element}>` : '/>'}`;
}

const NUMBERING: Record<string, string> = { decimal: 'arabic', lowerLetter: 'alphaLc', upperLetter: 'alphaUc', lowerRoman: 'romanLc', upperRoman: 'romanUc' };
function markerXml(level: ListLevel | undefined): string {
  if (!level || level.format === 'none') return '<a:buNone/>';
  if (level.format === 'bullet') return `<a:buFont typeface="Arial"/><a:buChar char="${esc(level.text)}"/>`;
  const kind = /^\(.*\)$/.test(level.text) ? 'ParenBoth' : level.text.endsWith(')') ? 'ParenR' : 'Period';
  return `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="${NUMBERING[level.format]}${kind}"${(level.start ?? 1) !== 1 ? ` startAt="${level.start}"` : ''}/>`;
}

const ALIGN = { left: 'l', center: 'ctr', right: 'r', justify: 'just' };

/** The properties of a paragraph. `marker`: undefined says nothing of it, null means there is none. */
function paragraphXml(f: ParagraphFormat, element: string, level = 0, marker?: ListLevel | null, inside = ''): string {
  const left = marker ? marker.indent + (f.indentLeft ?? 0) : marker === null ? f.indentLeft ?? 0 : f.indentLeft;
  const first = marker ? -marker.hanging : marker === null ? f.indentFirst ?? 0 : f.indentFirst;
  const at = [left !== undefined && `marL="${emu(Math.max(left, 0))}"`, f.indentRight !== undefined && `marR="${emu(f.indentRight)}"`, level && `lvl="${level}"`, first !== undefined && `indent="${emu(first)}"`, f.align && `algn="${ALIGN[f.align]}"`].filter(Boolean);
  const space = (name: string, v: number | undefined): string => (v === undefined ? '' : `<a:${name}><a:spcPts val="${Math.round(v * 100)}"/></a:${name}>`);
  const content = (f.lineHeight !== undefined ? `<a:lnSpc><a:spcPct val="${Math.round(f.lineHeight * 100000)}"/></a:lnSpc>` : '') + space('spcBef', f.spaceBefore) + space('spcAft', f.spaceAfter) + (marker === undefined ? '' : markerXml(marker ?? undefined)) + inside;
  return at.length || content ? `<${element}${at.length ? ' ' + at.join(' ') : ''}${content ? `>${content}</${element}>` : '/>'}` : '';
}

/** Whole levels of a list style, for the master and the layouts. */
function levelXml(n: number, look: LookOf, marker: ListLevel | null, context: Pick<Context, 'theme' | 'link'>, name: StyleName): string {
  const format = { align: 'left' as const, lineHeight: 1, spaceBefore: 0, spaceAfter: 0, ...look.format };
  return paragraphXml(format, `a:lvl${n}pPr`, 0, marker, characters(name, { bold: false, italic: false, ...look.text }, context, 'a:defRPr'));
}

/** `inherits`: the text stands in a place of the layout, which gives it the look of its style. */
function paragraphsXml(blocks: readonly Paragraph[], lists: Record<string, ListLevel[]> | undefined, context: Context, inherits: boolean, start: Paragraph['style']): string {
  const list = blocks.length ? blocks : [{ type: 'paragraph' as const, style: start, content: [], ...(start === 'Body' && { list: { id: 'bullet', level: 0 } }) }];
  return list.map(p => {
    const look = lookOf(context.theme, context.layout, (p.style in context.theme.styles ? p.style : 'Text') as StyleName);
    const base: LookOf = inherits ? { text: {}, format: {} } : { text: look.text, format: { lineHeight: 1, spaceBefore: 0, ...look.format } };
    const level = Math.min(p.list?.level ?? 0, 8);
    const marker = p.list ? (lists?.[p.list.id] ?? LISTS[p.list.id])?.[level] ?? null : null;
    const usual = inherits && (p.style.startsWith('Body') ? p.list?.id === 'bullet' && !lists?.['bullet'] : !p.list);
    const run = (style: TextStyle | undefined, text: string): string => {
      const properties = characters(p.style, { ...base.text, ...style }, context);
      return text.split(new RegExp(`(\n|${NUMBER})`)).filter(Boolean).map(part =>
        part === '\n' ? `<a:br>${properties}</a:br>`
          : part === NUMBER ? `<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum">${properties}<a:t>${NUMBER}</a:t></a:fld>`
          : `<a:r>${properties}<a:t>${esc(part)}</a:t></a:r>`).join('');
    };
    const runs = p.content.map(r => (isImage(r) ? '' : run(r.style, r.text))).join('');
    return `<a:p>${paragraphXml({ ...base.format, ...p.format }, 'a:pPr', level, usual ? undefined : marker)}${runs}${runs ? '' : characters(p.style, base.text, context).replaceAll('a:rPr', 'a:endParaRPr')}</a:p>`;
  }).join('');
}

function bodyXml(text: TextBody | undefined): string {
  const [left, top, right, bottom] = text?.inset ?? INSET;
  const anchor = text?.valign === 'middle' ? 'ctr' : text?.valign === 'bottom' ? 'b' : 't';
  const scale = text?.scale && text.scale < 1 ? ` fontScale="${Math.round(text.scale * 100000)}"` : '';
  return `<a:bodyPr wrap="square" lIns="${emu(left)}" tIns="${emu(top)}" rIns="${emu(right)}" bIns="${emu(bottom)}" anchor="${anchor}">${text?.fit === 'shrink' ? `<a:normAutofit${scale}/>` : text?.fit === 'grow' ? '<a:spAutoFit/>' : '<a:noAutofit/>'}</a:bodyPr>`;
}

// ---- the parts of the package ----

/** One file in the package with the files it refers to. */
class Part {
  readonly relations: { type: string; target: string; external?: boolean }[] = [];
  constructor(readonly name: string) {}
  /** `target` is the whole name of another part, or an address. */
  relate(type: string, target: string, external = false): string {
    const known = this.relations.findIndex(r => r.target === target && r.type === type);
    if (known >= 0) return `rId${known + 1}`;
    this.relations.push({ type, target, external });
    return `rId${this.relations.length}`;
  }
}

const TRANSITIONS: Record<Transition, string> = { fade: '<p:fade/>', push: '<p:push dir="l"/>', wipe: '<p:wipe dir="r"/>', zoom: '<p:zoom dir="in"/>' };

class PptxWriter {
  private readonly parts: ZipEntry[] = [];
  private readonly types: [part: string, type: string][] = [];
  private readonly extensions = new Map([['rels', 'application/vnd.openxmlformats-package.relationships+xml'], ['xml', 'application/xml']]);
  private readonly media = new Map<string, string>();
  private charts = 0;

  constructor(private readonly deck: Deck, private readonly now: Date) {}

  private add(part: Part, xml: string, type: string): void {
    this.parts.push({ name: part.name, data: XML + xml });
    this.types.push([part.name, type]);
    if (!part.relations.length) return;
    this.parts.push({
      name: part.name.replace(/([^/]+)$/, '_rels/$1.rels'),
      data: `${XML}<Relationships xmlns="${PACKAGE}/relationships">${part.relations.map((r, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${r.type}" Target="${r.external ? esc(r.target) : '/' + r.target}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`,
    });
  }

  private picture(part: Part, url: string): string | null {
    let name = this.media.get(url);
    if (!name) {
      const data = decodeDataUri(url);
      if (!data) return null;
      const extension = data.mime.replace(/^image\//, '').replace(/\+.*$/, '').replace(/[^a-z0-9]/g, '') || 'bin';
      name = `ppt/media/image${this.media.size + 1}.${extension}`;
      this.media.set(url, name);
      this.extensions.set(extension, data.mime);
      this.parts.push({ name, data: data.bytes });
    }
    return part.relate('image', name);
  }

  private fill(part: Part, fill: Fill | undefined): string {
    if (!fill) return '<a:noFill/>';
    if (isPicture(fill)) {
      const id = this.picture(part, fill.image);
      return id ? `<a:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>` : '<a:noFill/>';
    }
    if (!isGradient(fill)) return solid(fill);
    return `<a:gradFill rotWithShape="1"><a:gsLst>${[...fill.stops].sort((a, b) => a.at - b.at).map(s => `<a:gs pos="${Math.round(s.at * 100000)}">${colorXml(s.color)}</a:gs>`).join('')}</a:gsLst><a:lin ang="${degrees(fill.angle)}" scaled="0"/></a:gradFill>`;
  }

  private background(part: Part, fill: Fill | undefined): string {
    return fill ? `<p:bg><p:bgPr>${this.fill(part, fill)}<a:effectLst/></p:bgPr></p:bg>` : '';
  }

  private context(part: Part, layout?: Layout): Context {
    return { theme: this.deck.theme, layout, link: address => part.relate('hyperlink', address, true) };
  }

  private frame(e: SlideElement, prefix = 'a'): string {
    const flips = 'flipX' in e || 'flipY' in e ? `${e.flipX ? ' flipH="1"' : ''}${e.flipY ? ' flipV="1"' : ''}` : '';
    return `<${prefix}:xfrm${e.rotation ? ` rot="${degrees(e.rotation)}"` : ''}${flips}><a:off x="${emu(e.x)}" y="${emu(e.y)}"/><a:ext cx="${emu(e.width)}" cy="${emu(e.height)}"/></${prefix}:xfrm>`;
  }

  /** The elements of a slide or a layout. `places`: those of the layout, that shapes with a role stand in. */
  private tree(part: Part, elements: readonly SlideElement[], layout: Layout | undefined, places: readonly ShapeElement[] = []): string {
    let id = 1;
    const free = [...places];
    const one = (e: SlideElement): string => this.element(part, e, ++id, layout, places, free);
    let out = '';
    for (let i = 0; i < elements.length; i++) {
      const { group } = elements[i];
      let end = i + 1;
      while (group && elements[end]?.group === group) end++;
      if (end === i + 1) {
        out += one(elements[i]);
        continue;
      }
      const members = elements.slice(i, end);
      const box = around(members);
      const place = (o: string, s: string): string => `<a:${o} x="${emu(box.x)}" y="${emu(box.y)}"/><a:${s} cx="${emu(box.width)}" cy="${emu(box.height)}"/>`;
      out += `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${++id}" name="Group ${id}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${place('off', 'ext')}${place('chOff', 'chExt')}</a:xfrm></p:grpSpPr>${members.map(one).join('')}</p:grpSp>`;
      i = end - 1;
    }
    return `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${out}</p:spTree>`;
  }

  private element(part: Part, e: SlideElement, id: number, layout: Layout | undefined, places: readonly ShapeElement[], free: ShapeElement[]): string {
    const name = e.type === 'shape' ? (e.role ? e.role[0].toUpperCase() + e.role.slice(1) : e.fill || e.line || !e.text ? SHAPES[e.shape]?.label ?? 'Shape' : 'Text') : e.type[0].toUpperCase() + e.type.slice(1);
    const about = `<p:cNvPr id="${id}" name="${name} ${id - 1}"${e.alt ? ` descr="${esc(e.alt)}"` : ''}${e.link ? `><a:hlinkClick r:id="${part.relate('hyperlink', e.link, true)}"/></p:cNvPr>` : '/>'}`;
    switch (e.type) {
      case 'shape': {
        const geometry = `${this.frame(e)}${this.geometry(e)}`;
        const shadow = e.shadow ? '<a:effectLst><a:outerShdw blurRad="50800" dist="25400" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw></a:effectLst>' : '';
        const line = isLine(e.shape);
        const properties = `<p:spPr>${geometry}${line ? '' : this.fill(part, e.fill)}${lineXml(e.line)}${shadow}</p:spPr>`;
        if (line) return `<p:cxnSp><p:nvCxnSpPr>${about}<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>${properties}</p:cxnSp>`;
        let holder = '';
        let inherits = false;
        if (e.role === 'number' || e.role === 'footer' || e.role === 'date') holder = `<p:ph type="${{ number: 'sldNum', footer: 'ftr', date: 'dt' }[e.role]}" sz="quarter" idx="${{ number: 12, footer: 11, date: 10 }[e.role]}"/>`;
        else if (e.role) {
          const at = free.findIndex(p => p.role === e.role && Math.abs(p.x - e.x) + Math.abs(p.y - e.y) < 1);
          const index = at >= 0 ? at : free.findIndex(p => p.role === e.role);
          const [place] = index >= 0 ? free.splice(index, 1) : [];
          holder = place ? placeXml(places, place) : '';
          inherits = !!place;
        }
        const text = `<p:txBody>${bodyXml(e.text)}<a:lstStyle/>${paragraphsXml(e.text?.blocks ?? [], e.text?.lists, this.context(part, layout), inherits, styleFor(e))}</p:txBody>`;
        return `<p:sp><p:nvSpPr>${about}<p:cNvSpPr${!e.role && !e.fill && !e.line && e.text ? ' txBox="1"' : ''}/><p:nvPr>${holder}</p:nvPr></p:nvSpPr>${properties}${text}</p:sp>`;
      }
      case 'image': {
        const picture = this.picture(part, e.image);
        if (!picture) return '';
        const crop = e.crop ? `<a:srcRect ${['l', 't', 'r', 'b'].map((side, i) => `${side}="${Math.round(e.crop![i] * 100000)}"`).join(' ')}/>` : '';
        const shadow = e.shadow ? '<a:effectLst><a:outerShdw blurRad="76200" dist="25400" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw></a:effectLst>' : '';
        return `<p:pic><p:nvPicPr>${about}<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${picture}">${e.opacity !== undefined && e.opacity < 1 ? `<a:alphaModFix amt="${Math.round(e.opacity * 100000)}"/>` : ''}</a:blip>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
          `<p:spPr>${this.frame(e)}<a:prstGeom prst="${e.shape ?? 'rect'}"><a:avLst/></a:prstGeom>${e.line ? lineXml(e.line) : ''}${shadow}</p:spPr></p:pic>`;
      }
      case 'table':
        return this.graphic(about, e, `<a:graphicData uri="${DRAWING}/table">${this.table(part, e, layout)}</a:graphicData>`);
      case 'chart':
        return this.graphic(about, e, `<a:graphicData uri="${DRAWING}/chart"><c:chart xmlns:c="${DRAWING}/chart" r:id="${part.relate('chart', this.chart(e))}"/></a:graphicData>`);
    }
  }

  private graphic(about: string, e: SlideElement, data: string): string {
    return `<p:graphicFrame><p:nvGraphicFramePr>${about}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${this.frame(e, 'p')}<a:graphic>${data}</a:graphic></p:graphicFrame>`;
  }

  private geometry(e: ShapeElement): string {
    if (e.shape === 'custom' && e.path) {
      const steps = [...e.path.d.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, command, rest]) => {
        const n = rest.trim().split(/[\s,]+/).filter(Boolean).map(Number);
        const points = Array.from({ length: n.length / 2 }, (_, i) => `<a:pt x="${emu(n[2 * i])}" y="${emu(n[2 * i + 1])}"/>`);
        if (command === 'Z') return '<a:close/>';
        if (command === 'C') return `<a:cubicBezTo>${points.join('')}</a:cubicBezTo>`;
        return points.map((p, i) => (command === 'M' && i === 0 ? `<a:moveTo>${p}</a:moveTo>` : `<a:lnTo>${p}</a:lnTo>`)).join('');
      }).join('');
      return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${emu(e.path.width)}" h="${emu(e.path.height)}">${steps}</a:path></a:pathLst></a:custGeom>`;
    }
    const arrow = /Arrow$/.test(e.shape);
    const value = e.adjust === undefined ? '' : `<a:gd name="${arrow ? 'adj2' : 'adj'}" fmla="val ${Math.round(e.adjust * 100000)}"/>`;
    return `<a:prstGeom prst="${SHAPES[e.shape] ? e.shape : 'rect'}"><a:avLst>${value && arrow ? '<a:gd name="adj1" fmla="val 50000"/>' : ''}${value}</a:avLst></a:prstGeom>`;
  }

  private table(part: Part, { table }: TableElement, layout: Layout | undefined): string {
    const { matrix } = tableGrid(table);
    const context = this.context(part, layout);
    const border = table.border && ['L', 'R', 'T', 'B'].map(side => `<a:ln${side} w="12700">${solid(table.border!)}</a:ln${side}>`).join('');
    const none = ['L', 'R', 'T', 'B'].map(side => `<a:ln${side} w="0"><a:noFill/></a:ln${side}>`).join('');
    const rows = matrix.map((line, r) => {
      const row = table.rows[r];
      const cells = line.map((cell, c) => {
        const [left, above] = [c > 0 && line[c - 1] === cell, r > 0 && matrix[r - 1][c] === cell];
        let [across, down] = [1, 1];
        while (line[c + across] === cell) across++;
        while (matrix[r + down]?.[c] === cell) down++;
        const spans = (left ? ' hMerge="1"' : across > 1 ? ` gridSpan="${across}"` : '') + (above ? ' vMerge="1"' : down > 1 ? ` rowSpan="${down}"` : '');
        const text = left || above ? '<a:p><a:endParaRPr lang="en-US"/></a:p>' : paragraphsXml(cell.blocks, undefined, context, false, row.header ? 'CellHead' : 'Cell');
        return `<a:tc${spans}><a:txBody><a:bodyPr/><a:lstStyle/>${text}</a:txBody><a:tcPr marL="${emu(7.2)}" marR="${emu(7.2)}" marT="${emu(3.6)}" marB="${emu(3.6)}" anchor="ctr">${border ?? none}${cell.shading ? solid(cell.shading) : '<a:noFill/>'}</a:tcPr></a:tc>`;
      }).join('');
      return `<a:tr h="${emu(row.height ?? 27)}">${cells}</a:tr>`;
    }).join('');
    return `<a:tbl><a:tblPr${table.rows[0]?.header ? ' firstRow="1"' : ''}/><a:tblGrid>${table.columns.map(w => `<a:gridCol w="${emu(w)}"/>`).join('')}</a:tblGrid>${rows}</a:tbl>`;
  }

  private readonly pending: Promise<void>[] = [];

  /** The drawing of a chart, and the workbook that other programs edit its numbers in. */
  private chart(e: ChartElement): string {
    const n = ++this.charts;
    const part = new Part(`ppt/charts/chart${n}.xml`);
    const cells: Workbook['sheets'][number]['cells'] = {};
    const columns = Math.max(...e.rows.map(r => r.length), 1);
    e.rows.forEach((row, r) => row.forEach((value, c) => {
      if (value !== null && value !== '') cells[`${letters(c)}${r + 1}`] = { value };
    }));
    const chart: SheetChart = { id: 'c1', kind: e.kind, range: { top: 0, left: 0, bottom: Math.max(e.rows.length - 1, 0), right: columns - 1 }, x: 0, y: 0, width: 480, height: 300, ...(e.title && { title: e.title }), ...(e.stacked && { stacked: true }), ...(e.labels && { labels: true }) };
    const book: Workbook = { sheets: [{ name: 'Sheet1', cells }] };
    const workbook = `ppt/embeddings/workbook${n}.xlsx`;
    this.extensions.set('xlsx', XLSX_MIME);
    this.pending.push(writeXlsx(book, this.now).then(data => void this.parts.push({ name: workbook, data })));
    const id = part.relate('package', workbook);
    // in the colors and the text of the theme
    const text = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200">${solid('text')}<a:latin typeface="+mn-lt"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
    const xml = chartXml(calculatorOf(book), 0, chart)
      .replace(XML, '')
      .replace(/<a:srgbClr val="([0-9A-F]{6})"\/>/gi, (all, hex: string) => {
        const at = PALETTE.findIndex(c => c.slice(1).toLowerCase() === hex.toLowerCase());
        return at >= 0 && at < 6 ? `<a:schemeClr val="accent${at + 1}"/>` : hex.toUpperCase() === 'E5E7EB' ? '<a:schemeClr val="tx1"><a:alpha val="15000"/></a:schemeClr>' : all;
      })
      .replace('</c:chartSpace>', `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${text}<c:externalData r:id="${id}"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`);
    this.add(part, xml, 'drawingml.chart');
    return part.name;
  }

  // ---- the parts ----

  private theme(name: string): void {
    const { theme } = this.deck;
    const c = theme.colors;
    const rgb = (color: string): string => `<a:srgbClr val="${color.slice(1, 7).toUpperCase()}"/>`;
    const colors = ([['dk1', c.text], ['lt1', c.background], ['dk2', c.text2], ['lt2', c.background2], ['accent1', c.accent1], ['accent2', c.accent2], ['accent3', c.accent3], ['accent4', c.accent4], ['accent5', c.accent5], ['accent6', c.accent6], ['hlink', c.accent1], ['folHlink', c.accent5]] as const).map(([slot, color]) => `<a:${slot}>${rgb(color)}</a:${slot}>`).join('');
    const font = (value: string): string => `<a:latin typeface="${esc(value)}"/><a:ea typeface=""/><a:cs typeface=""/>`;
    const color = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
    const line = (w: number): string => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${color}<a:prstDash val="solid"/></a:ln>`;
    const effect = '<a:effectStyle><a:effectLst/></a:effectStyle>';
    this.add(new Part(name), `<a:theme xmlns:a="${DRAWING}/main" name="${esc(theme.name)}"><a:themeElements><a:clrScheme name="${esc(theme.name)}">${colors}</a:clrScheme><a:fontScheme name="${esc(theme.name)}"><a:majorFont>${font(theme.headFont)}</a:majorFont><a:minorFont>${font(theme.bodyFont)}</a:minorFont></a:fontScheme>` +
      `<a:fmtScheme name="${esc(theme.name)}"><a:fillStyleLst>${color.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${color.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`, 'theme');
  }

  private level(name: StyleName, n: number, marker: ListLevel | null, layout?: Layout): string {
    return levelXml(n, lookOf(this.deck.theme, layout, name), marker, { theme: this.deck.theme, link: () => '' }, name);
  }
  private bodyLevels(layout?: Layout): string {
    return Array.from({ length: 9 }, (_, i) => this.level(bodyStyle(i), i + 1, LISTS['bullet'][i], layout)).join('');
  }

  private master(layouts: string[]): void {
    const { deck } = this;
    const part = new Part('ppt/slideMasters/slideMaster1.xml');
    const ids = layouts.map((name, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="${part.relate('slideLayout', name)}"/>`).join('');
    part.relate('theme', 'ppt/theme/theme1.xml');
    const all = deck.layouts.flatMap(l => l.places);
    const [w, h] = [deck.width, deck.height];
    const box = (role: 'title' | 'body', x: number, y: number, width: number, height: number): ShapeElement => all.find(p => p.role === role && deck.layouts.some(l => l.kind === 'obj' && l.places.includes(p))) ?? { id: role, type: 'shape', shape: 'rect', x, y, width, height, role, text: { blocks: [], fit: 'shrink' } };
    const places = [box('title', w * 0.05, h * 0.06, w * 0.9, h * 0.15), box('body', w * 0.05, h * 0.24, w * 0.9, h * 0.66)];
    const samples = places.map((p, i): ShapeElement => ({ ...p, text: { ...p.text!, blocks: [{ type: 'paragraph', style: i ? 'Body' : 'Title', content: [{ text: i ? 'Text' : 'Title' }], ...(i && { list: { id: 'bullet', level: 0 } }) }] } }));
    const other = Array.from({ length: 9 }, (_, i) => levelXml(i + 1, { text: { size: 18, color: 'text', font: deck.theme.bodyFont }, format: {} }, null, { theme: deck.theme, link: () => '' }, 'Text').replaceAll('<a:buNone/>', '')).join('');
    this.add(part, `<p:sldMaster ${NS}><p:cSld>${this.background(part, 'background')}${this.tree(part, samples, undefined, places).replaceAll('type="obj"', 'type="body"').replaceAll('<p:ph idx=', '<p:ph type="body" idx=')}</p:cSld>` +
      `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${ids}</p:sldLayoutIdLst>` +
      `<p:txStyles><p:titleStyle>${this.level('Title', 1, null)}</p:titleStyle><p:bodyStyle>${this.bodyLevels()}</p:bodyStyle><p:otherStyle>${other}</p:otherStyle></p:txStyles></p:sldMaster>`, 'presentationml.slideMaster');
  }

  private layout(layout: Layout, name: string): void {
    const part = new Part(name);
    part.relate('slideMaster', 'ppt/slideMasters/slideMaster1.xml');
    const places = layout.places.map((p): ShapeElement => ({ ...p, text: { ...p.text!, blocks: [] } }));
    let tree = this.tree(part, [...layout.decor, ...places], layout, places);
    // each place says what its text looks like
    places.forEach(p => {
      const style = p.role === 'title' ? this.level('Title', 1, null, layout) : p.role === 'subtitle' ? this.level('Subtitle', 1, null, layout) : layout.styles && Object.keys(layout.styles).some(s => s.startsWith('Body')) ? this.bodyLevels(layout) : '';
      const at = tree.indexOf('<a:lstStyle/>', tree.indexOf(placeXml(places, p)));
      if (style) tree = tree.slice(0, at) + `<a:lstStyle>${style}</a:lstStyle>` + tree.slice(at + '<a:lstStyle/>'.length);
    });
    const type = ['title', 'obj', 'twoObj', 'secHead', 'titleOnly', 'blank'].includes(layout.kind) ? ` type="${layout.kind}"` : '';
    this.add(part, `<p:sldLayout ${NS}${type} preserve="1"><p:cSld name="${esc(layout.name)}">${this.background(part, layout.background)}${tree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`, 'presentationml.slideLayout');
  }

  private slide(slide: Slide, n: number, layouts: string[]): string {
    const { deck } = this;
    const part = new Part(`ppt/slides/slide${n}.xml`);
    const layout = layoutOf(deck, slide);
    part.relate('slideLayout', layouts[deck.layouts.indexOf(layout)]);
    if (slide.notes) {
      const notes = new Part(`ppt/notesSlides/notesSlide${n}.xml`);
      notes.relate('notesMaster', 'ppt/notesMasters/notesMaster1.xml');
      notes.relate('slide', part.name);
      part.relate('notesSlide', notes.name);
      this.add(notes, `<p:notes ${NS}><p:cSld>${notesTree(slide.notes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`, 'presentationml.notesSlide');
    }
    const transition = slide.transition ? `<p:transition spd="med">${TRANSITIONS[slide.transition]}</p:transition>` : '';
    this.add(part, `<p:sld ${NS}${slide.hidden ? ' show="0"' : ''}><p:cSld>${this.background(part, slide.background)}${this.tree(part, slide.elements, layout, layout.places)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${transition}</p:sld>`, 'presentationml.slide');
    return part.name;
  }

  async write(): Promise<Uint8Array> {
    const { deck, now } = this;
    const layouts = deck.layouts.map((_, i) => `ppt/slideLayouts/slideLayout${i + 1}.xml`);
    this.theme('ppt/theme/theme1.xml');
    this.master(layouts);
    deck.layouts.forEach((l, i) => this.layout(l, layouts[i]));
    const main = new Part('ppt/presentation.xml');
    const master = main.relate('slideMaster', 'ppt/slideMasters/slideMaster1.xml');
    const slides = deck.slides.map((s, i) => main.relate('slide', this.slide(s, i + 1, layouts)));
    main.relate('theme', 'ppt/theme/theme1.xml');
    let notes = '';
    if (deck.slides.some(s => s.notes)) {
      const part = new Part('ppt/notesMasters/notesMaster1.xml');
      part.relate('theme', 'ppt/theme/theme2.xml');
      this.theme('ppt/theme/theme2.xml');
      this.add(part, `<p:notesMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${notesTree('', true)}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`, 'presentationml.notesMaster');
      notes = `<p:notesMasterIdLst><p:notesMasterId r:id="${main.relate('notesMaster', part.name)}"/></p:notesMasterIdLst>`;
    }
    this.add(main, `<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${master}"/></p:sldMasterIdLst>${notes}<p:sldIdLst>${slides.map((id, i) => `<p:sldId id="${256 + i}" r:id="${id}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${emu(deck.width)}" cy="${emu(deck.height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`, 'presentationml.presentation.main');
    await Promise.all(this.pending);
    const when = now.toISOString().replace(/\.\d+Z$/, 'Z');
    const core = `${XML}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${deck.title ? `<dc:title>${esc(deck.title)}</dc:title>` : ''}<dcterms:created xsi:type="dcterms:W3CDTF">${when}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${when}</dcterms:modified></cp:coreProperties>`;
    return buildZip([
      { name: '[Content_Types].xml', data: `${XML}<Types xmlns="${PACKAGE}/content-types">${[...this.extensions].map(([e, type]) => `<Default Extension="${e}" ContentType="${esc(type)}"/>`).join('')}${this.types.map(([part, type]) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
      { name: '_rels/.rels', data: `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
      { name: 'docProps/core.xml', data: core },
      ...this.parts,
    ], now);
  }
}

const letters = (column: number): string => (column >= 26 ? letters(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26));

/** How a shape names its place in the layout. */
function placeXml(places: readonly ShapeElement[], place: ShapeElement): string {
  const index = places.findIndex(p => p.id === place.id);
  if (place.role === 'title') return places.some(p => p.role === 'subtitle') ? '<p:ph type="ctrTitle"/>' : '<p:ph type="title"/>';
  return place.role === 'subtitle' ? `<p:ph type="subTitle" idx="${index}"/>` : `<p:ph idx="${index || 1}"/>`;
}

function notesTree(text: string, master = false): string {
  const box = (y: number, height: number): string => `<a:xfrm><a:off x="685800" y="${y}"/><a:ext cx="5486400" cy="${height}"/></a:xfrm>`;
  const picture = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr>${master ? `${box(1143000, 3086100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` : ''}</p:spPr></p:sp>`;
  const paragraphs = (text || 'Notes').split('\n').map(line => `<a:p>${line ? `<a:r><a:rPr lang="en-US"/><a:t>${esc(line)}</a:t></a:r>` : '<a:endParaRPr lang="en-US"/>'}</a:p>`).join('');
  return `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${picture}<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${master ? `${box(4400550, 3600450)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` : ''}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp></p:spTree>`;
}

/** The bytes of a .pptx file. */
export const writePptx = (deck: Deck, now = new Date()): Promise<Uint8Array> => new PptxWriter(deck, now).write();
