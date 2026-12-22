// Copyright (c) 2026 Philipp Orlov

// A .pptx file as a Deck. What a shape takes from its layout, the master and the theme is worked out: what agrees with the
// styles of the theme follows them on, the rest is kept as a difference. What the model has no place for is named in
// `warnings`, because saving the presentation again loses it.

import { readZip } from '../export/zip';
import { Inline, ListLevel, NumberFormat, Paragraph, ParagraphFormat, TableCell, TextStyle, safeLink } from '../word/model';
import { fromGrid } from '../word/table';
import { ChartElement, Color, Deck, Fill, INSET, LISTS, Layout, Line, LookOf, NUMBER, Role, ShapeElement, SLOTS, Slide, SlideElement, Slot, StyleName, TextBody, Theme, Transition, bodyStyle, colorOf, isGradient, isHex, isPicture, numbered } from './model';
import { SHAPES, isLine } from './shapes';
import { lookOf } from './text';

export interface PptxReadResult {
  deck: Deck;
  /** One sentence for each kind of content that was left out or simplified. */
  warnings: string[];
}

const WARNINGS = {
  animations: 'Animations of single objects were left out.',
  media: 'Sound and video were left out; a picture of a video was kept.',
  objects: 'Diagrams, equations or embedded objects were left out.',
  charts: 'Charts of a kind that is not known here were left out.',
  pictures: 'Pictures in a format that browsers do not show were left out.',
  shapes: 'Some shapes were replaced with similar ones.',
  comments: 'Comments were left out.',
  vertical: 'Vertical text was made horizontal.',
} as const;
type Warning = keyof typeof WARNINGS;

// ---- XML by local name: the prefix is the writing program's choice ----

const children = (e: Element | undefined, name?: string): Element[] => (e ? [...e.children].filter(c => !name || c.localName === name) : []);
const child = (e: Element | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((at, name) => children(at, name)[0], e);
const descendants = (e: Element | undefined, name: string): Element[] => (e ? [...e.getElementsByTagNameNS('*', name)] : []);
function attr(e: Element | undefined, name: string): string | undefined {
  if (!e) return undefined;
  for (const a of e.attributes) if (a.localName === name) return a.value;
  return undefined;
}
const val = (e: Element | undefined): string | undefined => attr(e, 'val');
const number = (value: string | undefined): number | undefined => (value === undefined || !Number.isFinite(parseFloat(value)) ? undefined : parseFloat(value));
const on = (value: string | undefined): boolean => value === '1' || value === 'true';
const points = (value: string | undefined): number | undefined => {
  const n = number(value);
  return n === undefined ? undefined : Math.round((n / 12700) * 100) / 100;
};
/** A part of a whole: in 1/1000 percent, or with a percent sign. */
const part = (value: string | undefined): number | undefined => {
  const n = number(value);
  return n === undefined ? undefined : value!.trim().endsWith('%') ? n / 100 : n / 100000;
};

/** Leaves out keys without a value. */
const known = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

// ---- colors ----

const PRESETS: Record<string, string> = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500', gray: '#808080', grey: '#808080', cyan: '#00ffff', magenta: '#ff00ff', purple: '#800080', brown: '#a52a2a', navy: '#000080', teal: '#008080', silver: '#c0c0c0', ltGray: '#d3d3d3', dkGray: '#a9a9a9', lightGray: '#d3d3d3', darkGray: '#a9a9a9' };

const rgbOf = (hex: string): number[] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (rgb: number[]): string => '#' + rgb.map(v => Math.round(Math.min(Math.max(v, 0), 255)).toString(16).padStart(2, '0')).join('');

function toHsl([r, g, b]: number[]): number[] {
  const [max, min] = [Math.max(r, g, b) / 255, Math.min(r, g, b) / 255];
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h / 6, s, l];
}
function fromHsl([h, s, l]: number[]): number[] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const at = (n: number): number => {
    const k = (n + h * 12) % 12;
    return (l - (c / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return [at(0), at(8), at(4)];
}
const clamp = (v: number): number => Math.min(Math.max(v, 0), 1);

// ---- where a part of the package finds what it needs ----

interface Master {
  path: string;
  xml: Element;
  colors: Record<string, string>;
  /** From the names in the slides to those in the theme. */
  map: Record<string, string>;
  major: string;
  minor: string;
  format: Element | undefined;
}

/** A slide, a layout or a master while it is read. */
interface Scope {
  path: string;
  xml: Element;
  master: Master;
  layout?: { path: string; xml: Element };
  /** The layout of the Deck, for the styles of its text. */
  is?: Layout;
}

interface Link {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

/** From the coordinates of a group to those of the slide. */
type Place = (box: Box) => Box;
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
}

const SLOT_OF: Record<string, Slot> = { dk1: 'text', lt1: 'background', dk2: 'text2', lt2: 'background2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6' };
const ROLE_OF: Record<string, Role> = { title: 'title', ctrTitle: 'title', subTitle: 'subtitle', body: 'body', obj: 'body', sldNum: 'number', ftr: 'footer', dt: 'date' };

/** Shapes that look like one that is known here. */
const ALIKE: Record<string, [shape: string, adjust?: number]> = {
  straightConnector1: ['line'], bentConnector2: ['bentConnector3'], bentConnector4: ['bentConnector3'], bentConnector5: ['bentConnector3'], curvedConnector2: ['curvedConnector3'], curvedConnector4: ['curvedConnector3'], curvedConnector5: ['curvedConnector3'],
  flowChartProcess: ['rect'], flowChartAlternateProcess: ['roundRect'], flowChartDecision: ['diamond'], flowChartTerminator: ['roundRect', 0.5], flowChartConnector: ['ellipse'], flowChartInputOutput: ['parallelogram'], flowChartPreparation: ['hexagon'],
};
const SIMILAR: Record<string, string> = {
  round1Rect: 'roundRect', round2SameRect: 'roundRect', round2DiagRect: 'roundRect', plaque: 'roundRect', bevel: 'rect', frame: 'rect', cube: 'rect', can: 'rect', heptagon: 'octagon', decagon: 'octagon', dodecagon: 'octagon', flowChartPreparation: 'hexagon',
  notchedRightArrow: 'rightArrow', stripedRightArrow: 'rightArrow', bentArrow: 'rightArrow', curvedRightArrow: 'rightArrow', star6: 'star5', star7: 'star5', star10: 'star8', star12: 'star8', star16: 'star8', star24: 'star8', star32: 'star8', irregularSeal1: 'star8', irregularSeal2: 'star8',
  wedgeEllipseCallout: 'wedgeRoundRectCallout', cloudCallout: 'cloud', smileyFace: 'ellipse', sun: 'star8', blockArc: 'donut', pie: 'ellipse', chord: 'ellipse', arc: 'curvedConnector3', mathPlus: 'plus', teardrop: 'ellipse', noSmoking: 'donut',
};

const TRANSITIONS: Record<string, Transition> = { push: 'push', cover: 'push', pull: 'push', comb: 'push', wipe: 'wipe', split: 'wipe', blinds: 'wipe', strips: 'wipe', wheel: 'wipe', randomBar: 'wipe', zoom: 'zoom', newsflash: 'zoom', circle: 'zoom', diamond: 'zoom', plus: 'zoom', wedge: 'zoom' };
/** Characters of symbol fonts as the ones that look like them. */
const SYMBOLS: Record<string, string> = { '§': '▪', 'Ø': '➢', 'ü': '✓', q: '❑', v: '❖', l: '●', n: '■', à: '→', '·': '•', o: '◦' };
const NUMBERS: [RegExp, NumberFormat][] = [[/^alphaLc/, 'lowerLetter'], [/^alphaUc/, 'upperLetter'], [/^romanLc/, 'lowerRoman'], [/^romanUc/, 'upperRoman']];

/** What a paragraph looks like, all sources taken together. */
interface Effective {
  text: TextStyle;
  format: ParagraphFormat;
  marker: ListLevel | null;
}

class PptxReader {
  readonly warnings = new Set<Warning>();
  private readonly links = new Map<string, Link[]>();
  private readonly masters = new Map<string, Master>();
  private main!: Master;
  private theme!: Theme;
  private pictures = new Map<string, string | null>();
  private defaults: Element | undefined;
  /** The slots that the colors of the theme have, as the master maps them. */
  private readonly slots = { ...SLOT_OF };

  constructor(private readonly files: Map<string, Uint8Array>) {}

  // ---- the package ----

  private parse(path: string | undefined): Element | undefined {
    const bytes = path === undefined ? undefined : this.files.get(path);
    if (!bytes) return undefined;
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) throw new Error(`The file is damaged: ${path} cannot be read.`);
    // newer programs write content twice; the part for older ones is the one that is understood here
    for (const both of [...xml.getElementsByTagNameNS('*', 'AlternateContent')]) {
      const old = child(both, 'Fallback');
      if (!old && ['graphicFrame', 'sp', 'oMath'].some(name => descendants(child(both, 'Choice'), name).length)) this.warnings.add('objects');
      both.replaceWith(...children(old));
    }
    return xml.documentElement;
  }

  private linksOf(path: string): Link[] {
    let list = this.links.get(path);
    if (!list) {
      list = children(this.parse(path.replace(/([^/]*)$/, '_rels/$1.rels'))).map(r => {
        const external = attr(r, 'TargetMode') === 'External';
        const target = attr(r, 'Target') ?? '';
        return { id: attr(r, 'Id') ?? '', type: (attr(r, 'Type') ?? '').split('/').pop()!, external, target: external ? target : resolve(path, target) };
      });
      this.links.set(path, list);
    }
    return list;
  }
  private linked(path: string, id: string | undefined): Link | undefined {
    return this.linksOf(path).find(l => l.id === id);
  }
  private one(path: string, type: string): string | undefined {
    return this.linksOf(path).find(l => l.type === type)?.target;
  }

  read(): Deck {
    const path = this.linksOf('').find(l => l.type === 'officeDocument')?.target ?? 'ppt/presentation.xml';
    const xml = this.parse(path);
    if (xml?.localName !== 'presentation') throw new Error('This is not a .pptx file.');
    this.defaults = child(xml, 'defaultTextStyle');
    const size = child(xml, 'sldSz');
    const slides = children(child(xml, 'sldIdLst')).flatMap(e => {
      // the relation, not the number of the slide, that has the same local name
      const id = [...e.attributes].find(a => a.localName === 'id' && a.prefix)?.value;
      const target = this.linked(path, id)?.target;
      const slide = this.parse(target);
      return slide?.localName === 'sld' ? [{ path: target!, xml: slide }] : [];
    });
    const masters = this.linksOf(path).filter(l => l.type === 'slideMaster').map(l => this.master(l.target)).filter(m => !!m);
    if (!masters.length) throw new Error('The file is damaged: it has no slide master.');
    this.main = masters[0];
    this.theme = this.readTheme();

    const layouts = new Map<string, Layout>();
    for (const master of masters) {
      for (const link of this.linksOf(master.path).filter(l => l.type === 'slideLayout')) {
        const layout = this.parse(link.target);
        if (layout) {
          // the kinds of layouts are their names here too, as long as there is one of each
          const kind = attr(layout, 'type');
          const id = kind && ![...layouts.values()].some(l => l.id === kind) ? kind : `layout${layouts.size + 1}`;
          layouts.set(link.target, this.layout({ path: link.target, xml: layout, master }, id));
        }
      }
    }
    if (!layouts.size) throw new Error('The file is damaged: it has no layouts.');
    const [first] = layouts.values();
    const read = slides.map(({ path: at, xml: slide }, i): Slide => {
      const layoutPath = this.one(at, 'slideLayout') ?? [...layouts.keys()][0];
      const layoutXml = this.parse(layoutPath);
      const master = this.masters.get(this.one(layoutPath, 'slideMaster') ?? '') ?? this.main;
      return { ...this.slide({ path: at, xml: slide, master, layout: layoutXml && { path: layoutPath, xml: layoutXml }, is: layouts.get(layoutPath) ?? first }), id: `s${i + 1}` };
    });
    const core = this.parse(this.linksOf('').find(l => l.type === 'core-properties')?.target ?? 'docProps/core.xml');
    const title = child(core, 'title')?.textContent?.trim();
    const deck: Deck = { width: points(attr(size, 'cx')) ?? 720, height: points(attr(size, 'cy')) ?? 540, theme: this.theme, layouts: [...layouts.values()], slides: read, ...(title && { title }) };
    return read.length ? deck : { ...deck, slides: [{ id: 's1', layout: first.id, elements: [] }] };
  }

  private master(path: string): Master | undefined {
    const xml = this.parse(path);
    if (!xml) return undefined;
    const theme = this.parse(this.one(path, 'theme'));
    const scheme = descendants(theme, 'clrScheme')[0];
    const colors: Record<string, string> = {};
    for (const slot of children(scheme)) {
      const [e] = children(slot);
      const value = attr(e, 'lastClr') ?? val(e);
      colors[slot.localName] = value && /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : '#000000';
    }
    const map = Object.fromEntries([...(child(xml, 'clrMap')?.attributes ?? [])].map(a => [a.localName, a.value]));
    const fonts = descendants(theme, 'fontScheme')[0];
    const font = (name: string): string => attr(child(fonts, name, 'latin'), 'typeface') || 'Calibri';
    const master: Master = { path, xml, colors: { dk1: '#000000', lt1: '#ffffff', dk2: '#44546a', lt2: '#e7e6e6', ...colors }, map, major: font('majorFont'), minor: font('minorFont'), format: descendants(theme, 'fmtScheme')[0] };
    this.masters.set(path, master);
    return master;
  }

  // ---- colors, fills and lines ----

  /** The color in an element: a Slot where the theme is that of the presentation, else '#rrggbb'. */
  private color(e: Element | undefined, scope: Pick<Scope, 'master'>, holder?: string): Color | undefined {
    const c = children(e).find(o => o.localName.endsWith('Clr'));
    if (!c) return undefined;
    const { master } = scope;
    let slot: Slot | undefined;
    let hex: string | undefined;
    const value = val(c) ?? '';
    if (c.localName === 'srgbClr') hex = /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : undefined;
    else if (c.localName === 'sysClr') hex = `#${(attr(c, 'lastClr') ?? (value === 'window' ? 'ffffff' : '000000')).toLowerCase()}`;
    else if (c.localName === 'prstClr') hex = PRESETS[value] ?? '#808080';
    else if (c.localName === 'hslClr') hex = hexOf(fromHsl([(number(attr(c, 'hue')) ?? 0) / 21600000, part(attr(c, 'sat')) ?? 0, part(attr(c, 'lum')) ?? 0]));
    else if (c.localName === 'schemeClr') {
      if (value === 'phClr') {
        if (!holder) return undefined;
        if (isHex(holder)) hex = holder.slice(0, 7);
        else [slot, hex] = [holder as Slot, colorOf(this.theme, holder)];
      } else {
        const name = master.map[value] ?? value;
        hex = master.colors[name];
        if (master === this.main) slot = this.slots[name];
      }
    }
    if (!hex) return undefined;
    let alpha = 1;
    const changes = children(c);
    let rgb = rgbOf(hex);
    for (const change of changes) {
      const v = part(val(change)) ?? 0;
      if (change.localName === 'alpha') {
        alpha = v;
        continue;
      }
      const hsl = toHsl(rgb);
      if (change.localName === 'lumMod') rgb = fromHsl([hsl[0], hsl[1], clamp(hsl[2] * v)]);
      else if (change.localName === 'lumOff') rgb = fromHsl([hsl[0], hsl[1], clamp(hsl[2] + v)]);
      else if (change.localName === 'satMod') rgb = fromHsl([hsl[0], clamp(hsl[1] * v), hsl[2]]);
      else if (change.localName === 'shade') rgb = rgb.map(x => x * v);
      else if (change.localName === 'tint') rgb = rgb.map(x => x * v + 255 * (1 - v));
      else continue;
      slot = undefined;
    }
    if (alpha < 1) return hexOf(rgb) + Math.round(alpha * 255).toString(16).padStart(2, '0');
    return slot ?? hexOf(rgb);
  }

  /** The fill among the children of an element: undefined when it says nothing, null for none. */
  private fill(e: Element | undefined, scope: Scope, path = scope.path, holder?: string): Fill | null | undefined {
    for (const f of children(e)) {
      switch (f.localName) {
        case 'noFill':
          return null;
        case 'solidFill':
          return this.color(f, scope, holder) ?? null;
        case 'pattFill':
          return this.color(child(f, 'fgClr'), scope, holder) ?? null;
        case 'gradFill': {
          const stops = children(child(f, 'gsLst')).map(s => ({ color: this.color(s, scope, holder) ?? '#ffffff', at: part(attr(s, 'pos')) ?? 0 })).sort((a, b) => a.at - b.at);
          if (stops.length < 2) return stops[0]?.color ?? null;
          return { stops, angle: child(f, 'path') ? 90 : (number(attr(child(f, 'lin'), 'ang')) ?? 0) / 60000 };
        }
        case 'blipFill': {
          const image = this.picture(path, child(f, 'blip'));
          return image ? { image } : null;
        }
      }
    }
    return undefined;
  }

  /** A fill or a line that the theme keeps under a number. */
  private styled(list: string, ref: Element | undefined, scope: Scope): Element | undefined {
    const index = number(attr(ref, 'idx')) ?? 0;
    if (!index) return undefined;
    const from = list === 'fillStyleLst' && index > 1000 ? 'bgFillStyleLst' : list;
    return children(child(scope.master.format, from))[(index > 1000 ? index - 1000 : index) - 1];
  }

  private background(scope: Scope): Fill | undefined {
    const bg = child(scope.xml, 'cSld', 'bg');
    const own = this.fill(child(bg, 'bgPr'), scope);
    if (own) return own;
    const ref = child(bg, 'bgRef');
    const color = this.color(ref, scope);
    const style = this.styled('fillStyleLst', ref, scope);
    // a picture of the theme would need the links of the theme
    if (style && style.localName !== 'blipFill') {
      const box = style.ownerDocument.createElement('box');
      box.append(style.cloneNode(true));
      return this.fill(box, scope, scope.path, color) ?? color;
    }
    return color;
  }

  private line(properties: Element | undefined, style: Element | undefined, scope: Scope): Line | undefined {
    const own = child(properties, 'ln');
    const ref = child(style, 'lnRef');
    const themed = this.styled('lnStyleLst', ref, scope);
    const fill = this.fill(own, scope);
    if (fill === null || (!fill && !themed)) return undefined;
    const flat = (f: Fill | null | undefined): Color | undefined => (!f || isPicture(f) ? undefined : isGradient(f) ? f.stops[0].color : f);
    const color = flat(fill) ?? flat(this.fill(themed, scope, scope.path, this.color(ref, scope))) ?? this.color(ref, scope) ?? 'text';
    const dash = val(child(own, 'prstDash'));
    const head = (name: string): boolean => !['none', undefined].includes(attr(child(own, name), 'type'));
    return { color, width: points(attr(own, 'w') ?? attr(themed, 'w')) ?? 0.75, ...(dash && dash !== 'solid' && { dash: /dot/i.test(dash) && !/dash/i.test(dash) ? 'dot' as const : 'dash' as const }), ...(head('headEnd') && { start: true }), ...(head('tailEnd') && { end: true }) };
  }

  private picture(path: string, blip: Element | undefined): string | undefined {
    const link = this.linked(path, attr(blip, 'embed'));
    if (!link || link.external) return undefined;
    let url = this.pictures.get(link.target);
    if (url === undefined) {
      const data = this.files.get(link.target);
      const type = data && imageType(data);
      url = data && type ? `data:image/${type};base64,${base64(data)}` : null;
      this.pictures.set(link.target, url);
    }
    if (url === null) this.warnings.add('pictures');
    return url ?? undefined;
  }

  // ---- text ----

  /** The placeholder of the layout or the master that a shape stands in. */
  private holders(scope: Scope, ph: Element | undefined): Element[] {
    if (!ph) return [];
    const type = attr(ph, 'type') ?? 'obj';
    const idx = attr(ph, 'idx');
    const role = (t: string): string => ROLE_OF[t] ?? 'body';
    const find = (xml: Element | undefined, byIndex: boolean): Element | undefined => {
      const all = descendants(child(xml, 'cSld', 'spTree'), 'ph').map(p => ({ p, shape: p.parentElement!.parentElement!.parentElement! }));
      return ((byIndex && idx !== undefined && all.find(({ p }) => attr(p, 'idx') === idx)) || all.find(({ p }) => (attr(p, 'type') ?? 'obj') === type) || all.find(({ p }) => role(attr(p, 'type') ?? 'obj') === (role(type) === 'subtitle' ? 'body' : role(type))))?.shape;
    };
    if (scope.xml === scope.master.xml) return [];
    const inLayout = scope.layout && find(scope.layout.xml, true);
    // the layout says what kind of place it is
    const inMaster = find(scope.master.xml, false);
    return [inLayout, inMaster].filter(e => !!e);
  }

  /** The styles for a level of text, the nearest first. */
  private sources(scope: Scope, shape: Element | undefined, holders: Element[], role: Role | undefined, level: number): Element[] {
    const name = `lvl${level + 1}pPr`;
    const styles = child(scope.master.xml, 'txStyles');
    const last = role === 'title' ? child(styles, 'titleStyle') : role === 'subtitle' || role === 'body' ? child(styles, 'bodyStyle') : child(styles, 'otherStyle');
    return [...[shape, ...holders].map(s => child(s, 'txBody', 'lstStyle', name)), child(last, name), child(this.defaults, name)].filter(e => !!e);
  }

  private characters(e: Element | undefined, scope: Scope, link: string): TextStyle {
    if (!e) return {};
    const face = attr(child(e, 'latin'), 'typeface');
    const { major, minor } = scope.master;
    const flag = (name: string): boolean | undefined => (attr(e, name) === undefined ? undefined : on(attr(e, name)));
    const line = (name: string, none: string): boolean | undefined => (attr(e, name) === undefined ? undefined : attr(e, name) !== none);
    const fill = this.fill(e, scope);
    const base = number(attr(e, 'baseline'));
    const target = this.linked(link, attr(child(e, 'hlinkClick'), 'id'));
    const cap = attr(e, 'cap');
    const mark = this.color(child(e, 'highlight'), scope);
    const size = number(attr(e, 'sz'));
    return known<TextStyle>({
      size: size && size / 100, bold: flag('b'), italic: flag('i'), underline: line('u', 'none'), strike: line('strike', 'noStrike'),
      script: base ? (base > 0 ? 'super' : 'sub') : undefined, caps: cap === 'all' || cap === 'small' ? cap : undefined,
      color: fill === null || !fill || isPicture(fill) ? undefined : isGradient(fill) ? fill.stops[0].color : fill,
      highlight: mark && colorOf(this.theme, mark).slice(0, 7),
      font: face?.startsWith('+mj') ? major : face?.startsWith('+mn') ? minor : face || undefined,
      link: target?.external ? safeLink(target.target) ?? undefined : undefined,
    });
  }

  private format(e: Element): ParagraphFormat {
    const algn = attr(e, 'algn');
    const space = (name: string): number | undefined => {
      const s = child(e, name);
      const pts = number(val(child(s, 'spcPts')));
      const pct = part(val(child(s, 'spcPct')));
      // a part of a line, about that of 20 pt
      return pts !== undefined ? pts / 100 : pct === undefined ? undefined : name === 'lnSpc' ? undefined : Math.round(pct * 20);
    };
    const line = child(e, 'lnSpc');
    const exact = number(val(child(line, 'spcPts')));
    return known<ParagraphFormat>({
      align: algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'l' ? 'left' : algn ? 'justify' : undefined,
      indentLeft: points(attr(e, 'marL')), indentRight: points(attr(e, 'marR')), indentFirst: points(attr(e, 'indent')),
      spaceBefore: space('spcBef'), spaceAfter: space('spcAft'), lineHeight: exact !== undefined ? Math.round((exact / 100 / 21) * 100) / 100 : part(val(child(line, 'spcPct'))),
    });
  }

  private effective(sources: Element[], scope: Scope): Effective {
    let text: TextStyle = {};
    let format: ParagraphFormat = {};
    for (const s of [...sources].reverse()) {
      text = { ...text, ...this.characters(child(s, 'defRPr'), scope, '') };
      format = { ...format, ...this.format(s) };
    }
    let marker: ListLevel | null = null;
    const says = sources.find(s => child(s, 'buNone') || child(s, 'buChar') || child(s, 'buAutoNum') || child(s, 'buBlip'));
    if (says && !child(says, 'buNone')) {
      const left = format.indentLeft ?? 0;
      const place = { indent: left, hanging: Math.max(-(format.indentFirst ?? 0), 0) };
      const auto = child(says, 'buAutoNum');
      if (auto) {
        const type = attr(auto, 'type') ?? '';
        const start = number(attr(auto, 'startAt'));
        marker = { format: NUMBERS.find(([is]) => is.test(type))?.[1] ?? 'decimal', text: /ParenBoth$/.test(type) ? '(%)' : /ParenR$/.test(type) ? '%)' : /Plain$/.test(type) ? '%' : '%.', ...(start && start !== 1 && { start }), ...place };
      } else {
        const char = attr(child(says, 'buChar'), 'char') ?? '•';
        const font = attr(child(sources.find(s => child(s, 'buFont')), 'buFont'), 'typeface') ?? '';
        const plain = String.fromCodePoint(...[...char].map(c => (c.codePointAt(0)! >= 0xf000 && c.codePointAt(0)! <= 0xf0ff ? c.codePointAt(0)! - 0xf000 : c.codePointAt(0)!)));
        marker = { format: 'bullet', text: /wingdings|symbol|webdings/i.test(font) || plain !== char ? SYMBOLS[plain] ?? '•' : char === 'o' && /courier/i.test(font) ? '◦' : char, ...place };
      }
    }
    return { text: { size: 18, color: 'text', bold: false, italic: false, underline: false, strike: false, font: scope.master.minor, ...text }, format: { align: 'left', spaceBefore: 0, spaceAfter: 0, lineHeight: 1, ...format }, marker };
  }

  private readTheme(): Theme {
    const { main } = this;
    const scope: Scope = { path: main.path, xml: main.xml, master: main };
    const colors = Object.fromEntries(SLOTS.map(slot => {
      const usual = Object.entries(SLOT_OF).find(([, s]) => s === slot)![0];
      return [slot, main.colors[usual] ?? '#808080'];
    })) as Record<Slot, string>;
    // which color is the text is said by the master: on a dark one it is the light one
    const mapped = (name: string, slot: Slot): void => {
      const to = main.map[name];
      if (to && main.colors[to]) {
        colors[slot] = main.colors[to];
        this.slots[to] = slot;
      }
    };
    mapped('tx1', 'text');
    mapped('bg1', 'background');
    mapped('tx2', 'text2');
    mapped('bg2', 'background2');
    const theme: Theme = { name: descendants(this.parse(this.one(main.path, 'theme')), 'clrScheme')[0]?.getAttribute('name') || 'Own', colors, headFont: main.major, bodyFont: main.minor, styles: {} as Theme['styles'] };
    this.theme = theme;
    const holder = (type: string): Element[] => descendants(main.xml, 'ph').filter(p => (attr(p, 'type') ?? 'obj') === type).map(p => p.parentElement!.parentElement!.parentElement!).slice(0, 1);
    const at = (role: Role | undefined, level = 0): LookOf => this.look(this.effective(this.sources(scope, undefined, holder(role ?? ''), role, level), scope), role === 'title' ? theme.headFont : theme.bodyFont);
    const plain = at(undefined);
    const body = at('body');
    theme.styles = {
      Title: at('title'), Subtitle: { text: body.text, format: body.format }, Body: body, Body2: at('body', 1), Body3: at('body', 2), Body4: at('body', 3), Body5: at('body', 4),
      Text: plain, Shape: { text: { ...plain.text, color: 'background' }, format: { ...plain.format, align: 'center' } }, Cell: plain, CellHead: { text: { ...plain.text, bold: true, color: 'background' }, format: plain.format },
    };
    return theme;
  }

  /** A style of the model: what is usual is left out, and so are the indents, that belong to the lists. */
  private look({ text, format }: Effective, font: string): LookOf {
    const { indentLeft: _, indentFirst: _f, ...rest } = format;
    return {
      text: known({ ...text, font: text.font === font ? undefined : text.font, bold: text.bold || undefined, italic: text.italic || undefined, underline: undefined, strike: undefined, color: text.color }),
      format: known({ ...rest, align: rest.align === 'left' ? undefined : rest.align, spaceBefore: rest.spaceBefore || undefined, spaceAfter: rest.spaceAfter || undefined }),
    };
  }

  /** `usual`: the style of a shape's text when no paragraph says more. */
  private text(body: Element | undefined, scope: Scope, shape: Element | undefined, role: Role | undefined, usual: StyleName, fontColor?: Color, header?: TextStyle): TextBody {
    const holders = this.holders(scope, child(children(shape)[0], 'nvPr', 'ph'));
    const boxes = [body, ...holders.map(h => child(h, 'txBody'))].map(b => child(b, 'bodyPr')).filter(b => !!b);
    const first = (name: string): string | undefined => boxes.map(b => attr(b, name)).find(v => v !== undefined);
    const inset = INSET.map((normal, i) => points(first(['lIns', 'tIns', 'rIns', 'bIns'][i])) ?? normal) as TextBody['inset'];
    const anchor = first('anchor');
    const fits = boxes.flatMap(b => children(b)).find(c => /Autofit$|AutoFit$/.test(c.localName))?.localName;
    // of a layout only when a slide has it
    if (scope.is && !['horz', undefined].includes(first('vert'))) this.warnings.add('vertical');

    const lists: Record<string, ListLevel[]> = {};
    let list: { id: string; levels: (ListLevel | undefined)[] } | null = null;
    const blocks = children(body, 'p').map((p): Paragraph => {
      const properties = child(p, 'pPr');
      const level = Math.min(number(attr(properties, 'lvl')) ?? 0, 8);
      const sources = [...(properties ? [properties] : []), ...this.sources(scope, shape, holders, role, level)];
      const all = this.effective(sources, scope);
      if (fontColor) all.text.color = fontColor;
      if (header) Object.assign(all.text, header);
      let { marker } = all;
      const runs = children(p).filter(r => ['r', 'br', 'fld'].includes(r.localName));
      if (!runs.length && usual !== 'Body') marker = null;
      if (marker) {
        // a number with %1, %2, … for its level
        if (marker.format !== 'bullet') marker = { ...marker, text: marker.text.replace('%', `%${level + 1}`) };
        const now = JSON.stringify(marker);
        if (!list || (list.levels[level] && JSON.stringify(list.levels[level]) !== now)) list = { id: `l${Object.keys(lists).length + 1}`, levels: [] };
        list.levels[level] = marker;
        lists[list.id] = LISTS[marker.format === 'bullet' ? 'bullet' : 'number'].map((usualLevel, i) => list!.levels[i] ?? usualLevel);
      } else if (runs.length) list = null;
      const style: StyleName = usual === 'Body' && marker ? bodyStyle(level) : usual;
      const is = lookOf(this.theme, scope.is, style);
      const own = (e: Element | undefined): TextStyle | undefined => {
        const look = { ...all.text, ...this.characters(e, scope, scope.path) };
        const { color, ...rest } = look;
        const differs = known<TextStyle>({
          ...Object.fromEntries((['size', 'font'] as const).map(k => [k, rest[k] === is.text[k] ? undefined : rest[k]])),
          ...Object.fromEntries((['bold', 'italic', 'underline', 'strike'] as const).map(k => [k, !!rest[k] === !!is.text[k] ? undefined : !!rest[k]])),
          script: rest.script, caps: rest.caps, highlight: rest.highlight, link: rest.link,
          color: color === is.text.color || !color ? undefined : colorOf(this.theme, color).slice(0, 7),
        });
        return Object.keys(differs).length ? differs : undefined;
      };
      const content: Inline[] = [];
      for (const r of runs) {
        const value = r.localName === 'br' ? '\n' : r.localName === 'fld' && attr(r, 'type') === 'slidenum' ? NUMBER : (child(r, 't')?.textContent ?? '').replace(/\u{b}/gu, '\n');
        if (!value) continue;
        const look = own(child(r, 'rPr'));
        const last = content[content.length - 1];
        if (last && 'text' in last && JSON.stringify(last.style) === JSON.stringify(look)) content[content.length - 1] = { ...last, text: last.text + value };
        else content.push(look ? { text: value, style: look } : { text: value });
      }
      const { indentLeft, indentFirst, ...rest } = all.format;
      const wanted: ParagraphFormat = { ...rest, ...(!marker && { indentLeft, indentFirst }) };
      const zero: ParagraphFormat = { align: 'left', spaceBefore: 0, spaceAfter: 0, lineHeight: 1, indentLeft: 0, indentFirst: 0, indentRight: 0 };
      const format = Object.fromEntries((Object.keys(wanted) as (keyof ParagraphFormat)[]).filter(k => wanted[k] !== undefined && wanted[k] !== (is.format[k] ?? zero[k])).map(k => [k, wanted[k]])) as ParagraphFormat;
      return { type: 'paragraph', style, ...(Object.keys(format).length && { format }), ...(marker && { list: { id: list!.id, level } }), content };
    });
    // the lists that every text has need not be told
    const names = new Map<string, string>();
    for (const [id, levels] of Object.entries(lists)) {
      const same = Object.entries(LISTS).find(([name, l]) => (name === 'bullet' || ![...names.values()].includes(name)) && JSON.stringify(l) === JSON.stringify(levels));
      if (!same) continue;
      names.set(id, same[0]);
      delete lists[id];
    }
    const empty = blocks.every(b => !b.content.length);
    return {
      blocks: empty ? [] : blocks.map(b => (b.list && names.has(b.list.id) ? { ...b, list: { ...b.list, id: names.get(b.list.id)! } } : b)),
      ...(Object.keys(lists).length && !empty && { lists }),
      ...(anchor === 'ctr' && { valign: 'middle' as const }), ...(anchor === 'b' && { valign: 'bottom' as const }),
      ...(inset!.some((v, i) => v !== INSET[i]) && { inset }),
      ...(fits === 'normAutofit' && { fit: 'shrink' as const }), ...(fits === 'spAutoFit' && { fit: 'grow' as const }),
    };
  }

  // ---- shapes ----

  private box(xfrm: Element | undefined): Box | undefined {
    if (!xfrm) return undefined;
    const [off, ext] = [child(xfrm, 'off'), child(xfrm, 'ext')];
    return { x: points(attr(off, 'x')) ?? 0, y: points(attr(off, 'y')) ?? 0, width: points(attr(ext, 'cx')) ?? 0, height: points(attr(ext, 'cy')) ?? 0, rotation: (number(attr(xfrm, 'rot')) ?? 0) / 60000, flipX: on(attr(xfrm, 'flipH')), flipY: on(attr(xfrm, 'flipV')) };
  }

  private elements(tree: Element | undefined, scope: Scope, place: Place, places: boolean, group?: string): SlideElement[] {
    let groups = 0;
    return children(tree).flatMap((e): SlideElement[] => {
      const about = child(children(e)[0], 'cNvPr');
      if (on(attr(about, 'hidden'))) return [];
      const link = this.linked(scope.path, attr(child(about, 'hlinkClick'), 'id'));
      const address = link?.external ? safeLink(link.target) : null;
      const alt = attr(about, 'descr');
      const more = { id: '', ...(group && { group }), ...(alt && { alt }), ...(address && { link: address }) };
      const base = (box: Box): Pick<SlideElement, 'id' | 'x' | 'y' | 'width' | 'height'> => {
        const b = place(box);
        const round = (v: number): number => Math.round(v * 100) / 100;
        const rotation = round(((b.rotation % 360) + 360) % 360);
        return { ...more, x: round(b.x), y: round(b.y), width: round(b.width), height: round(b.height), ...(rotation && { rotation }) };
      };
      const flips = (box: Box): { flipX?: true; flipY?: true } => {
        const b = place(box);
        return { ...(b.flipX && { flipX: true }), ...(b.flipY && { flipY: true }) };
      };
      switch (e.localName) {
        case 'sp':
        case 'cxnSp':
          return this.shape(e, scope, base, flips, places);
        case 'pic':
          return this.image(e, scope, base, flips);
        case 'graphicFrame': {
          const ph = child(e, 'nvGraphicFramePr', 'nvPr', 'ph');
          const box = this.box(child(e, 'xfrm')) ?? this.holders(scope, ph).map(h => this.box(child(h, 'spPr', 'xfrm'))).find(b => !!b);
          return box ? this.graphic(e, scope, base(box)) : [];
        }
        case 'grpSp': {
          const xfrm = child(e, 'grpSpPr', 'xfrm');
          const outer = this.box(xfrm);
          const name = group ?? `${scope.path}-g${++groups}-${attr(about, 'id')}`;
          if (!outer) return this.elements(e, scope, place, places, name);
          const [from, size] = [child(xfrm, 'chOff'), child(xfrm, 'chExt')];
          const inner = { x: points(attr(from, 'x')) ?? outer.x, y: points(attr(from, 'y')) ?? outer.y, width: points(attr(size, 'cx')) || outer.width || 1, height: points(attr(size, 'cy')) || outer.height || 1 };
          return this.elements(e, scope, box => place(inGroup(box, outer, inner)), places, name);
        }
      }
      if (['contentPart', 'control', 'oleObj'].includes(e.localName)) this.warnings.add('objects');
      return [];
    });
  }

  private shape(e: Element, scope: Scope, base: (box: Box) => Pick<SlideElement, 'id' | 'x' | 'y' | 'width' | 'height'>, flips: (box: Box) => object, places: boolean): ShapeElement[] {
    const ph = child(children(e)[0], 'nvPr', 'ph');
    const type = ph && (attr(ph, 'type') ?? 'obj');
    const role = type === undefined ? undefined : ROLE_OF[type] ?? (scope.layout ? 'body' : undefined);
    if (ph && !role) return [];
    // what stands in the foot of a layout is shown only by slides that have it too
    if (ph && !scope.layout && (!places || !['title', 'subtitle', 'body'].includes(role!))) return [];
    if (!ph && places) return [];
    const holders = this.holders(scope, ph);
    const properties = child(e, 'spPr');
    const box = this.box(child(properties, 'xfrm')) ?? holders.map(h => this.box(child(h, 'spPr', 'xfrm'))).find(b => !!b);
    if (!box) return [];
    const style = child(e, 'style');
    const fillRef = child(style, 'fillRef');
    let fill = this.fill(properties, scope);
    if (fill === undefined && child(properties, 'grpFill')) fill = 'accent1';
    if (fill === undefined) {
      const themed = this.styled('fillStyleLst', fillRef, scope);
      if (themed) {
        const holder = e.ownerDocument.createElement('box');
        holder.append(themed.cloneNode(true));
        fill = this.fill(holder, scope, scope.path, this.color(fillRef, scope)) ?? this.color(fillRef, scope);
      }
    }
    for (const h of holders) fill ??= this.fill(child(h, 'spPr'), scope);
    const line = this.line(properties, style, scope);
    const geometry = child(properties, 'prstGeom') ?? holders.map(h => child(h, 'spPr', 'prstGeom')).find(g => !!g);
    const kind = this.geometry(geometry, child(properties, 'custGeom'), e.localName === 'cxnSp');
    const body = child(e, 'txBody');
    const plain = !fill && !line;
    const usual: StyleName = role === 'title' ? 'Title' : role === 'subtitle' ? 'Subtitle' : role === 'body' ? 'Body' : plain ? 'Text' : 'Shape';
    const fontColor = this.color(child(style, 'fontRef'), scope);
    const lined = isLine(kind.shape!);
    const text = body && !lined ? this.text(body, scope, e, role, usual, fontColor) : undefined;
    // a place for a picture or a chart that nobody filled
    if (type && !ROLE_OF[type] && !text?.blocks.length) return [];
    if (plain && !lined && !role && !text?.blocks.length) return [];
    return [{
      type: 'shape', ...kind, ...base(box), ...flips(box), ...(role && { role }), ...(fill && !lined && { fill }), ...(line && { line }),
      ...(child(properties, 'effectLst', 'outerShdw') && { shadow: true }),
      ...((role || text?.blocks.length) && !lined && { text: text ?? { blocks: [] } }),
    }];
  }

  private geometry(preset: Element | undefined, custom: Element | undefined, connector: boolean): Pick<ShapeElement, 'shape' | 'adjust' | 'path'> {
    if (custom) {
      const path = customPath(custom);
      if (path) return { shape: 'custom', path };
      this.warnings.add('shapes');
      return { shape: 'rect' };
    }
    const name = attr(preset, 'prst') ?? (connector ? 'line' : 'rect');
    const [alike, fixed] = ALIKE[name] ?? [name];
    const values = new Map(children(child(preset, 'avLst'), 'gd').map(g => [attr(g, 'name'), number((attr(g, 'fmla') ?? '').replace('val', ''))]));
    const info = SHAPES[alike];
    if (!info) {
      this.warnings.add('shapes');
      return { shape: SIMILAR[name] ?? 'rect' };
    }
    const value = values.get(/Arrow$/.test(alike) ? 'adj2' : 'adj');
    const adjust = fixed ?? (info.adjust && value !== undefined ? Math.round((value / 100000) * 100000) / 100000 : undefined);
    return { shape: alike, ...(adjust !== undefined && { adjust }) };
  }

  private image(e: Element, scope: Scope, base: (box: Box) => Pick<SlideElement, 'id' | 'x' | 'y' | 'width' | 'height'>, flips: (box: Box) => object): SlideElement[] {
    const properties = child(e, 'spPr');
    const about = child(e, 'nvPicPr', 'nvPr');
    if (children(about).some(c => /File$|audioCd/.test(c.localName))) this.warnings.add('media');
    const box = this.box(child(properties, 'xfrm')) ?? this.holders(scope, child(about, 'ph')).map(h => this.box(child(h, 'spPr', 'xfrm'))).find(b => !!b);
    const fill = child(e, 'blipFill');
    const image = this.picture(scope.path, child(fill, 'blip'));
    if (!box || !image) return [];
    const rect = child(fill, 'srcRect');
    const crop = ['l', 't', 'r', 'b'].map(side => Math.max(part(attr(rect, side)) ?? 0, 0)) as [number, number, number, number];
    const shape = attr(child(properties, 'prstGeom'), 'prst');
    const opacity = part(attr(child(fill, 'blip', 'alphaModFix'), 'amt'));
    const line = this.line(properties, child(e, 'style'), scope);
    return [{ type: 'image', image, ...base(box), ...flips(box), ...(crop.some(c => c > 0) && crop[0] + crop[2] < 1 && crop[1] + crop[3] < 1 && { crop }), ...((shape === 'ellipse' || shape === 'roundRect') && { shape }), ...(line && { line }), ...(opacity !== undefined && opacity < 1 && { opacity }), ...(child(properties, 'effectLst', 'outerShdw') && { shadow: true }) }];
  }

  private graphic(e: Element, scope: Scope, base: Pick<SlideElement, 'id' | 'x' | 'y' | 'width' | 'height'>): SlideElement[] {
    const data = child(e, 'graphic', 'graphicData');
    const table = child(data, 'tbl');
    if (table) return [this.table(table, scope, base)];
    const chart = child(data, 'chart');
    if (chart) {
      const read = readChart(this.parse(this.linked(scope.path, attr(chart, 'id'))?.target));
      if (read) return [{ type: 'chart', ...read, ...base }];
      this.warnings.add('charts');
      return [];
    }
    // an embedded object mostly has a picture of itself
    const [picture] = descendants(data, 'pic');
    this.warnings.add('objects');
    const image = picture && this.picture(scope.path, child(picture, 'blipFill', 'blip'));
    return image ? [{ type: 'image', image, ...base }] : [];
  }

  private table(table: Element, scope: Scope, base: Pick<SlideElement, 'id' | 'x' | 'y' | 'width' | 'height'>): SlideElement {
    const properties = child(table, 'tblPr');
    const columns = children(child(table, 'tblGrid'), 'gridCol').map(c => points(attr(c, 'w')) ?? 72);
    const lines = children(table, 'tr');
    const heads = on(attr(properties, 'firstRow'));
    const look = this.tableLook(child(properties, 'tableStyleId')?.textContent?.trim(), scope);
    const banded = on(attr(properties, 'bandRow'));
    let border: string | undefined;
    let bordered = false;
    const matrix: TableCell[][] = [];
    lines.forEach((row, r) => {
      matrix[r] = [];
      children(row, 'tc').slice(0, columns.length).forEach((tc, c) => {
        if (on(attr(tc, 'hMerge')) && matrix[r][c - 1]) return void (matrix[r][c] = matrix[r][c - 1]);
        if (on(attr(tc, 'vMerge')) && matrix[r - 1]?.[c]) return void (matrix[r][c] = matrix[r - 1][c]);
        const cell = child(tc, 'tcPr');
        const head = r === 0 && heads;
        const own = this.fill(cell, scope);
        const fill = own === undefined ? (head ? look.head ?? look.all : banded && (r - (heads ? 1 : 0)) % 2 === 0 ? look.band ?? look.all : look.all) : own;
        for (const side of ['lnL', 'lnR', 'lnT', 'lnB']) {
          const ln = child(cell, side);
          const color = this.fill(ln, scope);
          if (ln) bordered = true;
          if (typeof color === 'string' && attr(ln, 'w') !== '0') border ??= colorOf(this.theme, color).slice(0, 7);
        }
        const shading = !fill || isPicture(fill) ? undefined : isGradient(fill) ? fill.stops[0].color : fill;
        const text = this.text(child(tc, 'txBody'), scope, undefined, undefined, head ? 'CellHead' : 'Cell', head ? look.headText : look.text, head && look.headText ? { bold: true } : undefined);
        const blocks = text.blocks.length ? text.blocks.map((b): Paragraph => (b.list && !LISTS[b.list.id] ? { ...b, list: { ...b.list, id: text.lists?.[b.list.id]?.[b.list.level]?.format === 'bullet' ? 'bullet' : 'number' } } : b)) : [{ type: 'paragraph' as const, style: head ? 'CellHead' : 'Cell', content: [] }];
        matrix[r][c] = { blocks, ...(shading && { shading: colorOf(this.theme, shading).slice(0, 7) }) };
      });
      for (let c = 0; c < columns.length; c++) matrix[r][c] ??= { blocks: [{ type: 'paragraph', style: 'Cell', content: [] }] };
    });
    if (!bordered) border = look.border;
    const rows = lines.map((row, r) => ({ height: points(attr(row, 'h')) ?? 27, ...(r === 0 && heads && { header: true }) }));
    return { ...base, type: 'table', table: fromGrid({ type: 'table', columns, rows: [], ...(border && { border }) }, matrix, columns, rows) };
  }

  /** The colors that a table takes from its style. */
  private tableLook(id: string | undefined, scope: Scope): { all?: Fill | null; band?: Fill | null; head?: Fill | null; text?: Color; headText?: Color; border?: string } {
    if (!id || id === '{2D5ABB26-0587-4C30-8999-92F81FD0307C}') return {};
    if (id === '{5940675A-B579-460E-94D1-54222C63F5DA}') return { border: colorOf(this.theme, 'text') };
    const path = this.linksOf('').find(l => l.type === 'officeDocument')?.target ?? '';
    const style = children(this.parse(this.one(path, 'tableStyles'))).find(s => attr(s, 'styleId') === id);
    if (style) {
      const fill = (name: string): Fill | null | undefined => this.fill(child(style, name, 'tcStyle', 'fill'), scope);
      const line = this.fill(child(style, 'wholeTbl', 'tcStyle', 'tcBdr', 'insideH', 'ln'), scope);
      return { all: fill('wholeTbl'), band: fill('band1H'), head: fill('firstRow'), text: this.color(child(style, 'wholeTbl', 'tcTxStyle'), scope), headText: this.color(child(style, 'firstRow', 'tcTxStyle'), scope), border: typeof line === 'string' ? colorOf(this.theme, line).slice(0, 7) : undefined };
    }
    // the style that programs use when none was chosen, and the like: they need not write it into the file
    const accent = rgbOf(this.theme.colors.accent1);
    const light = (by: number): string => hexOf(accent.map(v => v * by + 255 * (1 - by)));
    return { all: light(0.2), band: light(0.4), head: 'accent1', headText: 'background', text: 'text', border: this.theme.colors.background };
  }

  // ---- layouts and slides ----

  private layout(scope: Scope, id: string): Layout {
    const { master } = scope;
    const straight: Place = box => box;
    // the shapes of the master stand behind those of the layout
    const under = attr(scope.xml, 'showMasterSp') === '0' ? [] : this.elements(child(master.xml, 'cSld', 'spTree'), { path: master.path, xml: master.xml, master }, straight, false);
    const over = this.elements(child(scope.xml, 'cSld', 'spTree'), scope, straight, false);
    const layout: Layout = {
      id, name: attr(child(scope.xml, 'cSld'), 'name') || id, kind: attr(scope.xml, 'type') ?? 'cust',
      decor: numbered([...under, ...over]), places: [],
    };
    const background = this.background(scope) ?? this.background({ path: master.path, xml: master.xml, master });
    if (background && background !== 'background') layout.background = background;

    const inside: Scope = { ...scope, layout: { path: scope.path, xml: scope.xml }, is: undefined };
    const styles: Layout['styles'] = {};
    for (const e of descendants(child(scope.xml, 'cSld', 'spTree'), 'sp')) {
      const ph = child(e, 'nvSpPr', 'nvPr', 'ph');
      const type = attr(ph, 'type') ?? 'obj';
      const role = ROLE_OF[type];
      if (!ph || !['title', 'subtitle', 'body'].includes(role)) continue;
      const [place] = this.shape(e, inside, box => ({ id: '', x: box.x, y: box.y, width: box.width, height: box.height }), () => ({}), true);
      if (!place) continue;
      layout.places.push({ ...place, id: `place${layout.places.length + 1}`, text: { ...place.text!, blocks: [], lists: undefined } });
      delete layout.places[layout.places.length - 1].text!.lists;
      const levels: [StyleName, number][] = role === 'title' ? [['Title', 0]] : role === 'subtitle' ? [['Subtitle', 0]] : [['Body', 0], ['Body2', 1], ['Body3', 2], ['Body4', 3], ['Body5', 4]];
      for (const [name, level] of levels) {
        if (styles[name]) continue;
        const look = this.look(this.effective(this.sources(inside, e, this.holders(inside, ph).slice(1), role, level), scope), role === 'title' ? this.theme.headFont : this.theme.bodyFont);
        const usual = this.theme.styles[name];
        // also what the theme has and this layout has not
        const differs = <T extends object>(a: T, b: T, off: Partial<T>): Partial<T> => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k as keyof T] !== b[k as keyof T]).map(k => [k, a[k as keyof T] ?? off[k as keyof T]]).filter(([, v]) => v !== undefined)) as Partial<T>;
        const [text, format] = [differs(look.text, usual.text, { bold: false, italic: false }), differs(look.format, usual.format, { align: 'left', spaceBefore: 0, spaceAfter: 0, lineHeight: 1 })];
        if (Object.keys(text).length || Object.keys(format).length) styles[name] = { ...(Object.keys(text).length && { text }), ...(Object.keys(format).length && { format }) };
      }
    }
    if (Object.keys(styles).length) layout.styles = styles;
    return layout;
  }

  private slide(scope: Scope): Omit<Slide, 'id'> {
    const { xml } = scope;
    const elements = numbered(this.elements(child(xml, 'cSld', 'spTree'), scope, box => box, false));
    const names = [...new Set(elements.flatMap(e => e.group ?? []))];
    const background = child(xml, 'cSld', 'bg') && this.background(scope);
    const move = child(xml, 'transition');
    const kind = children(move).find(c => !['sndAc', 'extLst'].includes(c.localName))?.localName;
    if (descendants(child(xml, 'timing'), 'anim').length + descendants(child(xml, 'timing'), 'set').length + descendants(child(xml, 'timing'), 'animEffect').length) this.warnings.add('animations');
    if (this.linksOf(scope.path).some(l => l.type === 'comments')) this.warnings.add('comments');
    const notes = this.parse(this.one(scope.path, 'notesSlide'));
    const body = descendants(notes, 'sp').find(e => attr(child(e, 'nvSpPr', 'nvPr', 'ph'), 'type') === 'body');
    const said = children(child(body, 'txBody'), 'p').map(p => children(p).map(r => (r.localName === 'br' ? '\n' : ['r', 'fld'].includes(r.localName) ? child(r, 't')?.textContent ?? '' : '')).join('')).join('\n').trimEnd();
    return {
      layout: scope.is!.id,
      // a group with one member that can be shown is none
      elements: elements.map(e => {
        if (!e.group) return e;
        const { group, ...alone } = e;
        return elements.filter(o => o.group === group).length > 1 ? { ...e, group: `g${names.indexOf(group) + 1}` } : alone;
      }),
      ...(background && { background }), ...(move && { transition: (kind && TRANSITIONS[kind]) || 'fade' }), ...(said && { notes: said }), ...(attr(xml, 'show') === '0' && { hidden: true }),
    };
  }
}

function resolve(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const p of target.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** A box in a group as one beside the group. */
function inGroup(box: Box, outer: Box, inner: { x: number; y: number; width: number; height: number }): Box {
  const [kx, ky] = [outer.width / inner.width, outer.height / inner.height];
  let x = outer.x + (box.x + box.width / 2 - inner.x) * kx;
  let y = outer.y + (box.y + box.height / 2 - inner.y) * ky;
  const center = { x: outer.x + outer.width / 2, y: outer.y + outer.height / 2 };
  let { rotation } = box;
  if (outer.flipX) [x, rotation] = [2 * center.x - x, -rotation];
  if (outer.flipY) [y, rotation] = [2 * center.y - y, -rotation];
  const t = (outer.rotation * Math.PI) / 180;
  const [dx, dy] = [x - center.x, y - center.y];
  [x, y] = [center.x + dx * Math.cos(t) - dy * Math.sin(t), center.y + dx * Math.sin(t) + dy * Math.cos(t)];
  const [width, height] = [box.width * kx, box.height * ky];
  return { x: x - width / 2, y: y - height / 2, width, height, rotation: rotation + outer.rotation, flipX: box.flipX !== outer.flipX, flipY: box.flipY !== outer.flipY };
}

/** A shape of its own as path data; null when it is worked out with formulas. */
function customPath(e: Element): ShapeElement['path'] | null {
  const paths = children(child(e, 'pathLst'), 'path');
  const [first] = paths;
  if (!first) return null;
  const [width, height] = [(number(attr(first, 'w')) ?? 0) / 12700, (number(attr(first, 'h')) ?? 0) / 12700];
  if (!width && !height) return null;
  let d = '';
  let ok = true;
  for (const path of paths) {
    const [kx, ky] = [width / ((number(attr(path, 'w')) ?? 0) / 12700 || width || 1), height / ((number(attr(path, 'h')) ?? 0) / 12700 || height || 1)];
    let at: [number, number] = [0, 0];
    const round = (v: number): number => Math.round(v * 100) / 100;
    for (const step of children(path)) {
      const pts = children(step, 'pt').map((p): [number, number] => {
        const [x, y] = [Number(attr(p, 'x')), Number(attr(p, 'y'))];
        ok &&= Number.isFinite(x) && Number.isFinite(y);
        return [round((x / 12700) * kx), round((y / 12700) * ky)];
      });
      const say = (command: string, list: [number, number][]): string => command + list.map(p => p.join(' ')).join(' ');
      switch (step.localName) {
        case 'moveTo':
          d += say('M', pts);
          break;
        case 'lnTo':
          d += say('L', pts);
          break;
        case 'cubicBezTo':
          d += say('C', pts);
          break;
        case 'quadBezTo': {
          const [c, to] = pts;
          if (!to) return null;
          d += say('C', [[round(at[0] + (2 / 3) * (c[0] - at[0])), round(at[1] + (2 / 3) * (c[1] - at[1]))], [round(to[0] + (2 / 3) * (c[0] - to[0])), round(to[1] + (2 / 3) * (c[1] - to[1]))], to]);
          break;
        }
        case 'arcTo': {
          const [rx, ry, start, sweep] = ['wR', 'hR', 'stAng', 'swAng'].map(name => Number(attr(step, name)));
          ok &&= [rx, ry, start, sweep].every(Number.isFinite);
          if (!ok) return null;
          const [a, b] = [(rx / 12700) * kx, (ry / 12700) * ky];
          const from = (start / 60000 / 180) * Math.PI;
          const all = (sweep / 60000 / 180) * Math.PI;
          const count = Math.max(Math.ceil(Math.abs(all) / (Math.PI / 2)), 1);
          const center = [at[0] - a * Math.cos(from), at[1] - b * Math.sin(from)];
          const k = (4 / 3) * Math.tan(all / count / 4);
          for (let i = 0; i < count; i++) {
            const [s, t] = [from + (all * i) / count, from + (all * (i + 1)) / count];
            const point = (angle: number, tangent: number): [number, number] => [round(center[0] + a * (Math.cos(angle) - tangent * Math.sin(angle))), round(center[1] + b * (Math.sin(angle) + tangent * Math.cos(angle)))];
            pts.push(point(s, k), point(t, -k), point(t, 0));
            d += say('C', pts.slice(-3));
          }
          break;
        }
        case 'close':
          d += 'Z';
      }
      if (pts.length) at = pts[pts.length - 1];
    }
  }
  return ok && d ? { width, height, d } : null;
}

const CHARTS: Record<string, ChartElement['kind']> = { barChart: 'column', bar3DChart: 'column', lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', ofPieChart: 'pie', doughnutChart: 'donut' };

/** The numbers of a chart as the file shows them, without its workbook. */
function readChart(xml: Element | undefined): Pick<ChartElement, 'kind' | 'rows' | 'title' | 'stacked' | 'labels'> | null {
  const chart = child(xml, 'chart');
  const [plot] = children(child(chart, 'plotArea')).filter(e => CHARTS[e.localName]);
  if (!plot) return null;
  const cache = (e: Element | undefined): Map<number, string> => {
    const box = descendants(e, 'pt');
    return new Map(box.map(p => [number(attr(p, 'idx')) ?? 0, child(p, 'v')?.textContent ?? '']));
  };
  const series = children(plot, 'ser').map(s => ({ name: cache(child(s, 'tx')).get(0) ?? child(s, 'tx', 'v')?.textContent ?? '', categories: cache(child(s, 'cat')), values: cache(child(s, 'val')), count: number(val(descendants(child(s, 'val'), 'ptCount')[0])) ?? 0 }));
  if (!series.length) return null;
  const count = Math.max(...series.map(s => Math.max(s.count, ...[...s.values.keys()].map(k => k + 1), 0)));
  const names = series.find(s => s.categories.size)?.categories;
  const rows: ChartElement['rows'] = [[null, ...series.map((s, i) => s.name || `Series ${i + 1}`)], ...Array.from({ length: count }, (_, i) => [names?.get(i) ?? String(i + 1), ...series.map(s => number(s.values.get(i)) ?? null)])];
  const title = descendants(child(chart, 'title'), 't').map(t => t.textContent ?? '').join('');
  const shown = descendants(plot, 'showVal').some(e => on(val(e)));
  return { kind: val(child(plot, 'barDir')) === 'bar' ? 'bar' : CHARTS[plot.localName], rows, ...(title && { title }), ...(/stacked/i.test(val(child(plot, 'grouping')) ?? '') && { stacked: true }), ...(shown && { labels: true }) };
}

function imageType(data: Uint8Array): string | undefined {
  const starts = (...bytes: number[]): boolean => bytes.every((b, i) => data[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (starts(0xff, 0xd8)) return 'jpeg';
  if (starts(0x47, 0x49, 0x46)) return 'gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && data[8] === 0x57) return 'webp';
  return starts(0x42, 0x4d) ? 'bmp' : undefined;
}

function base64(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Reads the bytes of a .pptx file. Rejects with a sentence for the person when it is none. */
export async function readPptx(data: Uint8Array): Promise<PptxReadResult> {
  // the old format, and the box around a file with a password, begin with these bytes
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new Error('This is an old .ppt file, or it has a password. Save it as .pptx without a password.');
  const files = await readZip(data).catch(() => {
    throw new Error('This is not a .pptx file.');
  });
  const reader = new PptxReader(files);
  const deck = reader.read();
  return { deck, warnings: [...reader.warnings].map(w => WARNINGS[w]) };
}
